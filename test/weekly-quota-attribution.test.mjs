import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
  ttftSeconds,
  streamingDurationSeconds,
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
    ...(typeof ttftSeconds === 'number' ? { ttft_seconds: ttftSeconds } : {}),
    ...(typeof streamingDurationSeconds === 'number' ? { streaming_duration_seconds: streamingDurationSeconds } : {}),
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

test('服务端批结算平台期、高频阶梯二次入账、长流式持续时间与防漏报对照', async () => {
  await withNoNetworkFetch(async () => {
    // 场景 1：服务端 5 分钟平台期批结算延迟（本地调用在扣额前 133s 发起并结束，超出旧 90s 缓冲）
    const s1Start = 1_795_100_000;
    const s1Res = computeAccountWeeklyAttribution({
      accountId: 'acc-lag',
      email: 'lag@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'lag@example.invalid',
        tier: 'ULTRA',
        pools: {
          claude: {
            poolKey: 'claude',
            displayName: 'Claude/GPT',
            tier: 'ULTRA',
            cycles: [{
              cycleStartSec: s1Start,
              resetTimeSec: s1Start + WEEK_SEC,
              resetTimeIso: new Date((s1Start + WEEK_SEC) * 1000).toISOString(),
              tier: 'ULTRA',
              points: [
                { at: s1Start + 100, lastSeenAt: s1Start + 400, remaining: 1.0, source: 'cloud' },
                { at: s1Start + 430, lastSeenAt: s1Start + 430, remaining: 0.9937, source: 'cloud' },
              ],
            }],
          },
        },
      },
      events: [
        makeEvent({
          accountId: 'acc-lag',
          accountEmail: 'lag@example.invalid',
          model: 'claude-opus-5-5',
          timestampSec: s1Start + 297,
          estimatedUsd: 0.25,
        }),
      ],
      nowSec: s1Start + 450,
    });
    assert.equal(s1Res.pools[0].confirmedOtherUsedPct, 0);
    assert.equal(s1Res.pools[0].observedLocalUsedPct, 0.6);
    assert.equal(s1Res.pools[0].unobservedMixedUsedPct, 0);
    assert.equal(s1Res.hasConfirmedOther, false);
    assertSumConserved(s1Res.pools[0]);

    // 场景 2：高频 1～4 秒阶梯二次入账 + 突发 USD 结转不误触发 1.8× 裁剪
    const s2W1Start = 1_795_200_000;
    const s2W1Reset = s2W1Start + WEEK_SEC;
    const s2W2Start = s2W1Reset;
    const s2W2Reset = s2W2Start + WEEK_SEC;
    const s2Res = computeAccountWeeklyAttribution({
      accountId: 'acc-stagger',
      email: 'stagger@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'stagger@example.invalid',
        tier: 'ULTRA',
        pools: {
          gemini: {
            poolKey: 'gemini',
            displayName: 'Gemini',
            tier: 'ULTRA',
            cycles: [
              {
                cycleStartSec: s2W1Start,
                resetTimeSec: s2W1Reset,
                resetTimeIso: new Date(s2W1Reset * 1000).toISOString(),
                tier: 'ULTRA',
                points: [
                  { at: s2W1Start + 100, lastSeenAt: s2W1Start + 100, remaining: 1.00, source: 'cloud' },
                  { at: s2W1Start + 300, lastSeenAt: s2W1Start + 300, remaining: 0.99, source: 'cloud' },
                  { at: s2W1Start + 500, lastSeenAt: s2W1Start + 500, remaining: 0.98, source: 'cloud' },
                  { at: s2W1Start + 700, lastSeenAt: s2W1Start + 700, remaining: 0.97, source: 'cloud' },
                ],
              },
              {
                cycleStartSec: s2W2Start,
                resetTimeSec: s2W2Reset,
                resetTimeIso: new Date(s2W2Reset * 1000).toISOString(),
                tier: 'ULTRA',
                points: [
                  { at: s2W2Start + 80, lastSeenAt: s2W2Start + 80, remaining: 1.000, source: 'cloud' },
                  { at: s2W2Start + 100, lastSeenAt: s2W2Start + 100, remaining: 0.995, source: 'cloud' },
                  { at: s2W2Start + 102, lastSeenAt: s2W2Start + 102, remaining: 0.983, source: 'cloud' },
                  { at: s2W2Start + 104, lastSeenAt: s2W2Start + 104, remaining: 0.973, source: 'cloud' },
                ],
              },
            ],
          },
        },
      },
      events: [
        makeEvent({ accountId: 'acc-stagger', accountEmail: 'stagger@example.invalid', timestampSec: s2W1Start + 200, estimatedUsd: 1.0 }),
        makeEvent({ accountId: 'acc-stagger', accountEmail: 'stagger@example.invalid', timestampSec: s2W1Start + 400, estimatedUsd: 1.0 }),
        makeEvent({ accountId: 'acc-stagger', accountEmail: 'stagger@example.invalid', timestampSec: s2W1Start + 600, estimatedUsd: 1.0 }),
        makeEvent({ accountId: 'acc-stagger', accountEmail: 'stagger@example.invalid', timestampSec: s2W2Start + 90, estimatedUsd: 3.0 }),
      ],
      nowSec: s2W2Start + 120,
      includeHistory: true,
    });
    const s2Pool = s2Res.pools[0];
    assert.equal(s2Pool.usdPer1Pct, 1);
    assert.equal(s2Pool.totalUsedPct, 2.7);
    assert.equal(s2Pool.observedLocalUsedPct, 2.7);
    assert.equal(s2Pool.confirmedOtherUsedPct, 0);
    assert.equal(s2Pool.unobservedMixedUsedPct, 0);
    assert.equal(s2Res.hasConfirmedOther, false);
    assertSumConserved(s2Pool);

    // 场景 3：330s 长流式/思考推理时长区间重叠匹配（发起于 380s 前、结束于扣额前 50s）
    const s3Start = 1_795_300_000;
    const s3Res = computeAccountWeeklyAttribution({
      accountId: 'acc-stream',
      email: 'stream@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'stream@example.invalid',
        tier: 'ULTRA',
        pools: {
          gemini: {
            poolKey: 'gemini',
            displayName: 'Gemini',
            tier: 'ULTRA',
            cycles: [{
              cycleStartSec: s3Start,
              resetTimeSec: s3Start + WEEK_SEC,
              resetTimeIso: new Date((s3Start + WEEK_SEC) * 1000).toISOString(),
              tier: 'ULTRA',
              points: [
                { at: s3Start + 500, lastSeenAt: s3Start + 550, remaining: 1.00, source: 'cloud' },
                { at: s3Start + 580, lastSeenAt: s3Start + 580, remaining: 0.99, source: 'cloud' },
              ],
            }],
          },
        },
      },
      events: [
        makeEvent({
          accountId: 'acc-stream',
          accountEmail: 'stream@example.invalid',
          timestampSec: s3Start + 200,
          ttftSeconds: 30,
          streamingDurationSeconds: 300,
          estimatedUsd: 4.0,
        }),
      ],
      nowSec: s3Start + 600,
    });
    assert.equal(s3Res.pools[0].confirmedOtherUsedPct, 0);
    assert.equal(s3Res.pools[0].observedLocalUsedPct, 1);
    assert.equal(s3Res.pools[0].unobservedMixedUsedPct, 0);
    assert.equal(s3Res.hasConfirmedOther, false);
    assertSumConserved(s3Res.pools[0]);

    // 场景 4(a)：防漏报对照 — 本地调用结束并静默 10 分钟后发生掉额 -> 仍准确判为其他端
    const s4Start = 1_795_400_000;
    const s4OtherRes = computeAccountWeeklyAttribution({
      accountId: 'acc-true-other',
      email: 'true-other@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'true-other@example.invalid',
        tier: 'ULTRA',
        pools: {
          gemini: {
            poolKey: 'gemini',
            displayName: 'Gemini',
            tier: 'ULTRA',
            cycles: [{
              cycleStartSec: s4Start,
              resetTimeSec: s4Start + WEEK_SEC,
              resetTimeIso: new Date((s4Start + WEEK_SEC) * 1000).toISOString(),
              tier: 'ULTRA',
              points: [
                { at: s4Start + 90, lastSeenAt: s4Start + 700, remaining: 1.00, source: 'cloud' },
                { at: s4Start + 730, lastSeenAt: s4Start + 730, remaining: 0.95, source: 'cloud' },
              ],
            }],
          },
        },
      },
      events: [
        makeEvent({ accountId: 'acc-true-other', accountEmail: 'true-other@example.invalid', timestampSec: s4Start + 100, estimatedUsd: 1.0 }),
      ],
      nowSec: s4Start + 750,
    });
    assert.equal(s4OtherRes.pools[0].observedLocalUsedPct, 0);
    assert.equal(s4OtherRes.pools[0].confirmedOtherUsedPct, 5);
    assert.equal(s4OtherRes.hasConfirmedOther, true);
    assertSumConserved(s4OtherRes.pools[0]);

    // 场景 4(b)：防混合大额误归本地 — 本地仅 $0.5 并在 +100 扣 0.5%，紧邻 +160 突发掉额 15% 不得虚增 observedLocalUsedPct
    const s4MixW1 = 1_795_500_000;
    const s4MixW1Reset = s4MixW1 + WEEK_SEC;
    const s4MixW2 = s4MixW1Reset;
    const s4MixW2Reset = s4MixW2 + WEEK_SEC;
    const s4MixRes = computeAccountWeeklyAttribution({
      accountId: 'acc-mixed-spike',
      email: 'mixed-spike@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'mixed-spike@example.invalid',
        tier: 'ULTRA',
        pools: {
          gemini: {
            poolKey: 'gemini',
            displayName: 'Gemini',
            tier: 'ULTRA',
            cycles: [
              {
                cycleStartSec: s4MixW1,
                resetTimeSec: s4MixW1Reset,
                resetTimeIso: new Date(s4MixW1Reset * 1000).toISOString(),
                tier: 'ULTRA',
                points: [
                  { at: s4MixW1 + 100, lastSeenAt: s4MixW1 + 100, remaining: 1.00, source: 'cloud' },
                  { at: s4MixW1 + 300, lastSeenAt: s4MixW1 + 300, remaining: 0.99, source: 'cloud' },
                  { at: s4MixW1 + 500, lastSeenAt: s4MixW1 + 500, remaining: 0.98, source: 'cloud' },
                  { at: s4MixW1 + 700, lastSeenAt: s4MixW1 + 700, remaining: 0.97, source: 'cloud' },
                ],
              },
              {
                cycleStartSec: s4MixW2,
                resetTimeSec: s4MixW2Reset,
                resetTimeIso: new Date(s4MixW2Reset * 1000).toISOString(),
                tier: 'ULTRA',
                points: [
                  { at: s4MixW2 + 80, lastSeenAt: s4MixW2 + 80, remaining: 1.000, source: 'cloud' },
                  { at: s4MixW2 + 100, lastSeenAt: s4MixW2 + 100, remaining: 0.995, source: 'cloud' },
                  { at: s4MixW2 + 160, lastSeenAt: s4MixW2 + 160, remaining: 0.845, source: 'cloud' },
                ],
              },
            ],
          },
        },
      },
      events: [
        makeEvent({ accountId: 'acc-mixed-spike', accountEmail: 'mixed-spike@example.invalid', timestampSec: s4MixW1 + 200, estimatedUsd: 1.0 }),
        makeEvent({ accountId: 'acc-mixed-spike', accountEmail: 'mixed-spike@example.invalid', timestampSec: s4MixW1 + 400, estimatedUsd: 1.0 }),
        makeEvent({ accountId: 'acc-mixed-spike', accountEmail: 'mixed-spike@example.invalid', timestampSec: s4MixW1 + 600, estimatedUsd: 1.0 }),
        makeEvent({ accountId: 'acc-mixed-spike', accountEmail: 'mixed-spike@example.invalid', timestampSec: s4MixW2 + 90, estimatedUsd: 0.5 }),
      ],
      nowSec: s4MixW2 + 180,
      includeHistory: true,
    });
    const s4MixPool = s4MixRes.pools[0];
    assert.equal(s4MixPool.totalUsedPct, 15.5);
    assert.equal(s4MixPool.observedLocalUsedPct, 0.5);
    assert.equal(s4MixPool.unobservedMixedUsedPct, 15);
    assert.equal(s4MixPool.confirmedOtherUsedPct, 0);
    assertSumConserved(s4MixPool);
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
      ttft_seconds: 12.5,
      streaming_duration_seconds: 185.25,
      environment_kind: 'local',
      environment_id: 'local',
    }]);

    const mgr = new UsageStatsManager({ stateDir, geminiDir: join(stateDir, 'empty-gemini') });
    const rows = await mgr.getEventsWithCostsInRange(ts - 60, ts + 60);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].priced, true);
    assert.ok(rows[0].estimated_usd > 0);
    assert.equal(rows[0].ttft_seconds, 12.5);
    assert.equal(rows[0].streaming_duration_seconds, 185.25);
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

