import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WeeklyQuotaSnapshotStore,
  buildHintFromAttribution,
  computeAccountWeeklyAttribution,
  computeWeeklyEventQueryRange,
  mapModelToWeeklyPool,
} from '../dist/weekly-quota-attribution.js';
import { UsageLedger } from '../dist/usage-ledger.js';
import { UsageStatsManager } from '../dist/usage.js';
import { AccountsManager } from '../dist/accounts.js';
import { sendBackendRpc, stopBackendChild } from './test-ipc.mjs';

const WEEK_SEC = 7 * 86400;

async function withTempDir(t, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'gb-weekly-attr-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  return fn(dir);
}

async function withNoNetworkFetch(fn) {
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Unexpected network fetch during offline weekly attribution');
  };
  try {
    const result = await fn();
    assert.equal(fetchCalls, 0, '不得发起任何网络请求');
    return result;
  } finally {
    globalThis.fetch = origFetch;
  }
}

function makeWeeklyQuota({
  observedAtSec,
  tier = 'PRO',
  source = 'cloud',
  isForbidden = false,
  geminiWeekly,
  claudeWeekly,
  argonWeekly,
  carbonWeekly,
  extraGroups = [],
  extraModels = [],
}) {
  const quotaGroups = [];
  const models = [];

  const addGroup = ({ groupId, displayName, family, modelId, modelDisplay, spec, isArgon, isCarbon }) => {
    if (!spec) return;
    const resetIso = typeof spec.resetTime === 'string'
      ? spec.resetTime
      : new Date(spec.resetTimeSec * 1000).toISOString();
    const bucketSource = spec.source ?? source;
    const bucketObs = spec.observedAtSec ?? observedAtSec;
    quotaGroups.push({
      group_id: groupId,
      display_name: displayName,
      family,
      observed_at: bucketObs,
      stale: spec.stale === true,
      source: bucketSource,
      buckets: [
        {
          bucket_id: `${family}-${spec.window ?? 'weekly'}`,
          window: spec.window ?? 'weekly',
          remaining_fraction: spec.remaining,
          remaining_fraction_known: spec.known ?? true,
          reset_time: resetIso,
          observed_at: bucketObs,
          stale: spec.stale === true,
          disabled: spec.disabled === true,
          source: bucketSource,
        },
      ],
    });
    models.push({
      name: modelId,
      model_id: modelId,
      display_name: modelDisplay,
      family,
      ...(isArgon ? { is_argon: true } : {}),
      ...(isCarbon ? { is_carbon: true } : {}),
      disabled: spec.disabled === true,
      percentage: Math.round(spec.remaining * 100),
      percentage_known: spec.known ?? true,
      reset_time: resetIso,
      quota_source: bucketSource,
      stale: spec.stale === true,
    });
  };

  addGroup({
    groupId: 'gemini-group',
    displayName: 'Gemini',
    family: 'gemini',
    modelId: 'gemini-3.8-flash',
    modelDisplay: 'Gemini 3.8 Flash',
    spec: geminiWeekly,
  });
  addGroup({
    groupId: 'claude-group',
    displayName: 'Claude/GPT',
    family: 'claude',
    modelId: 'claude-opus-5-5',
    modelDisplay: 'Claude Opus 5.5',
    spec: claudeWeekly,
  });
  addGroup({
    groupId: 'argon-group',
    displayName: 'Gemini 4 Argon',
    family: 'argon',
    modelId: 'gemini-4-argon',
    modelDisplay: 'Gemini 4 Argon',
    spec: argonWeekly,
    isArgon: true,
  });
  addGroup({
    groupId: 'carbon-group',
    displayName: 'Gemini 4 Carbon',
    family: 'carbon',
    modelId: 'gemini-4-carbon',
    modelDisplay: 'Gemini 4 Carbon',
    spec: carbonWeekly,
    isCarbon: true,
  });

  quotaGroups.push(...extraGroups);
  models.push(...extraModels);

  return {
    models,
    quota_groups: quotaGroups,
    last_updated: observedAtSec,
    is_forbidden: isForbidden,
    subscription_tier: tier,
    model_forwarding_rules: {},
    source,
  };
}

let seqCounter = 0;
function makeEvent({
  model = 'gemini-3.8-flash',
  modelDisplayName,
  timestampSec,
  inputTokens = 1000,
  outputTokens = 200,
  cachedTokens = 0,
  totalTokens,
  estimatedUsd = 0.5,
  priced,
  accountId = 'acc-1',
  accountEmail = 'user@example.invalid',
  environmentKind = 'local',
  dbFile,
}) {
  seqCounter += 1;
  const eventKey = createHash('sha256').update(`weekly-ev-${seqCounter}-${model}-${timestampSec}`).digest('hex');
  return {
    event_key: eventKey,
    model,
    ...(modelDisplayName ? { model_display_name: modelDisplayName } : {}),
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cached_tokens: cachedTokens,
    total_tokens: totalTokens ?? (inputTokens + outputTokens + cachedTokens),
    timestamp_seconds: timestampSec,
    account_id: accountId ?? undefined,
    account_email: accountEmail ?? undefined,
    environment_kind: environmentKind,
    ...(dbFile ? { db_file: dbFile } : {}),
    estimated_usd: estimatedUsd,
    priced: priced ?? (estimatedUsd !== null && estimatedUsd !== undefined),
  };
}

