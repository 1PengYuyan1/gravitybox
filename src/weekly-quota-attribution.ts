import { join } from 'node:path';
import {
  buildAccountQuotaOverview,
  type ProjectedQuotaGroup,
  type QuotaData,
  type QuotaOverview,
} from './account-quota.js';
import { atomicJson, readOptionalJson } from './files.js';
import { bt } from './i18n.js';
import { normalizeSubscriptionTier } from './ipc-projections.js';
import {
  classifyFamily,
  extractGroupMemberLabels,
  extractStandaloneGeminiCodename,
  findGroupForModelByDescription,
  isOrchestratorMetaModel,
  normalizeBaseModelKey,
  normalizeGroupMemberKey,
  normalizeResetTime,
  normalizeStoredGroups,
  type NormalizedGroup,
} from './quota.js';
import { isUnknownModelName, resolveDatabaseModelFullName } from './usage-types.js';

export type WeeklyAttributionConfidence = 'high' | 'medium' | 'low' | 'calibrating' | 'none';

export interface WeeklyOtherClientHintPool {
  poolKey: string;
  displayName: string;
  confirmedOtherUsedPct: number;
  totalUsedPct: number;
}

export interface WeeklyOtherClientHint {
  hasConfirmedOther: boolean;
  confirmedOtherPct: number;
  pools: WeeklyOtherClientHintPool[];
  updatedAtSec: number;
}

export interface WeeklyCycleHistoryEntry {
  cycleStartSec: number;
  resetTimeSec: number;
  totalUsedPct: number;
  observedLocalUsedPct: number;
  confirmedOtherUsedPct: number;
  unobservedMixedUsedPct: number;
  localTokens: number;
  localRequests: number;
  localUsd: number;
  sshTokens: number;
  sshRequests: number;
  confidence: WeeklyAttributionConfidence;
  snapshotCount: number;
}

export interface WeeklyPoolAttribution {
  poolKey: string;
  displayName: string;
  cycleStartSec: number;
  resetTimeSec: number;
  resetTimeIso: string;
  remainingPct: number;
  totalUsedPct: number;
  observedLocalUsedPct: number;
  confirmedOtherUsedPct: number;
  unobservedMixedUsedPct: number;
  localTokens: number;
  localRequests: number;
  localUsd: number;
  unpricedRequests: number;
  sshTokens: number;
  sshRequests: number;
  confidence: WeeklyAttributionConfidence;
  calibrationSamples: number;
  usdPer1Pct: number | null;
  snapshotCount: number;
  firstSnapshotAt: number | null;
  recentCycles: WeeklyCycleHistoryEntry[];
}

export interface AccountWeeklyAttribution {
  accountId: string | null;
  email: string;
  name?: string | null;
  tier?: string;
  isActive?: boolean;
  generatedAtSec: number;
  hasConfirmedOther: boolean;
  confirmedOtherPct: number;
  pools: WeeklyPoolAttribution[];
}

export interface WeeklySnapshotPoint {
  at: number;
  lastSeenAt: number;
  remaining: number;
  source: string;
}

export interface WeeklySnapshotCycle {
  cycleStartSec: number;
  resetTimeSec: number;
  resetTimeIso: string;
  tier?: string;
  points: WeeklySnapshotPoint[];
}

export interface WeeklyPoolSnapshotRecord {
  poolKey: string;
  displayName: string;
  tier?: string;
  lastFullObservedAt?: number;
  lastFullSource?: string;
  cycles: WeeklySnapshotCycle[];
}

export interface WeeklyAccountSnapshotRecord {
  email: string;
  tier?: string;
  pools: Record<string, WeeklyPoolSnapshotRecord>;
}

interface PersistedWeeklySnapshotFile {
  version: 1;
  accounts: Record<string, WeeklyAccountSnapshotRecord>;
}

export interface WeeklyAttributionEvent {
  event_key?: string;
  timestamp_seconds: number;
  ttft_seconds?: number | null;
  streaming_duration_seconds?: number | null;
  model: string;
  model_display_name?: string | null;
  account_id?: string | null;
  account_email?: string | null;
  environment_kind?: 'local' | 'ssh' | string | null;
  total_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  cached_tokens?: number;
  estimated_usd?: number | null;
  priced?: boolean;
  db_file?: string;
}

const WEEK_SEC = 7 * 86400;
const MAX_CYCLES_PER_POOL = 8;
const MAX_POINTS_PER_CYCLE = 1200;
const MAX_RECENT_CYCLES = 4;
const SAME_CYCLE_RESET_TOLERANCE_SEC = 3600;
const POINT_CHANGE_EPSILON = 0.0001;
const POINT_CHANGE_FLOAT_TOLERANCE = 1e-12;
const SAVE_DEBOUNCE_MS = 5_000;
const IDLE_SAVE_THROTTLE_MS = 300_000;
const MIN_DROP_THRESHOLD = 0.00005;
const SERVER_SETTLEMENT_LAG_SEC = 360;
const STAGGERED_SPLIT_LAG_SEC = 120;
const STAGGERED_CALIBRATION_COALESCE_SEC = 45;
const MAX_EVENT_ACTIVE_DURATION_SEC = 1800;
const FORWARD_SKEW_BUFFER_SEC = 30;
const SHORT_GAP_SEC = 15 * 60;
const MIN_CALIBRATION_USD = 0.01;
const MIN_CALIBRATION_DROP = 0.002;
const MIN_CLEAN_SAMPLES_FOR_SPIKE_CLIP = 3;
const SPIKE_CLIP_MULTIPLIER = 1.8;
const SPIKE_CLIP_MIN_BURST_DROP_PCT = 1.0;
const SPIKE_CLIP_MIN_EXCESS_PCT = 0.5;
const MICRO_DELAYED_SETTLEMENT_MAX_DROP_PCT = 0.25;
const MAX_PLATEAU_DELAY_SEC = 3600;
const LONG_GAP_FULL_MATCH_TOLERANCE = 1.15;
const MEANINGFUL_HINT_DROP = 0.01;
const CONFIRMED_OTHER_HINT_THRESHOLD_PCT = 1.0;
const MAX_QUERY_LOOKBACK_SEC = 60 * 86400;

function eventActiveEndSec(ev: WeeklyAttributionEvent): number {
  const start = ev.timestamp_seconds;
  const ttft = typeof ev.ttft_seconds === 'number' && Number.isFinite(ev.ttft_seconds) && ev.ttft_seconds > 0
    ? ev.ttft_seconds
    : 0;
  const stream = typeof ev.streaming_duration_seconds === 'number' && Number.isFinite(ev.streaming_duration_seconds) && ev.streaming_duration_seconds > 0
    ? ev.streaming_duration_seconds
    : 0;
  return start + Math.min(MAX_EVENT_ACTIVE_DURATION_SEC, ttft + stream);
}

function hasMeaningfulRemainingChange(nextRemaining: number, prevRemaining: number): boolean {
  return Math.abs(nextRemaining - prevRemaining) + POINT_CHANGE_FLOAT_TOLERANCE >= POINT_CHANGE_EPSILON;
}