test('未激活满额池锚点(lastFullObservedAt)持久化、新周期基线注入、防误注长盲区与删号清除', async t => {
  await withTempDir(t, async stateDir => {
    await withNoNetworkFetch(async () => {
      const store = new WeeklyQuotaSnapshotStore(stateDir);
      await store.load();
      const hints = [];
      store.setOnHintDirty(email => hints.push(email));

      const t0 = 1_796_000_000;
      const resetSec = t0 + 40 + WEEK_SEC;

      // 1. 连续记录未激活满额池 (remaining=1, resetTime="")：应保留 lastFullObservedAt 但不触发 onHintDirty 也不产空池
      const makeUntouchedFull = obs => makeWeeklyQuota({
        observedAtSec: obs,
        tier: 'ULTRA',
        source: 'live',
        claudeWeekly: { remaining: 1.0, resetTime: '', source: 'live', observedAtSec: obs },
      });
      assert.equal(store.recordQuotaSnapshot({ email: 'Infinite@Example.Invalid', quota: makeUntouchedFull(t0), observedAtSec: t0 }), true);
      assert.equal(store.recordQuotaSnapshot({ email: 'infinite@example.invalid', quota: makeUntouchedFull(t0), observedAtSec: t0 }), false);
      assert.equal(store.recordQuotaSnapshot({ email: 'infinite@example.invalid', quota: makeUntouchedFull(t0 + 20), observedAtSec: t0 + 20 }), true);
      assert.deepEqual(hints, [], '记录未激活满额锚点不得触发 onHintDirty');

      // 无有效周期时不产生幽灵空池卡片
      const beforeActivationAttr = computeAccountWeeklyAttribution({
        accountId: 'acc-inf',
        email: 'infinite@example.invalid',
        tier: 'ULTRA',
        snapshotStore: store,
        events: [],
        nowSec: t0 + 25,
      });
      assert.equal(beforeActivationAttr.pools.length, 0);

      // 落盘重载后 lastFullObservedAt 仍完整保留
      await store.flush();
      const reloaded = new WeeklyQuotaSnapshotStore(stateDir);
      await reloaded.load();
      assert.equal(reloaded.getAccountRecord('infinite@example.invalid')?.pools.claude?.lastFullObservedAt, t0 + 20);

      // 2. 35s 后激活周期：首次观测到有效 resetTime 且 remaining=0.974 -> 自动注入 remaining=1 基线点并清除 lastFullObservedAt
      const tActivateObs = t0 + 55;
      const cycleStartSec = resetSec - WEEK_SEC; // t0 + 40
      assert.equal(
        reloaded.recordQuotaSnapshot({
          email: 'infinite@example.invalid',
          quota: makeWeeklyQuota({
            observedAtSec: tActivateObs,
            tier: 'ULTRA',
            source: 'live',
            claudeWeekly: { remaining: 0.974, resetTimeSec: resetSec, source: 'live', observedAtSec: tActivateObs },
          }),
          observedAtSec: tActivateObs,
        }),
        true
      );
      const afterRec = reloaded.getAccountRecord('infinite@example.invalid')?.pools.claude;
      assert.equal(afterRec?.lastFullObservedAt, undefined);
      assert.equal(afterRec?.cycles.length, 1);
      assert.deepEqual(
        afterRec?.cycles[0]?.points.map(p => ({ at: p.at, rem: p.remaining })),
        [
          { at: t0 + 20, rem: 1 },
          { at: tActivateObs, rem: 0.974 },
        ]
      );

      // 激活首条请求在 cycleStartSec 前 7s 发起、耗时 7.5s 结算 -> 必须完整计入 localRequests & observedLocalUsedPct
      const attrAfterActivation = computeAccountWeeklyAttribution({
        accountId: 'acc-inf',
        email: 'infinite@example.invalid',
        tier: 'ULTRA',
        snapshotStore: reloaded,
        events: [
          makeEvent({
            accountId: 'acc-inf',
            accountEmail: 'infinite@example.invalid',
            model: 'claude-sonnet-5-5',
            timestampSec: cycleStartSec - 7,
            ttftSeconds: 1.5,
            streamingDurationSeconds: 6.0,
            estimatedUsd: 0.518,
          }),
        ],
        nowSec: tActivateObs + 5,
      });
      const claudePool = attrAfterActivation.pools[0];
      assert.equal(claudePool.totalUsedPct, 2.6);
      assert.equal(claudePool.observedLocalUsedPct, 2.6);
      assert.equal(claudePool.confirmedOtherUsedPct, 0);
      assert.equal(claudePool.unobservedMixedUsedPct, 0);
      assert.equal(claudePool.localRequests, 1);
      assert.equal(claudePool.localUsd, 0.518);
      assert.equal(claudePool.confidence, 'high');
      assertSumConserved(claudePool);

      // 3. 对照：满额锚点距激活超过 SHORT_GAP_SEC (25分钟前) 时不注入近距基线，且长盲区仍诚实归混合
      const staleAnchorStore = new WeeklyQuotaSnapshotStore(join(stateDir, 'stale-anchor'));
      const tFar = t0 - 1500;
      staleAnchorStore.recordQuotaSnapshot({
        email: 'far@example.invalid',
        quota: makeWeeklyQuota({
          observedAtSec: tFar,
          tier: 'ULTRA',
          claudeWeekly: { remaining: 1.0, resetTime: '', observedAtSec: tFar },
        }),
        observedAtSec: tFar,
      });
      const tFarActivate = t0 + 1200;
      const farReset = t0 + WEEK_SEC;
      staleAnchorStore.recordQuotaSnapshot({
        email: 'far@example.invalid',
        quota: makeWeeklyQuota({
          observedAtSec: tFarActivate,
          tier: 'ULTRA',
          claudeWeekly: { remaining: 0.90, resetTimeSec: farReset, observedAtSec: tFarActivate },
        }),
        observedAtSec: tFarActivate,
      });
      const farRec = staleAnchorStore.getAccountRecord('far@example.invalid')?.pools.claude;
      assert.equal(farRec?.cycles[0]?.points.length, 1);
      const farAttr = computeAccountWeeklyAttribution({
        accountId: 'acc-far',
        email: 'far@example.invalid',
        tier: 'ULTRA',
        snapshotStore: staleAnchorStore,
        events: [
          makeEvent({
            accountId: 'acc-far',
            accountEmail: 'far@example.invalid',
            model: 'claude-opus-5-5',
            timestampSec: t0 + 300,
            estimatedUsd: 2.0,
          }),
        ],
        nowSec: tFarActivate + 10,
      });
      assert.equal(farAttr.pools[0].observedLocalUsedPct, 0);
      assert.equal(farAttr.pools[0].unobservedMixedUsedPct, 10);

      // 4. liveBucket 新建周期内存分支同步使用 stored.lastFullObservedAt 且 purgeAccount 可彻底清理仅含锚点的账号
      const anchorOnlyStore = new WeeklyQuotaSnapshotStore(join(stateDir, 'anchor-only'));
      anchorOnlyStore.recordQuotaSnapshot({
        email: 'anchor-only@example.invalid',
        quota: makeUntouchedFull(t0),
        observedAtSec: t0,
      });
      const liveAttr = computeAccountWeeklyAttribution({
        accountId: 'acc-live-only',
        email: 'anchor-only@example.invalid',
        tier: 'ULTRA',
        snapshotStore: anchorOnlyStore,
        quota: makeWeeklyQuota({
          observedAtSec: t0 + 25,
          tier: 'ULTRA',
          source: 'live',
          claudeWeekly: { remaining: 0.98, resetTimeSec: t0 + 10 + WEEK_SEC, source: 'live', observedAtSec: t0 + 25 },
        }),
        events: [
          makeEvent({
            accountId: 'acc-live-only',
            accountEmail: 'anchor-only@example.invalid',
            model: 'claude-opus-5-5',
            timestampSec: t0 + 15,
            estimatedUsd: 0.45,
          }),
        ],
        nowSec: t0 + 30,
      });
      assert.equal(liveAttr.pools[0].observedLocalUsedPct, 2);
      assert.equal(liveAttr.pools[0].unobservedMixedUsedPct, 0);
      await anchorOnlyStore.flush();
      assert.equal(await anchorOnlyStore.purgeAccount('anchor-only@example.invalid'), true);
      assert.equal(anchorOnlyStore.getAccountRecord('anchor-only@example.invalid'), null);
    });
  });
});