function assertSumConserved(pool) {
  const sum = Math.round((pool.observedLocalUsedPct + pool.confirmedOtherUsedPct + pool.unobservedMixedUsedPct) * 10) / 10;
  assert.ok(
    Math.abs(sum - pool.totalUsedPct) <= 0.11,
    `sum(${pool.observedLocalUsedPct} + ${pool.confirmedOtherUsedPct} + ${pool.unobservedMixedUsedPct} = ${sum}) must match totalUsedPct(${pool.totalUsedPct})`
  );
}

test('源码卫生：weekly-quota-attribution.ts 绝不包含 readFileSync / ensureLoadedSync / listEmails', async () => {
  const srcText = await readFile(fileURLToPath(new URL('../src/weekly-quota-attribution.ts', import.meta.url)), 'utf8');
  assert.equal(srcText.includes('readFileSync'), false);
  assert.equal(srcText.includes('ensureLoadedSync'), false);
  assert.equal(srcText.includes('listEmails'), false);
});

test('WeeklyQuotaSnapshotStore：纯异步加载、pre-load 合并、节流去重、8周期裁剪、onHintDirty、purgeAccount 与 0600 落盘', async t => {
  await withTempDir(t, async stateDir => {
    await withNoNetworkFetch(async () => {
      const store = new WeeklyQuotaSnapshotStore(stateDir);
      await store.load();
      assert.equal(store.getAccountRecord('missing@example.invalid'), null);
      const rev0 = store.getRevision();

      const hintDirtyEmails = [];
      store.setOnHintDirty(email => hintDirtyEmails.push(email));

      const baseNow = 1_795_000_000;
      const reset1 = baseNow + 5 * 86400;

      // 1. 首次记录 remaining=0.85123（掉额 >= 1% -> 触发 onHintDirty），仅记录 weekly 桶
      const q1 = makeWeeklyQuota({
        observedAtSec: baseNow,
        geminiWeekly: { remaining: 0.85123, resetTimeSec: reset1 },
        extraGroups: [{
          group_id: 'gemini-5h-only',
          display_name: 'Gemini 5h',
          family: 'gemini',
          observed_at: baseNow,
          source: 'cloud',
          buckets: [{
            bucket_id: 'gemini-5h',
            window: '5h',
            remaining_fraction: 0.4,
            remaining_fraction_known: true,
            reset_time: new Date((baseNow + 3600) * 1000).toISOString(),
            observed_at: baseNow,
            stale: false,
            source: 'cloud',
          }],
        }],
      });
      assert.equal(store.recordQuotaSnapshot({ email: 'Alice@Example.Invalid', quota: q1, observedAtSec: baseNow }), true);
      assert.ok(store.getRevision() > rev0);
      assert.deepEqual(hintDirtyEmails, ['alice@example.invalid']);

      // 2. 相同 remaining 仅推进 lastSeenAt，不追加节点也不触发 onHintDirty
      const t2 = baseNow + 120;
      const qSame = makeWeeklyQuota({ observedAtSec: t2, geminiWeekly: { remaining: 0.85123, resetTimeSec: reset1 } });
      assert.equal(store.recordQuotaSnapshot({ email: 'alice@example.invalid', quota: qSame, observedAtSec: t2 }), true);
      assert.equal(store.recordQuotaSnapshot({ email: 'alice@example.invalid', quota: qSame, observedAtSec: t2 }), false);
      assert.equal(hintDirtyEmails.length, 1);

      // 3. 微小抖动 (< 0.0001) 不追加新节点
      const t3 = baseNow + 240;
      const qMicro = makeWeeklyQuota({ observedAtSec: t3, geminiWeekly: { remaining: 0.85128, resetTimeSec: reset1 } });
      assert.equal(store.recordQuotaSnapshot({ email: 'alice@example.invalid', quota: qMicro, observedAtSec: t3 }), true);

      let rec = store.getAccountRecord('alice@example.invalid');
      assert.equal(rec.pools.gemini.cycles[0].points.length, 1);
      assert.equal(rec.pools.gemini.cycles[0].points[0].lastSeenAt, t3);

      // 4. 变化 >= 0.0001 追加新节点，且掉额 >= 1% 时再次触发 onHintDirty
      const t4 = baseNow + 360;
      assert.equal(
        store.recordQuotaSnapshot({
          email: 'alice@example.invalid',
          quota: makeWeeklyQuota({ observedAtSec: t4, geminiWeekly: { remaining: 0.5, resetTimeSec: reset1 } }),
          observedAtSec: t4,
        }),
        true
      );
      assert.equal(hintDirtyEmails.length, 2);

      // 小幅变化 0.0001 (< 1%) 追加点但不触发 hint dirty
      const t5 = baseNow + 480;
      assert.equal(
        store.recordQuotaSnapshot({
          email: 'alice@example.invalid',
          quota: makeWeeklyQuota({ observedAtSec: t5, geminiWeekly: { remaining: 0.4999, resetTimeSec: reset1 } }),
          observedAtSec: t5,
        }),
        true
      );
      assert.equal(hintDirtyEmails.length, 2);

      // 5. 过滤异常/陈旧/禁用/非周窗口
      const badCases = [
        makeWeeklyQuota({ observedAtSec: t5 + 60, geminiWeekly: { remaining: 0.3, resetTimeSec: reset1, stale: true } }),
        makeWeeklyQuota({ observedAtSec: t5 + 60, geminiWeekly: { remaining: 0.3, resetTimeSec: reset1, disabled: true } }),
        makeWeeklyQuota({ observedAtSec: t5 + 60, geminiWeekly: { remaining: 0.3, resetTimeSec: reset1, source: 'carried' } }),
        makeWeeklyQuota({ observedAtSec: t5 + 60, geminiWeekly: { remaining: 0.3, resetTimeSec: t5 + 30 } }),
        makeWeeklyQuota({ observedAtSec: t5 + 60, isForbidden: true, geminiWeekly: { remaining: 0.3, resetTimeSec: reset1 } }),
        makeWeeklyQuota({ observedAtSec: t5 + 60, geminiWeekly: { remaining: 0.3, resetTimeSec: reset1, window: '5h' } }),
      ];
      for (const badQuota of badCases) {
        assert.equal(store.recordQuotaSnapshot({ email: 'alice@example.invalid', quota: badQuota, observedAtSec: t5 + 60 }), false);
      }

      // 6. 写入 10 个周期并裁剪为最近 8 个，校验 0600 落盘
      for (let i = 1; i <= 9; i += 1) {
        const cycleReset = reset1 + i * WEEK_SEC;
        const obs = cycleReset - 3600;
        store.recordQuotaSnapshot({
          email: 'alice@example.invalid',
          quota: makeWeeklyQuota({ observedAtSec: obs, geminiWeekly: { remaining: 0.9 - i * 0.01, resetTimeSec: cycleReset } }),
          observedAtSec: obs,
        });
      }
      await store.flush();
      assert.equal(existsSync(store.filePath), true);
      if (process.platform !== 'win32') {
        const st = await stat(store.filePath);
        assert.equal(st.mode & 0o777, 0o600);
      }

      // 7. pre-load 内存记录与磁盘 load() 合并保留，且 purgeAccount 精确删除
      const earlyStore = new WeeklyQuotaSnapshotStore(stateDir);
      earlyStore.recordQuotaSnapshot({
        email: 'early@example.invalid',
        quota: makeWeeklyQuota({ observedAtSec: baseNow + 900, geminiWeekly: { remaining: 0.7, resetTimeSec: reset1 } }),
        observedAtSec: baseNow + 900,
      });
      await earlyStore.load();
      assert.equal(earlyStore.getAccountRecord('alice@example.invalid').pools.gemini.cycles.length, 8);
      assert.ok(earlyStore.getAccountRecord('early@example.invalid'));

      earlyStore.setMemoryHint('alice@example.invalid', {
        accountId: 'a1',
        email: 'alice@example.invalid',
        generatedAtSec: baseNow,
        hasConfirmedOther: true,
        confirmedOtherPct: 20,
        pools: [{
          poolKey: 'gemini',
          displayName: 'Gemini',
          cycleStartSec: baseNow,
          resetTimeSec: reset1,
          resetTimeIso: new Date(reset1 * 1000).toISOString(),
          remainingPct: 80,
          totalUsedPct: 20,
          observedLocalUsedPct: 0,
          confirmedOtherUsedPct: 20,
          unobservedMixedUsedPct: 0,
          localTokens: 0,
          localRequests: 0,
          localUsd: 0,
          unpricedRequests: 0,
          sshTokens: 0,
          sshRequests: 0,
          confidence: 'high',
          calibrationSamples: 0,
          usdPer1Pct: null,
          snapshotCount: 1,
          firstSnapshotAt: baseNow,
          recentCycles: [],
        }],
      });
      assert.equal(earlyStore.getMemoryHint('alice@example.invalid')?.hasConfirmedOther, true);

      const purged = await earlyStore.purgeAccount('ALICE@Example.Invalid');
      assert.equal(purged, true);
      assert.equal(earlyStore.getAccountRecord('alice@example.invalid'), null);
      assert.equal(earlyStore.getMemoryHint('alice@example.invalid'), null);
      assert.equal(await earlyStore.purgeAccount('alice@example.invalid'), false);

      const afterPurge = new WeeklyQuotaSnapshotStore(stateDir);
      await afterPurge.load();
      assert.equal(afterPurge.getAccountRecord('alice@example.invalid'), null);
    });
  });
});

