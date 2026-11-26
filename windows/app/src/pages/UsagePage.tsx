import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart2, Download, FileText, RotateCw, Server, Tag, Users } from 'lucide-react';
import { DONUT_PALETTE, DonutChart, type DonutSlice } from '../components/DonutChart';
import { BrandIcons } from '../components/ModelIcon';
import { TrendChart, type TrendBarPoint } from '../components/TrendChart';
import { WeeklyQuotaUsageCard } from '../components/WeeklyQuotaUsageCard';
import { useApp } from '../context/AppContext';
import {
  defaultCustomDateRange,
  foldThinkingVariants,
  formatAccountOptionLabel,
  formatCompactTokens,
  formatInteger,
  formatLocalIsoDate,
  formatOutputTps,
  formatUsd,
  localizedModelLabel,
  normalizeEffortModelRows,
  parseHourIndex,
  sortModelsByUsage,
  thinkingEffortDisplayLabel,
  usageScopeText,
} from '../lib/format';
import {
  normalizeSshEnvironment,
  sshStateSortOrder,
} from '../lib/ssh';
import { pickSaveJsonPath, saveJsonFile } from '../lib/tauri';
import type {
  AccountWeeklyAttribution,
  AvailableAccountUsageOption,
  UsagePeriodKey,
  UsageSummaryReply,
} from '../lib/types';
import { PricingSyncModal } from '../sheets/PricingSyncModal';
import { UsageLogModal } from '../sheets/UsageLogModal';

const PERIODS: UsagePeriodKey[] = ['today', '7d', '30d', 'all', 'custom'];