test('短激活首窗归因(兼容既有首点数据)、countedIndices 防重复计费及防漏报/防洗白对照', async () => {
  await withNoNetworkFetch(async () => {
    const cycleStart = 1_795_800_000;
    const resetSec = cycleStart + WEEK_SEC;

    // 1. 兼容历史无 remaining=1 首点的短激活周期（cycleStart + 33s 首次扣减 2.6%），且验证 pts[1] 不重复计入首条激活请求
    const shortRes = computeAccountWeeklyAttribution({
      accountId: 'acc-short-act',
      email: 'short-act@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'short-act@example.invalid',
        tier: 'ULTRA',
        pools: {
          claude: {
            poolKey: 'claude',
            displayName: 'Claude/GPT',
            tier: 'ULTRA',
            cycles: [{
              cycleStartSec: cycleStart,
              resetTimeSec: resetSec,
              resetTimeIso: new Date(resetSec * 1000).toISOString(),
              tier: 'ULTRA',
              points: [
                { at: cycleStart + 33, lastSeenAt: cycleStart + 33, remaining: 0.974, source: 'live' },
                { at: cycleStart + 140, lastSeenAt: cycleStart + 140, remaining: 0.960, source: 'live' },
              ],
            }],
          },
        },
      },
      events: [
        makeEvent({
          accountId: 'acc-short-act',
          accountEmail: 'short-act@example.invalid',
          model: 'claude-sonnet-5-5',
          timestampSec: cycleStart - 7,
          ttftSeconds: 2.0,
          streamingDurationSeconds: 5.5,
          estimatedUsd: 0.50,
        }),
        makeEvent({
          accountId: 'acc-short-act',
          accountEmail: 'short-act@example.invalid',
          model: 'claude-opus-5-5',
          timestampSec: cycleStart + 80,
          estimatedUsd: 0.30,
        }),
      ],
      nowSec: cycleStart + 160,
    });
    const pShort = shortRes.pools[0];
    assert.equal(pShort.totalUsedPct, 4.0);
    assert.equal(pShort.observedLocalUsedPct, 4.0);
    assert.equal(pShort.unobservedMixedUsedPct, 0);
    assert.equal(pShort.confirmedOtherUsedPct, 0);
    assert.equal(pShort.localRequests, 2);
    assert.equal(pShort.localUsd, 0.8);
    assert.equal(pShort.calibrationSamples, 2);
    assertSumConserved(pShort);

    // 2. 防漏报对照：短激活首窗内 0 本地事件 -> 必须 100% 归确定他端
    const otherShortRes = computeAccountWeeklyAttribution({
      accountId: 'acc-short-other',
      email: 'short-other@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'short-other@example.invalid',
        tier: 'ULTRA',
        pools: {
          claude: {
            poolKey: 'claude',
            displayName: 'Claude/GPT',
            tier: 'ULTRA',
            cycles: [{
              cycleStartSec: cycleStart,
              resetTimeSec: resetSec,
              resetTimeIso: new Date(resetSec * 1000).toISOString(),
              tier: 'ULTRA',
              points: [{ at: cycleStart + 30, lastSeenAt: cycleStart + 30, remaining: 0.95, source: 'live' }],
            }],
          },
        },
      },
      events: [],
      nowSec: cycleStart + 60,
    });
    assert.equal(otherShortRes.pools[0].confirmedOtherUsedPct, 5);
    assert.equal(otherShortRes.pools[0].observedLocalUsedPct, 0);
    assert.equal(otherShortRes.hasConfirmedOther, true);

    // 3. 防洗白对照：已校准池 (usdPer1Pct = 0.5) 在短激活首窗暴跌 20%，但本地仅 $0.50 -> 突发裁剪精确拦截，溢出 19% 归混合
    const w1Start = cycleStart - WEEK_SEC;
    const w1Reset = cycleStart;
    const spikeShortRes = computeAccountWeeklyAttribution({
      accountId: 'acc-short-spike',
      email: 'short-spike@example.invalid',
      tier: 'PRO',
      storedAccount: {
        email: 'short-spike@example.invalid',
        tier: 'PRO',
        pools: {
          gemini: {
            poolKey: 'gemini',
            displayName: 'Gemini',
            tier: 'PRO',
            cycles: [
              {
                cycleStartSec: w1Start,
                resetTimeSec: w1Reset,
                resetTimeIso: new Date(w1Reset * 1000).toISOString(),
                tier: 'PRO',
                points: [
                  { at: w1Start + 100, lastSeenAt: w1Start + 100, remaining: 1.00, source: 'cloud' },
                  { at: w1Start + 300, lastSeenAt: w1Start + 300, remaining: 0.96, source: 'cloud' },
                  { at: w1Start + 500, lastSeenAt: w1Start + 500, remaining: 0.92, source: 'cloud' },
                  { at: w1Start + 700, lastSeenAt: w1Start + 700, remaining: 0.88, source: 'cloud' },
                ],
              },
              {
                cycleStartSec: cycleStart,
                resetTimeSec: resetSec,
                resetTimeIso: new Date(resetSec * 1000).toISOString(),
                tier: 'PRO',
                points: [
                  { at: cycleStart + 30, lastSeenAt: cycleStart + 30, remaining: 0.80, source: 'live' },
                ],
              },
            ],
          },
        },
      },
      events: [
        makeEvent({ accountId: 'acc-short-spike', accountEmail: 'short-spike@example.invalid', timestampSec: w1Start + 200, estimatedUsd: 2.0 }),
        makeEvent({ accountId: 'acc-short-spike', accountEmail: 'short-spike@example.invalid', timestampSec: w1Start + 400, estimatedUsd: 2.0 }),
        makeEvent({ accountId: 'acc-short-spike', accountEmail: 'short-spike@example.invalid', timestampSec: w1Start + 600, estimatedUsd: 2.0 }),
        makeEvent({ accountId: 'acc-short-spike', accountEmail: 'short-spike@example.invalid', timestampSec: cycleStart + 10, estimatedUsd: 0.5 }),
      ],
      nowSec: cycleStart + 60,
      includeHistory: true,
    });
    const pSpike = spikeShortRes.pools[0];
    assert.equal(pSpike.usdPer1Pct, 0.5);
    assert.equal(pSpike.totalUsedPct, 20);
    assert.equal(pSpike.observedLocalUsedPct, 1);
    assert.equal(pSpike.unobservedMixedUsedPct, 19);
    assert.equal(pSpike.confirmedOtherUsedPct, 0);
    assertSumConserved(pSpike);
  });
});