test('三段式诚实归因：静默期100%确定他端、冷启动不强行反推、长间隔诚实归混合、数学守恒', async () => {
  await withNoNetworkFetch(async () => {
    const cycleStart = 1_795_000_000;
    const resetSec = cycleStart + WEEK_SEC;

    // 场景 A：0 本地请求但掉额 28% -> 100% confirmedOtherUsedPct, confidence === 'high'
    const pureOtherRes = computeAccountWeeklyAttribution({
      accountId: 'acc-pure',
      email: 'other@example.invalid',
      tier: 'PRO',
      storedAccount: {
        email: 'other@example.invalid',
        tier: 'PRO',
        pools: {
          gemini: {
            poolKey: 'gemini',
            displayName: 'Gemini',
            tier: 'PRO',
            cycles: [{
              cycleStartSec: cycleStart,
              resetTimeSec: resetSec,
              resetTimeIso: new Date(resetSec * 1000).toISOString(),
              tier: 'PRO',
              points: [
                { at: cycleStart + 100, lastSeenAt: cycleStart + 3600, remaining: 1.0, source: 'cloud' },
                { at: cycleStart + 3700, lastSeenAt: cycleStart + 3700, remaining: 0.72, source: 'cloud' },
              ],
            }],
          },
        },
      },
      events: [],
      nowSec: cycleStart + 3800,
    });
    const pA = pureOtherRes.pools[0];
    assert.equal(pA.totalUsedPct, 28);
    assert.equal(pA.observedLocalUsedPct, 0);
    assert.equal(pA.confirmedOtherUsedPct, 28);
    assert.equal(pA.unobservedMixedUsedPct, 0);
    assert.equal(pA.confidence, 'high');
    assert.equal(pureOtherRes.hasConfirmedOther, true);
    assert.equal(pureOtherRes.confirmedOtherPct, 28);
    assertSumConserved(pA);

    // 场景 B：冷启动首点前已有本地消耗 + 仅 1 个短区间样本 -> 首点前诚实入 unobservedMixedUsedPct（绝不强行反推）
    const coldRes = computeAccountWeeklyAttribution({
      accountId: 'acc-cold',
      email: 'cold@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'cold@example.invalid',
        tier: 'ULTRA',
        pools: {
          gemini: {
            poolKey: 'gemini',
            displayName: 'Gemini',
            tier: 'ULTRA',
            cycles: [{
              cycleStartSec: cycleStart,
              resetTimeSec: resetSec,
              resetTimeIso: new Date(resetSec * 1000).toISOString(),
              tier: 'ULTRA',
              points: [
                { at: cycleStart + 3600, lastSeenAt: cycleStart + 3600, remaining: 0.90, source: 'cloud' }, // 10% preDrop
                { at: cycleStart + 3900, lastSeenAt: cycleStart + 3900, remaining: 0.88, source: 'cloud' }, // 2% 短活跃
                { at: cycleStart + 7200, lastSeenAt: cycleStart + 7200, remaining: 0.85, source: 'cloud' }, // 3% 静默（无事件）
              ],
            }],
          },
        },
      },
      events: [
        makeEvent({ accountId: 'acc-cold', accountEmail: 'cold@example.invalid', timestampSec: cycleStart + 1200, estimatedUsd: 10 }),
        makeEvent({ accountId: 'acc-cold', accountEmail: 'cold@example.invalid', timestampSec: cycleStart + 3750, estimatedUsd: 1 }),
      ],
      nowSec: cycleStart + 7300,
    });
    const pB = coldRes.pools[0];
    assert.equal(pB.totalUsedPct, 15);
    assert.equal(pB.calibrationSamples, 1);
    assert.equal(pB.usdPer1Pct, null); // < 3 个样本时不启用 P70
    assert.equal(pB.observedLocalUsedPct, 2);
    assert.equal(pB.confirmedOtherUsedPct, 3);
    assert.equal(pB.unobservedMixedUsedPct, 10);
    assertSumConserved(pB);

    // 场景 C：长间隔（> 15min）期间存在本地事件 -> 诚实入 unobservedMixedUsedPct
    const longGapRes = computeAccountWeeklyAttribution({
      accountId: 'acc-long',
      email: 'long@example.invalid',
      tier: 'PRO',
      storedAccount: {
        email: 'long@example.invalid',
        tier: 'PRO',
        pools: {
          gemini: {
            poolKey: 'gemini',
            displayName: 'Gemini',
            tier: 'PRO',
            cycles: [{
              cycleStartSec: cycleStart,
              resetTimeSec: resetSec,
              resetTimeIso: new Date(resetSec * 1000).toISOString(),
              tier: 'PRO',
              points: [
                { at: cycleStart + 100, lastSeenAt: cycleStart + 100, remaining: 1.0, source: 'cloud' },
                { at: cycleStart + 3600, lastSeenAt: cycleStart + 3600, remaining: 0.80, source: 'cloud' }, // 58min > 15m
              ],
            }],
          },
        },
      },
      events: [
        makeEvent({ accountId: 'acc-long', accountEmail: 'long@example.invalid', timestampSec: cycleStart + 1000, estimatedUsd: 1 }),
      ],
      nowSec: cycleStart + 3700,
    });
    const pC = longGapRes.pools[0];
    assert.equal(pC.totalUsedPct, 20);
    assert.equal(pC.observedLocalUsedPct, 0);
    assert.equal(pC.confirmedOtherUsedPct, 0);
    assert.equal(pC.unobservedMixedUsedPct, 20);
    assert.equal(pC.confidence, 'calibrating');
    assert.equal(longGapRes.hasConfirmedOther, false);
    assertSumConserved(pC);
  });
});