function round1(value: number): number {
  const r = Math.round(value * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

function round4(value: number): number {
  const r = Math.round(value * 10_000) / 10_000;
  return Object.is(r, -0) ? 0 : r;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function eventTotalTokens(ev: WeeklyAttributionEvent): number {
  if (typeof ev.total_tokens === 'number' && Number.isFinite(ev.total_tokens) && ev.total_tokens >= 0) {
    return ev.total_tokens;
  }
  const input = typeof ev.input_tokens === 'number' && Number.isFinite(ev.input_tokens) ? ev.input_tokens : 0;
  const output = typeof ev.output_tokens === 'number' && Number.isFinite(ev.output_tokens) ? ev.output_tokens : 0;
  const cached = typeof ev.cached_tokens === 'number' && Number.isFinite(ev.cached_tokens) ? ev.cached_tokens : 0;
  return Math.max(0, input + output + cached);
}

function canonicalTierForMatching(rawTier: unknown): string {
  if (typeof rawTier !== 'string') return '';
  const trimmed = rawTier.trim();
  if (!trimmed) return '';
  const normalized = normalizeSubscriptionTier(trimmed);
  const pendingLabel = bt('quota.tier.pending');
  if (!normalized || normalized === pendingLabel || normalized === '待确认' || normalized === 'Pending') {
    return '';
  }
  return normalized;
}

function tiersCompatible(cycleTier: unknown, currentTier: unknown): boolean {
  const a = canonicalTierForMatching(cycleTier);
  const b = canonicalTierForMatching(currentTier);
  if (!a || !b) return true;
  return a === b;
}

function sanitizePoint(raw: unknown): WeeklySnapshotPoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const at = typeof obj.at === 'number' && Number.isFinite(obj.at) && obj.at > 0 ? Math.floor(obj.at) : null;
  const rawLastSeen = typeof obj.lastSeenAt === 'number' && Number.isFinite(obj.lastSeenAt) && obj.lastSeenAt > 0
    ? Math.floor(obj.lastSeenAt)
    : at;
  const remaining = typeof obj.remaining === 'number' && Number.isFinite(obj.remaining)
    && obj.remaining >= 0 && obj.remaining <= 1
    ? obj.remaining
    : null;
  if (at === null || rawLastSeen === null || remaining === null) return null;
  const source = typeof obj.source === 'string' && obj.source.trim() ? obj.source.trim() : 'cloud';
  return { at, lastSeenAt: Math.max(at, rawLastSeen), remaining, source };
}

function capCyclePoints(points: WeeklySnapshotPoint[]): WeeklySnapshotPoint[] {
  if (points.length <= MAX_POINTS_PER_CYCLE) return points;
  const result = points.map(p => ({ ...p }));
  while (result.length > MAX_POINTS_PER_CYCLE) {
    let bestIdx = -1;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let i = 1; i < result.length - 1; i += 1) {
      const prev = result[i - 1]!;
      const curr = result[i]!;
      const next = result[i + 1]!;
      const mergedGap = Math.max(0, next.at - prev.lastSeenAt);
      if (mergedGap > SHORT_GAP_SEC) continue;
      const dropSpan = Math.abs(prev.remaining - curr.remaining) + Math.abs(curr.remaining - next.remaining);
      if (dropSpan < bestCost) {
        bestCost = dropSpan;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      const prev = result[bestIdx - 1]!;
      const curr = result[bestIdx]!;
      if (Math.abs(prev.remaining - curr.remaining) < POINT_CHANGE_EPSILON) {
        prev.lastSeenAt = Math.max(prev.lastSeenAt, curr.lastSeenAt);
      }
      result.splice(bestIdx, 1);
    } else {
      let fallbackIdx = 1;
      let minSpan = Number.POSITIVE_INFINITY;
      for (let i = 1; i < result.length - 1; i += 1) {
        const span = result[i + 1]!.at - result[i - 1]!.lastSeenAt;
        if (span < minSpan) {
          minSpan = span;
          fallbackIdx = i;
        }
      }
      result.splice(fallbackIdx, 1);
    }
  }
  return result;
}

function mergeSnapshotPoints(a: WeeklySnapshotPoint[], b: WeeklySnapshotPoint[]): WeeklySnapshotPoint[] {
  const byAt = new Map<number, WeeklySnapshotPoint>();
  for (const pt of [...a, ...b]) {
    const existing = byAt.get(pt.at);
    if (!existing) {
      byAt.set(pt.at, { ...pt });
      continue;
    }
    existing.lastSeenAt = Math.max(existing.lastSeenAt, pt.lastSeenAt);
    existing.remaining = Math.min(existing.remaining, pt.remaining);
    if (pt.source) existing.source = pt.source;
  }
  return capCyclePoints([...byAt.values()].sort((l, r) => l.at - r.at));
}

function sanitizeCycle(raw: unknown): WeeklySnapshotCycle | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const resetTimeSec = typeof obj.resetTimeSec === 'number' && Number.isFinite(obj.resetTimeSec) && obj.resetTimeSec > 0
    ? Math.floor(obj.resetTimeSec)
    : null;
  if (resetTimeSec === null) return null;
  const cycleStartSec = typeof obj.cycleStartSec === 'number' && Number.isFinite(obj.cycleStartSec) && obj.cycleStartSec > 0
    ? Math.floor(obj.cycleStartSec)
    : resetTimeSec - WEEK_SEC;
  const resetTimeIso = normalizeResetTime(obj.resetTimeIso) ?? new Date(resetTimeSec * 1000).toISOString();
  const points = (Array.isArray(obj.points) ? obj.points : [])
    .map(sanitizePoint)
    .filter((p): p is WeeklySnapshotPoint => p !== null)
    .sort((a, b) => a.at - b.at);
  if (points.length === 0) return null;
  const tier = canonicalTierForMatching(obj.tier);
  return {
    cycleStartSec,
    resetTimeSec,
    resetTimeIso,
    ...(tier ? { tier } : {}),
    points: capCyclePoints(points),
  };
}

function sanitizeSnapshotData(raw: unknown): PersistedWeeklySnapshotFile {
  const empty: PersistedWeeklySnapshotFile = { version: 1, accounts: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  const root = raw as Record<string, unknown>;
  if (root.version !== 1 || !root.accounts || typeof root.accounts !== 'object' || Array.isArray(root.accounts)) {
    return empty;
  }
  const accounts: Record<string, WeeklyAccountSnapshotRecord> = {};
  for (const [rawEmailKey, rawAcc] of Object.entries(root.accounts as Record<string, unknown>)) {
    if (!rawAcc || typeof rawAcc !== 'object' || Array.isArray(rawAcc)) continue;
    const accObj = rawAcc as Record<string, unknown>;
    const emailStr = typeof accObj.email === 'string' && accObj.email.trim() ? accObj.email.trim() : rawEmailKey.trim();
    const emailLower = emailStr.toLowerCase();
    if (!emailLower) continue;
    const accTier = canonicalTierForMatching(accObj.tier);
    const rawPools = accObj.pools && typeof accObj.pools === 'object' && !Array.isArray(accObj.pools)
      ? (accObj.pools as Record<string, unknown>)
      : {};
    const pools: Record<string, WeeklyPoolSnapshotRecord> = {};
    for (const [rawPoolKey, rawPool] of Object.entries(rawPools)) {
      if (!rawPool || typeof rawPool !== 'object' || Array.isArray(rawPool)) continue;
      const poolObj = rawPool as Record<string, unknown>;
      const poolKey = (typeof poolObj.poolKey === 'string' && poolObj.poolKey.trim()
        ? poolObj.poolKey.trim()
        : rawPoolKey.trim()).toLowerCase();
      if (!poolKey) continue;
      const displayName = typeof poolObj.displayName === 'string' && poolObj.displayName.trim()
        ? poolObj.displayName.trim()
        : poolKey;
      const poolTier = canonicalTierForMatching(poolObj.tier) || accTier;
      const lastFullObservedAt = typeof poolObj.lastFullObservedAt === 'number'
        && Number.isFinite(poolObj.lastFullObservedAt)
        && poolObj.lastFullObservedAt > 0
        ? Math.floor(poolObj.lastFullObservedAt)
        : undefined;
      const lastFullSource = lastFullObservedAt && typeof poolObj.lastFullSource === 'string' && poolObj.lastFullSource.trim()
        ? poolObj.lastFullSource.trim()
        : undefined;
      const cycles = (Array.isArray(poolObj.cycles) ? poolObj.cycles : [])
        .map(sanitizeCycle)
        .filter((c): c is WeeklySnapshotCycle => c !== null)
        .sort((a, b) => a.resetTimeSec - b.resetTimeSec)
        .slice(-MAX_CYCLES_PER_POOL);
      if (cycles.length === 0 && !lastFullObservedAt) continue;
      pools[poolKey] = {
        poolKey,
        displayName,
        ...(poolTier ? { tier: poolTier } : {}),
        ...(lastFullObservedAt ? { lastFullObservedAt } : {}),
        ...(lastFullSource ? { lastFullSource } : {}),
        cycles,
      };
    }
    if (Object.keys(pools).length === 0) continue;
    accounts[emailLower] = { email: emailStr, ...(accTier ? { tier: accTier } : {}), pools };
  }
  return { version: 1, accounts };
}

function mergeAccountRecords(base: WeeklyAccountSnapshotRecord, overlay: WeeklyAccountSnapshotRecord): WeeklyAccountSnapshotRecord {
  const mergedPools: Record<string, WeeklyPoolSnapshotRecord> = {};
  for (const [poolKey, basePool] of Object.entries(base.pools)) {
    mergedPools[poolKey] = {
      ...basePool,
      cycles: basePool.cycles.map(c => ({ ...c, points: c.points.map(p => ({ ...p })) })),
    };
  }
  for (const [poolKey, overlayPool] of Object.entries(overlay.pools)) {
    const targetPool = mergedPools[poolKey];
    if (!targetPool) {
      mergedPools[poolKey] = {
        ...overlayPool,
        cycles: overlayPool.cycles.map(c => ({ ...c, points: c.points.map(p => ({ ...p })) })),
      };
      continue;
    }
    if (overlayPool.displayName) targetPool.displayName = overlayPool.displayName;
    if (overlayPool.tier) targetPool.tier = overlayPool.tier;
    if (
      typeof overlayPool.lastFullObservedAt === 'number' &&
      Number.isFinite(overlayPool.lastFullObservedAt) &&
      overlayPool.lastFullObservedAt > (targetPool.lastFullObservedAt ?? 0)
    ) {
      targetPool.lastFullObservedAt = overlayPool.lastFullObservedAt;
      if (overlayPool.lastFullSource) targetPool.lastFullSource = overlayPool.lastFullSource;
    }
    for (const oc of overlayPool.cycles) {
      const existing = targetPool.cycles.find(c => Math.abs(c.resetTimeSec - oc.resetTimeSec) <= SAME_CYCLE_RESET_TOLERANCE_SEC);
      if (!existing) {
        targetPool.cycles.push({ ...oc, points: oc.points.map(p => ({ ...p })) });
      } else {
        existing.resetTimeSec = oc.resetTimeSec;
        existing.resetTimeIso = oc.resetTimeIso;
        existing.cycleStartSec = oc.cycleStartSec;
        if (oc.tier) existing.tier = oc.tier;
        existing.points = mergeSnapshotPoints(existing.points, oc.points);
      }
    }
    targetPool.cycles = targetPool.cycles
      .sort((a, b) => a.resetTimeSec - b.resetTimeSec)
      .slice(-MAX_CYCLES_PER_POOL);
  }
  return {
    email: overlay.email || base.email,
    ...(overlay.tier || base.tier ? { tier: overlay.tier || base.tier } : {}),
    pools: mergedPools,
  };
}

interface ExtractedWeeklyBucket {
  poolKey: string;
  displayName: string;
  remaining: number;
  resetTimeSec: number;
  resetTimeIso: string;
  observedAtSec: number;
  stale: boolean;
  source: string;
}

interface ExtractedUntouchedFullWeeklyPool {
  poolKey: string;
  displayName: string;
  observedAtSec: number;
  source: string;
}

function resolveQuotaObservedAtSec(
  quota: QuotaData,
  fallbackSec: number,
  windowObservedAt?: number | null,
): number {
  if (typeof windowObservedAt === 'number' && Number.isFinite(windowObservedAt) && windowObservedAt > 0) {
    return Math.floor(windowObservedAt);
  }
  return typeof quota.last_updated === 'number' && quota.last_updated > 0
    ? Math.floor(quota.last_updated)
    : fallbackSec;
}

function extractUntouchedFullWeeklyPoolsFromQuota(
  quota: QuotaData | null | undefined,
  referenceNowSec: number,
  options?: { overview?: QuotaOverview; normalizedGroups?: NormalizedGroup[] },
): ExtractedUntouchedFullWeeklyPool[] {
  if (!quota || typeof quota !== 'object' || quota.is_forbidden) return [];
  const overview = options?.overview ?? buildAccountQuotaOverview({ quota }, { nowMs: referenceNowSec * 1000 });
  const sourceDefault = quota.source === 'live' ? 'live' : 'cloud';
  let groups = options?.normalizedGroups;
  if (!groups) {
    try {
      groups = Array.isArray(quota.quota_groups)
        ? normalizeStoredGroups(quota.quota_groups, quota.last_updated ?? referenceNowSec, sourceDefault)
        : [];
    } catch {
      groups = [];
    }
  }

  const byPool = new Map<string, ExtractedUntouchedFullWeeklyPool>();
  for (const group of overview.projectedQuotaGroups ?? []) {
    const poolKey = group.key.trim().toLowerCase();
    if (!poolKey) continue;
    const weeklyWin = group.windows.find(w => w.period === 'weekly');
    if (!weeklyWin || !weeklyWin.known || weeklyWin.remaining === null) continue;
    if (!Number.isFinite(weeklyWin.remaining)) continue;
    if (weeklyWin.stale || weeklyWin.source === 'carried') continue;
    if (weeklyWin.remaining < 1 - POINT_CHANGE_FLOAT_TOLERANCE) continue;
    if (normalizeResetTime(weeklyWin.resetTime)) continue;

    let obsSec = resolveQuotaObservedAtSec(quota, referenceNowSec, weeklyWin.observedAt);
    let conflict = false;
    for (const ng of groups) {
      if (deriveGroupStandaloneKey(ng) !== poolKey) continue;
      const matchingBuckets = ng.buckets.filter(b =>
        b.disabled !== true &&
        b.window === 'weekly' &&
        b.remaining_fraction_known &&
        b.remaining_fraction !== null &&
        !b.stale &&
        b.source !== 'carried'
      );
      if (matchingBuckets.length === 0) {
        conflict = true;
        break;
      }
      const lowest = matchingBuckets.reduce((l, r) => (l.remaining_fraction! <= r.remaining_fraction! ? l : r));
      if (lowest.remaining_fraction === null || lowest.remaining_fraction < 1 - POINT_CHANGE_FLOAT_TOLERANCE) {
        conflict = true;
        break;
      }
      if (lowest.observed_at && lowest.observed_at > 0) {
        obsSec = Math.floor(lowest.observed_at);
      }
    }
    if (conflict) continue;

    byPool.set(poolKey, {
      poolKey,
      displayName: group.displayName || defaultPoolDisplayName(poolKey),
      observedAtSec: obsSec,
      source: weeklyWin.source ?? sourceDefault,
    });
  }
  return [...byPool.values()];
}

function deriveGroupStandaloneKey(group: NormalizedGroup): string {
  if (group.family === 'gemini' || group.family === 'claude' || group.family === 'argon' || group.family === 'carbon') {
    return group.family;
  }
  const rawName = (group.display_name || group.group_id || '')
    .replace(/(?:[\s_-]+(?:weekly|daily|5h|five[\s_-]*hour|limit|quota))+$/i, '')
    .trim();
  return rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function defaultPoolDisplayName(poolKey: string): string {
  if (poolKey === 'gemini') return 'Gemini';
  if (poolKey === 'claude') return 'Claude/GPT';
  if (poolKey === 'argon') return 'Gemini 4 Argon';
  if (poolKey === 'carbon') return 'Gemini 4 Carbon';
  return poolKey;
}

function extractWeeklyBucketsFromQuota(
  quota: QuotaData | null | undefined,
  referenceNowSec: number,
  options?: { allowStale?: boolean; requireFutureReset?: boolean; overview?: QuotaOverview; normalizedGroups?: NormalizedGroup[] },
): ExtractedWeeklyBucket[] {
  if (!quota || typeof quota !== 'object' || quota.is_forbidden) return [];
  const allowStale = options?.allowStale === true;
  const requireFutureReset = options?.requireFutureReset !== false;
  const overview = options?.overview ?? buildAccountQuotaOverview({ quota }, { nowMs: referenceNowSec * 1000 });
  const sourceDefault = quota.source === 'live' ? 'live' : 'cloud';
  let groups = options?.normalizedGroups;
  if (!groups) {
    try {
      groups = Array.isArray(quota.quota_groups)
        ? normalizeStoredGroups(quota.quota_groups, quota.last_updated ?? referenceNowSec, sourceDefault)
        : [];
    } catch {
      groups = [];
    }
  }

  const byPool = new Map<string, ExtractedWeeklyBucket>();
  for (const group of overview.projectedQuotaGroups ?? []) {
    const poolKey = group.key.trim().toLowerCase();
    if (!poolKey) continue;
    const weeklyWin = group.windows.find(w => w.period === 'weekly');
    if (!weeklyWin || !weeklyWin.known || weeklyWin.remaining === null) continue;
    if (!Number.isFinite(weeklyWin.remaining) || weeklyWin.remaining < 0 || weeklyWin.remaining > 1) continue;
    if (!allowStale && (weeklyWin.stale || weeklyWin.source === 'carried')) continue;
    const resetTimeIso = normalizeResetTime(weeklyWin.resetTime);
    if (!resetTimeIso) continue;
    const resetMs = Date.parse(resetTimeIso);
    if (!Number.isFinite(resetMs)) continue;
    const resetTimeSec = Math.floor(resetMs / 1000);
    if (requireFutureReset && resetTimeSec <= referenceNowSec) continue;

    let remaining = weeklyWin.remaining;
    let bucketObs = typeof weeklyWin.observedAt === 'number' && Number.isFinite(weeklyWin.observedAt) && weeklyWin.observedAt > 0
      ? Math.floor(weeklyWin.observedAt)
      : (typeof quota.last_updated === 'number' && quota.last_updated > 0 ? Math.floor(quota.last_updated) : referenceNowSec);

    for (const ng of groups) {
      if (deriveGroupStandaloneKey(ng) !== poolKey) continue;
      const matchingBuckets = ng.buckets.filter(b =>
        b.disabled !== true &&
        b.window === 'weekly' &&
        b.remaining_fraction_known &&
        b.remaining_fraction !== null &&
        (!allowStale ? (!b.stale && b.source !== 'carried') : true)
      );
      if (matchingBuckets.length > 0) {
        const chosen = matchingBuckets.reduce((l, r) => (l.remaining_fraction! <= r.remaining_fraction! ? l : r));
        if (
          chosen.remaining_fraction !== null &&
          Math.abs(chosen.remaining_fraction - remaining) <= 0.005 &&
          chosen.reset_time &&
          Math.abs(Date.parse(chosen.reset_time) - resetMs) <= 60_000
        ) {
          remaining = chosen.remaining_fraction;
          if (chosen.observed_at && chosen.observed_at > 0) bucketObs = Math.floor(chosen.observed_at);
        }
      }
    }

    byPool.set(poolKey, {
      poolKey,
      displayName: group.displayName || defaultPoolDisplayName(poolKey),
      remaining,
      resetTimeSec,
      resetTimeIso,
      observedAtSec: bucketObs,
      stale: weeklyWin.stale === true,
      source: weeklyWin.source ?? sourceDefault,
    });
  }
  return [...byPool.values()];
}

export function buildHintFromAttribution(attr: AccountWeeklyAttribution | null | undefined, nowSec = Math.floor(Date.now() / 1000)): WeeklyOtherClientHint | null {
  if (!attr || attr.pools.length === 0) return null;
  const affectedPools: WeeklyOtherClientHintPool[] = attr.pools
    .filter(p => p.confirmedOtherUsedPct >= CONFIRMED_OTHER_HINT_THRESHOLD_PCT)
    .map(p => ({
      poolKey: p.poolKey,
      displayName: p.displayName,
      confirmedOtherUsedPct: p.confirmedOtherUsedPct,
      totalUsedPct: p.totalUsedPct,
    }));
  const confirmedOtherPct = round1(
    affectedPools.reduce((max, p) => Math.max(max, p.confirmedOtherUsedPct), 0),
  );
  return {
    hasConfirmedOther: confirmedOtherPct >= CONFIRMED_OTHER_HINT_THRESHOLD_PCT,
    confirmedOtherPct,
    pools: affectedPools,
    updatedAtSec: attr.generatedAtSec || nowSec,
  };
}

/**
 * 被动式周配额快照持久化与 O(1) 内存提示仓库。
 * 纯异步读盘（零同步阻塞），支持账号删号精确清除。
 */
export class WeeklyQuotaSnapshotStore {
  readonly filePath: string;
  private data: PersistedWeeklySnapshotFile = { version: 1, accounts: {} };
  private loaded = false;
  private loadPromise: Promise<void> | null = null;
  private dirty = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private nextSaveAtMs = 0;
  private lastWriteAtMs = 0;
  private writeChain: Promise<void> = Promise.resolve();
  private revision = 0;
  private preLoadMutatedEmails = new Set<string>();
  private purgedBeforeLoadEmails = new Set<string>();
  private purgedFromDiskDuringLoad = new Set<string>();
  private memoryHints = new Map<string, WeeklyOtherClientHint>();
  private onHintDirty?: (email: string) => void;

  constructor(readonly stateDir: string) {
    this.filePath = join(stateDir, 'weekly-quota-snapshots.json');
  }

  getRevision(): number {
    return this.revision;
  }

  setOnHintDirty(cb?: (email: string) => void): void {
    this.onHintDirty = cb;
  }

  getMemoryHint(email: string | null | undefined): WeeklyOtherClientHint | null {
    const emailLower = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!emailLower) return null;
    return this.memoryHints.get(emailLower) ?? null;
  }

  setMemoryHint(email: string | null | undefined, attr: AccountWeeklyAttribution | null): void {
    const emailLower = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!emailLower) return;
    if (!attr || !attr.hasConfirmedOther) {
      this.memoryHints.delete(emailLower);
      return;
    }
    const hint = buildHintFromAttribution(attr);
    if (!hint || !hint.hasConfirmedOther) {
      this.memoryHints.delete(emailLower);
      return;
    }
    this.memoryHints.set(emailLower, hint);
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = (async () => {
      try {
        const raw = await readOptionalJson<unknown>(this.filePath, 'weekly-quota-snapshots.json');
        if (raw !== null) {
          const diskData = sanitizeSnapshotData(raw);
          const mergedAccounts: Record<string, WeeklyAccountSnapshotRecord> = {};
          for (const [emailLower, diskAcc] of Object.entries(diskData.accounts)) {
            if (this.purgedBeforeLoadEmails.has(emailLower)) {
              this.purgedFromDiskDuringLoad.add(emailLower);
              continue;
            }
            const memAcc = this.preLoadMutatedEmails.has(emailLower) ? this.data.accounts[emailLower] : undefined;
            mergedAccounts[emailLower] = memAcc ? mergeAccountRecords(diskAcc, memAcc) : diskAcc;
          }
          for (const emailLower of this.preLoadMutatedEmails) {
            if (!mergedAccounts[emailLower] && this.data.accounts[emailLower]) {
              mergedAccounts[emailLower] = this.data.accounts[emailLower]!;
            }
          }
          this.data = { version: 1, accounts: mergedAccounts };
          this.lastWriteAtMs = Date.now();
          if (Object.keys(mergedAccounts).length > 0) this.revision += 1;
        }
      } catch {
        if (this.preLoadMutatedEmails.size === 0) {
          this.data = { version: 1, accounts: {} };
        }
      } finally {
        this.preLoadMutatedEmails.clear();
        this.purgedBeforeLoadEmails.clear();
        this.loaded = true;
        this.loadPromise = null;
      }
    })();
    return this.loadPromise;
  }

  private scheduleSave(delayMs: number): void {
    const clampedDelay = Math.max(0, Math.floor(delayMs));
    const targetAtMs = Date.now() + clampedDelay;
    if (this.saveTimer && this.nextSaveAtMs > 0 && this.nextSaveAtMs <= targetAtMs) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.nextSaveAtMs = targetAtMs;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.nextSaveAtMs = 0;
      void this.flush().catch(() => {});
    }, clampedDelay);
    this.saveTimer.unref?.();
  }

  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.nextSaveAtMs = 0;
    }
    if (this.loadPromise) await this.loadPromise.catch(() => {});
    if (!this.dirty) {
      await this.writeChain.catch(() => {});
      return;
    }
    const payload = structuredClone(this.data);
    this.dirty = false;
    const run = this.writeChain
      .catch(() => {})
      .then(async () => {
        try {
          await atomicJson(this.filePath, payload, undefined, { durability: 'relaxed' });
          this.lastWriteAtMs = Date.now();
        } catch {
          this.dirty = true;
        }
      });
    this.writeChain = run;
    await run;
  }

  async purgeAccount(email: string | null | undefined): Promise<boolean> {
    const emailLower = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!emailLower) return false;
    this.memoryHints.delete(emailLower);
    this.preLoadMutatedEmails.delete(emailLower);
    if (!this.loaded) {
      this.purgedBeforeLoadEmails.add(emailLower);
      await this.load();
    }
    const existedInMemory = Object.hasOwn(this.data.accounts, emailLower);
    const existedOnDisk = this.purgedFromDiskDuringLoad.delete(emailLower);
    if (!existedInMemory && !existedOnDisk) {
      await this.writeChain.catch(() => {});
      return false;
    }
    if (existedInMemory) delete this.data.accounts[emailLower];
    this.dirty = true;
    this.revision += 1;
    await this.flush();
    return true;
  }

  recordQuotaSnapshot(input: {
    email: string;
    quota: QuotaData | null | undefined;
    source?: string;
    observedAtSec?: number;
    tier?: string | null;
  }): boolean {
    if (!input || !input.quota || input.quota.is_forbidden) return false;
    const emailTrimmed = typeof input.email === 'string' ? input.email.trim() : '';
    const emailLower = emailTrimmed.toLowerCase();
    if (!emailLower) return false;

    const obsSec = typeof input.observedAtSec === 'number' && Number.isFinite(input.observedAtSec) && input.observedAtSec > 0
      ? Math.floor(input.observedAtSec)
      : (typeof input.quota.last_updated === 'number' && input.quota.last_updated > 0
          ? Math.floor(input.quota.last_updated)
          : Math.floor(Date.now() / 1000));

    const overview = buildAccountQuotaOverview({ quota: input.quota }, { nowMs: obsSec * 1000 });
    const sourceDefault = input.quota.source === 'live' ? 'live' : 'cloud';
    let normalizedGroups: NormalizedGroup[] = [];
    try {
      normalizedGroups = Array.isArray(input.quota.quota_groups)
        ? normalizeStoredGroups(input.quota.quota_groups, input.quota.last_updated ?? obsSec, sourceDefault)
        : [];
    } catch {
      normalizedGroups = [];
    }

    const buckets = extractWeeklyBucketsFromQuota(input.quota, obsSec, {
      allowStale: false,
      requireFutureReset: true,
      overview,
      normalizedGroups,
    });
    const fullPools = extractUntouchedFullWeeklyPoolsFromQuota(input.quota, obsSec, {
      overview,
      normalizedGroups,
    });
    if (buckets.length === 0 && fullPools.length === 0) return false;

    const src = typeof input.source === 'string' && input.source.trim()
      ? input.source.trim()
      : (input.quota.source ?? 'cloud');
    const resolvedTier = canonicalTierForMatching(
      input.tier ?? input.quota.subscription_tier ?? overview.subscriptionTier
    );

    let accRec = this.data.accounts[emailLower];
    if (!accRec) {
      accRec = { email: emailTrimmed, ...(resolvedTier ? { tier: resolvedTier } : {}), pools: {} };
      this.data.accounts[emailLower] = accRec;
    } else {
      accRec.email = emailTrimmed;
      if (resolvedTier) accRec.tier = resolvedTier;
    }

    let changed = false;
    let addedPoint = false;
    let updatedIdleOnly = false;
    let meaningfulDrop = false;

    for (const fullPool of fullPools) {
      let poolRec = accRec.pools[fullPool.poolKey];
      if (!poolRec) {
        poolRec = {
          poolKey: fullPool.poolKey,
          displayName: fullPool.displayName,
          ...(resolvedTier ? { tier: resolvedTier } : {}),
          cycles: [],
        };
        accRec.pools[fullPool.poolKey] = poolRec;
      } else {
        if (fullPool.displayName) poolRec.displayName = fullPool.displayName;
        if (resolvedTier) poolRec.tier = resolvedTier;
      }
      const latest = poolRec.cycles[poolRec.cycles.length - 1];
      if (latest && fullPool.observedAtSec < latest.resetTimeSec - SAME_CYCLE_RESET_TOLERANCE_SEC) {
        continue;
      }
      if (!poolRec.lastFullObservedAt || fullPool.observedAtSec > poolRec.lastFullObservedAt) {
        poolRec.lastFullObservedAt = fullPool.observedAtSec;
        poolRec.lastFullSource = src;
        changed = true;
        updatedIdleOnly = true;
      }
    }

    for (const bucket of buckets) {
      let poolRec = accRec.pools[bucket.poolKey];
      if (!poolRec) {
        poolRec = {
          poolKey: bucket.poolKey,
          displayName: bucket.displayName,
          ...(resolvedTier ? { tier: resolvedTier } : {}),
          cycles: [],
        };
        accRec.pools[bucket.poolKey] = poolRec;
      } else {
        if (bucket.displayName) poolRec.displayName = bucket.displayName;
        if (resolvedTier) poolRec.tier = resolvedTier;
      }

      const pointObsSec = bucket.observedAtSec > 0 ? bucket.observedAtSec : obsSec;
      const latest = poolRec.cycles[poolRec.cycles.length - 1];
      const lastPoint = latest?.points[latest.points.length - 1];
      const sameCycleByReset = Boolean(
        latest &&
        Math.abs(bucket.resetTimeSec - latest.resetTimeSec) <= SAME_CYCLE_RESET_TOLERANCE_SEC
      );

      if (sameCycleByReset && latest) {
        if (!lastPoint || pointObsSec >= lastPoint.at) {
          if (latest.resetTimeSec !== bucket.resetTimeSec || latest.resetTimeIso !== bucket.resetTimeIso) {
            latest.resetTimeSec = bucket.resetTimeSec;
            latest.resetTimeIso = bucket.resetTimeIso;
            latest.cycleStartSec = bucket.resetTimeSec - WEEK_SEC;
            changed = true;
          }
          if (resolvedTier && latest.tier !== resolvedTier) {
            latest.tier = resolvedTier;
            changed = true;
          }
        }
        if (lastPoint) {
          if (pointObsSec < lastPoint.at) {
            continue;
          }
          if (bucket.remaining > lastPoint.remaining + POINT_CHANGE_FLOAT_TOLERANCE) {
            if (pointObsSec > lastPoint.lastSeenAt && !hasMeaningfulRemainingChange(bucket.remaining, lastPoint.remaining)) {
              lastPoint.lastSeenAt = pointObsSec;
              changed = true;
              updatedIdleOnly = true;
            }
            continue;
          }
          if (pointObsSec === lastPoint.at) {
            if (bucket.remaining < lastPoint.remaining - POINT_CHANGE_FLOAT_TOLERANCE) {
              if (lastPoint.remaining - bucket.remaining >= MEANINGFUL_HINT_DROP) {
                meaningfulDrop = true;
              }
              lastPoint.remaining = bucket.remaining;
              lastPoint.source = src;
              changed = true;
              addedPoint = true;
            }
            continue;
          }
        }
        if (!lastPoint || hasMeaningfulRemainingChange(bucket.remaining, lastPoint.remaining)) {
          if (lastPoint && lastPoint.remaining - bucket.remaining >= MEANINGFUL_HINT_DROP) {
            meaningfulDrop = true;
          }
          latest.points.push({ at: pointObsSec, lastSeenAt: pointObsSec, remaining: bucket.remaining, source: src });
          latest.points = capCyclePoints(latest.points);
          changed = true;
          addedPoint = true;
        } else if (pointObsSec > lastPoint.lastSeenAt) {
          lastPoint.lastSeenAt = pointObsSec;
          changed = true;
          updatedIdleOnly = true;
        }
      } else {
        if (latest && bucket.resetTimeSec < latest.resetTimeSec - SAME_CYCLE_RESET_TOLERANCE_SEC) {
          continue;
        }
        if (bucket.remaining <= 1 - MEANINGFUL_HINT_DROP) {
          meaningfulDrop = true;
        }
        const newPoints: WeeklySnapshotPoint[] = [];
        if (
          typeof poolRec.lastFullObservedAt === 'number' &&
          Number.isFinite(poolRec.lastFullObservedAt) &&
          poolRec.lastFullObservedAt > 0 &&
          poolRec.lastFullObservedAt <= pointObsSec &&
          pointObsSec - poolRec.lastFullObservedAt <= SHORT_GAP_SEC &&
          bucket.remaining < 1 - POINT_CHANGE_FLOAT_TOLERANCE
        ) {
          const anchorAt = poolRec.lastFullObservedAt < pointObsSec ? poolRec.lastFullObservedAt : pointObsSec - 1;
          newPoints.push({
            at: anchorAt,
            lastSeenAt: anchorAt,
            remaining: 1,
            source: poolRec.lastFullSource || src,
          });
        }
        newPoints.push({ at: pointObsSec, lastSeenAt: pointObsSec, remaining: bucket.remaining, source: src });
        delete poolRec.lastFullObservedAt;
        delete poolRec.lastFullSource;
        poolRec.cycles.push({
          cycleStartSec: bucket.resetTimeSec - WEEK_SEC,
          resetTimeSec: bucket.resetTimeSec,
          resetTimeIso: bucket.resetTimeIso,
          ...(resolvedTier ? { tier: resolvedTier } : {}),
          points: newPoints,
        });
        if (poolRec.cycles.length > MAX_CYCLES_PER_POOL) {
          poolRec.cycles = poolRec.cycles.slice(-MAX_CYCLES_PER_POOL);
        }
        changed = true;
        addedPoint = true;
      }
    }

    if (changed) {
      if (!this.loaded) {
        this.preLoadMutatedEmails.add(emailLower);
        this.purgedBeforeLoadEmails.delete(emailLower);
        this.purgedFromDiskDuringLoad.delete(emailLower);
      }
      this.dirty = true;
      this.revision += 1;
      if (addedPoint) {
        this.scheduleSave(SAVE_DEBOUNCE_MS);
      } else if (updatedIdleOnly) {
        const elapsed = Date.now() - this.lastWriteAtMs;
        this.scheduleSave(Math.max(0, IDLE_SAVE_THROTTLE_MS - elapsed));
      }
      if (addedPoint && meaningfulDrop && this.onHintDirty) {
        try {
          this.onHintDirty(emailLower);
        } catch {}
      }
    }
    return changed;
  }

  getAccountRecord(email: string): WeeklyAccountSnapshotRecord | null {
    const emailLower = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!emailLower) return null;
    return this.data.accounts[emailLower] ?? null;
  }

  getEarliestCycleStartSec(email?: string, maxCyclesPerPool = 1): number | null {
    let earliest: number | null = null;
    const considerAcc = (acc: WeeklyAccountSnapshotRecord | undefined) => {
      if (!acc) return;
      for (const pool of Object.values(acc.pools)) {
        const relevant = pool.cycles.slice(-Math.max(1, maxCyclesPerPool));
        for (const cycle of relevant) {
          if (earliest === null || cycle.cycleStartSec < earliest) {
            earliest = cycle.cycleStartSec;
          }
        }
      }
    };
    if (email) {
      considerAcc(this.data.accounts[email.trim().toLowerCase()]);
    } else {
      for (const acc of Object.values(this.data.accounts)) considerAcc(acc);
    }
    return earliest;
  }
}