test('校准样本批结算归并(45s内连续count>0合并、绝不吞并count=0静音点)', async () => {
  await withNoNetworkFetch(async () => {
    const cycleStart = 1_795_900_000;
    const resetSec = cycleStart + WEEK_SEC;

    // 3 组相隔 >120s 的批结算簇：每簇内部先在 +0s 计入 $0.90 仅小扣 0.5% (单独算会畸变成 $1.80/1%)，
    // 35s 后批结算补扣 3.5% ($0.10) -> 归并后每簇真实费率为 $1.00 / 4.0% = $0.25/1%
    const points = [{ at: cycleStart + 50, lastSeenAt: cycleStart + 50, remaining: 1.0, source: 'live' }];
    const events = [];
    let rem = 1.0;
    for (let k = 0; k < 3; k += 1) {
      const base = cycleStart + 100 + k * 300;
      events.push(makeEvent({ accountId: 'acc-coal', accountEmail: 'coal@example.invalid', model: 'claude-opus-5-5', timestampSec: base - 10, estimatedUsd: 0.90 }));
      rem -= 0.005;
      points.push({ at: base, lastSeenAt: base, remaining: Number(rem.toFixed(4)), source: 'live' });

      events.push(makeEvent({ accountId: 'acc-coal', accountEmail: 'coal@example.invalid', model: 'claude-opus-5-5', timestampSec: base + 32, estimatedUsd: 0.10 }));
      rem -= 0.035;
      points.push({ at: base + 35, lastSeenAt: base + 35, remaining: Number(rem.toFixed(4)), source: 'live' });
    }
    // 紧邻第 3 簇 +25s (<= 45s 归并窗但 count=0) 发生阶梯补扣 2% -> 必须绝不并入校准样本（否则第 3 簇单价会被稀释为 $0.167/1%）
    rem -= 0.02;
    points.push({ at: cycleStart + 760, lastSeenAt: cycleStart + 760, remaining: Number(rem.toFixed(4)), source: 'live' });
    // 再过 >120s 静音期发生 0 本地事件掉额 2% -> 必须绝不并入样本，且准确判为确定他端消耗
    rem -= 0.02;
    points.push({ at: cycleStart + 950, lastSeenAt: cycleStart + 950, remaining: Number(rem.toFixed(4)), source: 'live' });

    const res = computeAccountWeeklyAttribution({
      accountId: 'acc-coal',
      email: 'coal@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'coal@example.invalid',
        tier: 'ULTRA',
        pools: {
          claude: {
            poolKey: 'claude',
            displayName: 'Claude/GPT',
            tier: 'ULTRA',
            cycles: [{
              cycleStartSec: cycleStart,
              resetTimeSec: resetSec,
              resetTimeIso: new Date(resetSec * 1000).toISOString(),
              tier: 'ULTRA',
              points,
            }],
          },
        },
      },
      events,
      nowSec: cycleStart + 1000,
    });
    const pool = res.pools[0];
    assert.equal(pool.calibrationSamples, 3);
    assert.equal(pool.usdPer1Pct, 0.25);
    assert.equal(pool.observedLocalUsedPct, 14);
    assert.equal(pool.confirmedOtherUsedPct, 2);
    assert.equal(pool.unobservedMixedUsedPct, 0);
    assertSumConserved(pool);
  });
});