test('>=3 样本启用加权 P70 突发裁剪（溢出诚实入 unobservedMixedUsedPct）与 includeHistory 默认关闭', async () => {
  await withNoNetworkFetch(async () => {
    const w1Start = 1_794_000_000;
    const w1Reset = w1Start + WEEK_SEC;
    const w2Start = w1Reset;
    const w2Reset = w2Start + WEEK_SEC;

    // Week 1: 3 个干净短样本 ($0.50, $0.50, $0.50 per 1%) -> usdPer1Pct = 0.5
    const w1Points = [
      { at: w1Start + 100, lastSeenAt: w1Start + 100, remaining: 1.00, source: 'cloud' },
      { at: w1Start + 300, lastSeenAt: w1Start + 300, remaining: 0.96, source: 'cloud' },
      { at: w1Start + 500, lastSeenAt: w1Start + 500, remaining: 0.92, source: 'cloud' },
      { at: w1Start + 700, lastSeenAt: w1Start + 700, remaining: 0.88, source: 'cloud' },
    ];
    const w1Events = [
      makeEvent({ accountId: 'acc-p70', accountEmail: 'p70@example.invalid', timestampSec: w1Start + 200, estimatedUsd: 2.0 }),
      makeEvent({ accountId: 'acc-p70', accountEmail: 'p70@example.invalid', timestampSec: w1Start + 400, estimatedUsd: 2.0 }),
      makeEvent({ accountId: 'acc-p70', accountEmail: 'p70@example.invalid', timestampSec: w1Start + 600, estimatedUsd: 2.0 }),
    ];

    // Week 2: 短活跃窗掉落 10% (1.0 -> 0.90)，但本端仅 $1.00 (~2% < 10%/1.8) -> 本端 2%, 溢出 8% 诚实入 unobservedMixedUsedPct
    const w2Points = [
      { at: w2Start + 100, lastSeenAt: w2Start + 100, remaining: 1.00, source: 'cloud' },
      { at: w2Start + 300, lastSeenAt: w2Start + 300, remaining: 0.90, source: 'cloud' },
    ];
    const w2Events = [
      makeEvent({ accountId: 'acc-p70', accountEmail: 'p70@example.invalid', timestampSec: w2Start + 200, estimatedUsd: 1.0 }),
    ];

    const stored = {
      email: 'p70@example.invalid',
      tier: 'PRO',
      pools: {
        gemini: {
          poolKey: 'gemini',
          displayName: 'Gemini',
          tier: 'PRO',
          cycles: [
            { cycleStartSec: w1Start, resetTimeSec: w1Reset, resetTimeIso: new Date(w1Reset * 1000).toISOString(), tier: 'PRO', points: w1Points },
            { cycleStartSec: w2Start, resetTimeSec: w2Reset, resetTimeIso: new Date(w2Reset * 1000).toISOString(), tier: 'PRO', points: w2Points },
          ],
        },
      },
    };

    // 默认 includeHistory=false：不查询历史周也不填充 recentCycles（且 w1 事件若未查到也不会用于裁剪）
    const resCurr = computeAccountWeeklyAttribution({
      accountId: 'acc-p70',
      email: 'p70@example.invalid',
      tier: 'PRO',
      storedAccount: stored,
      events: w2Events,
      nowSec: w2Start + 400,
    });
    assert.deepEqual(resCurr.pools[0].recentCycles, []);
    assert.equal(resCurr.pools[0].calibrationSamples, 1);
    assert.equal(resCurr.pools[0].observedLocalUsedPct, 10);

    // includeHistory=true：带入 Week 1 干净样本 >= 3，启用突发裁剪 + 输出 recentCycles
    const resHist = computeAccountWeeklyAttribution({
      accountId: 'acc-p70',
      email: 'p70@example.invalid',
      tier: 'PRO',
      storedAccount: stored,
      events: [...w1Events, ...w2Events],
      nowSec: w2Start + 400,
      includeHistory: true,
    });
    const pool = resHist.pools[0];
    assert.equal(pool.calibrationSamples, 4);
    assert.equal(pool.usdPer1Pct, 0.5);
    assert.equal(pool.totalUsedPct, 10);
    assert.equal(pool.observedLocalUsedPct, 2);
    assert.equal(pool.confirmedOtherUsedPct, 0);
    assert.equal(pool.unobservedMixedUsedPct, 8);
    assert.equal(pool.recentCycles.length, 1);
    assert.equal(pool.recentCycles[0].observedLocalUsedPct, 12);
    assertSumConserved(pool);

    const hint = buildHintFromAttribution(resHist, w2Start + 400);
    assert.equal(hint.hasConfirmedOther, false);
  });
});