export function mapModelToWeeklyPool(input: {
  model: string;
  modelDisplayName?: string | null;
  standaloneWeeklyPoolKeys?: ReadonlySet<string>;
  quotaOverview?: QuotaOverview | null;
  normalizedGroups?: NormalizedGroup[];
  preferredCorePoolKeys?: ReadonlySet<string>;
}): string | null {
  const rawModel = String(input.model ?? '').trim();
  if (isOrchestratorMetaModel(rawModel, input.modelDisplayName)) {
    return null;
  }
  const resolvedModel = resolveDatabaseModelFullName(rawModel, null) || rawModel;
  if (isOrchestratorMetaModel(resolvedModel, input.modelDisplayName ?? rawModel)) {
    return null;
  }

  const standaloneKeys = input.standaloneWeeklyPoolKeys ?? new Set<string>();
  const groups = input.normalizedGroups ?? [];
  const overview = input.quotaOverview ?? null;

  const modelLower = resolvedModel.toLowerCase();
  const rawLower = rawModel.toLowerCase();
  const baseKey = normalizeBaseModelKey(resolvedModel);

  const matchedOverviewModel = overview?.models.find(m => {
    const mid = (m.model_id ?? m.name ?? '').toLowerCase();
    const mname = (m.name ?? '').toLowerCase();
    const alias = (m.model_or_alias ?? '').toLowerCase();
    if (mid && (mid === modelLower || mid === rawLower)) return true;
    if (mname && (mname === modelLower || mname === rawLower)) return true;
    if (alias && (alias === modelLower || alias === rawLower)) return true;
    return Boolean(baseKey && normalizeBaseModelKey(m.model_id ?? m.name) === baseKey);
  });

  if (matchedOverviewModel && isOrchestratorMetaModel(matchedOverviewModel.model_id ?? matchedOverviewModel.name, matchedOverviewModel.display_name)) {
    return null;
  }

  if (matchedOverviewModel?.quota_bucket_name) {
    const bucketNorm = matchedOverviewModel.quota_bucket_name
      .trim()
      .replace(/(?:[\s_-]+(?:weekly|daily|5h|five[\s_-]*hour|limit|quota))+$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (bucketNorm && standaloneKeys.has(bucketNorm)) return bucketNorm;
  }

  if (groups.length > 0) {
    const descGroup = findGroupForModelByDescription(
      { model_id: resolvedModel, name: rawModel, display_name: matchedOverviewModel?.display_name ?? resolvedModel },
      groups,
    );
    if (descGroup) {
      if (descGroup.family === 'gemini' || descGroup.family === 'claude') return descGroup.family;
      const gKey = deriveGroupStandaloneKey(descGroup);
      if (gKey && standaloneKeys.has(gKey)) return gKey;
    }
  }

  if (overview?.projectedQuotaGroups && standaloneKeys.size > 0) {
    const candKeys = new Set<string>();
    for (const raw of [resolvedModel, rawModel, matchedOverviewModel?.display_name]) {
      if (typeof raw === 'string' && raw.trim()) {
        const norm = normalizeGroupMemberKey(raw);
        if (norm) candKeys.add(norm);
      }
    }
    for (const pg of overview.projectedQuotaGroups as ProjectedQuotaGroup[]) {
      const pgKey = pg.key.trim().toLowerCase();
      if (!pg.isStandalone || !standaloneKeys.has(pgKey) || !pg.description) continue;
      if (extractGroupMemberLabels(pg.description).some(lbl => {
        const nk = normalizeGroupMemberKey(lbl);
        return nk && candKeys.has(nk);
      })) {
        return pgKey;
      }
    }
  }

  const classified = classifyFamily({
    modelId: resolvedModel,
    displayName: matchedOverviewModel?.display_name,
    modelProvider: matchedOverviewModel?.model_provider,
    modelOrAlias: matchedOverviewModel?.model_or_alias,
  });
  if ((classified === 'argon' || classified === 'carbon') && standaloneKeys.has(classified)) return classified;

  const codename = extractStandaloneGeminiCodename(resolvedModel) ?? extractStandaloneGeminiCodename(rawModel);
  if (codename) {
    if (standaloneKeys.has(codename)) return codename;
    for (const sk of standaloneKeys) {
      if (sk === `gemini-4-${codename}` || sk.endsWith(`-${codename}`)) return sk;
    }
  }

  if (baseKey && standaloneKeys.has(baseKey)) return baseKey;
  for (const sk of standaloneKeys) {
    if (sk === 'argon' || sk === 'carbon') continue;
    if (sk.length >= 3 && (baseKey === sk || baseKey.endsWith(`-${sk}`) || baseKey.includes(`-${sk}-`))) {
      return sk;
    }
  }

  if (classified === 'claude') return 'claude';
  if (classified === 'gemini') return 'gemini';
  if (classified === 'argon') return overview?.argonStatus?.pooledInFamily ?? 'gemini';
  if (classified === 'carbon') return overview?.carbonStatus?.pooledInFamily ?? 'gemini';
  if (matchedOverviewModel?.family === 'claude' || matchedOverviewModel?.family === 'gemini') {
    return matchedOverviewModel.family;
  }
  if (/(?:qwen|cohere|command|yi-|glm-|moonshot|kimi|baichuan|minimax|doubao|step-|perplexity|sonar|reka|jamba|nemotron)/i.test(resolvedModel)) {
    return 'claude';
  }
  if (/(?:gemma|imagen|veo|palm|bison|learnlm|codey)/i.test(resolvedModel)) {
    return 'gemini';
  }
  if (isUnknownModelName(resolvedModel) && input.preferredCorePoolKeys) {
    if (!input.preferredCorePoolKeys.has('gemini') && input.preferredCorePoolKeys.has('claude')) return 'claude';
  }
  return 'gemini';
}

interface CalibrationSample {
  usdPer1Pct: number;
  weight: number;
}

function computeWeightedP70(samples: CalibrationSample[]): number | null {
  if (samples.length < MIN_CLEAN_SAMPLES_FOR_SPIKE_CLIP) return null;
  const sorted = [...samples].sort((a, b) => a.usdPer1Pct - b.usdPer1Pct);
  const totalWeight = sorted.reduce((acc, s) => acc + s.weight, 0);
  if (totalWeight <= 0) return null;
  const targetWeight = totalWeight * 0.7;
  let cumulative = 0;
  for (const sample of sorted) {
    cumulative += sample.weight;
    if (cumulative + 1e-12 >= targetWeight) return round4(sample.usdPer1Pct);
  }
  return round4(sorted[sorted.length - 1]!.usdPer1Pct);
}

interface AnalyzedCycle {
  cycleStartSec: number;
  resetTimeSec: number;
  resetTimeIso: string;
  remainingPct: number;
  totalUsedPct: number;
  observedLocalUsedPct: number;
  confirmedOtherUsedPct: number;
  unobservedMixedUsedPct: number;
  localTokens: number;
  localRequests: number;
  localUsd: number;
  unpricedRequests: number;
  sshTokens: number;
  sshRequests: number;
  confidence: WeeklyAttributionConfidence;
  snapshotCount: number;
  firstSnapshotAt: number | null;
}

function collectCleanShortSamples(
  cycles: WeeklySnapshotCycle[],
  poolEvents: WeeklyAttributionEvent[],
  currentTier: string,
): CalibrationSample[] {
  const samples: CalibrationSample[] = [];
  for (const cycle of cycles) {
    if (!tiersCompatible(cycle.tier, currentTier)) continue;
    const pts = cycle.points;
    if (pts.length === 0) continue;
    const countedIndices = new Set<number>();
    let openSample: {
      lastDropAt: number;
      usd: number;
      dropFrac: number;
      count: number;
      hasUnpriced: boolean;
    } | null = null;
    const flushOpenSample = () => {
      if (
        openSample &&
        openSample.count > 0 &&
        !openSample.hasUnpriced &&
        openSample.usd >= MIN_CALIBRATION_USD &&
        openSample.dropFrac >= MIN_CALIBRATION_DROP
      ) {
        samples.push({
          usdPer1Pct: openSample.usd / (openSample.dropFrac * 100),
          weight: openSample.dropFrac,
        });
      }
      openSample = null;
    };

    const firstPoint = pts[0]!;
    const preDropFrac = Math.max(0, 1 - firstPoint.remaining);
    if (preDropFrac > MIN_DROP_THRESHOLD) {
      const nextAfterFirst = pts[1];
      const preWinEnd = nextAfterFirst
        ? Math.min(firstPoint.at + FORWARD_SKEW_BUFFER_SEC, Math.max(firstPoint.at, nextAfterFirst.at - 1))
        : firstPoint.at + FORWARD_SKEW_BUFFER_SEC;
      const elapsedFromCycleStart = firstPoint.at - cycle.cycleStartSec;
      const isShortActivationWindow = elapsedFromCycleStart >= -FORWARD_SKEW_BUFFER_SEC && elapsedFromCycleStart <= SHORT_GAP_SEC;
      const prePresenceStart = cycle.cycleStartSec - SERVER_SETTLEMENT_LAG_SEC;

      let preCount = 0;
      let preUsd = 0;
      let preHasUnpriced = false;
      for (let idx = 0; idx < poolEvents.length; idx += 1) {
        const ev = poolEvents[idx]!;
        if (ev.timestamp_seconds > preWinEnd) break;
        if (eventActiveEndSec(ev) < prePresenceStart) continue;
        if (isShortActivationWindow) {
          countedIndices.add(idx);
          preCount += 1;
          if (typeof ev.estimated_usd === 'number' && Number.isFinite(ev.estimated_usd) && ev.estimated_usd >= 0) {
            preUsd += ev.estimated_usd;
          } else {
            preHasUnpriced = true;
          }
        } else if (ev.timestamp_seconds <= firstPoint.at) {
          countedIndices.add(idx);
        }
      }
      if (isShortActivationWindow && preCount > 0) {
        openSample = {
          lastDropAt: firstPoint.at,
          usd: preUsd,
          dropFrac: preDropFrac,
          count: preCount,
          hasUnpriced: preHasUnpriced,
        };
      }
    }

    let minRemainingSoFar = firstPoint.remaining;
    for (let i = 1; i < pts.length; i += 1) {
      const prev = pts[i - 1]!;
      const curr = pts[i]!;
      const dropFrac = minRemainingSoFar - curr.remaining;
      if (dropFrac <= MIN_DROP_THRESHOLD) continue;
      minRemainingSoFar = curr.remaining;
      const gapSec = Math.max(0, curr.at - prev.lastSeenAt);
      if (gapSec > SHORT_GAP_SEC) {
        flushOpenSample();
        continue;
      }
      const accountingFloor = Math.max(
        cycle.cycleStartSec - SERVER_SETTLEMENT_LAG_SEC,
        Math.min(prev.lastSeenAt, curr.at - SERVER_SETTLEMENT_LAG_SEC),
      );
      const nextPt = pts[i + 1];
      const winEnd = nextPt
        ? Math.min(curr.at + FORWARD_SKEW_BUFFER_SEC, Math.max(curr.at, nextPt.at - 1))
        : curr.at + FORWARD_SKEW_BUFFER_SEC;

      let count = 0;
      let usd = 0;
      let hasUnpriced = false;
      for (let idx = 0; idx < poolEvents.length; idx += 1) {
        const ev = poolEvents[idx]!;
        if (ev.timestamp_seconds > winEnd) break;
        if (countedIndices.has(idx)) continue;
        if (eventActiveEndSec(ev) < accountingFloor) continue;
        countedIndices.add(idx);
        count += 1;
        if (typeof ev.estimated_usd === 'number' && Number.isFinite(ev.estimated_usd) && ev.estimated_usd >= 0) {
          usd += ev.estimated_usd;
        } else {
          hasUnpriced = true;
        }
      }
      if (count > 0) {
        if (openSample && curr.at - openSample.lastDropAt <= STAGGERED_CALIBRATION_COALESCE_SEC) {
          openSample.lastDropAt = curr.at;
          openSample.usd += usd;
          openSample.dropFrac += dropFrac;
          openSample.count += count;
          openSample.hasUnpriced = openSample.hasUnpriced || hasUnpriced;
        } else {
          flushOpenSample();
          openSample = {
            lastDropAt: curr.at,
            usd,
            dropFrac,
            count,
            hasUnpriced,
          };
        }
      }
    }
    flushOpenSample();
  }
  return samples;
}

function shouldTriggerSpikeClip(candidateBurstDropPct: number, burstExpectedPct: number): boolean {
  return (
    candidateBurstDropPct >= SPIKE_CLIP_MIN_BURST_DROP_PCT &&
    candidateBurstDropPct - burstExpectedPct >= SPIKE_CLIP_MIN_EXCESS_PCT &&
    candidateBurstDropPct > burstExpectedPct * SPIKE_CLIP_MULTIPLIER
  );
}

function hasContinuousLocalCoverage(
  events: ReadonlyArray<WeeklyAttributionEvent>,
  windowStartSec: number,
  windowEndSec: number,
): boolean {
  if (events.length === 0) return false;
  let coveredUntil = windowStartSec;
  for (const ev of events) {
    if (ev.timestamp_seconds - coveredUntil > SHORT_GAP_SEC) return false;
    coveredUntil = Math.max(coveredUntil, eventActiveEndSec(ev));
  }
  return windowEndSec - coveredUntil <= SHORT_GAP_SEC;
}

function attributeLedgerVerifiedGap(params: {
  dropPct: number;
  gapUsd: number;
  hasUnpriced: boolean;
  usdPer1Pct: number | null;
  continuousLocalCoverage: boolean;
}): { localPart: number; mixedPart: number } {
  const { dropPct, gapUsd, hasUnpriced, usdPer1Pct, continuousLocalCoverage } = params;
  if (
    usdPer1Pct === null ||
    !Number.isFinite(usdPer1Pct) ||
    usdPer1Pct <= 0 ||
    hasUnpriced ||
    !Number.isFinite(gapUsd) ||
    gapUsd < MIN_CALIBRATION_USD
  ) {
    return { localPart: 0, mixedPart: dropPct };
  }
  const expectedPct = gapUsd / usdPer1Pct;
  if (continuousLocalCoverage && dropPct <= expectedPct * LONG_GAP_FULL_MATCH_TOLERANCE) {
    return { localPart: dropPct, mixedPart: 0 };
  }
  const localPart = Math.min(dropPct, expectedPct);
  return { localPart, mixedPart: Math.max(0, dropPct - localPart) };
}

function analyzeSingleCycle(
  cycle: WeeklySnapshotCycle,
  poolEvents: WeeklyAttributionEvent[],
  usdPer1Pct: number | null,
): AnalyzedCycle {
  const pts = cycle.points;
  const firstPoint = pts[0] ?? null;
  const lastPoint = pts[pts.length - 1] ?? null;
  const remainingFrac = lastPoint ? lastPoint.remaining : 1;
  const remainingPct = round1(remainingFrac * 100);
  const totalUsedPct = round1(clamp((1 - remainingFrac) * 100, 0, 100));

  let localTokens = 0;
  let localRequests = 0;
  let localUsdRaw = 0;
  let unpricedRequests = 0;
  let sshTokens = 0;
  let sshRequests = 0;

  const cycleEnd = lastPoint ? Math.max(cycle.resetTimeSec, lastPoint.lastSeenAt) : cycle.resetTimeSec;
  const attributionEvents: WeeklyAttributionEvent[] = [];
  for (const ev of poolEvents) {
    const evEndSec = eventActiveEndSec(ev);
    if (evEndSec < cycle.cycleStartSec - SERVER_SETTLEMENT_LAG_SEC) continue;
    if (ev.timestamp_seconds > cycleEnd + FORWARD_SKEW_BUFFER_SEC) break;
    attributionEvents.push(ev);
    if (evEndSec >= cycle.cycleStartSec && evEndSec <= cycleEnd && ev.timestamp_seconds <= cycleEnd) {
      const tokens = eventTotalTokens(ev);
      localRequests += 1;
      localTokens += tokens;
      if (typeof ev.estimated_usd === 'number' && Number.isFinite(ev.estimated_usd) && ev.estimated_usd >= 0) {
        localUsdRaw += ev.estimated_usd;
      } else {
        unpricedRequests += 1;
      }
      if (ev.environment_kind === 'ssh') {
        sshRequests += 1;
        sshTokens += tokens;
      }
    }
  }
  const localUsd = Math.round(localUsdRaw * 1000) / 1000;

  const finish = (
    observedLocalUsedPct: number,
    confirmedOtherUsedPct: number,
    unobservedMixedUsedPct: number,
    confidence: WeeklyAttributionConfidence,
  ): AnalyzedCycle => ({
    cycleStartSec: cycle.cycleStartSec,
    resetTimeSec: cycle.resetTimeSec,
    resetTimeIso: cycle.resetTimeIso,
    remainingPct,
    totalUsedPct,
    observedLocalUsedPct,
    confirmedOtherUsedPct,
    unobservedMixedUsedPct,
    localTokens,
    localRequests,
    localUsd,
    unpricedRequests,
    sshTokens,
    sshRequests,
    confidence,
    snapshotCount: pts.length,
    firstSnapshotAt: firstPoint ? firstPoint.at : null,
  });

  if (totalUsedPct <= 0) return finish(0, 0, 0, 'none');
  if (localRequests === 0 && attributionEvents.length === 0) return finish(0, totalUsedPct, 0, 'high');

  let observedLocalRaw = 0;
  let confirmedOtherRaw = 0;
  let unobservedMixedRaw = 0;

  const countedIndices = new Set<number>();
  let minRemainingSoFar = firstPoint ? firstPoint.remaining : 1;
  let burstUsd = 0;
  let burstDropPct = 0;
  let burstLocalAwardedPct = 0;
  let burstHasUnpriced = false;
  let burstUntil = -Infinity;
  const resetBurst = () => {
    burstUsd = 0;
    burstDropPct = 0;
    burstLocalAwardedPct = 0;
    burstHasUnpriced = false;
    burstUntil = -Infinity;
  };

  // 1. Pre-snapshot drop before first observation
  if (firstPoint) {
    const preDropFrac = Math.max(0, 1 - firstPoint.remaining);
    const preDropPct = preDropFrac * 100;
    if (preDropFrac > MIN_DROP_THRESHOLD) {
      const nextAfterFirst = pts[1];
      const preWinEnd = nextAfterFirst
        ? Math.min(firstPoint.at + FORWARD_SKEW_BUFFER_SEC, Math.max(firstPoint.at, nextAfterFirst.at - 1))
        : firstPoint.at + FORWARD_SKEW_BUFFER_SEC;
      const elapsedFromCycleStart = firstPoint.at - cycle.cycleStartSec;
      const isShortActivationWindow = elapsedFromCycleStart >= -FORWARD_SKEW_BUFFER_SEC && elapsedFromCycleStart <= SHORT_GAP_SEC;
      const prePresenceStart = cycle.cycleStartSec - SERVER_SETTLEMENT_LAG_SEC;

      const preCycleEvents: WeeklyAttributionEvent[] = [];
      let hasPreLocal = false;
      let preCount = 0;
      let preUsd = 0;
      let preHasUnpriced = false;
      let preMaxEnd = firstPoint.at;
      for (let idx = 0; idx < attributionEvents.length; idx += 1) {
        const ev = attributionEvents[idx]!;
        if (ev.timestamp_seconds > preWinEnd) break;
        const evEnd = eventActiveEndSec(ev);
        if (evEnd < prePresenceStart) continue;
        hasPreLocal = true;
        if (isShortActivationWindow) {
          countedIndices.add(idx);
          preCount += 1;
          if (evEnd > preMaxEnd) preMaxEnd = evEnd;
          if (typeof ev.estimated_usd === 'number' && Number.isFinite(ev.estimated_usd) && ev.estimated_usd >= 0) {
            preUsd += ev.estimated_usd;
          } else {
            preHasUnpriced = true;
          }
        } else if (ev.timestamp_seconds <= firstPoint.at) {
          countedIndices.add(idx);
          if (evEnd >= cycle.cycleStartSec) {
            preCycleEvents.push(ev);
            if (typeof ev.estimated_usd === 'number' && Number.isFinite(ev.estimated_usd) && ev.estimated_usd >= 0) {
              preUsd += ev.estimated_usd;
            } else {
              preHasUnpriced = true;
            }
          }
        }
      }

      if (!hasPreLocal) {
        confirmedOtherRaw += preDropPct;
      } else if (!isShortActivationWindow) {
        const continuous = preCycleEvents.length > 0 && hasContinuousLocalCoverage(preCycleEvents, cycle.cycleStartSec, firstPoint.at);
        const { localPart, mixedPart } = attributeLedgerVerifiedGap({
          dropPct: preDropPct,
          gapUsd: preUsd,
          hasUnpriced: preHasUnpriced,
          usdPer1Pct,
          continuousLocalCoverage: continuous,
        });
        observedLocalRaw += localPart;
        unobservedMixedRaw += mixedPart;
      } else {
        burstUsd = preUsd;
        burstHasUnpriced = preHasUnpriced;
        if (preCount > 0) {
          burstUntil = Math.max(firstPoint.at, preMaxEnd) + SERVER_SETTLEMENT_LAG_SEC;
        }
        if (usdPer1Pct !== null && usdPer1Pct > 0 && !burstHasUnpriced) {
          const burstExpectedPct = burstUsd / usdPer1Pct;
          if (shouldTriggerSpikeClip(preDropPct, burstExpectedPct)) {
            const localPart = Math.min(preDropPct, burstExpectedPct);
            observedLocalRaw += localPart;
            unobservedMixedRaw += Math.max(0, preDropPct - localPart);
            burstLocalAwardedPct = localPart;
          } else {
            observedLocalRaw += preDropPct;
            burstLocalAwardedPct = preDropPct;
          }
          burstDropPct = preDropPct;
        } else {
          observedLocalRaw += preDropPct;
          burstLocalAwardedPct = preDropPct;
          burstDropPct = preDropPct;
        }
      }
    }
  }

  // 2. Inter-snapshot drops

  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1]!;
    const curr = pts[i]!;
    const dropFrac = minRemainingSoFar - curr.remaining;
    if (dropFrac <= MIN_DROP_THRESHOLD) continue;
    minRemainingSoFar = curr.remaining;

    const dropPct = dropFrac * 100;
    const gapSec = Math.max(0, curr.at - prev.lastSeenAt);
    const nextPt = pts[i + 1];
    const winEnd = nextPt
      ? Math.min(curr.at + FORWARD_SKEW_BUFFER_SEC, Math.max(curr.at, nextPt.at - 1))
      : curr.at + FORWARD_SKEW_BUFFER_SEC;

    // 存在性判定与计费去重彻底解耦：未消费事件保留前缘 360s（极小尾部补扣回望平坦平台期），已消费事件按跌落量级放宽至 120s/360s
    const isMicroDelayedDrop = dropPct <= MICRO_DELAYED_SETTLEMENT_MAX_DROP_PCT;
    const basePresenceStart = Math.max(
      cycle.cycleStartSec - SERVER_SETTLEMENT_LAG_SEC,
      prev.lastSeenAt - SERVER_SETTLEMENT_LAG_SEC,
    );
    const plateauPresenceStart =
      isMicroDelayedDrop && prev.lastSeenAt > prev.at
        ? Math.max(cycle.cycleStartSec - SERVER_SETTLEMENT_LAG_SEC, curr.at - MAX_PLATEAU_DELAY_SEC, prev.at)
        : basePresenceStart;
    const presenceStart = Math.min(basePresenceStart, plateauPresenceStart);
    const countedLookbackSec = isMicroDelayedDrop ? SERVER_SETTLEMENT_LAG_SEC : STAGGERED_SPLIT_LAG_SEC;
    const countedPresenceStart = Math.max(basePresenceStart, curr.at - countedLookbackSec);

    const gapMatchedEvents: WeeklyAttributionEvent[] = [];
    let hasAnyLocalInPresence = false;
    let newCount = 0;
    let usd = 0;
    let hasUnpriced = false;
    let maxCountedEnd = curr.at;
    for (let idx = 0; idx < attributionEvents.length; idx += 1) {
      const ev = attributionEvents[idx]!;
      if (ev.timestamp_seconds > winEnd) break;
      const evEnd = eventActiveEndSec(ev);
      if (countedIndices.has(idx)) {
        if (evEnd >= countedPresenceStart) {
          hasAnyLocalInPresence = true;
        }
        continue;
      }
      if (evEnd < presenceStart) continue;
      hasAnyLocalInPresence = true;
      countedIndices.add(idx);
      gapMatchedEvents.push(ev);
      newCount += 1;
      if (evEnd > maxCountedEnd) maxCountedEnd = evEnd;
      if (typeof ev.estimated_usd === 'number' && Number.isFinite(ev.estimated_usd) && ev.estimated_usd >= 0) {
        usd += ev.estimated_usd;
      } else {
        hasUnpriced = true;
      }
    }

    if (!hasAnyLocalInPresence) {
      confirmedOtherRaw += dropPct;
      resetBurst();
    } else if (gapSec > SHORT_GAP_SEC) {
      const continuous = gapMatchedEvents.length > 0 && hasContinuousLocalCoverage(gapMatchedEvents, prev.lastSeenAt, curr.at);
      const { localPart, mixedPart } = attributeLedgerVerifiedGap({
        dropPct,
        gapUsd: usd,
        hasUnpriced,
        usdPer1Pct,
        continuousLocalCoverage: continuous,
      });
      observedLocalRaw += localPart;
      unobservedMixedRaw += mixedPart;
      resetBurst();
    } else {
      if (curr.at > burstUntil) {
        resetBurst();
      }
      burstUsd += usd;
      if (hasUnpriced) burstHasUnpriced = true;
      if (newCount > 0) {
        burstUntil = Math.max(burstUntil, Math.max(curr.at, maxCountedEnd) + SERVER_SETTLEMENT_LAG_SEC);
      }

      if (usdPer1Pct !== null && usdPer1Pct > 0 && !burstHasUnpriced) {
        const burstExpectedPct = burstUsd / usdPer1Pct;
        const candidateBurstDropPct = burstDropPct + dropPct;
        if (shouldTriggerSpikeClip(candidateBurstDropPct, burstExpectedPct)) {
          const remainingExpectedPct = Math.max(0, burstExpectedPct - burstLocalAwardedPct);
          const localPart = Math.min(dropPct, remainingExpectedPct);
          observedLocalRaw += localPart;
          unobservedMixedRaw += Math.max(0, dropPct - localPart);
          burstLocalAwardedPct += localPart;
        } else {
          observedLocalRaw += dropPct;
          burstLocalAwardedPct += dropPct;
        }
        burstDropPct += dropPct;
      } else {
        observedLocalRaw += dropPct;
        burstLocalAwardedPct += dropPct;
        burstDropPct += dropPct;
      }
    }
  }

  // 3. Strict sum conservation to 0.1%
  const confirmedOtherUsedPct = round1(clamp(confirmedOtherRaw, 0, totalUsedPct));
  const observedLocalUsedPct = round1(clamp(observedLocalRaw, 0, Math.max(0, totalUsedPct - confirmedOtherUsedPct)));
  const unobservedMixedUsedPct = round1(Math.max(0, totalUsedPct - confirmedOtherUsedPct - observedLocalUsedPct));

  let confidence: WeeklyAttributionConfidence;
  if (unobservedMixedUsedPct === 0) {
    confidence = 'high';
  } else if (unobservedMixedUsedPct / totalUsedPct <= 0.25) {
    confidence = 'medium';
  } else if (observedLocalUsedPct === 0 && confirmedOtherUsedPct === 0) {
    confidence = 'calibrating';
  } else {
    confidence = 'low';
  }

  return finish(observedLocalUsedPct, confirmedOtherUsedPct, unobservedMixedUsedPct, confidence);
}