test('dist/main.js 独立周快照心跳：无 UI 轮询且禁用自动云端刷新时仍定时落盘周快照并干净停机', { timeout: 20_000 }, async t => {
  const runHeartbeatScenario = async ({ disableHeartbeat }) => {
    return await withTempDir(t, async dir => {
      const mockGeminiDir = join(dir, 'gemini');
      const mockHomeDir = join(dir, 'home');
      const mockAppSupportDir = join(dir, 'app-support');
      await mkdir(join(dir, '词典'), { recursive: true });
      await mkdir(join(mockGeminiDir, 'antigravity', 'conversations'), { recursive: true });
      await mkdir(mockHomeDir, { recursive: true });
      await mkdir(mockAppSupportDir, { recursive: true });

      const nowSec = Math.floor(Date.now() / 1000);
      const resetSec = nowSec + 5 * 86400;
      const logPath = join(dir, 'hb-calls.log');
      const preloadPath = join(dir, 'preload.mjs');
      const accountsJsHref = pathToFileURL(fileURLToPath(new URL('../dist/accounts.js', import.meta.url))).href;

      await writeFile(
        preloadPath,
        `import { appendFileSync } from 'node:fs';
import { AccountsManager } from ${JSON.stringify(accountsJsHref)};
let callCount = 0;
const baseSec = ${nowSec};
const resetIso = ${JSON.stringify(new Date(resetSec * 1000).toISOString())};
AccountsManager.prototype.probeLiveLanguageServer = async function() {
  callCount += 1;
  appendFileSync(${JSON.stringify(logPath)}, 'probe:' + callCount + '\\n');
  const rem = Math.max(0.5, 1.0 - (callCount - 1) * 0.02);
  const obsSec = baseSec + callCount;
  return {
    email: 'hb@example.invalid',
    name: 'Heartbeat',
    tier: 'ULTRA',
    accountType: 'consumer',
    quota: {
      models: [{ name: 'claude-opus-5-5', model_id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', family: 'claude', percentage: Math.round(rem * 100), percentage_known: true, reset_time: resetIso, quota_source: 'live' }],
      quota_groups: [{
        group_id: 'claude-group',
        display_name: 'Claude/GPT',
        family: 'claude',
        observed_at: obsSec,
        source: 'live',
        buckets: [{
          bucket_id: 'claude-weekly',
          window: 'weekly',
          remaining_fraction: rem,
          remaining_fraction_known: true,
          reset_time: resetIso,
          observed_at: obsSec,
          stale: false,
          source: 'live',
        }],
      }],
      last_updated: obsSec,
      is_forbidden: false,
      subscription_tier: 'ULTRA',
      source: 'live',
    },
  };
};`
      );

      const child = spawn(
        process.execPath,
        [
          '--import', pathToFileURL(preloadPath).href,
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
            GRAVITYBOX_DISABLE_AUTO_PRICING_NETWORK: '1',
            GRAVITYBOX_DISABLE_AUTO_QUOTA_REFRESH: '1',
            GRAVITYBOX_WEEKLY_HEARTBEAT_INTERVAL_MS: '120',
            ...(disableHeartbeat ? { GRAVITYBOX_DISABLE_WEEKLY_HEARTBEAT: '1' } : {}),
          },
        }
      );
      let stderr = '';
      child.stderr.on('data', chunk => { stderr += chunk; });
      t.after(() => stopBackendChild(child));

      const deadline = Date.now() + 12_000;
      while (Date.now() < deadline) {
        try {
          const st = await sendBackendRpc(dir, { command: 'ping' }, { timeoutMs: 2000 });
          if (st?.ok) break;
        } catch {}
        await new Promise(r => setTimeout(r, 40));
      }

      // 等待冷启动异步探测收敛后记录基线，再静默等待 600ms（全程不发起任何 status/dashboard_summary 请求）
      await new Promise(r => setTimeout(r, 250));
      const baselineCalls = existsSync(logPath)
        ? (await readFile(logPath, 'utf8')).trim().split('\n').filter(Boolean).length
        : 0;
      await new Promise(r => setTimeout(r, 600));

      await sendBackendRpc(dir, { command: 'stop' });
      await stopBackendChild(child);
      assert.equal(stderr, '');

      const lines = existsSync(logPath)
        ? (await readFile(logPath, 'utf8')).trim().split('\n').filter(Boolean)
        : [];
      const snapPath = join(dir, 'weekly-quota-snapshots.json');
      const snapData = existsSync(snapPath) ? JSON.parse(await readFile(snapPath, 'utf8')) : null;
      return { totalCalls: lines.length, heartbeatCalls: lines.length - baselineCalls, snapData };
    });
  };

  const enabled = await runHeartbeatScenario({ disableHeartbeat: false });
  assert.ok(enabled.heartbeatCalls >= 3, `独立心跳应在静默期触发 >=3 次，实际=${enabled.heartbeatCalls}`);
  const claudePts = enabled.snapData?.accounts?.['hb@example.invalid']?.pools?.claude?.cycles?.[0]?.points ?? [];
  assert.ok(claudePts.length >= 4, `心跳应独立追加至少 4 个快照点，实际=${claudePts.length}`);

  const disabled = await runHeartbeatScenario({ disableHeartbeat: true });
  assert.equal(disabled.heartbeatCalls, 0, `禁用心跳时静默期增量探测必须为 0，实际=${disabled.heartbeatCalls}`);
});