test('Orchestrator 元模型彻底过滤、SSH 同邮箱合并与异邮箱/合成库隔离', async () => {
  await withNoNetworkFetch(async () => {
    assert.equal(mapModelToWeeklyPool({ model: 'gemini-pro-orchestrator' }), null);
    assert.equal(mapModelToWeeklyPool({ model: 'gemini-pro-coordinator' }), null);
    assert.equal(mapModelToWeeklyPool({ model: 'orchestrator' }), null);
    assert.equal(mapModelToWeeklyPool({ model: 'unknown-meta-wrapper', modelDisplayName: 'Orchestrator (High)' }), null);
    assert.equal(mapModelToWeeklyPool({ model: 'gemini-3.8-flash' }), 'gemini');
    assert.equal(mapModelToWeeklyPool({ model: 'claude-opus-5-5' }), 'claude');
    assert.equal(mapModelToWeeklyPool({ model: 'gemini-4-argon', standaloneWeeklyPoolKeys: new Set(['argon']) }), 'argon');

    const cycleStart = 1_795_000_000;
    const resetSec = cycleStart + WEEK_SEC;
    const stored = {
      email: 'Primary@Example.Invalid',
      tier: 'PRO',
      pools: {
        gemini: {
          poolKey: 'gemini',
          displayName: 'Gemini',
          tier: 'PRO',
          cycles: [{
            cycleStartSec: cycleStart,
            resetTimeSec: resetSec,
            resetTimeIso: new Date(resetSec * 1000).toISOString(),
            tier: 'PRO',
            points: [
              { at: cycleStart + 100, lastSeenAt: cycleStart + 100, remaining: 1.0, source: 'cloud' },
              { at: cycleStart + 300, lastSeenAt: cycleStart + 300, remaining: 0.90, source: 'ssh' },
            ],
          }],
        },
      },
    };

    const res = computeAccountWeeklyAttribution({
      accountId: 'acc-main',
      email: 'Primary@Example.Invalid',
      tier: 'PRO',
      storedAccount: stored,
      events: [
        makeEvent({ accountId: 'acc-main', accountEmail: 'primary@example.invalid', model: 'gemini-3.8-flash', timestampSec: cycleStart + 150, estimatedUsd: 2.0, environmentKind: 'local' }),
        makeEvent({ accountId: null, accountEmail: 'PRIMARY@example.invalid', model: 'gemini-3.8-flash', timestampSec: cycleStart + 250, estimatedUsd: 2.0, environmentKind: 'ssh' }),
        // 以下 3 类必须被严格排除
        makeEvent({ accountId: 'acc-main', accountEmail: 'primary@example.invalid', model: 'gemini-pro-orchestrator', modelDisplayName: 'Orchestrator', timestampSec: cycleStart + 220, estimatedUsd: 99.0 }),
        makeEvent({ accountId: 'acc-other', accountEmail: 'other@example.invalid', model: 'gemini-3.8-flash', timestampSec: cycleStart + 230, estimatedUsd: 50.0 }),
        makeEvent({ accountId: 'acc-main', accountEmail: 'primary@example.invalid', model: 'gemini-3.8-flash', timestampSec: cycleStart + 240, estimatedUsd: 70.0, dbFile: 'recovered_session.db' }),
      ],
      nowSec: cycleStart + 400,
    });
    const geminiPool = res.pools[0];
    assert.equal(geminiPool.localRequests, 2);
    assert.equal(geminiPool.localUsd, 4);
    assert.equal(geminiPool.sshRequests, 1);
  });
});

