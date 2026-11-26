import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCw, Server } from 'lucide-react';
import { BrandIcons } from './ModelIcon';
import { TierBadge } from './TierBadge';
import {
  displayAccountIdentity,
  formatCompactTokens,
  formatInteger,
  formatShortDateTime,
  normalizeTier,
} from '../lib/format';
import { formatPctNumber } from '../lib/quota';
import type { ResolvedLocale } from '../lib/i18n';
import type {
  AccountWeeklyAttribution,
  WeeklyAttributionConfidence,
  WeeklyCycleHistoryEntry,
  WeeklyOtherClientHint,
  WeeklyPoolAttribution,
} from '../lib/types';

export interface WeeklyQuotaUsageCardProps {
  accounts: AccountWeeklyAttribution[];
  externalHint?: WeeklyOtherClientHint | null;
  selectedAccountId: string;
  selectedAccountEmail?: string;
  activeAccountId?: string;
  activeEmail?: string;
  privacyMasked: boolean;
  expanded: boolean;
  onExpandedChange: (next: boolean) => void;
  loading: boolean;
  error?: string | null;
  historyLoaded: boolean;
  onRequestLoad: (includeHistory: boolean) => void;
  onRetry?: () => void;
  locale: ResolvedLocale;
  isDark: boolean;
  t: (key: string, params?: Record<string, string | number>, fallback?: string) => string;
}

function clampPct(raw: number | undefined | null): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(100, raw));
}

function resolveAccountActive(
  acc: AccountWeeklyAttribution,
  activeAccountId?: string,
  activeEmail?: string,
): boolean {
  if (typeof acc.isActive === 'boolean') return acc.isActive;
  return isMatchingAccount(acc, activeAccountId, activeEmail);
}

function confidencePillClass(confidence: WeeklyAttributionConfidence): string {
  switch (confidence) {
    case 'high':
      return 'gb-pill-blue';
    case 'medium':
      return 'gb-pill-warning';
    case 'low':
    case 'calibrating':
    case 'none':
    default:
      return 'gb-pill-neutral';
  }
}

function accountStableKey(acc: AccountWeeklyAttribution): string {
  const id = (acc.accountId ?? '').trim();
  if (id) return `id:${id}`;
  return `email:${acc.email.trim().toLowerCase()}`;
}

function isMatchingAccount(
  acc: AccountWeeklyAttribution,
  targetId?: string,
  targetEmail?: string,
): boolean {
  const cleanId = (targetId ?? '').trim();
  const cleanEmail = (targetEmail ?? '').trim().toLowerCase();
  if (cleanId && acc.accountId && acc.accountId === cleanId) return true;
  if (cleanEmail && acc.email && acc.email.trim().toLowerCase() === cleanEmail) return true;
  return false;
}