test('跨模型微跌落不误触 SPIKE_CLIP，大额突发仍精准拦截', async () => {
  await withNoNetworkFetch(async () => {
    const w1Start = 1_796_100_000;
    const w1Reset = w1Start + WEEK_SEC;
    const w2Start = w1Reset;
    const w2Reset = w2Start + WEEK_SEC;

    const w1Points = [
      { at: w1Start + 100, lastSeenAt: w1Start + 100, remaining: 1.00, source: 'live' },
      { at: w1Start + 300, lastSeenAt: w1Start + 300, remaining: 0.90, source: 'live' },
      { at: w1Start + 500, lastSeenAt: w1Start + 500, remaining: 0.80, source: 'live' },
      { at: w1Start + 700, lastSeenAt: w1Start + 700, remaining: 0.70, source: 'live' },
    ];
    const w1Events = [
      makeEvent({ accountId: 'acc-micro', accountEmail: 'micro@example.invalid', model: 'gemini-4-neon', timestampSec: w1Start + 200, estimatedUsd: 70.0 }),
      makeEvent({ accountId: 'acc-micro', accountEmail: 'micro@example.invalid', model: 'gemini-4-neon', timestampSec: w1Start + 400, estimatedUsd: 70.0 }),
      makeEvent({ accountId: 'acc-micro', accountEmail: 'micro@example.invalid', model: 'gemini-4-neon', timestampSec: w1Start + 600, estimatedUsd: 70.0 }),
    ];

    // 子用例 A：仅轻量模型产生三次 0.06% / 0.12% / 0.08% 微跌落 -> 必须完整归入本端，0 误裁
    const resMicroOnly = computeAccountWeeklyAttribution({
      accountId: 'acc-micro',
      email: 'micro@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'micro@example.invalid',
        tier: 'ULTRA',
        pools: {
          gemini: {
            poolKey: 'gemini',
            displayName: 'Gemini',
            tier: 'ULTRA',
            cycles: [
              { cycleStartSec: w1Start, resetTimeSec: w1Reset, resetTimeIso: new Date(w1Reset * 1000).toISOString(), tier: 'ULTRA', points: w1Points },
              {
                cycleStartSec: w2Start,
                resetTimeSec: w2Reset,
                resetTimeIso: new Date(w2Reset * 1000).toISOString(),
                tier: 'ULTRA',
                points: [
                  { at: w2Start + 50, lastSeenAt: w2Start + 50, remaining: 1.0, source: 'live' },
                  { at: w2Start + 200, lastSeenAt: w2Start + 200, remaining: 0.9994, source: 'live' },
                  { at: w2Start + 400, lastSeenAt: w2Start + 400, remaining: 0.9982, source: 'live' },
                  { at: w2Start + 600, lastSeenAt: w2Start + 600, remaining: 0.9974, source: 'live' },
                ],
              },
            ],
          },
        },
      },
      events: [
        ...w1Events,
        makeEvent({ accountId: 'acc-micro', accountEmail: 'micro@example.invalid', model: 'gemini-4-hydrogen', timestampSec: w2Start + 150, estimatedUsd: 0.20 }),
        makeEvent({ accountId: 'acc-micro', accountEmail: 'micro@example.invalid', model: 'gemini-4-hydrogen', timestampSec: w2Start + 350, estimatedUsd: 0.32 }),
        makeEvent({ accountId: 'acc-micro', accountEmail: 'micro@example.invalid', model: 'gemini-4-hydrogen', timestampSec: w2Start + 550, estimatedUsd: 0.21 }),
      ],
      nowSec: w2Start + 650,
      includeHistory: true,
    });
    const pMicro = resMicroOnly.pools[0];
    assert.equal(pMicro.usdPer1Pct, 7);
    assert.equal(pMicro.totalUsedPct, 0.3);
    assert.equal(pMicro.observedLocalUsedPct, 0.3);
    assert.equal(pMicro.unobservedMixedUsedPct, 0);
    assertSumConserved(pMicro);

    // 子用例 B：同池随后发生大额 10% 突发跌落（仅 $0.70 ≈ 0.1% 本地消耗）-> 仍精准裁剪，溢出 9.9% 归混合
    const resWithSpike = computeAccountWeeklyAttribution({
      accountId: 'acc-micro',
      email: 'micro@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'micro@example.invalid',
        tier: 'ULTRA',
        pools: {
          gemini: {
            poolKey: 'gemini',
            displayName: 'Gemini',
            tier: 'ULTRA',
            cycles: [
              { cycleStartSec: w1Start, resetTimeSec: w1Reset, resetTimeIso: new Date(w1Reset * 1000).toISOString(), tier: 'ULTRA', points: w1Points },
              {
                cycleStartSec: w2Start,
                resetTimeSec: w2Reset,
                resetTimeIso: new Date(w2Reset * 1000).toISOString(),
                tier: 'ULTRA',
                points: [
                  { at: w2Start + 50, lastSeenAt: w2Start + 50, remaining: 1.0, source: 'live' },
                  { at: w2Start + 200, lastSeenAt: w2Start + 200, remaining: 0.9994, source: 'live' },
                  { at: w2Start + 400, lastSeenAt: w2Start + 400, remaining: 0.9982, source: 'live' },
                  { at: w2Start + 900, lastSeenAt: w2Start + 900, remaining: 0.8982, source: 'live' },
                ],
              },
            ],
          },
        },
      },
      events: [
        ...w1Events,
        makeEvent({ accountId: 'acc-micro', accountEmail: 'micro@example.invalid', model: 'gemini-4-hydrogen', timestampSec: w2Start + 150, estimatedUsd: 0.20 }),
        makeEvent({ accountId: 'acc-micro', accountEmail: 'micro@example.invalid', model: 'gemini-4-hydrogen', timestampSec: w2Start + 350, estimatedUsd: 0.32 }),
        makeEvent({ accountId: 'acc-micro', accountEmail: 'micro@example.invalid', model: 'gemini-4-hydrogen', timestampSec: w2Start + 850, estimatedUsd: 0.70 }),
      ],
      nowSec: w2Start + 950,
      includeHistory: true,
    });
    const pSpike = resWithSpike.pools[0];
    assert.equal(pSpike.totalUsedPct, 10.2);
    assert.equal(pSpike.observedLocalUsedPct, 0.3);
    assert.equal(pSpike.unobservedMixedUsedPct, 9.9);
    assert.equal(pSpike.confirmedOtherUsedPct, 0);
    assertSumConserved(pSpike);
  });
});