test('UsageLedger.range 与 getEventsWithCostsInRange 只读查询绝不写脏 usage-rate-locks.json', async t => {
  await withTempDir(t, async stateDir => {
    const ledger = new UsageLedger(stateDir);
    const ts = Math.floor(Date.now() / 1000) - 300;
    await ledger.save([{
      event_key: createHash('sha256').update('ro-cost-1').digest('hex'),
      source_id: 'src-ro-1',
      source_observed_at: ts,
      generation_index: 0,
      account_confidence: 'observed',
      account_id: 'acc-ro',
      account_email: 'ro@example.invalid',
      model: 'gemini-3.8-flash',
      input_tokens: 1_000_000,
      output_tokens: 200_000,
      cached_tokens: 0,
      total_tokens: 1_200_000,
      timestamp_seconds: ts,
      environment_kind: 'local',
      environment_id: 'local',
    }]);

    const mgr = new UsageStatsManager({ stateDir, geminiDir: join(stateDir, 'empty-gemini') });
    const rows = await mgr.getEventsWithCostsInRange(ts - 60, ts + 60);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].priced, true);
    assert.ok(rows[0].estimated_usd > 0);
    assert.equal(existsSync(join(stateDir, 'usage-rate-locks.json')), false, '只读归因查库不得写脏 usage-rate-locks.json');
  });
});

