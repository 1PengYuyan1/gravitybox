import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Server } from 'lucide-react';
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
  historyLoaded: boolean;
  onRequestLoad: (includeHistory: boolean) => void;
  locale: ResolvedLocale;
  isDark: boolean;
  t: (key: string, params?: Record<string, string | number>, fallback?: string) => string;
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
  const cycleStartText = formatShortDateTime(pool.cycleStartSec);
  const cycleEndText = formatShortDateTime(pool.resetTimeSec);

  const totalUsed = Math.max(0, Math.min(100, pool.totalUsedPct));
  const observedLocal = Math.max(0, Math.min(totalUsed, pool.observedLocalUsedPct));
  const confirmedOther = Math.max(0, Math.min(totalUsed - observedLocal, pool.confirmedOtherUsedPct));
  const unobservedMixed = Math.max(0, Math.min(totalUsed - observedLocal - confirmedOther, pool.unobservedMixedUsedPct));

  const otherColor = isDark ? '#f59e0b' : '#d97706';
  const mixedColor = isDark ? '#71717a' : '#a1a1aa';
  const brandFallback =
    pool.poolKey.toLowerCase() === 'claude' ? 'Claude/GPT' : pool.displayName || pool.poolKey;

  return (
    <div
      className="gb-subcard"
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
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
          {t('weekly_attribution.pool.remaining', { pct: formatPctNumber(pool.remainingPct) })}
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
      <div
        className="tabular"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 10,
        }}
      >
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
  historyLoaded,
  onRequestLoad,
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
      const aActive = a.isActive || isMatchingAccount(a, activeAccountId, activeEmail) ? 1 : 0;
      const bActive = b.isActive || isMatchingAccount(b, activeAccountId, activeEmail) ? 1 : 0;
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
      const maxOther = pools.reduce((m, p) => Math.max(m, p.confirmedOtherUsedPct ?? 0), 0);
      const maxMixed = pools.reduce((m, p) => Math.max(m, p.unobservedMixedUsedPct ?? 0), 0);
      const topPool = pools.reduce(
        (best, p) => (p.totalUsedPct > best.totalUsedPct ? p : best),
        pools[0],
      );
      const localPct = formatPctNumber(topPool.observedLocalUsedPct);
      if (maxOther >= 1.0) {
        return {
          hasAmberDot: true,
          text: t('weekly_attribution.collapsed.summary_other', {
            localPct,
            otherPct: formatPctNumber(maxOther),
          }),
        };
      }
      if (maxMixed >= 1.0) {
        return {
          hasAmberDot: false,
          text: t('weekly_attribution.collapsed.summary_mixed', {
            localPct,
            mixedPct: formatPctNumber(maxMixed),
          }),
        };
      }
      return {
        hasAmberDot: false,
        text: t('weekly_attribution.collapsed.summary_single', { localPct }),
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

  const historyRows: WeeklyCycleHistoryEntry[] = useMemo(() => {
    if (!currentAccount || !historyLoaded) return [];
    return currentAccount.pools[0]?.recentCycles ?? [];
  }, [currentAccount, historyLoaded]);

  const handleToggleHeader = () => {
    const next = !expanded;
    onExpandedChange(next);
    if (next && accounts.length === 0 && !loading) {
      onRequestLoad(historyLoaded);
    }
  };

  const identity = currentAccount
    ? displayAccountIdentity(currentAccount.name, currentAccount.email, locale, privacyMasked)
    : null;
  const currentTier = currentAccount ? normalizeTier(currentAccount.tier, locale) : '';
  const currentIsActive = currentAccount
    ? Boolean(currentAccount.isActive || isMatchingAccount(currentAccount, activeAccountId, activeEmail))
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
        aria-expanded={expanded}
        aria-label={t(expanded ? 'weekly_attribution.collapsed.collapse_a11y' : 'weekly_attribution.collapsed.expand_a11y')}
        onClick={handleToggleHeader}
        style={{
          width: '100%',
          minHeight: 26,
          border: 'none',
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
                background: isDark ? '#f59e0b' : '#d97706',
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

          {loading && accounts.length === 0 ? (
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              {t('usage_log.loading')}
            </div>
          ) : !currentAccount ? (
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              {t('weekly_attribution.confidence.none')}
            </div>
          ) : (
            <>
              {/* Multi-account Switcher */}
              {selectedAccountId === 'all' && eligibleAccounts.length > 1 && (
                <div className="gb-segmented" style={{ alignSelf: 'flex-start' }}>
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
                    {currentAccount.name &&
                    identity.email &&
                    currentAccount.name.toLowerCase() !== currentAccount.email.toLowerCase()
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

              {/* On-demand History Toggle & Rows */}
              {!historyLoaded ? (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setHistoryOpen(true);
                    onRequestLoad(true);
                  }}
                  style={{
                    alignSelf: 'flex-start',
                    border: 'none',
                    background: 'transparent',
                    padding: 0,
                    fontFamily: 'inherit',
                    fontSize: 11.5,
                    fontWeight: 500,
                    color: 'var(--blue)',
                    cursor: loading ? 'default' : 'pointer',
                  }}
                >
                  {t('weekly_attribution.history.load_btn')}
                </button>
              ) : historyRows.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => setHistoryOpen((prev) => !prev)}
                    style={{
                      alignSelf: 'flex-start',
                      border: 'none',
                      background: 'transparent',
                      padding: 0,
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
                      {historyRows.map((entry) => {
                        const startStr = formatShortDateTime(entry.cycleStartSec);
                        const endStr = formatShortDateTime(entry.resetTimeSec);
                        const summary = [
                          t('weekly_attribution.history.total_used', {
                            pct: formatPctNumber(entry.totalUsedPct),
                          }),
                          t('weekly_attribution.history.local_used', {
                            pct: formatPctNumber(entry.observedLocalUsedPct),
                          }),
                          t('weekly_attribution.history.others_used', {
                            pct: formatPctNumber(entry.confirmedOtherUsedPct),
                          }),
                          t('weekly_attribution.history.mixed_used', {
                            pct: formatPctNumber(entry.unobservedMixedUsedPct),
                          }),
                        ].join(' · ');
                        return (
                          <div
                            key={`${entry.cycleStartSec}-${entry.resetTimeSec}`}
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
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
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