test('延迟结算前缘、平坦平台期未消费事件与极小尾部补扣保护', async () => {
  await withNoNetworkFetch(async () => {
    const cycleStart = 1_796_200_000;
    const resetSec = cycleStart + WEEK_SEC;

    // A: 0.02% 极小尾部补扣晚于本地调用 145s (<= 360s) -> 归本端不误判他端
    const tailRes = computeAccountWeeklyAttribution({
      accountId: 'acc-delay',
      email: 'delay@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'delay@example.invalid',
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
                { at: cycleStart + 50, lastSeenAt: cycleStart + 50, remaining: 1.0, source: 'live' },
                { at: cycleStart + 115, lastSeenAt: cycleStart + 240, remaining: 0.9982, source: 'live' },
                { at: cycleStart + 255, lastSeenAt: cycleStart + 255, remaining: 0.9980, source: 'live' }, // 0.02% 尾部晚于 +110 达 145s
              ],
            }],
          },
        },
      },
      events: [
        makeEvent({ accountId: 'acc-delay', accountEmail: 'delay@example.invalid', timestampSec: cycleStart + 100, ttftSeconds: 2, streamingDurationSeconds: 8, estimatedUsd: 0.5 }),
      ],
      nowSec: cycleStart + 300,
    });
    assert.equal(tailRes.pools[0].observedLocalUsedPct, 0.2);
    assert.equal(tailRes.pools[0].confirmedOtherUsedPct, 0);

    // B: 29 分钟平坦平台期内存在未消费本地请求，末端延迟扣减 0.074% -> 归本端而非确定他端
    const plateauRes = computeAccountWeeklyAttribution({
      accountId: 'acc-plateau',
      email: 'plateau@example.invalid',
      tier: 'PRO',
      storedAccount: {
        email: 'plateau@example.invalid',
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
                { at: cycleStart + 100, lastSeenAt: cycleStart + 1840, remaining: 1.000, source: 'live' },
                { at: cycleStart + 1850, lastSeenAt: cycleStart + 1850, remaining: 0.99926, source: 'live' },
              ],
            }],
          },
        },
      },
      events: [
        makeEvent({ accountId: 'acc-plateau', accountEmail: 'plateau@example.invalid', timestampSec: cycleStart + 500, estimatedUsd: 0.10 }),
      ],
      nowSec: cycleStart + 1900,
    });
    assert.equal(plateauRes.pools[0].observedLocalUsedPct, 0.1);
    assert.equal(plateauRes.pools[0].confirmedOtherUsedPct, 0);

    // C: 刚结束本地调用 54s 后切号，28 分钟后云端刷新看到 0.191% 扣额 -> 绝不误报确定他端
    const switchRes = computeAccountWeeklyAttribution({
      accountId: 'acc-switch-lag',
      email: 'switch-lag@example.invalid',
      tier: 'PRO',
      storedAccount: {
        email: 'switch-lag@example.invalid',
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
                { at: cycleStart + 100, lastSeenAt: cycleStart + 220, remaining: 1.0, source: 'live' },
                { at: cycleStart + 1900, lastSeenAt: cycleStart + 1900, remaining: 0.99809, source: 'cloud' },
              ],
            }],
          },
        },
      },
      events: [
        makeEvent({ accountId: 'acc-switch-lag', accountEmail: 'switch-lag@example.invalid', timestampSec: cycleStart + 150, ttftSeconds: 2, streamingDurationSeconds: 14, estimatedUsd: 0.25 }),
      ],
      nowSec: cycleStart + 1950,
    });
    assert.equal(switchRes.pools[0].confirmedOtherUsedPct, 0);
    assert.equal(switchRes.hasConfirmedOther, false);
  });
});