test('dist/main.js IPC 集成：weekly_quota_usage、热路径 O(1) hint 与 account_delete 防删号复活', async t => {
  await withTempDir(t, async dir => {
    const mockGeminiDir = join(dir, 'gemini');
    const mockHomeDir = join(dir, 'home');
    const mockAppSupportDir = join(dir, 'app-support');
    await mkdir(join(dir, '词典'), { recursive: true });
    await mkdir(join(mockGeminiDir, 'antigravity', 'conversations'), { recursive: true });
    await mkdir(mockHomeDir, { recursive: true });
    await mkdir(mockAppSupportDir, { recursive: true });

    const nowSec = Math.floor(Date.now() / 1000);
    const resetSec = nowSec + 5 * 86400;

    const accMgr = new AccountsManager(dir);
    accMgr.probeLiveLanguageServer = async () => null;
    const activeAcc = await accMgr.upsertAccount({
      email: 'active-weekly@example.invalid',
      name: 'Active Weekly',
      refreshToken: 'synthetic-active-refresh',
      accessToken: 'synthetic-active-access',
      expiresIn: 3600,
    });
    activeAcc.quota = makeWeeklyQuota({
      observedAtSec: nowSec - 60,
      tier: 'PRO',
      geminiWeekly: { remaining: 0.70, resetTimeSec: resetSec },
    });
    await accMgr.saveAccount(activeAcc);

    const standbyAcc = await accMgr.upsertAccount({
      email: 'standby-weekly@example.invalid',
      name: 'Standby Weekly',
      refreshToken: 'synthetic-standby-refresh',
      accessToken: 'synthetic-standby-access',
      expiresIn: 3600,
    });
    standbyAcc.quota = makeWeeklyQuota({
      observedAtSec: nowSec - 60,
      tier: 'PRO',
      geminiWeekly: { remaining: 0.60, resetTimeSec: resetSec },
    });
    await accMgr.saveAccount(standbyAcc);

    // 写入活跃账号（有静默期 20% 他端消耗 + 10% 本端消耗）与备用账号（0 本地事件，40% 他端消耗）快照
    const snapStore = new WeeklyQuotaSnapshotStore(dir);
    for (const [offset, rem] of [[3600, 1.00], [3300, 0.90], [600, 0.70]]) {
      snapStore.recordQuotaSnapshot({
        email: activeAcc.email,
        observedAtSec: nowSec - offset,
        quota: makeWeeklyQuota({ observedAtSec: nowSec - offset, tier: 'PRO', geminiWeekly: { remaining: rem, resetTimeSec: resetSec } }),
      });
    }
    snapStore.recordQuotaSnapshot({
      email: standbyAcc.email,
      observedAtSec: nowSec - 2000,
      quota: makeWeeklyQuota({ observedAtSec: nowSec - 2000, tier: 'PRO', geminiWeekly: { remaining: 1.0, resetTimeSec: resetSec } }),
    });
    await snapStore.flush();

    // 为 activeAcc 与 standbyAcc 写入历史/当前事件；注意 standbyAcc 在 delete 后仍有历史 ledger 事件，验证不得复活
    const usageMgr = new UsageStatsManager({ stateDir: dir, geminiDir: mockGeminiDir });
    const makeEv = (label, ts, acc, envKind, model = 'gemini-3.8-flash') => ({
      event_key: createHash('sha256').update(label).digest('hex'),
      source_id: `src-${label}`,
      source_observed_at: ts,
      generation_index: 0,
      account_confidence: 'observed',
      account_id: acc.id,
      account_email: acc.email,
      model,
      input_tokens: 1_000_000,
      output_tokens: 200_000,
      cached_tokens: 0,
      total_tokens: 1_200_000,
      timestamp_seconds: ts,
      environment_kind: envKind,
      environment_id: envKind === 'ssh' ? 'ssh:remote-box' : 'local',
      environment_label: envKind === 'ssh' ? 'remote-box' : 'local',
    });
    await usageMgr.ingestRemoteUsageBatch([
      makeEv('ipc-w-1', nowSec - 3450, activeAcc, 'local'),
      makeEv('ipc-w-2', nowSec - 3350, activeAcc, 'ssh'),
      // Orchestrator 元模型事件（无底层模型标签）绝不得进入周池
      makeEv('ipc-w-orch', nowSec - 3400, activeAcc, 'local', 'orchestrator'),
    ]);

    const child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL('../dist/main.js', import.meta.url)),
        '--state-dir', dir,
        '--app', '/nonexistent',
        '--profile', join(dir, 'profile'),
        '--gemini-dir', mockGeminiDir,
        '--home-dir', mockHomeDir,
        '--app-support-dir', mockAppSupportDir,
      ],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: {
          ...process.env,
          GRAVITYBOX_PROBE_LS: 'false',
          GRAVITYBOX_DISABLE_AUTO_PRICING_NETWORK: '1',
          GRAVITYBOX_DISABLE_AUTO_QUOTA_REFRESH: '1',
        },
      }
    );
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    t.after(() => stopBackendChild(child));

    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      try {
        const st = await sendBackendRpc(dir, { command: 'status' }, { timeoutMs: 2000 });
        if (st?.ok) break;
      } catch {}
      await new Promise(r => setTimeout(r, 40));
    }

    // 1. 启动初期尚未调用 weekly_quota_usage，dashboard_summary 与 account_list 不得附重型 weeklyAttribution（热路径解耦）
    const dashBefore = await sendBackendRpc(dir, { command: 'dashboard_summary' });
    assert.equal(dashBefore.ok, true);
    assert.equal(dashBefore.accounts?.weeklyAttribution, undefined);
    assert.equal(dashBefore.accounts?.weeklyOtherClientHint, null);

    // 2. 按需调用 weekly_quota_usage，填充三段式结果与 O(1) memoryHint
    const allWeekly = await sendBackendRpc(dir, { command: 'weekly_quota_usage' });
    assert.equal(allWeekly.ok, true);
    assert.equal(allWeekly.accounts.length, 2);

    const activeWeekly = allWeekly.accounts[0];
    const activeGemini = activeWeekly.pools.find(p => p.poolKey === 'gemini');
    assert.ok(activeGemini);
    assert.equal(activeGemini.totalUsedPct, 30);
    assert.equal(activeGemini.observedLocalUsedPct, 10);
    assert.equal(activeGemini.confirmedOtherUsedPct, 20);
    assert.equal(activeGemini.unobservedMixedUsedPct, 0);
    assert.equal(activeGemini.localRequests, 2); // Orchestrator excluded
    assert.equal(activeGemini.sshRequests, 1);
    assertSumConserved(activeGemini);
    assert.equal(activeWeekly.hasConfirmedOther, true);

    const standbyWeekly = allWeekly.accounts[1];
    assert.equal(standbyWeekly.pools[0].totalUsedPct, 40);
    assert.equal(standbyWeekly.pools[0].confirmedOtherUsedPct, 40);
    assert.equal(standbyWeekly.hasConfirmedOther, true);

    // 3. O(1) weeklyOtherClientHint 现已透传至 dashboard_summary 与 account_list
    const dashAfter = await sendBackendRpc(dir, { command: 'dashboard_summary' });
    assert.equal(dashAfter.accounts?.weeklyAttribution, undefined);
    assert.equal(dashAfter.accounts?.weeklyOtherClientHint?.hasConfirmedOther, true);
    assert.equal(dashAfter.accounts?.weeklyOtherClientHint?.confirmedOtherPct, 20);

    const listAfter = await sendBackendRpc(dir, { command: 'account_list' });
    assert.equal(listAfter.accounts[0].weeklyAttribution, undefined);
    assert.equal(listAfter.accounts[0].weeklyOtherClientHint?.hasConfirmedOther, true);
    assert.equal(listAfter.accounts[1].weeklyOtherClientHint?.confirmedOtherPct, 40);

    // 4. 校验删除 standbyAcc 后：snapshots JSON 同步清除该邮箱，且后续 weekly_quota_usage 绝不幽灵复活
    const delRes = await sendBackendRpc(dir, { command: 'account_delete', id: standbyAcc.id });
    assert.equal(delRes.ok, true);

    const persistedSnaps = JSON.parse(await readFile(join(dir, 'weekly-quota-snapshots.json'), 'utf8'));
    assert.equal(Object.hasOwn(persistedSnaps.accounts, standbyAcc.email.toLowerCase()), false, '删号必须同步清除快照文件');
    assert.equal(Object.hasOwn(persistedSnaps.accounts, activeAcc.email.toLowerCase()), true);

    const weeklyAfterDelete = await sendBackendRpc(dir, { command: 'weekly_quota_usage' });
    assert.equal(weeklyAfterDelete.accounts.length, 1);
    assert.equal(weeklyAfterDelete.accounts[0].email, activeAcc.email);

    await sendBackendRpc(dir, { command: 'stop' });
    await stopBackendChild(child);
    assert.equal(stderr, '');
  });
});