export function UsagePage() {
  const {
    t,
    locale,
    isDark,
    config,
    reachable,
    status,
    accounts,
    activeAccountId,
    weeklyAttributionList,
    weeklyAttributionLoading,
    usageByPeriod,
    usageLoading,
    usageErrors,
    sshEnvironments,
    remoteSyncing,
    fetchUsage,
    fetchWeeklyAttribution,
    refreshRemoteEnvironments,
    showToast,
  } = useApp();

  const [period, setPeriod] = useState<UsagePeriodKey>('today');
  const [{ startDate: defaultStart, endDate: defaultEnd }] = useState(() => defaultCustomDateRange());
  const [customStartDate, setCustomStartDate] = useState<string>(defaultStart);
  const [customEndDate, setCustomEndDate] = useState<string>(defaultEnd);
  const [effortSplit, setEffortSplit] = useState<boolean>(false);
  const [weeklyExpanded, setWeeklyExpanded] = useState<boolean>(false);
  const [weeklyHistoryLoaded, setWeeklyHistoryLoaded] = useState<boolean>(false);
  const [environmentId, setEnvironmentId] = useState<string>('all');
  const [accountId, setAccountId] = useState<string>('all');
  const [scopedReport, setScopedReport] = useState<UsageSummaryReply | null>(null);
  const [chartMetric, setChartMetric] = useState<'tokens' | 'requests'>('tokens');
  const [hoveredPt, setHoveredPt] = useState<TrendBarPoint | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [pricingOpen, setPricingOpen] = useState(false);
  const fetchSeqRef = useRef(0);

  const isCustomInvalid =
    period === 'custom' && (!customStartDate || !customEndDate || customStartDate > customEndDate);

  const normalizedSshHosts = useMemo(() => {
    const fallback = t('ssh.remote_fallback');
    const seen = new Map<string, ReturnType<typeof normalizeSshEnvironment>>();
    for (const env of sshEnvironments) {
      const norm = normalizeSshEnvironment(env, fallback);
      if (norm.id) seen.set(norm.id, norm);
    }
    const baseReport = period === 'custom' ? scopedReport : usageByPeriod[period];
    for (const av of baseReport?.availableEnvironments ?? []) {
      const norm = normalizeSshEnvironment(av, fallback);
      if (norm.id && norm.id !== 'local' && norm.id !== 'all' && !seen.has(norm.id)) {
        seen.set(norm.id, norm);
      }
    }
    return Array.from(seen.values()).sort(
      (a, b) => sshStateSortOrder(b.state) - sshStateSortOrder(a.state) || a.hostLabel.localeCompare(b.hostLabel),
    );
  }, [period, scopedReport, sshEnvironments, t, usageByPeriod]);

  useEffect(() => {
    if (!reachable) return;
    if (period === 'custom' && isCustomInvalid) return;
    const seq = ++fetchSeqRef.current;
    if (period !== 'custom' && environmentId === 'all' && accountId === 'all') {
      setScopedReport(null);
      void fetchUsage(period, false);
    } else {
      void fetchUsage(
        period,
        false,
        environmentId,
        accountId,
        period === 'custom' ? customStartDate : undefined,
        period === 'custom' ? customEndDate : undefined,
      ).then((res) => {
        if (fetchSeqRef.current === seq && res) setScopedReport(res);
      });
    }
  }, [period, environmentId, accountId, customStartDate, customEndDate, isCustomInvalid, reachable, fetchUsage]);

  useEffect(() => {
    if (!reachable || !weeklyExpanded || accountId === 'unattributed') return;
    void fetchWeeklyAttribution(accountId, weeklyHistoryLoaded);
  }, [reachable, weeklyExpanded, accountId, weeklyHistoryLoaded, fetchWeeklyAttribution]);

  const report =
    period === 'custom' || environmentId !== 'all' || accountId !== 'all'
      ? (scopedReport ?? (period === 'custom' ? undefined : usageByPeriod[period]))
      : usageByPeriod[period];
  const selectedSshHost = useMemo(
    () => normalizedSshHosts.find((h) => h.id === environmentId) ?? null,
    [environmentId, normalizedSshHosts],
  );
  const loading = Boolean(usageLoading[period]);
  const readError = usageErrors[period];
  const summary = report?.summary ?? {};

  const availableAccountOptions = useMemo<AvailableAccountUsageOption[]>(() => {
    const seen = new Map<string, AvailableAccountUsageOption>();
    const fixedReport = period === 'custom' ? undefined : usageByPeriod[period];
    const rawLists = [
      fixedReport?.availableAccounts,
      fixedReport?.available_accounts,
      report?.availableAccounts,
      report?.available_accounts,
    ];
    for (const list of rawLists) {
      for (const item of list ?? []) {
        const id = String(item?.id ?? '').trim();
        if (!id || id === 'all' || seen.has(id)) continue;
        seen.set(id, item);
      }
    }
    if (seen.size === 0 && accounts.length > 0) {
      for (const acc of accounts) {
        if (!acc.id || seen.has(acc.id)) continue;
        seen.set(acc.id, {
          id: acc.id,
          label: acc.email || acc.name || acc.id,
          email: acc.email,
          name: acc.name ?? null,
          type: 'account',
        });
      }
    }
    const unattributedReqs = report?.unattributedRequests ?? report?.unattributed_requests ?? 0;
    if (!seen.has('unattributed') && (unattributedReqs > 0 || accountId === 'unattributed')) {
      seen.set('unattributed', {
        id: 'unattributed',
        label: t('usage.account.unattributed'),
        type: 'account',
      });
    }
    return Array.from(seen.values());
  }, [accountId, accounts, period, report, t, usageByPeriod]);

  const externalWeeklyHint = useMemo(() => {
    if (accountId && accountId !== 'all' && accountId !== 'unattributed') {
      const matched = accounts.find((acc) => acc.id === accountId);
      const hint = matched?.weeklyOtherClientHint;
      return hint?.hasConfirmedOther ? hint : null;
    }
    let best: (typeof accounts)[number]['weeklyOtherClientHint'] | null = null;
    let bestPct = 0;
    for (const acc of accounts) {
      const hint = acc.weeklyOtherClientHint;
      if (hint?.hasConfirmedOther && hint.confirmedOtherPct > bestPct) {
        bestPct = hint.confirmedOtherPct;
        best = hint;
      }
    }
    return best;
  }, [accountId, accounts]);

  const weeklyAccounts = weeklyAttributionList;

  const selectedAccountEmail = useMemo(() => {
    if (!accountId || accountId === 'all' || accountId === 'unattributed') return undefined;
    return (
      availableAccountOptions.find((opt) => opt.id === accountId)?.email ??
      accounts.find((acc) => acc.id === accountId)?.email
    );
  }, [accountId, accounts, availableAccountOptions]);

  const activeAccountEmail = useMemo(() => {
    const fromStatus = (status.activeAccountEmail ?? status.liveAccountEmail ?? '').trim();
    if (fromStatus) return fromStatus;
    return accounts.find((acc) => acc.id === activeAccountId)?.email;
  }, [accounts, activeAccountId, status.activeAccountEmail, status.liveAccountEmail]);

  const totalTokens = summary.totalTokens ?? 0;
  const promptTokens = summary.promptTokens ?? 0;
  const outputTokens = summary.candidatesTokens ?? 0;
  const cachedTokens = summary.cachedTokens ?? 0;
  const cacheWriteTokens = summary.cacheWriteTokens ?? 0;
  const requestCount = summary.requestCount ?? 0;
  const estimatedUsd = summary.estimatedUsd ?? 0;
  const cacheDenom = promptTokens + cachedTokens + cacheWriteTokens;
  const cacheHitRate =
    summary.cacheHitRate ?? (cacheDenom > 0 ? (cachedTokens / cacheDenom) * 100 : 0);

  const medianOutputTps =
    summary.medianOutputTps ??
    summary.median_output_tps ??
    report?.medianOutputTps ??
    report?.median_output_tps ??
    null;
  const speedSampleCount =
    Number(
      summary.speedSampleCount ??
        summary.speed_sample_count ??
        report?.speedSampleCount ??
        report?.speed_sample_count ??
        0,
    ) || 0;
  const medianOutputTpsText = formatOutputTps(medianOutputTps);

  const foldedModelRows = useMemo(() => {
    const raw = report?.byModel ?? report?.models ?? [];
    return sortModelsByUsage(foldThinkingVariants(raw));
  }, [report]);

  const effortModelRows = useMemo(() => {
    const rawEffort = report?.byModelEffort ?? report?.by_model_effort ?? [];
    if (rawEffort.length > 0) {
      return normalizeEffortModelRows(rawEffort);
    }
    return foldedModelRows;
  }, [foldedModelRows, report]);

  const hasThinkingEffortVariants = useMemo(() => {
    const flag =
      report?.hasThinkingEffortVariants ??
      report?.has_thinking_effort_variants ??
      summary.hasThinkingEffortVariants ??
      summary.has_thinking_effort_variants;
    if (typeof flag === 'boolean') return flag;
    return effortModelRows.some((r) => Boolean(thinkingEffortDisplayLabel(r.thinkingEffort)));
  }, [effortModelRows, report, summary]);

  const showEffortSplit = hasThinkingEffortVariants && effortSplit;
  const modelRows = showEffortSplit ? effortModelRows : foldedModelRows;

  const trendPoints = useMemo<TrendBarPoint[]>(() => {
    if (period === 'today') {
      const hourly = report?.todayHourly ?? [];
      const map = new Map<number, { tokens: number; requests: number }>();
      for (const item of hourly) {
        const h = parseHourIndex(item);
        if (h !== null) {
          const prev = map.get(h) ?? { tokens: 0, requests: 0 };
          map.set(h, {
            tokens: prev.tokens + (Number(item.totalTokens ?? item.total_tokens ?? 0) || 0),
            requests: prev.requests + (Number(item.requestCount ?? item.request_count ?? 0) || 0),
          });
        }
      }
      const nowHour = new Date().getHours();
      return Array.from({ length: 24 }, (_, hour) => {
        const hh = String(hour).padStart(2, '0');
        const row = map.get(hour);
        const tokensVal = row?.tokens ?? 0;
        const val = chartMetric === 'requests' ? row?.requests ?? 0 : tokensVal;
        return {
          label: locale === 'en' ? `${hh}h` : `${hh}时`,
          tooltipLabel: t('menu_panel.trend.today_key', { time: `${hh}:00` }),
          value: val,
          isFuture: val === 0 && hour > nowHour,
        };
      });
    }

    if (period === 'custom') {
      const customRange = report?.customRange ?? report?.custom_range;
      const resolvedStart = (
        (customRange as { startDate?: string; start_date?: string } | undefined)?.startDate ??
        (customRange as { startDate?: string; start_date?: string } | undefined)?.start_date ??
        customStartDate
      ).trim();
      const isSingleDay =
        (customRange as { isSingleDay?: boolean; is_single_day?: boolean } | undefined)?.isSingleDay ??
        (customRange as { isSingleDay?: boolean; is_single_day?: boolean } | undefined)?.is_single_day ??
        (Boolean(customStartDate) && customStartDate === customEndDate);
      if (isSingleDay) {
        const hourly = report?.todayHourly ?? [];
        const map = new Map<number, { tokens: number; requests: number }>();
        for (const item of hourly) {
          const h = parseHourIndex(item);
          if (h !== null) {
            const prev = map.get(h) ?? { tokens: 0, requests: 0 };
            map.set(h, {
              tokens: prev.tokens + (Number(item.totalTokens ?? item.total_tokens ?? 0) || 0),
              requests: prev.requests + (Number(item.requestCount ?? item.request_count ?? 0) || 0),
            });
          }
        }
        const nowHour = new Date().getHours();
        const isToday = resolvedStart === formatLocalIsoDate(new Date());
        return Array.from({ length: 24 }, (_, hour) => {
          const hh = String(hour).padStart(2, '0');
          const row = map.get(hour);
          const tokensVal = row?.tokens ?? 0;
          const val = chartMetric === 'requests' ? row?.requests ?? 0 : tokensVal;
          return {
            label: locale === 'en' ? `${hh}h` : `${hh}时`,
            tooltipLabel: `${resolvedStart || ''} ${hh}:00`.trim(),
            value: val,
            isFuture: isToday && val === 0 && hour > nowHour,
          };
        });
      }
      const daily = report?.dailyTrends ?? [];
      return daily.map((d) => {
        const shortDate = d.date.length >= 10 ? d.date.slice(5) : d.date;
        const tokensVal = Number(d.totalTokens ?? d.total_tokens ?? 0) || 0;
        const val =
          chartMetric === 'requests'
            ? Number(d.requestCount ?? d.request_count ?? 0) || 0
            : tokensVal;
        return {
          label: shortDate,
          tooltipLabel: d.date,
          value: val,
        };
      });
    }

    const daily = report?.dailyTrends ?? [];
    const limit = period === '7d' ? 7 : period === '30d' ? 30 : Math.max(30, daily.length);
    return daily.slice(-limit).map((d) => {
      const shortDate = d.date.length >= 10 ? d.date.slice(5) : d.date;
      const tokensVal = Number(d.totalTokens ?? d.total_tokens ?? 0) || 0;
      const val =
        chartMetric === 'requests'
          ? Number(d.requestCount ?? d.request_count ?? 0) || 0
          : tokensVal;
      return {
        label: shortDate,
        tooltipLabel: d.date,
        value: val,
      };
    });
  }, [period, report, chartMetric, customStartDate, customEndDate, locale, t]);

  // Donut slices (top 4 + Other)
  const { donutSlices, effectiveTotalUsd } = useMemo(() => {
    const priced = modelRows
      .filter((m) => (m.priced || m.partiallyPriced) && m.estimatedUsd > 0)
      .sort((a, b) => b.estimatedUsd - a.estimatedUsd);
    const totalPriced = priced.reduce((s, m) => s + m.estimatedUsd, 0);
    const effTotal = Math.max(estimatedUsd, totalPriced);
    const slices: DonutSlice[] = [];
    let otherUsd = 0;
    let otherCount = 0;
    priced.forEach((m, idx) => {
      const baseLabel = localizedModelLabel(m.model, locale);
      const effortLabel = showEffortSplit ? thinkingEffortDisplayLabel(m.thinkingEffort) : null;
      const sliceLabel = effortLabel ? `${baseLabel} (${effortLabel})` : baseLabel;
      if (idx < 4 || priced.length <= 5) {
        slices.push({
          label: sliceLabel,
          usd: m.estimatedUsd,
          color: DONUT_PALETTE[idx % DONUT_PALETTE.length],
        });
      } else {
        otherUsd += m.estimatedUsd;
        otherCount += 1;
      }
    });
    if (otherCount > 0 && otherUsd > 0) {
      slices.push({
        label: t('usage.donut.other_models', { count: otherCount }),
        usd: otherUsd,
        color: '#8e8e93',
      });
    }
    return { donutSlices: slices, effectiveTotalUsd: effTotal };
  }, [modelRows, estimatedUsd, showEffortSplit, locale, t]);

  const unpricedCount = summary.unpricedModels ?? modelRows.filter((m) => !m.priced && !m.partiallyPriced && m.totalTokens > 0).length;
  const failedDbs = summary.failedDatabasesCount ?? 0;
  const skippedRecs = summary.skippedLargeRecords ?? 0;
  const unknownRecs = summary.unknownTimeRecords ?? 0;
  const scannedDbs = summary.databasesScanned ?? 0;
  const discoveredDbs = summary.databasesDiscovered ?? scannedDbs;
  const hasFooterNotice =
    Boolean(readError) ||
    summary.availability === 'cached' ||
    failedDbs > 0 ||
    skippedRecs > 0 ||
    unknownRecs > 0 ||
    unpricedCount > 0;

  const handleExport = async () => {
    if (!report || isCustomInvalid) return;
    const defaultName = t('usage.models.export_filename', { period });
    const path = await pickSaveJsonPath(t('usage.title'), defaultName);
    if (!path) return;
    try {
      const payload =
        period === 'custom' && !report.customRange && !report.custom_range
          ? { ...report, customRange: { startDate: customStartDate, endDate: customEndDate } }
          : report;
      await saveJsonFile(path, payload);
      showToast(t('usage_log.export.done'));
    } catch (err) {
      showToast(t('usage_log.export.failed', { error: err instanceof Error ? err.message : String(err) }), true);
    }
  };

  const cacheWritePart =
    cacheWriteTokens > 0
      ? t('usage.tokens.cache_write_part', { count: formatCompactTokens(cacheWriteTokens, locale, true) })
      : '';

  return (
    <div className="gb-page-inner gb-fade-in">
      {/* Page Header */}
      <div className="gb-page-header" style={{ flexWrap: 'wrap' }}>
        <h1 className="gb-page-title">{t('usage.title')}</h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="gb-segmented">
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                className={`gb-segmented-btn ${period === p ? 'active' : ''}`}
                onClick={() => setPeriod(p)}
              >
                {t(`usage.period.${p}`)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="gb-btn gb-btn-sm"
            disabled={!reachable || loading || isCustomInvalid}
            onClick={() => {
              if (isCustomInvalid) return;
              const seq = ++fetchSeqRef.current;
              if (period !== 'custom' && environmentId === 'all' && accountId === 'all') {
                void fetchUsage(period, true);
              } else {
                void fetchUsage(
                  period,
                  true,
                  environmentId,
                  accountId,
                  period === 'custom' ? customStartDate : undefined,
                  period === 'custom' ? customEndDate : undefined,
                ).then((res) => {
                  if (fetchSeqRef.current === seq && res) setScopedReport(res);
                });
              }
              if (weeklyExpanded && accountId !== 'unattributed') {
                void fetchWeeklyAttribution(accountId, weeklyHistoryLoaded);
              }
            }}
          >
            <RotateCw size={12} className={loading ? 'gb-spin' : undefined} />
            <span>{t('common.refresh')}</span>
          </button>
          <button
            type="button"
            className="gb-btn gb-btn-sm"
            disabled={!report || loading || isCustomInvalid}
            onClick={handleExport}
          >
            <Download size={12} />
            <span>{t('usage.export_btn')}</span>
          </button>
        </div>
      </div>

      {/* SSH Environment & Account Scope Filter Bar */}
      {(normalizedSshHosts.length > 0 || availableAccountOptions.length > 0) && (
        <div
          className="gb-card"
          style={{
            padding: '9px 13px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {normalizedSshHosts.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  <Server size={12} />
                  <span>{t('usage.env.label')}</span>
                </span>
                <div className="gb-segmented" role="tablist" aria-label={t('usage.env.a11y')}>
                  <button
                    type="button"
                    className={`gb-segmented-btn ${environmentId === 'all' ? 'active' : ''}`}
                    onClick={() => setEnvironmentId('all')}
                  >
                    {t('usage.env.all_chip')}
                  </button>
                  <button
                    type="button"
                    className={`gb-segmented-btn ${environmentId === 'local' ? 'active' : ''}`}
                    onClick={() => setEnvironmentId('local')}
                  >
                    {t('usage.env.local_label')}
                  </button>
                  {normalizedSshHosts.slice(0, 4).map((host) => (
                    <button
                      key={host.id}
                      type="button"
                      className={`gb-segmented-btn ${environmentId === host.id ? 'active' : ''}`}
                      onClick={() => setEnvironmentId(host.id)}
                    >
                      {host.state === 'offline_recent' || host.state === 'historical_only'
                        ? t('usage.env.offline_suffix', { label: t('usage.env.ssh_label', { host: host.hostLabel }) })
                        : t('usage.env.ssh_label', { host: host.hostLabel })}
                    </button>
                  ))}
                </div>
                {normalizedSshHosts.length > 4 && (
                  <select
                    className="gb-select"
                    style={{ height: 26, fontSize: 11.5 }}
                    aria-label={t('usage.env.more_hosts_a11y', { count: normalizedSshHosts.length - 4 })}
                    value={normalizedSshHosts.slice(4).some((h) => h.id === environmentId) ? environmentId : ''}
                    onChange={(e) => {
                      if (e.target.value) setEnvironmentId(e.target.value);
                    }}
                  >
                    <option value="">
                      {normalizedSshHosts.length - 4 === 1
                        ? t('usage.env.more_hosts_one')
                        : t('usage.env.more_hosts_many', { count: normalizedSshHosts.length - 4 })}
                    </option>
                    {normalizedSshHosts.slice(4).map((host) => (
                      <option key={host.id} value={host.id}>
                        {t('usage.env.ssh_label', { host: host.hostLabel })}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
            {availableAccountOptions.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  <Users size={12} />
                </span>
                <select
                  className="gb-select"
                  style={{ height: 26, fontSize: 11.5, maxWidth: 200 }}
                  aria-label={t('usage.account.a11y')}
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                >
                  <option value="all">{t('usage.account.all')}</option>
                  {availableAccountOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.id === 'unattributed'
                        ? t('usage.account.unattributed')
                        : formatAccountOptionLabel(opt, Boolean(config.privacyMaskAccounts))}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          {normalizedSshHosts.length > 0 && (
            <button
              type="button"
              className="gb-btn gb-btn-ghost gb-btn-sm"
              disabled={!reachable || remoteSyncing}
              onClick={() => void refreshRemoteEnvironments(environmentId)}
            >
              <RotateCw size={11.5} className={remoteSyncing ? 'gb-spin' : undefined} />
              <span>{locale === 'en' ? 'Sync SSH' : '同步 SSH'}</span>
            </button>
          )}
        </div>
      )}

      {period === 'custom' && (
        <div
          className="gb-subcard"
          style={{
            padding: '8px 13px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)' }}>
            <span>{t('usage.custom.start_date')}</span>
            <input
              type="date"
              className="gb-input tabular"
              style={{ height: 26, fontSize: 11.5, padding: '0 8px' }}
              value={customStartDate}
              onChange={(e) => setCustomStartDate(e.target.value)}
            />
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)' }}>
            <span>{t('usage.custom.end_date')}</span>
            <input
              type="date"
              className="gb-input tabular"
              style={{ height: 26, fontSize: 11.5, padding: '0 8px' }}
              value={customEndDate}
              onChange={(e) => setCustomEndDate(e.target.value)}
            />
          </label>
          {isCustomInvalid && (
            <span style={{ fontSize: 11.5, color: 'var(--warning)', fontWeight: 500 }}>
              {t('usage.custom.invalid_range')}
            </span>
          )}
        </div>
      )}

      {selectedSshHost && (selectedSshHost.state === 'offline_recent' || selectedSshHost.state === 'historical_only') && (
        <div className="gb-subcard" style={{ padding: '8px 12px', fontSize: 11.5, color: 'var(--text-secondary)' }}>
          {selectedSshHost.state === 'offline_recent'
            ? t('usage.env.offline_recent_notice', { host: selectedSshHost.hostLabel })
            : t('usage.env.historical_notice', { host: selectedSshHost.hostLabel })}
        </div>
      )}

      {/* Full-width Token Usage & Trend Card */}
      <div className="gb-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              {t('usage.section.token_usage')}
            </div>
            <div className="tabular" style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.15, marginTop: 2 }}>
              {formatCompactTokens(totalTokens, locale, true)}
            </div>
            <div className="tabular" style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
              {report
                ? t('usage.tokens.summary', {
                    input: formatCompactTokens(promptTokens, locale, true),
                    cached: formatCompactTokens(cachedTokens, locale, true),
                    cacheWrite: cacheWritePart,
                    output: formatCompactTokens(outputTokens, locale, true),
                  })
                : t('usage.tokens.placeholder')}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>{t(`usage.trend_title.${period}`)}</div>
            <div className="gb-segmented">
              <button
                type="button"
                className={`gb-segmented-btn ${chartMetric === 'tokens' ? 'active' : ''}`}
                style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                onClick={() => setChartMetric('tokens')}
              >
                {t('menu_panel.dim.tokens')}
              </button>
              <button
                type="button"
                className={`gb-segmented-btn ${chartMetric === 'requests' ? 'active' : ''}`}
                style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                onClick={() => setChartMetric('requests')}
              >
                {t('menu_panel.dim.requests')}
              </button>
            </div>
          </div>
        </div>

        {hoveredPt && (
          <div className="tabular" style={{ fontSize: 11.5, color: 'var(--blue)', fontWeight: 500 }}>
            {hoveredPt.tooltipLabel} ·{' '}
            {chartMetric === 'requests'
              ? `${formatInteger(hoveredPt.value, locale)} ${t('menu_panel.dim.requests')}`
              : `${formatCompactTokens(hoveredPt.value, locale, true)} Token`}
          </div>
        )}

        <TrendChart
          points={trendPoints}
          metric={chartMetric}
          locale={locale}
          height={138}
          onHover={setHoveredPt}
        />
      </div>

      {/* Middle 2-Column Row: API Cost Donut + Requests & Cache */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1.12fr 1fr',
          gap: 12,
        }}
      >
        {/* Left: API Cost Estimation */}
        <div className="gb-card" style={{ padding: 15, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>{t('usage.section.cost')}</span>
              <button
                type="button"
                className="gb-btn gb-btn-ghost gb-btn-sm"
                style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                onClick={() => setPricingOpen(true)}
              >
                <Tag size={11} />
                <span>{t('pricing_sheet.title')}</span>
              </button>
            </div>
            <span className="tabular" style={{ fontSize: 23, fontWeight: 700 }}>
              {formatUsd(estimatedUsd)}
            </span>
          </div>

          <div className="gb-divider" />

          {donutSlices.length > 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, flex: 1 }}>
              <DonutChart
                slices={donutSlices}
                totalUsd={effectiveTotalUsd}
                centerCaption={t('component.donut.equivalent_bill')}
              />
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 7 }}>
                {donutSlices.map((s) => {
                  const pct = effectiveTotalUsd > 0 ? Math.round((s.usd / effectiveTotalUsd) * 100) : 0;
                  const pctStr = s.usd > 0 && pct === 0 ? '<1%' : `${pct}%`;
                  return (
                    <div key={s.label} style={{ display: 'flex', alignItems: 'flex-start', gap: 7, minWidth: 0 }}>
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: s.color,
                          marginTop: 4,
                          flexShrink: 0,
                        }}
                      />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {s.label}
                        </div>
                        <div className="tabular" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                          {t('usage.donut.value_share', { usd: formatUsd(s.usd), pct: pctStr })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '24px 0', textAlign: 'center' }}>
              {modelRows.length === 0 ? t('usage.donut.empty_calls') : t('usage.donut.zero_cost')}
            </div>
          )}

          {unpricedCount > 0 && (
            <div style={{ fontSize: 11, color: 'var(--warning)' }}>
              {t('usage.cost.unpriced_models_note', { count: unpricedCount })}
            </div>
          )}
        </div>

        {/* Right: Requests & Cache */}
        <div className="gb-card" style={{ padding: 15, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>{t('usage.section.requests_cache')}</span>
            <button type="button" className="gb-btn gb-btn-sm" onClick={() => setLogOpen(true)}>
              <FileText size={12} />
              <span>{t('usage.request_details_btn')}</span>
            </button>
          </div>

          <div className="gb-divider" />

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-around', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>{t('usage.section.total_requests')}</div>
                <div className="tabular" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                  {requestCount > 0
                    ? t('usage.requests.avg_per_call', {
                        count: formatCompactTokens(Math.round(totalTokens / requestCount), locale, true),
                      })
                    : t('usage.requests.none')}
                </div>
              </div>
              <div className="tabular" style={{ fontSize: 22, fontWeight: 700 }}>
                {t('usage.requests.value', { count: formatInteger(requestCount, locale) })}
              </div>
            </div>

            <div className="gb-divider" />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>{t('usage.section.cache_hit_rate')}</div>
                  <div className="tabular" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                    {t('usage.cache.read_detail', {
                      count: formatCompactTokens(cachedTokens, locale, true),
                    })}
                  </div>
                </div>
                <div className="tabular" style={{ fontSize: 21, fontWeight: 700 }}>
                  {cacheHitRate.toFixed(1)}%
                </div>
              </div>

              <div>
                <div style={{ height: 6.5, borderRadius: 999, background: 'var(--track)', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${Math.max(0, Math.min(100, cacheHitRate))}%`,
                      height: '100%',
                      borderRadius: 999,
                      background: 'var(--blue-bright)',
                      transition: 'width 260ms ease',
                    }}
                  />
                </div>
                <div
                  className="tabular"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 10,
                    color: 'var(--text-secondary)',
                    marginTop: 3,
                  }}
                >
                  <span>0%</span>
                  <span>100%</span>
                </div>
              </div>
            </div>

            <div className="gb-divider" />

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>{t('usage.section.output_speed')}</div>
                <div className="tabular" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                  {medianOutputTpsText
                    ? speedSampleCount > 0
                      ? t('usage.speed.median_desc', { count: formatInteger(speedSampleCount, locale) })
                      : ''
                    : t('usage.speed.no_samples')}
                </div>
              </div>
              <div className="tabular" style={{ fontSize: 21, fontWeight: 700, flexShrink: 0 }}>
                {medianOutputTpsText ?? '--'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Model Breakdown List */}
      <div className="gb-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>{t('usage.section.model_breakdown')}</span>
            {hasThinkingEffortVariants && (
              <div className="gb-segmented" role="tablist" aria-label={t('usage.model_view.a11y')}>
                <button
                  type="button"
                  className={`gb-segmented-btn ${!effortSplit ? 'active' : ''}`}
                  style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                  onClick={() => setEffortSplit(false)}
                >
                  {t('usage.model_view.folded')}
                </button>
                <button
                  type="button"
                  className={`gb-segmented-btn ${effortSplit ? 'active' : ''}`}
                  style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                  onClick={() => setEffortSplit(true)}
                >
                  {t('usage.model_view.by_effort')}
                </button>
              </div>
            )}
          </div>
          <span className="tabular" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
            {modelRows.length > 0 ? t('usage.models.count', { count: modelRows.length }) : ''}
          </span>
        </div>

        {modelRows.length === 0 ? (
          <div
            style={{
              padding: '28px 0',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 8,
              color: 'var(--text-secondary)',
            }}
          >
            <BarChart2 size={22} />
            <span style={{ fontSize: 13 }}>{t('usage.models.empty')}</span>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {modelRows.map((item, idx) => {
              const name = localizedModelLabel(item.model, locale);
              const effortLabel = showEffortSplit ? thinkingEffortDisplayLabel(item.thinkingEffort) : null;
              const speedLabel = formatOutputTps(item.medianOutputTps);
              const sharePct =
                totalTokens > 0 ? Math.min(100, Math.max(0, Math.round((item.totalTokens / totalTokens) * 100))) : 0;
              const shareText = item.totalTokens > 0 && sharePct === 0 ? '<1%' : `${sharePct}%`;
              const costLabel =
                item.priced || item.partiallyPriced
                  ? `${item.partiallyPriced ? t('usage.models.partial_prefix') : ''}${formatUsd(item.estimatedUsd)}`
                  : item.totalTokens > 0
                  ? t('menu_panel.usage.unpriced')
                  : '$0.00';

              return (
                <div key={`${item.model}::${item.thinkingEffort ?? ''}::${idx}`}>
                  {idx > 0 && <div className="gb-divider" style={{ marginBottom: 12 }} />}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <div
                        className="gb-subcard"
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: 8,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <BrandIcons fallbackName={name} size={16} isDark={isDark} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          <span
                            style={{
                              fontSize: 13.5,
                              fontWeight: 600,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {name}
                          </span>
                          {effortLabel && (
                            <span
                              className="gb-pill gb-pill-blue"
                              style={{ height: 17, fontSize: 10, padding: '0 6px', flexShrink: 0 }}
                            >
                              {effortLabel}
                            </span>
                          )}
                        </div>
                        <div
                          className="tabular"
                          style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2, display: 'flex', gap: 10 }}
                        >
                          <span style={{ color: 'var(--text)', fontWeight: 600 }}>
                            {t('usage.model_row.tokens', {
                              tokens: formatCompactTokens(item.totalTokens, locale, true),
                            })}
                          </span>
                          <span>
                            {t('usage.model_row.requests', { count: formatInteger(item.requestCount, locale) })}
                          </span>
                          {speedLabel && <span>{speedLabel}</span>}
                        </div>
                      </div>
                    </div>

                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div className="tabular" style={{ fontSize: 14, fontWeight: 700 }}>
                        {costLabel}
                      </div>
                      <div className="tabular" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                        {t('usage.model_row.share', { share: shareText })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Passive Client Weekly Quota Reconciliation (default collapsed, lazy IPC, below Model Breakdown) */}
      <WeeklyQuotaUsageCard
        accounts={weeklyAccounts}
        externalHint={externalWeeklyHint}
        selectedAccountId={accountId}
        selectedAccountEmail={selectedAccountEmail}
        activeAccountId={activeAccountId}
        activeEmail={activeAccountEmail}
        privacyMasked={Boolean(config.privacyMaskAccounts)}
        expanded={weeklyExpanded}
        onExpandedChange={setWeeklyExpanded}
        loading={weeklyAttributionLoading}
        historyLoaded={weeklyHistoryLoaded}
        onRequestLoad={(includeHistory) => {
          void fetchWeeklyAttribution(accountId, includeHistory).then(() => {
            if (includeHistory) setWeeklyHistoryLoaded(true);
          });
        }}
        locale={locale}
        isDark={isDark}
        t={t}
      />

      {/* Warning / Scope Footer */}
      {hasFooterNotice && (
        <div
          className="gb-subcard"
          style={{
            padding: '10px 13px',
            fontSize: 11.5,
            color: 'var(--warning)',
          }}
        >
          {readError
            ? t('usage.error.read_keep_cached', { period: t(`usage.period.${period}`), error: readError })
            : [
                summary.availability === 'cached' ? t('usage.status.cached_record') : '',
                usageScopeText(scannedDbs, discoveredDbs, failedDbs, skippedRecs, unknownRecs, locale),
                unpricedCount > 0 ? t('usage.status.unpriced_models', { count: unpricedCount }) : '',
              ]
                .filter(Boolean)
                .join(' · ')}
        </div>
      )}

      <UsageLogModal
        open={logOpen}
        initialPeriod={period}
        initialCustomStartDate={period === 'custom' ? customStartDate : undefined}
        initialCustomEndDate={period === 'custom' ? customEndDate : undefined}
        initialEnvironmentId={environmentId}
        initialAccountId={accountId}
        availableAccounts={availableAccountOptions}
        onClose={() => setLogOpen(false)}
      />
      <PricingSyncModal open={pricingOpen} onClose={() => setPricingOpen(false)} />
    </div>
  );
}