test('长断档与冷启动首点前强账本实证受控归因及防洗白对照', async () => {
  await withNoNetworkFetch(async () => {
    const w1Start = 1_796_300_000;
    const w1Reset = w1Start + WEEK_SEC;
    const w2Start = w1Reset;
    const w2Reset = w2Start + WEEK_SEC;

    const calPoints = [
      { at: w1Start + 100, lastSeenAt: w1Start + 100, remaining: 1.00, source: 'live' },
      { at: w1Start + 300, lastSeenAt: w1Start + 300, remaining: 0.96, source: 'live' },
      { at: w1Start + 500, lastSeenAt: w1Start + 500, remaining: 0.92, source: 'live' },
      { at: w1Start + 700, lastSeenAt: w1Start + 700, remaining: 0.88, source: 'live' },
    ];
    // usdPer1Pct = $0.25/1% ($1.00 per 4%)
    const calEvents = [
      makeEvent({ accountId: 'acc-gap-ver', accountEmail: 'gap-ver@example.invalid', model: 'claude-opus-5-5', timestampSec: w1Start + 200, estimatedUsd: 1.0 }),
      makeEvent({ accountId: 'acc-gap-ver', accountEmail: 'gap-ver@example.invalid', model: 'claude-opus-5-5', timestampSec: w1Start + 400, estimatedUsd: 1.0 }),
      makeEvent({ accountId: 'acc-gap-ver', accountEmail: 'gap-ver@example.invalid', model: 'claude-opus-5-5', timestampSec: w1Start + 600, estimatedUsd: 1.0 }),
    ];

    // A: 已校准 28 分钟长断档，本地连续调用 $4.25 (~17.0%，1.15x容差上限19.55% >= 17.8%) -> 全额归本端
    const resFullGap = computeAccountWeeklyAttribution({
      accountId: 'acc-gap-ver',
      email: 'gap-ver@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'gap-ver@example.invalid',
        tier: 'ULTRA',
        pools: {
          claude: {
            poolKey: 'claude',
            displayName: 'Claude/GPT',
            tier: 'ULTRA',
            cycles: [
              { cycleStartSec: w1Start, resetTimeSec: w1Reset, resetTimeIso: new Date(w1Reset * 1000).toISOString(), tier: 'ULTRA', points: calPoints },
              {
                cycleStartSec: w2Start,
                resetTimeSec: w2Reset,
                resetTimeIso: new Date(w2Reset * 1000).toISOString(),
                tier: 'ULTRA',
                points: [
                  { at: w2Start + 100, lastSeenAt: w2Start + 100, remaining: 1.0, source: 'live' },
                  { at: w2Start + 1780, lastSeenAt: w2Start + 1780, remaining: 0.822, source: 'live' },
                ],
              },
            ],
          },
        },
      },
      events: [
        ...calEvents,
        makeEvent({ accountId: 'acc-gap-ver', accountEmail: 'gap-ver@example.invalid', model: 'claude-opus-5-5', timestampSec: w2Start + 300, estimatedUsd: 1.50 }),
        makeEvent({ accountId: 'acc-gap-ver', accountEmail: 'gap-ver@example.invalid', model: 'claude-opus-5-5', timestampSec: w2Start + 900, estimatedUsd: 1.50 }),
        makeEvent({ accountId: 'acc-gap-ver', accountEmail: 'gap-ver@example.invalid', model: 'claude-opus-5-5', timestampSec: w2Start + 1500, estimatedUsd: 1.25 }),
      ],
      nowSec: w2Start + 1850,
      includeHistory: true,
    });
    assert.equal(resFullGap.pools[0].usdPer1Pct, 0.25);
    assert.equal(resFullGap.pools[0].observedLocalUsedPct, 17.8);
    assert.equal(resFullGap.pools[0].unobservedMixedUsedPct, 0);
    assert.equal(resFullGap.pools[0].confirmedOtherUsedPct, 0);
    assertSumConserved(resFullGap.pools[0]);

    // B: 防洗白对照 — 40 分钟长断档跌落 20%，本机仅 $1.00 (= 4% at $0.25/1%) -> 仅认领下界 4%，其余 16% 留混合
    const resAntiWash = computeAccountWeeklyAttribution({
      accountId: 'acc-gap-ver',
      email: 'gap-ver@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'gap-ver@example.invalid',
        tier: 'ULTRA',
        pools: {
          claude: {
            poolKey: 'claude',
            displayName: 'Claude/GPT',
            tier: 'ULTRA',
            cycles: [
              { cycleStartSec: w1Start, resetTimeSec: w1Reset, resetTimeIso: new Date(w1Reset * 1000).toISOString(), tier: 'ULTRA', points: calPoints },
              {
                cycleStartSec: w2Start,
                resetTimeSec: w2Reset,
                resetTimeIso: new Date(w2Reset * 1000).toISOString(),
                tier: 'ULTRA',
                points: [
                  { at: w2Start + 100, lastSeenAt: w2Start + 100, remaining: 1.0, source: 'live' },
                  { at: w2Start + 2500, lastSeenAt: w2Start + 2500, remaining: 0.80, source: 'live' },
                ],
              },
            ],
          },
        },
      },
      events: [
        ...calEvents,
        makeEvent({ accountId: 'acc-gap-ver', accountEmail: 'gap-ver@example.invalid', model: 'claude-opus-5-5', timestampSec: w2Start + 800, estimatedUsd: 1.0 }),
      ],
      nowSec: w2Start + 2550,
      includeHistory: true,
    });
    assert.equal(resAntiWash.pools[0].observedLocalUsedPct, 4);
    assert.equal(resAntiWash.pools[0].unobservedMixedUsedPct, 16);
    assert.equal(resAntiWash.pools[0].confirmedOtherUsedPct, 0);
    assertSumConserved(resAntiWash.pools[0]);

    // C: 已校准冷启动首点前（+36m 首点），本地账本金额覆盖全部 5% 跌落 -> 归本端
    const resColdCal = computeAccountWeeklyAttribution({
      accountId: 'acc-gap-ver',
      email: 'gap-ver@example.invalid',
      tier: 'ULTRA',
      storedAccount: {
        email: 'gap-ver@example.invalid',
        tier: 'ULTRA',
        pools: {
          claude: {
            poolKey: 'claude',
            displayName: 'Claude/GPT',
            tier: 'ULTRA',
            cycles: [
              { cycleStartSec: w1Start, resetTimeSec: w1Reset, resetTimeIso: new Date(w1Reset * 1000).toISOString(), tier: 'ULTRA', points: calPoints },
              {
                cycleStartSec: w2Start,
                resetTimeSec: w2Reset,
                resetTimeIso: new Date(w2Reset * 1000).toISOString(),
                tier: 'ULTRA',
                points: [
                  { at: w2Start + 2160, lastSeenAt: w2Start + 2160, remaining: 0.95, source: 'live' },
                ],
              },
            ],
          },
        },
      },
      events: [
        ...calEvents,
        makeEvent({ accountId: 'acc-gap-ver', accountEmail: 'gap-ver@example.invalid', model: 'claude-opus-5-5', timestampSec: w2Start + 400, estimatedUsd: 0.45 }),
        makeEvent({ accountId: 'acc-gap-ver', accountEmail: 'gap-ver@example.invalid', model: 'claude-opus-5-5', timestampSec: w2Start + 1000, estimatedUsd: 0.45 }),
        makeEvent({ accountId: 'acc-gap-ver', accountEmail: 'gap-ver@example.invalid', model: 'claude-opus-5-5', timestampSec: w2Start + 1600, estimatedUsd: 0.40 }),
      ],
      nowSec: w2Start + 2200,
      includeHistory: true,
    });
    assert.equal(resColdCal.pools[0].observedLocalUsedPct, 5);
    assert.equal(resColdCal.pools[0].unobservedMixedUsedPct, 0);
    assert.equal(resColdCal.pools[0].confirmedOtherUsedPct, 0);
    assertSumConserved(resColdCal.pools[0]);
  });
});