function PoolBreakdownTile({
  pool,
  locale,
  isDark,
  t,
}: {
  pool: WeeklyPoolAttribution;
  locale: ResolvedLocale;
  isDark: boolean;
  t: (key: string, params?: Record<string, string | number>, fallback?: string) => string;
}) {
  const cycleStartText = pool.cycleStartSec > 0 ? formatShortDateTime(pool.cycleStartSec) : '';
  const cycleEndText = pool.resetTimeSec > 0 ? formatShortDateTime(pool.resetTimeSec) : '';

  const totalUsed = clampPct(pool.totalUsedPct);
  const observedLocal = Math.min(totalUsed, clampPct(pool.observedLocalUsedPct));
  const confirmedOther = Math.min(totalUsed - observedLocal, clampPct(pool.confirmedOtherUsedPct));
  const unobservedMixed = Math.min(
    totalUsed - observedLocal - confirmedOther,
    clampPct(pool.unobservedMixedUsedPct),
  );

  const otherColor = 'var(--weekly-other)';
  const mixedColor = 'var(--weekly-mixed)';
  const brandFallback =
    pool.poolKey.toLowerCase() === 'claude' ? 'Claude/GPT' : pool.displayName || pool.poolKey;

  const sshPart =
    (pool.sshRequests ?? 0) > 0
      ? t('weekly_attribution.tooltip.ssh_part', {
          requests: formatInteger(pool.sshRequests ?? 0, locale),
          tokens: formatCompactTokens(pool.sshTokens ?? 0, locale, true),
        })
      : '';
  const poolTooltip = [
    cycleStartText && cycleEndText
      ? t('weekly_attribution.tooltip.cycle', { start: cycleStartText, end: cycleEndText })
      : '',
    t('weekly_attribution.tooltip.local_usage', {
      tokens: formatCompactTokens(pool.localTokens, locale, true),
      requests: formatInteger(pool.localRequests, locale),
      sshPart,
    }),
    t('weekly_attribution.tooltip.confidence', {
      confidence: t(`weekly_attribution.confidence.${pool.confidence}`),
      samples: pool.calibrationSamples,
      snapshots: pool.snapshotCount,
    }),
    t('weekly_attribution.tooltip.passive_note'),
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <div
      className="gb-subcard"
      title={poolTooltip}
      style={{
        padding: '12px 13px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        minWidth: 0,
      }}
    >
      {/* Pool Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flexWrap: 'wrap' }}>
          <BrandIcons fallbackName={brandFallback} size={15} isDark={isDark} />
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: 'var(--text)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {pool.displayName || pool.poolKey}
          </span>
          {cycleStartText && cycleEndText && (
            <span className="tabular" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {t('weekly_attribution.card.cycle_window', { start: cycleStartText, end: cycleEndText })}
            </span>
          )}
          <span className={`gb-pill ${confidencePillClass(pool.confidence)}`} style={{ height: 18, fontSize: 10 }}>
            {t(`weekly_attribution.confidence.${pool.confidence}`)}
          </span>
        </div>

        <div className="tabular" style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text)' }}>
          {t('weekly_attribution.pool.official_used')} {formatPctNumber(totalUsed)}% ·{' '}
          {t('weekly_attribution.pool.remaining', { pct: formatPctNumber(clampPct(pool.remainingPct)) })}
        </div>
      </div>

      {/* 3-Tier Stacked Progress Bar */}
      <div
        role="progressbar"
        aria-valuenow={Math.round(totalUsed)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${t('weekly_attribution.pool.official_used')} ${formatPctNumber(totalUsed)}%`}
        style={{
          height: 8,
          borderRadius: 999,
          background: 'var(--track)',
          overflow: 'hidden',
          display: 'flex',
        }}
      >
        {observedLocal > 0.05 && (
          <div
            className="gb-quota-fill"
            style={{
              width: `${observedLocal}%`,
              height: '100%',
              background: 'var(--blue-bright)',
              transition: 'width 260ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        )}
        {confirmedOther > 0.05 && (
          <div
            className="gb-quota-fill"
            style={{
              width: `${confirmedOther}%`,
              height: '100%',
              background: otherColor,
              transition: 'width 260ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        )}
        {unobservedMixed > 0.05 && (
          <div
            className="gb-quota-fill"
            style={{
              width: `${unobservedMixed}%`,
              height: '100%',
              background: mixedColor,
              transition: 'width 260ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        )}
      </div>

      {/* 3-Tier Summary Chips */}
      <div className="tabular gb-weekly-tiers-grid">
        {[
          {
            key: 'observed_local',
            color: 'var(--blue-bright)',
            pct: observedLocal,
            label: t('weekly_attribution.tier.observed_local'),
          },
          {
            key: 'confirmed_other',
            color: otherColor,
            pct: confirmedOther,
            label: t('weekly_attribution.tier.confirmed_other'),
          },
          {
            key: 'unobserved_mixed',
            color: mixedColor,
            pct: unobservedMixed,
            label: t('weekly_attribution.tier.unobserved_mixed'),
          },
        ].map((tier) => (
          <div key={tier.key} style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: tier.color,
                flexShrink: 0,
              }}
            />
            <span
              style={{
                fontSize: 11,
                color: 'var(--text-secondary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {tier.label}
            </span>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text)', flexShrink: 0 }}>
              {formatPctNumber(tier.pct)}%
            </span>
          </div>
        ))}
      </div>

      {/* Local Ledger Meta */}
      <div
        className="tabular"
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          fontSize: 10.5,
          color: 'var(--text-secondary)',
        }}
      >
        <span>
          {t('weekly_attribution.pool.tokens_label')}:{' '}
          <strong style={{ color: 'var(--text)', fontWeight: 600 }}>
            {formatCompactTokens(pool.localTokens, locale, true)}
          </strong>
        </span>
        <span>·</span>
        <span>
          {t('weekly_attribution.pool.requests_label')}:{' '}
          <strong style={{ color: 'var(--text)', fontWeight: 600 }}>
            {t('weekly_attribution.pool.requests_value', {
              count: formatInteger(pool.localRequests, locale),
            })}
          </strong>
        </span>
        <span>·</span>
        <span>
          {t('weekly_attribution.pool.samples_meta', {
            samples: pool.calibrationSamples,
            snapshots: pool.snapshotCount,
          })}
        </span>
        {pool.unpricedRequests > 0 && (
          <>
            <span>·</span>
            <span style={{ color: 'var(--warning)' }}>
              {t('weekly_attribution.pool.unpriced_note', {
                count: formatInteger(pool.unpricedRequests, locale),
              })}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

export function WeeklyQuotaUsageCard({
  accounts,
  externalHint,
  selectedAccountId,
  selectedAccountEmail,
  activeAccountId,
  activeEmail,
  privacyMasked,
  expanded,
  onExpandedChange,
  loading,
  error,
  historyLoaded,
  onRequestLoad,
  onRetry,
  locale,
  isDark,
  t,
}: WeeklyQuotaUsageCardProps) {
  const [chosenAccountKey, setChosenAccountKey] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);

  const eligibleAccounts = useMemo(() => {
    if (selectedAccountId === 'unattributed') return [];
    const withWeekly = accounts.filter((acc) => Array.isArray(acc.pools) && acc.pools.length > 0);
    if (selectedAccountId && selectedAccountId !== 'all') {
      return withWeekly.filter((acc) => isMatchingAccount(acc, selectedAccountId, selectedAccountEmail));
    }
    return [...withWeekly].sort((a, b) => {
      const aActive = resolveAccountActive(a, activeAccountId, activeEmail) ? 1 : 0;
      const bActive = resolveAccountActive(b, activeAccountId, activeEmail) ? 1 : 0;
      return bActive - aActive;
    });
  }, [accounts, activeAccountId, activeEmail, selectedAccountEmail, selectedAccountId]);

  const currentAccount =
    (selectedAccountId === 'all' && chosenAccountKey
      ? eligibleAccounts.find((acc) => accountStableKey(acc) === chosenAccountKey)
      : undefined) ?? eligibleAccounts[0];

  const collapsedSummary = useMemo(() => {
    if (currentAccount && currentAccount.pools.length > 0) {
      const pools = currentAccount.pools;
      // Pick one focus pool (confirmed other >= 1% prioritized, else highest totalUsedPct) so local + other stay consistent
      const otherPools = pools.filter((p) => clampPct(p.confirmedOtherUsedPct) >= 1.0);
      const focusPool =
        otherPools.length > 0
          ? otherPools.reduce(
              (best, p) => (clampPct(p.confirmedOtherUsedPct) > clampPct(best.confirmedOtherUsedPct) ? p : best),
              otherPools[0],
            )
          : pools.reduce(
              (best, p) => (clampPct(p.totalUsedPct) > clampPct(best.totalUsedPct) ? p : best),
              pools[0],
            );
      const poolPrefix = pools.length > 1 ? `${focusPool.displayName || focusPool.poolKey} · ` : '';
      const localPct = formatPctNumber(clampPct(focusPool.observedLocalUsedPct));
      const otherPct = clampPct(focusPool.confirmedOtherUsedPct);
      const mixedPct = clampPct(focusPool.unobservedMixedUsedPct);
      if (otherPct >= 1.0) {
        return {
          hasAmberDot: true,
          text: `${poolPrefix}${t('weekly_attribution.collapsed.summary_other', {
            localPct,
            otherPct: formatPctNumber(otherPct),
          })}`,
        };
      }
      if (mixedPct >= 1.0) {
        return {
          hasAmberDot: false,
          text: `${poolPrefix}${t('weekly_attribution.collapsed.summary_mixed', {
            localPct,
            mixedPct: formatPctNumber(mixedPct),
          })}`,
        };
      }
      return {
        hasAmberDot: false,
        text: `${poolPrefix}${t('weekly_attribution.collapsed.summary_single', { localPct })}`,
      };
    }

    if (externalHint?.hasConfirmedOther && externalHint.confirmedOtherPct >= 1.0) {
      return {
        hasAmberDot: true,
        text: t('weekly_attribution.hint.confirmed_other', {
          pct: formatPctNumber(externalHint.confirmedOtherPct),
        }),
      };
    }

    return { hasAmberDot: false, text: '' };
  }, [currentAccount, externalHint, t]);

  // PE-01: Aggregate all pools using real field `pool.displayName` and sort descending by cycleStartSec
  const historyRows: Array<{ poolKey: string; poolName: string; entry: WeeklyCycleHistoryEntry }> = useMemo(() => {
    if (!currentAccount || !historyLoaded) return [];
    return currentAccount.pools
      .flatMap((pool) =>
        (pool.recentCycles ?? []).map((entry) => ({
          poolKey: pool.poolKey,
          poolName: pool.displayName || pool.poolKey,
          entry,
        })),
      )
      .sort((a, b) => (b.entry.cycleStartSec ?? 0) - (a.entry.cycleStartSec ?? 0));
  }, [currentAccount, historyLoaded]);

  // PE-01: Unified single-effect fetch in UsagePage — never duplicate-fire onRequestLoad here
  const handleToggleHeader = () => {
    onExpandedChange(!expanded);
  };

  const identity = currentAccount
    ? displayAccountIdentity(currentAccount.name, currentAccount.email, locale, privacyMasked)
    : null;
  const trimmedAccountName = (currentAccount?.name ?? '').trim();
  const currentTier = currentAccount ? normalizeTier(currentAccount.tier, locale) : '';
  const currentIsActive = currentAccount
    ? resolveAccountActive(currentAccount, activeAccountId, activeEmail)
    : false;
  const totalSshReqs = currentAccount
    ? currentAccount.pools.reduce((sum, p) => sum + (p.sshRequests ?? 0), 0)
    : 0;
  const totalSshTokens = currentAccount
    ? currentAccount.pools.reduce((sum, p) => sum + (p.sshTokens ?? 0), 0)
    : 0;

  return (
    <div className="gb-card" style={{ padding: 15, display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Collapsible Header Button */}
      <button
        type="button"
        className="gb-focusable"
        aria-expanded={expanded}
        aria-label={t(expanded ? 'weekly_attribution.collapsed.collapse_a11y' : 'weekly_attribution.collapsed.expand_a11y')}
        onClick={handleToggleHeader}
        style={{
          width: '100%',
          minHeight: 26,
          border: 'none',
          borderRadius: 6,
          background: 'transparent',
          padding: 0,
          margin: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          cursor: 'pointer',
          color: 'inherit',
          fontFamily: 'inherit',
          textAlign: 'left',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {expanded ? (
            <ChevronDown size={13} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
          ) : (
            <ChevronRight size={13} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
          )}
          <span style={{ fontSize: 13, fontWeight: 600 }}>{t('weekly_attribution.card.title')}</span>
          <span className="gb-pill gb-pill-neutral" style={{ height: 18, fontSize: 10 }}>
            {t('weekly_attribution.card.passive_badge')}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {collapsedSummary.hasAmberDot && (
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: 'var(--weekly-other)',
                flexShrink: 0,
              }}
            />
          )}
          {collapsedSummary.text && (
            <span
              className="tabular"
              style={{
                fontSize: 11.5,
                color: collapsedSummary.hasAmberDot ? 'var(--warning)' : 'var(--text-secondary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {collapsedSummary.text}
            </span>
          )}
        </div>
      </button>

      {/* Lazy Expanded Body */}
      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="gb-divider" />

          {loading && !currentAccount ? (
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              {t('usage_log.loading')}
            </div>
          ) : !currentAccount && error ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11.5, color: 'var(--warning)' }}>{error}</span>
              {onRetry && (
                <button
                  type="button"
                  className="gb-btn gb-btn-sm"
                  disabled={loading}
                  onClick={onRetry}
                >
                  <RotateCw size={11} className={loading ? 'gb-spin' : undefined} />
                  <span>{t('about.status.retry_meta')}</span>
                </button>
              )}
            </div>
          ) : !currentAccount ? (
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              {t('weekly_attribution.confidence.none')}
            </div>
          ) : (
            <>
              {/* Multi-account Switcher */}
              {selectedAccountId === 'all' && eligibleAccounts.length > 1 && (
                <div className="gb-segmented" style={{ alignSelf: 'flex-start', maxWidth: '100%', overflowX: 'auto' }}>
                  {eligibleAccounts.map((acc) => {
                    const key = accountStableKey(acc);
                    const selected = key === accountStableKey(currentAccount);
                    const maskedName = displayAccountIdentity(acc.name, acc.email, locale, privacyMasked).name;
                    return (
                      <button
                        key={key}
                        type="button"
                        className={`gb-segmented-btn ${selected ? 'active' : ''}`}
                        onClick={() => setChosenAccountKey(key)}
                      >
                        {maskedName}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Account Header */}
              {identity && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text)' }}>
                    {trimmedAccountName &&
                    identity.email &&
                    trimmedAccountName.toLowerCase() !== currentAccount.email.trim().toLowerCase()
                      ? locale === 'en'
                        ? `${identity.name} (${identity.email})`
                        : `${identity.name}（${identity.email}）`
                      : identity.email || identity.name}
                  </span>
                  {currentTier && <TierBadge tier={currentTier} />}
                  {currentIsActive && (
                    <span className="gb-pill gb-pill-blue" style={{ height: 18, fontSize: 10 }}>
                      {t('weekly_attribution.card.active_badge')}
                    </span>
                  )}
                  {totalSshReqs > 0 && (
                    <span
                      className="gb-pill gb-pill-blue"
                      style={{ height: 18, fontSize: 10 }}
                      title={t('weekly_attribution.card.ssh_tooltip', {
                        requests: formatInteger(totalSshReqs, locale),
                        tokens: formatCompactTokens(totalSshTokens, locale, true),
                      })}
                    >
                      <Server size={10} />
                      <span>{t('weekly_attribution.card.ssh_badge')}</span>
                    </span>
                  )}
                </div>
              )}

              {/* Weekly Pools */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {currentAccount.pools.map((pool) => (
                  <PoolBreakdownTile
                    key={`${accountStableKey(currentAccount)}::${pool.poolKey}`}
                    pool={pool}
                    locale={locale}
                    isDark={isDark}
                    t={t}
                  />
                ))}
              </div>

              {/* Inline error banner when current-week pools are visible (e.g. history load failed) */}
              {error && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11.5, color: 'var(--warning)' }}>{error}</span>
                  {onRetry && (
                    <button
                      type="button"
                      className="gb-btn gb-btn-sm"
                      disabled={loading}
                      onClick={onRetry}
                    >
                      <RotateCw size={11} className={loading ? 'gb-spin' : undefined} />
                      <span>{t('about.status.retry_meta')}</span>
                    </button>
                  )}
                </div>
              )}

              {/* On-demand History Toggle & Rows */}
              {!historyLoaded ? (
                <button
                  type="button"
                  className="gb-focusable"
                  disabled={loading}
                  onClick={() => {
                    setHistoryOpen(true);
                    onRequestLoad(true);
                  }}
                  style={{
                    alignSelf: 'flex-start',
                    border: 'none',
                    borderRadius: 4,
                    background: 'transparent',
                    padding: '2px 0',
                    fontFamily: 'inherit',
                    fontSize: 11.5,
                    fontWeight: 500,
                    color: 'var(--blue)',
                    cursor: loading ? 'default' : 'pointer',
                  }}
                >
                  {loading ? t('usage_log.loading') : t('weekly_attribution.history.load_btn')}
                </button>
              ) : historyRows.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <button
                    type="button"
                    className="gb-focusable"
                    onClick={() => setHistoryOpen((prev) => !prev)}
                    style={{
                      alignSelf: 'flex-start',
                      border: 'none',
                      borderRadius: 4,
                      background: 'transparent',
                      padding: '2px 0',
                      fontFamily: 'inherit',
                      fontSize: 11.5,
                      fontWeight: 500,
                      color: 'var(--blue)',
                      cursor: 'pointer',
                    }}
                  >
                    {t(
                      historyOpen
                        ? 'weekly_attribution.history.toggle_expanded'
                        : 'weekly_attribution.history.toggle_collapsed',
                      { count: historyRows.length },
                    )}
                  </button>

                  {historyOpen && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {historyRows.map(({ poolKey, poolName, entry }) => {
                        const startStr = entry.cycleStartSec > 0 ? formatShortDateTime(entry.cycleStartSec) : '--';
                        const endStr = entry.resetTimeSec > 0 ? formatShortDateTime(entry.resetTimeSec) : '--';
                        const summary = [
                          t('weekly_attribution.history.total_used', {
                            pct: formatPctNumber(clampPct(entry.totalUsedPct)),
                          }),
                          t('weekly_attribution.history.local_used', {
                            pct: formatPctNumber(clampPct(entry.observedLocalUsedPct)),
                          }),
                          t('weekly_attribution.history.others_used', {
                            pct: formatPctNumber(clampPct(entry.confirmedOtherUsedPct)),
                          }),
                          t('weekly_attribution.history.mixed_used', {
                            pct: formatPctNumber(clampPct(entry.unobservedMixedUsedPct)),
                          }),
                        ].join(' · ');
                        return (
                          <div
                            key={`${poolKey}-${entry.cycleStartSec}-${entry.resetTimeSec}`}
                            className="tabular"
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 10,
                              flexWrap: 'wrap',
                              fontSize: 11,
                              color: 'var(--text-secondary)',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
                              {currentAccount.pools.length > 1 && (
                                <span className="gb-pill gb-pill-neutral" style={{ height: 17, fontSize: 9.5, padding: '0 6px' }}>
                                  {poolName}
                                </span>
                              )}
                              <span style={{ fontWeight: 600, color: 'var(--text)' }}>
                                {t('weekly_attribution.history.row_summary', {
                                  start: startStr,
                                  end: endStr,
                                })}
                              </span>
                              <span>{summary}</span>
                            </div>
                            <span style={{ fontSize: 10.5 }}>
                              {t('weekly_attribution.history.metrics', {
                                tokens: formatCompactTokens(entry.localTokens, locale, true),
                                requests: formatInteger(entry.localRequests, locale),
                              })}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}

              {/* Passive Note Footer */}
              <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                {t('weekly_attribution.card.footer_note')}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