export function computeAccountWeeklyAttribution(input: {
  accountId?: string | null;
  email: string;
  name?: string | null;
  tier?: string | null;
  quota?: QuotaData | null;
  snapshotStore?: WeeklyQuotaSnapshotStore | null;
  storedAccount?: WeeklyAccountSnapshotRecord | null;
  events: WeeklyAttributionEvent[];
  nowSec?: number;
  includeHistory?: boolean;
}): AccountWeeklyAttribution {
  const nowSec = typeof input.nowSec === 'number' && Number.isFinite(input.nowSec) && input.nowSec > 0
    ? Math.floor(input.nowSec)
    : Math.floor(Date.now() / 1000);
  const includeHistory = input.includeHistory === true;
  const emailLower = input.email.trim().toLowerCase();
  const accountIdTrimmed = typeof input.accountId === 'string' && input.accountId.trim() ? input.accountId.trim() : null;

  const stored = input.storedAccount ?? input.snapshotStore?.getAccountRecord(input.email) ?? null;
  const overview = input.quota ? buildAccountQuotaOverview({ quota: input.quota }, { nowMs: nowSec * 1000 }) : null;
  const sourceDefault = input.quota?.source === 'live' ? 'live' : 'cloud';
  let normalizedGroups: NormalizedGroup[] = [];
  if (input.quota && Array.isArray(input.quota.quota_groups)) {
    try {
      normalizedGroups = normalizeStoredGroups(input.quota.quota_groups, input.quota.last_updated ?? nowSec, sourceDefault);
    } catch {
      normalizedGroups = [];
    }
  }
  const effectiveTier = canonicalTierForMatching(
    input.tier ?? input.quota?.subscription_tier ?? overview?.subscriptionTier ?? stored?.tier
  );

  const liveBuckets = input.quota
    ? extractWeeklyBucketsFromQuota(input.quota, nowSec, {
        allowStale: true,
        requireFutureReset: false,
        overview: overview ?? undefined,
        normalizedGroups,
      })
    : [];
  const liveByPool = new Map<string, ExtractedWeeklyBucket>(liveBuckets.map(b => [b.poolKey, b]));

  const poolKeys = new Set<string>([
    ...Object.keys(stored?.pools ?? {}),
    ...liveByPool.keys(),
  ]);
  const standaloneWeeklyPoolKeys = new Set<string>();
  const preferredCorePoolKeys = new Set<string>();
  for (const pk of poolKeys) {
    if (pk === 'gemini' || pk === 'claude') preferredCorePoolKeys.add(pk);
    else standaloneWeeklyPoolKeys.add(pk);
  }

  // Filter events belonging exclusively to this account and exclude synthetic DBs & Orchestrator
  const eventsByPool = new Map<string, WeeklyAttributionEvent[]>();
  const sortedEvents = [...input.events].sort((a, b) => a.timestamp_seconds - b.timestamp_seconds);
  for (const ev of sortedEvents) {
    if (ev.db_file === 'recovered_session.db' || ev.db_file === 'recovered_enterprise_session.db') continue;
    const evEmailLower = typeof ev.account_email === 'string' ? ev.account_email.trim().toLowerCase() : '';
    const evAccId = typeof ev.account_id === 'string' ? ev.account_id.trim() : '';
    if (!evEmailLower && !evAccId) continue;

    const emailMatches = evEmailLower ? evEmailLower === emailLower : false;
    const idMatches = Boolean(accountIdTrimmed && evAccId === accountIdTrimmed && (!evEmailLower || evEmailLower === emailLower));
    if (!emailMatches && !idMatches) continue;

    const poolKey = mapModelToWeeklyPool({
      model: ev.model,
      modelDisplayName: ev.model_display_name,
      standaloneWeeklyPoolKeys,
      quotaOverview: overview,
      normalizedGroups,
      preferredCorePoolKeys,
    });
    if (!poolKey) continue;

    const bucket = eventsByPool.get(poolKey);
    if (bucket) bucket.push(ev);
    else eventsByPool.set(poolKey, [ev]);
  }

  const maxCyclesToInspect = includeHistory ? MAX_RECENT_CYCLES + 1 : 1;
  const pools: WeeklyPoolAttribution[] = [];

  for (const poolKey of poolKeys) {
    const storedPool = stored?.pools[poolKey];
    const liveBucket = liveByPool.get(poolKey);
    const displayName = liveBucket?.displayName || storedPool?.displayName || defaultPoolDisplayName(poolKey);

    const rawCycles = (storedPool?.cycles ?? [])
      .slice(-maxCyclesToInspect)
      .map(c => ({
        ...c,
        points: c.points.map(p => ({ ...p })),
      }));

    if (liveBucket) {
      const latest = rawCycles[rawCycles.length - 1];
      const lastPt = latest?.points[latest.points.length - 1];
      const sameCycleByReset = Boolean(
        latest &&
        Math.abs(liveBucket.resetTimeSec - latest.resetTimeSec) <= SAME_CYCLE_RESET_TOLERANCE_SEC
      );
      const bucketObs = liveBucket.observedAtSec > 0 ? liveBucket.observedAtSec : nowSec;
      if (sameCycleByReset && latest) {
        if (lastPt) {
          if (bucketObs < lastPt.at) {
            // 忽略早于最新观测点的乱序陈旧响应
          } else if (liveBucket.remaining > lastPt.remaining + POINT_CHANGE_FLOAT_TOLERANCE) {
            if (bucketObs > lastPt.lastSeenAt && !hasMeaningfulRemainingChange(liveBucket.remaining, lastPt.remaining)) {
              lastPt.lastSeenAt = bucketObs;
            }
          } else if (bucketObs === lastPt.at) {
            if (liveBucket.remaining < lastPt.remaining - POINT_CHANGE_FLOAT_TOLERANCE) {
              lastPt.remaining = liveBucket.remaining;
              lastPt.source = liveBucket.source;
            }
          } else if (hasMeaningfulRemainingChange(liveBucket.remaining, lastPt.remaining)) {
            latest.points.push({ at: bucketObs, lastSeenAt: bucketObs, remaining: liveBucket.remaining, source: liveBucket.source });
            latest.points = capCyclePoints(latest.points);
          } else if (bucketObs > lastPt.lastSeenAt) {
            lastPt.lastSeenAt = bucketObs;
          }
        } else {
          latest.points.push({ at: bucketObs, lastSeenAt: bucketObs, remaining: liveBucket.remaining, source: liveBucket.source });
        }
      } else if (!latest || liveBucket.resetTimeSec > latest.resetTimeSec + SAME_CYCLE_RESET_TOLERANCE_SEC) {
        const livePoints: WeeklySnapshotPoint[] = [];
        if (
          typeof storedPool?.lastFullObservedAt === 'number' &&
          Number.isFinite(storedPool.lastFullObservedAt) &&
          storedPool.lastFullObservedAt > 0 &&
          (!latest || storedPool.lastFullObservedAt >= latest.resetTimeSec - SAME_CYCLE_RESET_TOLERANCE_SEC) &&
          storedPool.lastFullObservedAt <= bucketObs &&
          bucketObs - storedPool.lastFullObservedAt <= SHORT_GAP_SEC &&
          liveBucket.remaining < 1 - POINT_CHANGE_FLOAT_TOLERANCE
        ) {
          const anchorAt = storedPool.lastFullObservedAt < bucketObs ? storedPool.lastFullObservedAt : bucketObs - 1;
          livePoints.push({
            at: anchorAt,
            lastSeenAt: anchorAt,
            remaining: 1,
            source: storedPool.lastFullSource || liveBucket.source,
          });
        }
        livePoints.push({ at: bucketObs, lastSeenAt: bucketObs, remaining: liveBucket.remaining, source: liveBucket.source });
        rawCycles.push({
          cycleStartSec: liveBucket.resetTimeSec - WEEK_SEC,
          resetTimeSec: liveBucket.resetTimeSec,
          resetTimeIso: liveBucket.resetTimeIso,
          ...(effectiveTier ? { tier: effectiveTier } : {}),
          points: livePoints,
        });
      }
    }

    if (rawCycles.length === 0) continue;
    const poolEvents = eventsByPool.get(poolKey) ?? [];
    const samples = collectCleanShortSamples(rawCycles, poolEvents, effectiveTier);
    const usdPer1Pct = computeWeightedP70(samples);

    const cyclesToAnalyze = includeHistory ? rawCycles : rawCycles.slice(-1);
    const analyzed = cyclesToAnalyze.map(c => analyzeSingleCycle(c, poolEvents, usdPer1Pct));
    const current = analyzed[analyzed.length - 1];
    if (!current) continue;

    const recentCycles: WeeklyCycleHistoryEntry[] = includeHistory
      ? analyzed.slice(0, -1).slice(-MAX_RECENT_CYCLES).reverse().map(c => ({
          cycleStartSec: c.cycleStartSec,
          resetTimeSec: c.resetTimeSec,
          totalUsedPct: c.totalUsedPct,
          observedLocalUsedPct: c.observedLocalUsedPct,
          confirmedOtherUsedPct: c.confirmedOtherUsedPct,
          unobservedMixedUsedPct: c.unobservedMixedUsedPct,
          localTokens: c.localTokens,
          localRequests: c.localRequests,
          localUsd: c.localUsd,
          sshTokens: c.sshTokens,
          sshRequests: c.sshRequests,
          confidence: c.confidence,
          snapshotCount: c.snapshotCount,
        }))
      : [];

    pools.push({
      poolKey,
      displayName,
      cycleStartSec: current.cycleStartSec,
      resetTimeSec: current.resetTimeSec,
      resetTimeIso: current.resetTimeIso,
      remainingPct: current.remainingPct,
      totalUsedPct: current.totalUsedPct,
      observedLocalUsedPct: current.observedLocalUsedPct,
      confirmedOtherUsedPct: current.confirmedOtherUsedPct,
      unobservedMixedUsedPct: current.unobservedMixedUsedPct,
      localTokens: current.localTokens,
      localRequests: current.localRequests,
      localUsd: current.localUsd,
      unpricedRequests: current.unpricedRequests,
      sshTokens: current.sshTokens,
      sshRequests: current.sshRequests,
      confidence: current.confidence,
      calibrationSamples: samples.length,
      usdPer1Pct,
      snapshotCount: current.snapshotCount,
      firstSnapshotAt: current.firstSnapshotAt,
      recentCycles,
    });
  }

  const orderRank = (k: string) => (k === 'gemini' ? 0 : k === 'claude' ? 1 : k === 'argon' ? 2 : k === 'carbon' ? 3 : 4);
  pools.sort((a, b) => orderRank(a.poolKey) - orderRank(b.poolKey) || a.poolKey.localeCompare(b.poolKey));

  const confirmedOtherPct = round1(pools.reduce((max, p) => Math.max(max, p.confirmedOtherUsedPct), 0));
  return {
    accountId: accountIdTrimmed,
    email: input.email,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(effectiveTier ? { tier: effectiveTier } : {}),
    generatedAtSec: nowSec,
    hasConfirmedOther: confirmedOtherPct >= CONFIRMED_OTHER_HINT_THRESHOLD_PCT,
    confirmedOtherPct,
    pools,
  };
}

