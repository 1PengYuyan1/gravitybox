import type { EnvironmentNode } from './types';

export type SshHostState = 'online' | 'auth_expired' | 'offline_recent' | 'historical_only';

export interface NormalizedSshEnv {
  id: string;
  hostLabel: string;
  state: SshHostState;
  windowCount: number;
  email: string;
  name: string;
  tier: string;
  matchedLocalAccountId?: string;
  lastError: string;
  quotaLastUpdated: number;
  lastUsageSyncedAt: number;
  focused: boolean;
  raw: EnvironmentNode;
}

export function normalizeSshState(env: EnvironmentNode): SshHostState {
  const rec = env as Record<string, unknown>;
  const raw = String(env.lifecycleState ?? rec.lifecycle_state ?? env.state ?? '')
    .trim()
    .toLowerCase();
  if (raw === 'auth_expired') return 'auth_expired';
  if (raw === 'historical_only') return 'historical_only';
  if (raw === 'disconnected' || raw === 'offline_recent' || raw === 'offline') return 'offline_recent';
  if (raw === 'online' || raw === 'connected') return 'online';
  if (env.online === false) return 'offline_recent';
  return 'online';
}

export function cleanSshHostLabel(raw: string | undefined, fallback: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/^ssh:\s*/i, '')
    .replace(/^host:\s*/i, '')
    .trim();
  return cleaned || fallback;
}

export function toEpochMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < 10_000_000_000 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 10_000_000_000 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

export function normalizeSshEnvironment(env: EnvironmentNode, remoteFallback: string): NormalizedSshEnv {
  const rec = env as Record<string, unknown>;
  const quotaObj =
    rec.quota && typeof rec.quota === 'object' ? (rec.quota as Record<string, unknown>) : null;
  const id = String(env.environmentId ?? env.id ?? env.remoteKey ?? '').trim();
  const hostLabel = cleanSshHostLabel(
    env.hostLabel ?? env.host_label ?? env.label ?? id,
    remoteFallback,
  );
  const state = normalizeSshState({
    ...env,
    lifecycleState:
      env.lifecycleState ?? (rec.lifecycle_state as EnvironmentNode['lifecycleState']),
  });
  const quotaLastUpdated = toEpochMs(
    rec.lastQuotaObservedAt ??
      rec.last_quota_observed_at ??
      env.quotaLastUpdated ??
      env.observedAt ??
      quotaObj?.last_updated ??
      quotaObj?.lastUpdated,
  );
  const lastUsageSyncedAt = toEpochMs(
    env.lastUsageSyncedAt ?? rec.last_synced_at ?? rec.lastSyncedAt,
  );
  const flattenedRaw: EnvironmentNode = quotaObj ? { ...quotaObj, ...env } : env;

  return {
    id,
    hostLabel,
    state,
    windowCount: Number(env.windowCount ?? rec.window_count ?? 0) || 0,
    email: String(
      rec.accountEmail ?? rec.account_email ?? env.email ?? quotaObj?.email ?? '',
    ).trim(),
    name: String(
      rec.accountName ?? rec.account_name ?? env.name ?? quotaObj?.name ?? '',
    ).trim(),
    tier: String(
      env.tier ?? quotaObj?.tier ?? quotaObj?.subscription_tier ?? rec.subscriptionTier ?? rec.subscription_tier ?? '',
    ).trim(),
    matchedLocalAccountId:
      String(env.matchedLocalAccountId ?? rec.matched_local_account_id ?? '').trim() || undefined,
    lastError: String(env.lastError ?? rec.last_error ?? '').trim(),
    quotaLastUpdated,
    lastUsageSyncedAt,
    focused: env.focused === true,
    raw: flattenedRaw,
  };
}

export function sshStateSortOrder(state: SshHostState): number {
  switch (state) {
    case 'online':
      return 3;
    case 'auth_expired':
      return 2;
    case 'offline_recent':
      return 1;
    case 'historical_only':
      return 0;
  }
}

export function sshStatePillClass(state: SshHostState): string {
  switch (state) {
    case 'online':
      return 'gb-pill-success';
    case 'auth_expired':
      return 'gb-pill-warning';
    case 'offline_recent':
    case 'historical_only':
      return 'gb-pill-neutral';
  }
}

export function sshStateI18nKey(state: SshHostState): string {
  return `ssh.picker.state.${state}`;
}

/**
 * Redact credentials from a proxy URL before rendering in UI text or diagnostics.
 * Example: http://user:pass@127.0.0.1:7890 -> http://***@127.0.0.1:7890
 */
export function redactProxyUrl(raw: string | null | undefined): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  const schemeIdx = trimmed.indexOf('://');
  const schemePrefix = schemeIdx >= 0 ? trimmed.slice(0, schemeIdx + 3) : '';
  const rest = schemeIdx >= 0 ? trimmed.slice(schemeIdx + 3) : trimmed;
  const slashIdx = rest.search(/[/?#]/);
  const authority = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
  const suffix = slashIdx >= 0 ? rest.slice(slashIdx) : '';
  const atIdx = authority.lastIndexOf('@');
  if (atIdx < 0) return trimmed;
  return `${schemePrefix}***@${authority.slice(atIdx + 1)}${suffix}`;
}