export function computeWeeklyEventQueryRange(params: {
  accounts: Array<{ email: string; quota?: QuotaData | null }>;
  snapshotStore?: WeeklyQuotaSnapshotStore | null;
  nowSec?: number;
  includeHistory?: boolean;
}): { startSec: number; endSec: number } | null {
  const nowSec = typeof params.nowSec === 'number' && Number.isFinite(params.nowSec) && params.nowSec > 0
    ? Math.floor(params.nowSec)
    : Math.floor(Date.now() / 1000);
  const includeHistory = params.includeHistory === true;
  const maxCycles = includeHistory ? MAX_RECENT_CYCLES + 1 : 1;

  let earliest: number | null = null;
  let latestEnd = nowSec;

  for (const acc of params.accounts) {
    if (params.snapshotStore) {
      const storeEarliest = params.snapshotStore.getEarliestCycleStartSec(acc.email, maxCycles);
      if (storeEarliest !== null && (earliest === null || storeEarliest < earliest)) {
        earliest = storeEarliest;
      }
      const rec = params.snapshotStore.getAccountRecord(acc.email);
      if (rec) {
        for (const pool of Object.values(rec.pools)) {
          const lastCycle = pool.cycles[pool.cycles.length - 1];
          if (lastCycle && lastCycle.resetTimeSec > latestEnd) latestEnd = lastCycle.resetTimeSec;
        }
      }
    }
    if (acc.quota) {
      const buckets = extractWeeklyBucketsFromQuota(acc.quota, nowSec, { allowStale: true, requireFutureReset: false });
      for (const b of buckets) {
        const start = b.resetTimeSec - WEEK_SEC;
        if (earliest === null || start < earliest) earliest = start;
        if (b.resetTimeSec > latestEnd) latestEnd = b.resetTimeSec;
      }
    }
  }

  if (earliest === null) return null;
  const minFloor = nowSec - MAX_QUERY_LOOKBACK_SEC;
  return {
    startSec: Math.max(minFloor, earliest - SERVER_SETTLEMENT_LAG_SEC - MAX_EVENT_ACTIVE_DURATION_SEC),
    endSec: Math.min(latestEnd + SERVER_SETTLEMENT_LAG_SEC, nowSec + WEEK_SEC + SERVER_SETTLEMENT_LAG_SEC),
  };
}
