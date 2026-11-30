import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = fileURLToPath(new URL('./', import.meta.url));
const appRoot = resolve(scriptDir, '..');
const repoRoot = resolve(appRoot, '..', '..');
const distDir = join(appRoot, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export const UNRESOLVED_I18N_KEY_RE =
  /\b(?:nav|overview|accounts|usage|usage_log|settings|about|menu_panel|quota|ssh|common|status|sidebar|maintenance|pricing_sheet|assistant_account|oauth)\.[a-z][a-z0-9_.-]+\b/g;

/** Detect any unresolved GravityBox i18n keys in visible page text. */
export function detectUnresolvedI18nKeys(visibleText) {
  const found = new Set();
  for (const match of String(visibleText ?? '').matchAll(UNRESOLVED_I18N_KEY_RE)) {
    found.add(match[0]);
  }
  return [...found];
}

/** Locate a Chromium/Edge binary suitable for headless CDP smoke runs on macOS, Windows, or Linux. */
export function resolveSmokeBrowserBin({ env = process.env, platform = process.platform, projectRoot = repoRoot, exists = existsSync } = {}) {
  for (const key of ['CHROME_BIN', 'CHROME_PATH', 'PUPPETEER_EXECUTABLE_PATH', 'EDGE_BIN']) {
    const val = env?.[key]?.trim();
    if (val && exists(val)) return val;
  }
  const candidates = [];
  if (platform === 'darwin') {
    const cacheDir = join(projectRoot, '.cache');
    if (exists(cacheDir)) {
      try {
        const entries = readdirSync(cacheDir).filter(name => name.startsWith('test-chrome-')).sort().reverse();
        for (const name of entries) {
          candidates.push(join(cacheDir, name, 'chrome-headless-shell'));
        }
      } catch {}
    }
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else if (platform === 'win32') {
    const pf = env?.ProgramFiles || 'C:\\Program Files';
    const pf86 = env?.['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = env?.LOCALAPPDATA || '';
    candidates.push(
      join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    );
    if (localAppData) {
      candidates.push(
        join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      );
    }
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
    );
  }
  for (const candidate of candidates) {
    if (candidate && exists(candidate)) return candidate;
  }
  return null;
}

/** Build the browser init script that installs a faithful Tauri 2 IPC & event mock using synthetic privacy-safe data. */
export function buildTauriMockInitScript({ version = '1.3.0', initialLanguage = 'zh-Hans', initialTheme = 'light' } = {}) {
  const configJson = JSON.stringify({ version, initialLanguage, initialTheme });
  return `(() => {
    const SEED = ${configJson};
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    const reset5hIso = new Date(nowMs + 2 * 3600 * 1000 + 35 * 60 * 1000).toISOString();
    const resetWeeklyIso = new Date(nowMs + 4 * 86400 * 1000 + 6 * 3600 * 1000).toISOString();
    const toIsoDay = (offsetDays) => {
      const d = new Date(nowMs + offsetDays * 86400 * 1000);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return y + '-' + m + '-' + day;
    };
    const todayIso = toIsoDay(0);

    const state = {
      tauriCalls: [],
      backendCommands: [],
      autostart: false,
      darkMode: SEED.initialTheme === 'dark',
      trayEnglish: SEED.initialLanguage === 'en',
      uiConfig: {
        schema: 2,
        lastPage: 0,
        quotaRefreshMinutes: 0,
        hudEnabled: true,
        autoPricingSyncEnabled: false,
        autoDictionarySyncEnabled: false,
        launchAntigravityOnStart: false,
        syncAntigravityLifecycle: false,
        autoUpdateEnabled: false,
        accountsCollapsed: false,
        menuSelectedTab: 0,
        menuUsagePeriod: 0,
        menuUsageEnvironmentId: 'all',
        menuTrendMetric: 'tokens',
        applicationChannel: 'stable',
        appLanguage: SEED.initialLanguage,
        themeMode: SEED.initialTheme,
        antigravityProxyMode: 'off',
        antigravityProxyManualUrl: '',
        privacyMaskAccounts: false,
      },
      proxy: {
        mode: 'off',
        manualUrl: '',
        effectiveUrl: null,
        source: 'off',
        runningState: 'matched',
      },
      autoSwitchConfig: {
        enabled: true,
        strategy: 'priority',
        monitored_model: 'gemini-3-pro-high',
        reserve_percentage: 20,
        candidate_min_percentage: 50,
      },
      dictionarySync: {
        autoSyncEnabled: false,
        active: false,
        builtinAntigravityVersion: '2.36.0',
        latestAntigravityVersion: '2.36.0',
        entryCount: 1420,
        lastCheckAt: nowSec - 1800,
        lastCheckSuccess: true,
        lastSyncError: null,
      },
      pricingAutoSync: false,
    };

    const sshEnvironments = [
      {
        environmentId: 'ssh:dev-box.example.test',
        kind: 'ssh',
        hostLabel: 'dev-box.example.test',
        lifecycleState: 'online',
        online: true,
        windowCount: 1,
        accountEmail: 'alice@example.test',
        accountName: 'Alice Demo',
        subscriptionTier: 'PRO',
        matchedLocalAccountId: 'acc-alice',
        lastQuotaObservedAt: nowSec - 30,
        lastUsageSyncedAt: nowSec - 45,
        focused: false,
        quota: {
          groups: [
            {
              key: 'gemini_pro',
              displayName: 'Gemini 3.1 Pro',
              brands: ['gemini'],
              availability: 'available',
              quotaState: 'ok',
              windows: [
                { id: '5h', period: '5h', label: '5h', remaining: 0.82, resetTime: reset5hIso, known: true, stale: false },
                { id: 'weekly', period: 'weekly', label: 'weekly', remaining: 0.74, resetTime: resetWeeklyIso, known: true, stale: false },
              ],
            },
          ],
        },
      },
    ];

    const quotaGroupsPrimary = [
      {
        key: 'gemini_pro',
        displayName: 'Gemini 3.1 Pro',
        brands: ['gemini'],
        availability: 'available',
        quotaState: 'ok',
        windows: [
          { id: '5h', period: '5h', label: '5h', remaining: 0.82, resetTime: reset5hIso, known: true, stale: false },
          { id: 'weekly', period: 'weekly', label: 'weekly', remaining: 0.74, resetTime: resetWeeklyIso, known: true, stale: false },
        ],
      },
      {
        key: 'claude_sonnet',
        displayName: 'Claude Sonnet 4.6',
        brands: ['claude'],
        availability: 'available',
        quotaState: 'ok',
        windows: [
          { id: '5h', period: '5h', label: '5h', remaining: 0.64, resetTime: reset5hIso, known: true, stale: false },
          { id: 'weekly', period: 'weekly', label: 'weekly', remaining: 0.58, resetTime: resetWeeklyIso, known: true, stale: false },
        ],
      },
    ];

    const quotaGroupsStandby = [
      {
        key: 'gemini_pro',
        displayName: 'Gemini 3.1 Pro',
        brands: ['gemini'],
        availability: 'available',
        quotaState: 'ok',
        windows: [
          { id: '5h', period: '5h', label: '5h', remaining: 1.0, resetTime: reset5hIso, known: true, stale: false },
          { id: 'weekly', period: 'weekly', label: 'weekly', remaining: 0.96, resetTime: resetWeeklyIso, known: true, stale: false },
        ],
      },
    ];

    const accounts = [
      {
        id: 'acc-alice',
        email: 'alice@example.test',
        name: 'Alice Demo',
        subscription_tier: 'PRO',
        disabled: false,
        validation_blocked: false,
        quota_last_updated: nowSec - 25,
        quotaSourceEnvironmentId: 'local',
        activeRemoteEnvIds: ['ssh:dev-box.example.test'],
        credentialReadiness: { state: 'ready', message: 'Ready' },
        quotaGroups: quotaGroupsPrimary,
        quota: { groups: quotaGroupsPrimary },
      },
      {
        id: 'acc-bob',
        email: 'bob@example.test',
        name: 'Bob Standby',
        subscription_tier: 'ULTRA',
        disabled: false,
        validation_blocked: false,
        quota_last_updated: nowSec - 300,
        quotaSourceEnvironmentId: 'local',
        credentialReadiness: { state: 'ready', message: 'Ready' },
        quotaGroups: quotaGroupsStandby,
        quota: { groups: quotaGroupsStandby },
      },
    ];

    const byModel = [
      {
        model: 'Claude Sonnet 4.6',
        modelId: 'claude-sonnet-4-6',
        promptTokens: 320000,
        candidatesTokens: 48000,
        cachedTokens: 210000,
        cacheWriteTokens: 18000,
        totalTokens: 596000,
        requestCount: 42,
        estimatedUsd: 2.34,
        priced: true,
        pricingStatus: 'current',
        avgOutputTps: 68.4,
        speedSampleCount: 38,
        speedOutputTokens: 46200,
        speedDurationSeconds: 675.4,
      },
      {
        model: 'Gemini 3.1 Pro',
        modelId: 'gemini-3.1-pro',
        promptTokens: 410000,
        candidatesTokens: 61500,
        cachedTokens: 280000,
        cacheWriteTokens: 0,
        totalTokens: 751500,
        requestCount: 55,
        estimatedUsd: 1.82,
        priced: true,
        pricingStatus: 'current',
        avgOutputTps: 94.2,
        speedSampleCount: 51,
        speedOutputTokens: 60100,
        speedDurationSeconds: 638.0,
      },
    ];

    const byModelEffort = [
      {
        model: 'Gemini 3.1 Pro',
        modelId: 'gemini-3.1-pro-high',
        thinkingEffort: 'high',
        promptTokens: 260000,
        candidatesTokens: 41500,
        cachedTokens: 180000,
        totalTokens: 481500,
        requestCount: 34,
        estimatedUsd: 1.24,
        priced: true,
        pricingStatus: 'current',
        avgOutputTps: 88.5,
        speedSampleCount: 32,
        speedOutputTokens: 40500,
        speedDurationSeconds: 457.6,
      },
      {
        model: 'Gemini 3.1 Pro',
        modelId: 'gemini-3.1-pro-low',
        thinkingEffort: 'low',
        promptTokens: 150000,
        candidatesTokens: 20000,
        cachedTokens: 100000,
        totalTokens: 270000,
        requestCount: 21,
        estimatedUsd: 0.58,
        priced: true,
        pricingStatus: 'current',
        avgOutputTps: 108.1,
        speedSampleCount: 19,
        speedOutputTokens: 19600,
        speedDurationSeconds: 181.3,
      },
      {
        model: 'Claude Sonnet 4.6',
        modelId: 'claude-sonnet-4-6-thinking',
        thinkingEffort: 'thinking',
        promptTokens: 320000,
        candidatesTokens: 48000,
        cachedTokens: 210000,
        cacheWriteTokens: 18000,
        totalTokens: 596000,
        requestCount: 42,
        estimatedUsd: 2.34,
        priced: true,
        pricingStatus: 'current',
        avgOutputTps: 68.4,
        speedSampleCount: 38,
        speedOutputTokens: 46200,
        speedDurationSeconds: 675.4,
      },
    ];

    const todayHourly = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      totalTokens: hour >= 8 && hour <= 18 ? 45000 + ((hour * 19371) % 140000) : 0,
      requestCount: hour >= 8 && hour <= 18 ? 4 + (hour % 9) : 0,
      estimatedUsd: hour >= 8 && hour <= 18 ? Number((0.18 + (hour % 5) * 0.11).toFixed(2)) : 0,
    }));

    const dailyTrends = Array.from({ length: 14 }, (_, idx) => ({
      date: toIsoDay(idx - 13),
      totalTokens: 650000 + ((idx * 173241) % 900000),
      requestCount: 48 + ((idx * 17) % 60),
      estimatedUsd: Number((2.1 + (idx % 6) * 0.65).toFixed(2)),
    }));

    const availableAccounts = [
      { id: 'acc-alice', label: 'Alice Demo (alice@example.test)', email: 'alice@example.test', name: 'Alice Demo', type: 'account', total_tokens: 1020000, request_count: 74 },
      { id: 'acc-bob', label: 'Bob Standby (bob@example.test)', email: 'bob@example.test', name: 'Bob Standby', type: 'account', total_tokens: 327500, request_count: 23 },
    ];

    const scaleUsageEntries = (rows, multiplier) =>
      rows.map((row) => ({
        ...row,
        promptTokens: Math.round((row.promptTokens || 0) * multiplier),
        candidatesTokens: Math.round((row.candidatesTokens || 0) * multiplier),
        cachedTokens: Math.round((row.cachedTokens || 0) * multiplier),
        ...(typeof row.cacheWriteTokens === 'number'
          ? { cacheWriteTokens: Math.round(row.cacheWriteTokens * multiplier) }
          : {}),
        totalTokens: Math.round((row.totalTokens || 0) * multiplier),
        requestCount: Math.round((row.requestCount || 0) * multiplier),
        estimatedUsd: Number(((row.estimatedUsd || 0) * multiplier).toFixed(2)),
        speedSampleCount: Math.round((row.speedSampleCount || 0) * multiplier),
        speedOutputTokens: Math.round((row.speedOutputTokens || 0) * multiplier),
        speedDurationSeconds: Number(((row.speedDurationSeconds || 0) * multiplier).toFixed(1)),
      }));

    const buildUsageReply = (period, startDate, endDate, environmentId = 'all', accountId = 'all') => {
      const multiplier = period === 'today' ? 1 : period === '7d' ? 5 : period === '30d' ? 14 : period === 'all' ? 22 : 3;
      const totalTokens = 1347500 * multiplier;
      const requestCount = 97 * multiplier;
      const estimatedUsd = Number((4.16 * multiplier).toFixed(2));
      const scaledByModel = scaleUsageEntries(byModel, multiplier);
      const scaledByModelEffort = scaleUsageEntries(byModelEffort, multiplier);
      const isCustom = period === 'custom';
      const resolvedStart = startDate || toIsoDay(-6);
      const resolvedEnd = endDate || todayIso;
      const parsedStart = Date.parse(resolvedStart + 'T00:00:00Z');
      const parsedEnd = Date.parse(resolvedEnd + 'T00:00:00Z');
      const dayCount = Number.isFinite(parsedStart) && Number.isFinite(parsedEnd) && parsedEnd >= parsedStart
        ? Math.floor((parsedEnd - parsedStart) / 86400000) + 1
        : 7;
      return {
        ok: true,
        period,
        snapshotId: 'snap-' + period + '-fixture',
        selectedEnvironmentId: environmentId || 'all',
        selectedAccountId: accountId || 'all',
        availableAccounts,
        availableEnvironments: sshEnvironments,
        environmentBreakdown: {
          localSharePct: 74,
          sshSharePct: 26,
          localTokens: Math.round(totalTokens * 0.74),
          sshTokens: Math.round(totalTokens * 0.26),
          localRequests: Math.round(requestCount * 0.74),
          sshRequests: Math.round(requestCount * 0.26),
          hasSshData: true,
          offlineSshHosts: [],
        },
        summary: {
          totalTokens,
          promptTokens: 730000 * multiplier,
          candidatesTokens: 109500 * multiplier,
          cachedTokens: 490000 * multiplier,
          cacheWriteTokens: 18000 * multiplier,
          requestCount,
          estimatedUsd,
          cacheHitRate: 40.2,
          avgOutputTps: 81.2,
          medianOutputTps: 79.6,
          speedSampleCount: 89 * multiplier,
          speedOutputTokens: 106300 * multiplier,
          speedDurationSeconds: 1313.4 * multiplier,
          hasThinkingEffortVariants: true,
          databasesScanned: 2,
          databasesDiscovered: 2,
          pricedModels: 2,
          unpricedModels: 0,
          lastScannedAt: nowSec - 15,
          availability: 'live',
        },
        byModel: scaledByModel,
        byModelEffort: scaledByModelEffort,
        hasThinkingEffortVariants: true,
        avgOutputTps: 81.2,
        speedSampleCount: 89 * multiplier,
        speedOutputTokens: 106300 * multiplier,
        speedDurationSeconds: 1313.4 * multiplier,
        todayHourly,
        dailyTrends,
        ...(isCustom
          ? {
              customRange: {
                startDate: resolvedStart,
                endDate: resolvedEnd,
                dayCount,
                isSingleDay: resolvedStart === resolvedEnd,
              },
            }
          : {}),
      };
    };

    const buildMaintenanceScan = () => ({
      ok: true,
      retentionDays: 7,
      safeBytes: 186400000,
      statefulBytes: 42800000,
      buckets: {
        runtimeCache: { clearableBytes: 186400000, count: 2 },
        historyLogs: { clearableBytes: 42800000, count: 1 },
      },
      entries: [
        { id: 'gpu-cache', name: 'GPUPersistentCache', label: 'GPU Cache', category: 'safe', clearable: true, bytes: 124000000, path: 'C:\\Users\\demo\\AppData\\Roaming\\Antigravity\\GPUCache' },
        { id: 'code-cache', name: 'CodeCache', label: 'Code Cache', category: 'safe', clearable: true, bytes: 62400000, path: 'C:\\Users\\demo\\AppData\\Roaming\\Antigravity\\Code Cache' },
        { id: 'step-logs', name: 'AgentTaskStepLogs', label: 'Expired Task Logs', category: 'stateful', clearable: true, bytes: 42800000, path: 'C:\\Users\\demo\\.gemini\\antigravity\\logs' },
      ],
      protectedEntries: [
        { id: 'state-db', name: 'state.vscdb', label: 'Workspace & Auth State', bytes: 18200000 },
      ],
      snapshots: [],
    });

    const buildPricingPayload = () => ({
      ok: true,
      synced: false,
      prices: {
        'gemini-3.1-pro': { input: 1.25, output: 10.0, cached: 0.3125 },
        'claude-sonnet-4-6': { input: 3.0, output: 15.0, cached: 0.3, cacheWrite: 3.75 },
      },
      retiredPrices: {},
      modelCatalogState: {
        'gemini-3.1-pro': { availability: 'current', hostOrder: 1 },
        'claude-sonnet-4-6': { availability: 'current', hostOrder: 2 },
      },
      pricingStatus: {
        'gemini-3.1-pro': 'current',
        'claude-sonnet-4-6': 'current',
      },
      unpricedLiveModels: [],
      status: {
        enabled: state.pricingAutoSync,
        source: 'builtin',
        lastCheckedAt: nowSec - 600,
        lastSyncedAt: null,
        updatedAt: '2026-11-01',
      },
    });

    const handleBackendRequest = (payload = {}) => {
      const command = String(payload.command || '');
      state.backendCommands.push(command);
      switch (command) {
        case 'status':
          return {
            ok: true,
            status: {
              mode: 'connected',
              appVersion: '2.36.0',
              locale: state.uiConfig.appLanguage === 'en' ? 'en' : 'zh-Hans',
              configuredLanguage: state.uiConfig.appLanguage || 'system',
              translationEnabled: true,
              hudEnabled: Boolean(state.uiConfig.hudEnabled),
              applicationChannel: 'stable',
              activeAccountEmail: 'alice@example.test',
              activeFiveHourQuota: 82,
              activeSubscriptionTier: 'PRO',
              liveAccountEmail: 'alice@example.test',
              accountsRevision: 'rev-1',
              pricingRevision: 1,
              runningTasks: 0,
              environments: sshEnvironments,
              remoteSessions: sshEnvironments,
              sshWindowsCount: 1,
              activeSshHosts: ['dev-box.example.test'],
            },
          };
        case 'dashboard_summary': {
          const today = buildUsageReply('today', undefined, undefined, payload.environmentId || 'all', 'all');
          return {
            ok: true,
            accounts: {
              ...accounts[0],
              total: accounts.length,
              currentAccountId: 'acc-alice',
              activeEmail: 'alice@example.test',
              configuredEmail: 'alice@example.test',
              isLiveVerified: true,
              activeName: 'Alice Demo',
              activeTier: 'PRO',
              liveAccountEmail: 'alice@example.test',
              readyCount: 2,
              autoSwitchEnabled: state.autoSwitchConfig.enabled,
            },
            usage: {
              todayTokens: today.summary.totalTokens,
              totalTokens: today.summary.totalTokens * 12,
              estimatedUsd: today.summary.estimatedUsd,
              allTimeEstimatedUsd: Number((today.summary.estimatedUsd * 12).toFixed(2)),
              requestCount: today.summary.requestCount,
              totalRequestCount: today.summary.requestCount * 12,
              pricingModels: 2,
              todayPricedModels: 2,
              todayHourly,
              byModel,
            },
            environments: sshEnvironments,
            maintenance: { safeBytes: 186400000, statefulBytes: 42800000 },
          };
        }
        case 'account_list':
          return { ok: true, activeId: 'acc-alice', currentAccountId: 'acc-alice', identityState: 'verified', accounts, pendingSwitch: false };
        case 'auto_switch_get':
          return { ok: true, config: { ...state.autoSwitchConfig } };
        case 'auto_switch_set':
          state.autoSwitchConfig = { ...state.autoSwitchConfig, ...(payload.config || {}) };
          return { ok: true, config: { ...state.autoSwitchConfig } };
        case 'auto_switch_best':
          return { ok: true, currentAccount: accounts[0], bestCandidate: accounts[1], account: accounts[1], shouldSwitch: false, reason: 'Current account has healthy quota' };
        case 'usage_summary': {
          const period = payload.period || 'today';
          const base = buildUsageReply(period, payload.startDate, payload.endDate, payload.environmentId, payload.accountId);
          if (period !== 'custom' && (!payload.accountId || payload.accountId === 'all') && (!payload.environmentId || payload.environmentId === 'all')) {
            base.periods = {
              today: buildUsageReply('today'),
              '7d': buildUsageReply('7d'),
              '30d': buildUsageReply('30d'),
              all: buildUsageReply('all'),
            };
          }
          return base;
        }
        case 'usage_events':
          return {
            ok: true,
            snapshot_id: 'snap-events-fixture',
            total: 2,
            rows: [
              {
                id: 'evt-1',
                timestamp: nowSec - 120,
                model: 'gemini-3.1-pro-high',
                thinkingEffort: 'high',
                promptTokens: 18400,
                candidatesTokens: 2450,
                cachedTokens: 12000,
                totalTokens: 32850,
                estimatedUsd: 0.052,
                priced: true,
                outputTps: 91.4,
                environmentId: 'local',
                accountEmail: 'alice@example.test',
              },
              {
                id: 'evt-2',
                timestamp: nowSec - 480,
                model: 'claude-sonnet-4-6-thinking',
                thinkingEffort: 'thinking',
                promptTokens: 24100,
                candidatesTokens: 3120,
                cachedTokens: 16000,
                totalTokens: 43220,
                estimatedUsd: 0.124,
                priced: true,
                outputTps: 69.2,
                environmentId: 'ssh:dev-box.example.test',
                accountEmail: 'alice@example.test',
              },
            ],
          };
        case 'usage_snapshot_release':
          return { ok: true };
        case 'maintenance_scan':
          return buildMaintenanceScan();
        case 'maintenance_preflight':
        case 'account_switch_preflight':
          return { ok: true, state: 'safe', running: false, appRunning: false, uiRunning: false, stableRunning: false, insidersRunning: false, detachedDaemonCount: 0, safe: true };
        case 'proxy_get':
          return { ok: true, proxy: { ...state.proxy }, ...state.proxy };
        case 'proxy_set':
          state.proxy = {
            mode: payload.mode || 'off',
            manualUrl: payload.manualUrl || '',
            effectiveUrl: payload.mode === 'manual' ? (payload.manualUrl || null) : null,
            source: payload.mode || 'off',
            runningState: 'matched',
          };
          return { ok: true, proxy: { ...state.proxy }, ...state.proxy };
        case 'dictionary_sync_status':
          return { ok: true, status: { ...state.dictionarySync } };
        case 'dictionary_sync_set':
          state.dictionarySync.autoSyncEnabled = Boolean(payload.enabled);
          return { ok: true, status: { ...state.dictionarySync } };
        case 'dictionary_sync_check':
          state.dictionarySync.lastCheckAt = Math.floor(Date.now() / 1000);
          state.dictionarySync.lastCheckSuccess = true;
          state.dictionarySync.lastSyncError = null;
          return {
            ok: true,
            synced: true,
            upToDateWithBuiltin: true,
            active: Boolean(state.dictionarySync.active),
            entryCount: state.dictionarySync.entryCount,
            builtinAntigravityVersion: state.dictionarySync.builtinAntigravityVersion,
            latestAntigravityVersion: state.dictionarySync.latestAntigravityVersion,
            status: { ...state.dictionarySync },
          };
        case 'dictionary_sync_clear':
          state.dictionarySync.active = false;
          return {
            ok: true,
            restored: true,
            entryCount: state.dictionarySync.entryCount,
            builtinAntigravityVersion: state.dictionarySync.builtinAntigravityVersion,
            status: { ...state.dictionarySync },
          };
        case 'api_pricing_get':
        case 'pricing_sync_check':
          return buildPricingPayload();
        case 'pricing_sync_set':
          state.pricingAutoSync = Boolean(payload.enabled);
          return { ok: true };
        case 'release_update_check':
          return {
            ok: true,
            currentVersion: SEED.version,
            latestVersion: SEED.version,
            hasUpdate: false,
            releaseUrl: 'https://github.com/Enzoo404/gravitybox/releases/tag/v' + SEED.version,
            publishedAt: '2026-11-28T00:00:00Z',
          };
        case 'language_set':
          state.uiConfig.appLanguage = payload.language || 'system';
          return { ok: true };
        case 'hud_set':
          state.uiConfig.hudEnabled = Boolean(payload.enabled);
          return { ok: true };
        case 'task_list':
          return { ok: true, tasks: [] };
        case 'quota_refresh_start':
        case 'quota_refresh_all':
        case 'quota_refresh':
        case 'remote_quota_refresh':
          return { ok: true, refreshed: true };
        default:
          return { ok: true };
      }
    };

    let nextCbId = 1;
    const callbacks = new Map();
    const listeners = new Map();

    window.__GB_SMOKE_STATE__ = state;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener(event, eventId) {
        const set = listeners.get(event);
        if (set) set.delete(eventId);
      },
    };
    window.__TAURI_INTERNALS__ = {
      transformCallback(callback, once = false) {
        const id = nextCbId++;
        callbacks.set(id, { callback, once });
        return id;
      },
      unregisterCallback(id) {
        callbacks.delete(id);
      },
      convertFileSrc(filePath, protocol = 'asset') {
        return protocol + '://localhost/' + encodeURIComponent(String(filePath || ''));
      },
      async invoke(cmd, args = {}) {
        state.tauriCalls.push(cmd);
        switch (cmd) {
          case 'plugin:event|listen': {
            const id = nextCbId++;
            if (!listeners.has(args.event)) listeners.set(args.event, new Set());
            listeners.get(args.event).add(id);
            return id;
          }
          case 'plugin:event|unlisten':
            return null;
          case 'backend_request':
            return handleBackendRequest(args.payload);
          case 'load_ui_config':
            return { ...state.uiConfig };
          case 'save_ui_config':
            state.uiConfig = { ...state.uiConfig, ...(args.config || {}) };
            return { ...state.uiConfig };
          case 'get_app_info':
            return {
              version: SEED.version,
              stateDir: 'C:\\Users\\demo\\AppData\\Roaming\\GravityBox',
              pipeName: '\\\\.\\pipe\\gravitybox-0123456789abcdef-fedcba9876543210',
              osLabel: 'Windows 11 x86_64 (Smoke Mock)',
              antigravity: {
                installDir: 'C:\\Users\\demo\\AppData\\Local\\Programs\\Antigravity',
                exePath: 'C:\\Users\\demo\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe',
                installed: true,
                version: '2.36.0',
                running: true,
                debugPortReady: true,
              },
            };
          case 'get_autostart':
            return state.autostart;
          case 'set_autostart':
            state.autostart = Boolean(args.enabled);
            return null;
          case 'get_antigravity_running':
            return true;
          case 'set_window_dark_mode':
            state.darkMode = Boolean(args.isDark);
            return null;
          case 'sync_tray_language':
            state.trayEnglish = Boolean(args.isEnglish);
            return null;
          case 'set_tray_autohide_suppressed':
          case 'show_main_window':
          case 'hide_tray_window_cmd':
          case 'open_external_url':
          case 'open_folder':
          case 'reveal_in_explorer':
          case 'open_recycle_bin':
          case 'restart_backend':
          case 'launch_antigravity_cmd':
          case 'save_json_file':
          case 'quit_app':
            return null;
          case 'safe_relaunch_antigravity_cmd':
            return { ok: true, debugPortReady: true, needsBackgroundExitConfirmation: false, reason: 'ready', message: 'Ready' };
          case 'quit_antigravity_and_wait_cmd':
            return { closed: true, reason: 'clean_exit' };
          default:
            return null;
        }
      },
    };
  })();`;
}

class MinimalCDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ws = null;
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  async connect() {
    const ws = new WebSocket(this.wsUrl);
    this.ws = ws;
    await new Promise((resolveOpen, rejectOpen) => {
      const timer = setTimeout(() => rejectOpen(new Error('CDP connect timeout')), 8000);
      ws.addEventListener('open', () => { clearTimeout(timer); resolveOpen(); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(timer); rejectOpen(new Error('CDP connect failed')); }, { once: true });
    });
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (typeof msg.id === 'number') {
        const waiter = this.pending.get(msg.id);
        if (!waiter) return;
        this.pending.delete(msg.id);
        clearTimeout(waiter.timer);
        if (msg.error) waiter.reject(new Error(`CDP ${waiter.method} error: ${msg.error.message || msg.error.code}`));
        else waiter.resolve(msg.result ?? {});
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params ?? {});
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolveCmd, rejectCmd) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectCmd(new Error(`CDP timeout: ${method}`));
      }, 15000);
      this.pending.set(id, { method, resolve: resolveCmd, reject: rejectCmd, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluation failed';
      throw new Error(`Page eval exception: ${desc}`);
    }
    return res.result?.value;
  }
  close() {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('CDP closed'));
    }
    this.pending.clear();
    try { this.ws?.close(); } catch {}
  }
}

async function waitUntil(fn, timeoutMs = 10000, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await new Promise(r => setTimeout(r, 60));
  }
  throw new Error(`等待超时 [${label}]${lastErr ? ': ' + lastErr.message : ''}`);
}

function startDistServer({ preview = false, version = '1.3.0' } = {}) {
  const mockScript = preview ? buildTauriMockInitScript({ version }) : null;
  return new Promise((resolveSrv, rejectSrv) => {
    const server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        if (preview && url.pathname === '/__smoke_tauri_mock.js') {
          res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(mockScript);
          return;
        }
        if (url.pathname === '/favicon.ico' && !existsSync(join(distDir, 'favicon.ico'))) {
          res.writeHead(204, { 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        const relPath = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
        const fullPath = resolve(distDir, relPath);
        if (!fullPath.startsWith(distDir + (process.platform === 'win32' ? '\\' : '/')) && fullPath !== join(distDir, 'index.html')) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        let data = await readFile(fullPath);
        const ext = extname(fullPath).toLowerCase();
        if (preview && ext === '.html') {
          const html = data.toString('utf8').replace('<head>', '<head><script src="/__smoke_tauri_mock.js"></script>');
          data = Buffer.from(html, 'utf8');
        }
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end('Not Found');
      }
    });
    server.once('error', rejectSrv);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolveSrv({ server, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function cliFlagValue(args, flag) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === flag) return args[i + 1] ?? null;
    if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1);
  }
  return null;
}

async function captureShot(cdp, screenshotDir, filename) {
  if (!screenshotDir) return;
  await new Promise(r => setTimeout(r, 150));
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(screenshotDir, filename), Buffer.from(data, 'base64'));
}

async function assertViewHealthy(cdp, label, errors) {
  await new Promise(r => setTimeout(r, 120));
  assert.equal(errors.length, 0, `${label} 出现页面/控制台错误:\n${errors.join('\n')}`);
  const metrics = await cdp.evaluate(`(() => {
    const text = document.body?.innerText || '';
    const docEl = document.documentElement;
    const overflow = Math.max(0, (docEl.scrollWidth || 0) - (docEl.clientWidth || 0));
    return { textLen: text.trim().length, text, overflow, theme: docEl.dataset.theme || '' };
  })()`);
  assert.ok(metrics.textLen > 30, `${label} 页面文本为空或疑似白屏 (len=${metrics.textLen})`);
  assert.ok(metrics.overflow <= 4, `${label} 存在横向溢出 (${metrics.overflow}px)`);
  const unresolved = detectUnresolvedI18nKeys(metrics.text);
  assert.deepEqual(unresolved, [], `${label} 存在未解析的 i18n Key: ${unresolved.join(', ')}`);
  return metrics;
}

async function runSmoke({ screenshotDir = null } = {}) {
  const pkg = JSON.parse(await readFile(join(appRoot, 'package.json'), 'utf8'));
  const version = pkg.version || '1.3.0';
  if (!existsSync(join(distDir, 'index.html'))) {
    throw new Error(`未找到生产前端构建产物：${join(distDir, 'index.html')}，请先运行 npm --prefix windows/app run build`);
  }
  const browserBin = resolveSmokeBrowserBin();
  if (!browserBin) {
    throw new Error('未找到可用 Chromium/Edge 测试浏览器，请通过 CHROME_BIN 指定路径');
  }
  if (screenshotDir) {
    await mkdir(screenshotDir, { recursive: true });
  }

  const { server, origin } = await startDistServer({ preview: false, version });
  const profileDir = await mkdtemp(join(tmpdir(), 'gb-win-ui-smoke-'));
  let browser = null;
  let browserCdp = null;
  let browserStderr = '';
  const openClients = [];
  const checks = [];

  const runCheck = async (name, fn) => {
    const started = performance.now();
    await fn();
    const ms = Math.round(performance.now() - started);
    checks.push({ name, ok: true, ms });
    process.stdout.write(`[smoke-win-ui] PASS ${name} (${ms}ms)\n`);
  };

  try {
    browser = spawn(
      browserBin,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-extensions',
        `--user-data-dir=${profileDir}`,
        '--remote-debugging-port=0',
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
    );
    browser.stderr?.on('data', chunk => { browserStderr = (browserStderr + chunk.toString('utf8')).slice(-8000); });

    const port = await waitUntil(async () => {
      if (browser.exitCode !== null) {
        throw new Error(`测试浏览器提前退出 (code=${browser.exitCode}): ${browserStderr.slice(-400)}`);
      }
      const raw = await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8');
      const num = Number(raw.split(/\r?\n/)[0]);
      return Number.isInteger(num) && num > 0 ? num : null;
    }, 20000, 'DevToolsActivePort');

    const versionInfo = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    browserCdp = new MinimalCDP(versionInfo.webSocketDebuggerUrl);
    await browserCdp.connect();
    openClients.push(browserCdp);

    const openMockedPage = async ({ hash, width, height, initialTheme = 'light', initialLanguage = 'zh-Hans' }) => {
      const { targetId } = await browserCdp.send('Target.createTarget', { url: 'about:blank' });
      const pageTarget = await waitUntil(async () => {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        return list.find(t => t.id === targetId) || null;
      }, 8000, `target ${hash}`);
      const cdp = new MinimalCDP(pageTarget.webSocketDebuggerUrl);
      await cdp.connect();
      openClients.push(cdp);

      const errors = [];
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Log.enable').catch(() => {});
      cdp.on('Runtime.exceptionThrown', (params) => {
        const desc = params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'Uncaught exception';
        errors.push(`[exception] ${desc}`);
      });
      cdp.on('Runtime.consoleAPICalled', (params) => {
        if (params.type === 'error') {
          const msg = (params.args || []).map(a => a.value ?? a.description ?? a.type).join(' ');
          errors.push(`[console.error] ${msg}`);
        }
      });
      cdp.on('Log.entryAdded', (params) => {
        if (params.entry?.level === 'error') {
          const urlSuffix = params.entry.url ? ` (${params.entry.url})` : '';
          errors.push(`[log.error] ${params.entry.text || ''}${urlSuffix}`);
        }
      });

      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: initialTheme }],
      });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: buildTauriMockInitScript({ version, initialTheme, initialLanguage }),
      });
      await cdp.send('Page.navigate', { url: `${origin}/index.html${hash}` });
      await waitUntil(async () => cdp.evaluate(`document.readyState === 'complete' && (document.body?.innerText?.trim()?.length || 0) > 40`), 10000, `render ${hash}`);
      return { cdp, errors, targetId };
    };

    const { cdp: main, errors: mainErrors } = await openMockedPage({ hash: '#main', width: 1000, height: 700, initialTheme: 'light', initialLanguage: 'zh-Hans' });

    await runCheck('主窗口-总览页与缓存清理弹窗 (1000x700 浅色)', async () => {
      await waitUntil(async () => main.evaluate(`document.body.innerText.includes('alice@example.test') && document.body.innerText.includes('82%')`), 8000, 'overview data + quota');
      await assertViewHealthy(main, '总览页', mainErrors);
      await captureShot(main, screenshotDir, '01-overview-light.png');

      // Open and close Maintenance modal from header quick chip
      const openedMaint = await main.evaluate(`(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => /可释放|Reclaimable/i.test(b.textContent || ''));
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      assert.equal(openedMaint, true, '总览页未找到缓存清理入口按钮');
      await waitUntil(async () => main.evaluate(`Boolean(document.querySelector('.gb-modal-overlay'))`), 5000, 'maintenance modal open');
      await assertViewHealthy(main, '缓存清理弹窗', mainErrors);
      await main.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await waitUntil(async () => main.evaluate(`!document.querySelector('.gb-modal-overlay')`), 5000, 'maintenance modal close');
    });

    await runCheck('主窗口-账号页、1.3.0 隐私遮挡与添加账号弹窗', async () => {
      await main.evaluate(`document.querySelectorAll('.gb-nav-item')[1]?.click()`);
      await waitUntil(async () => main.evaluate(`document.body.innerText.includes('alice@example.test') && document.body.innerText.includes('bob@example.test')`), 8000, 'accounts list');
      await assertViewHealthy(main, '账号页', mainErrors);
      await captureShot(main, screenshotDir, '02-accounts-light.png');

      // Toggle 1.3.0 privacy mask
      await main.evaluate(`document.querySelector('.gb-privacy-eye-btn')?.click()`);
      await waitUntil(async () => main.evaluate(`document.querySelector('.gb-privacy-eye-btn')?.getAttribute('aria-pressed') === 'true' && !document.body.innerText.includes('alice@example.test')`), 5000, 'privacy mask on');
      await assertViewHealthy(main, '账号页-隐私遮挡', mainErrors);
      await captureShot(main, screenshotDir, '03-accounts-masked.png');

      // Restore privacy mask off
      await main.evaluate(`document.querySelector('.gb-privacy-eye-btn')?.click()`);
      await waitUntil(async () => main.evaluate(`document.querySelector('.gb-privacy-eye-btn')?.getAttribute('aria-pressed') === 'false' && document.body.innerText.includes('alice@example.test')`), 5000, 'privacy mask off');

      // Open and close AddAccountModal
      const openedAddAccount = await main.evaluate(`(() => {
        const btn = Array.from(document.querySelectorAll('.gb-page-header button')).find(b => /管理账号|添加账号|Manage Accounts|Add Account/i.test(b.textContent || ''));
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      assert.equal(openedAddAccount, true, '账号页未找到管理/添加账号按钮');
      await waitUntil(async () => main.evaluate(`Boolean(document.querySelector('.gb-modal-overlay'))`), 5000, 'add account modal open');
      await assertViewHealthy(main, '添加账号弹窗', mainErrors);
      await main.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await waitUntil(async () => main.evaluate(`!document.querySelector('.gb-modal-overlay')`), 5000, 'add account modal close');
    });

    await runCheck('主窗口-用量页、1.3.0 按思考档切换、自定义日历与明细/定价弹窗', async () => {
      await main.evaluate(`document.querySelectorAll('.gb-nav-item')[2]?.click()`);
      await waitUntil(async () => main.evaluate(`document.body.innerText.includes('81.2') && document.body.innerText.includes('Claude Sonnet 4.6')`), 8000, 'usage loaded');
      await assertViewHealthy(main, '用量页-按模型', mainErrors);
      await captureShot(main, screenshotDir, '04-usage-model.png');

      // Switch to 1.3.0 thinking effort split
      const switchedEffort = await main.evaluate(`(() => {
        const btns = Array.from(document.querySelectorAll('.gb-usage-context-bar .gb-segmented-btn'));
        const target = btns.find(b => /思考档|Thinking/i.test(b.textContent || ''));
        if (!target) return false;
        target.click();
        return true;
      })()`);
      assert.equal(switchedEffort, true, '未找到「按思考档」切换按钮');
      await waitUntil(async () => main.evaluate(`document.body.innerText.includes('High') && document.body.innerText.includes('Low')`), 5000, 'thinking effort badges');
      await assertViewHealthy(main, '用量页-按思考档', mainErrors);
      await captureShot(main, screenshotDir, '05-usage-thinking.png');

      // Switch to 1.3.0 custom date range and open Apple-style DatePicker
      const switchedCustom = await main.evaluate(`(() => {
        const btns = Array.from(document.querySelectorAll('.gb-usage-sticky-header .gb-segmented-btn'));
        const target = btns.find(b => /自定义|Custom/i.test(b.textContent || ''));
        if (!target) return false;
        target.click();
        return true;
      })()`);
      assert.equal(switchedCustom, true, '未找到「自定义」日期区间按钮');
      await waitUntil(async () => main.evaluate(`document.querySelectorAll('.gb-datepicker-main, [data-testid^="win-usage-"]').length > 0 || document.querySelectorAll('button[aria-haspopup="dialog"]').length > 0`), 5000, 'custom datepicker controls');
      await main.evaluate(`(document.querySelector('[data-testid="win-usage-start-picker"] button[aria-haspopup="dialog"]') || document.querySelector('button[aria-haspopup="dialog"]'))?.click()`);
      await waitUntil(async () => main.evaluate(`Boolean(document.querySelector('[role="dialog"]'))`), 5000, 'datepicker popover');
      await assertViewHealthy(main, '用量页-自定义日历', mainErrors);
      await captureShot(main, screenshotDir, '06-usage-custom-datepicker.png');
      await main.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

      // Open and close UsageLogModal and PricingSyncModal
      const openedLog = await main.evaluate(`(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => /请求明细|Request Log/i.test(b.textContent || ''));
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      assert.equal(openedLog, true, '用量页未找到请求明细按钮');
      await waitUntil(async () => main.evaluate(`Boolean(document.querySelector('.gb-modal-overlay')) && document.body.innerText.includes('gemini-3.1-pro-high')`), 5000, 'usage log modal');
      await assertViewHealthy(main, '请求明细弹窗', mainErrors);
      await main.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await waitUntil(async () => main.evaluate(`!document.querySelector('.gb-modal-overlay')`), 5000, 'usage log modal close');

      const openedPricing = await main.evaluate(`(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => /价格基准|Pricing/i.test(b.textContent || ''));
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      assert.equal(openedPricing, true, '用量页未找到价格基准按钮');
      await waitUntil(async () => main.evaluate(`Boolean(document.querySelector('.gb-modal-overlay')) && document.body.innerText.includes('$10.00')`), 5000, 'pricing modal');
      await assertViewHealthy(main, '价格基准弹窗', mainErrors);
      await main.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await waitUntil(async () => main.evaluate(`!document.querySelector('.gb-modal-overlay')`), 5000, 'pricing modal close');
    });

    await runCheck('主窗口-设置页、词典热同步交互与中英实时切换', async () => {
      await main.evaluate(`document.querySelectorAll('.gb-nav-item')[3]?.click()`);
      await waitUntil(async () => main.evaluate(`document.body.innerText.includes('刷新与同步') && document.body.innerText.includes('2.36.0')`), 8000, 'settings loaded');
      await assertViewHealthy(main, '设置页-中文', mainErrors);
      await captureShot(main, screenshotDir, '07-settings-zh.png');

      // Trigger 1.3.0 dictionary hot-sync check and auto-sync toggle
      const clickedDictCheck = await main.evaluate(`(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => /词典|dictionary/i.test(b.getAttribute('aria-label') || '') && /立即检查|Check Now/i.test(b.textContent || ''));
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      assert.equal(clickedDictCheck, true, '设置页未找到词典热同步「立即检查」按钮');
      await waitUntil(async () => main.evaluate(`window.__GB_SMOKE_STATE__.backendCommands.includes('dictionary_sync_check')`), 5000, 'dictionary_sync_check invoked');

      const toggledDictOn = await main.evaluate(`(() => {
        const sw = Array.from(document.querySelectorAll('button[role="switch"]')).find(b => /词典|Dictionary/i.test(b.getAttribute('aria-label') || ''));
        if (!sw) return false;
        sw.click();
        return true;
      })()`);
      assert.equal(toggledDictOn, true, '设置页未找到「自动同步汉化词典」开关');
      await waitUntil(async () => main.evaluate(`window.__GB_SMOKE_STATE__.backendCommands.includes('dictionary_sync_set') && Array.from(document.querySelectorAll('button[role="switch"]')).some(b => /词典|Dictionary/i.test(b.getAttribute('aria-label') || '') && b.getAttribute('aria-checked') === 'true')`), 5000, 'dictionary_sync_set on');
      // Restore toggle off
      await main.evaluate(`(() => {
        const sw = Array.from(document.querySelectorAll('button[role="switch"]')).find(b => /词典|Dictionary/i.test(b.getAttribute('aria-label') || ''));
        sw?.click();
      })()`);
      await waitUntil(async () => main.evaluate(`Array.from(document.querySelectorAll('button[role="switch"]')).some(b => /词典|Dictionary/i.test(b.getAttribute('aria-label') || '') && b.getAttribute('aria-checked') === 'false')`), 5000, 'dictionary_sync_set off');
      await assertViewHealthy(main, '设置页-词典热同步交互', mainErrors);

      // Switch language to English and verify live i18n update
      const switchedEn = await main.evaluate(`(() => {
        const btns = Array.from(document.querySelectorAll('.gb-segmented-btn, option'));
        const enBtn = btns.find(el => el.tagName === 'BUTTON' && /^English$/i.test((el.textContent || '').trim()));
        if (enBtn) { enBtn.click(); return true; }
        const sel = Array.from(document.querySelectorAll('select')).find(s => Array.from(s.options).some(o => o.value === 'en'));
        if (sel) { sel.value = 'en'; sel.dispatchEvent(new Event('change', { bubbles: true })); return true; }
        return false;
      })()`);
      assert.equal(switchedEn, true, '未找到 English 语言切换控件');
      await waitUntil(async () => main.evaluate(`document.body.innerText.includes('Overview') && document.body.innerText.includes('Refresh & Sync')`), 5000, 'english locale');
      await assertViewHealthy(main, '设置页-英文', mainErrors);

      // Switch back to zh-Hans
      await main.evaluate(`(() => {
        const zhBtn = Array.from(document.querySelectorAll('.gb-segmented-btn')).find(el => /简体中文/.test(el.textContent || ''));
        if (zhBtn) { zhBtn.click(); return; }
        const sel = Array.from(document.querySelectorAll('select')).find(s => Array.from(s.options).some(o => o.value === 'zh-Hans'));
        if (sel) { sel.value = 'zh-Hans'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      })()`);
      await waitUntil(async () => main.evaluate(`document.body.innerText.includes('总览')`), 5000, 'zh locale restored');
    });

    await runCheck('主窗口-关于页与受控更新检查', async () => {
      await main.evaluate(`document.querySelectorAll('.gb-nav-item')[4]?.click()`);
      await waitUntil(async () => main.evaluate(`document.body.innerText.includes('v${version}') && document.body.innerText.includes('Antigravity 2.36.0')`), 8000, 'about loaded');
      await main.evaluate(`(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => /检查更新|Check for Updates/i.test(b.textContent || ''));
        btn?.click();
      })()`);
      await waitUntil(async () => main.evaluate(`window.__GB_SMOKE_STATE__.backendCommands.includes('release_update_check')`), 5000, 'update check invoked');
      await assertViewHealthy(main, '关于页', mainErrors);
      await captureShot(main, screenshotDir, '08-about-light.png');
    });

    await runCheck('主窗口-深色主题与最小窗口尺寸 (860x580) 无溢出', async () => {
      await main.evaluate(`document.querySelector('.gb-sidebar-footer button.gb-icon-btn')?.click()`);
      await waitUntil(async () => main.evaluate(`document.documentElement.dataset.theme === 'dark'`), 5000, 'dark theme');
      await main.send('Emulation.setDeviceMetricsOverride', { width: 860, height: 580, deviceScaleFactor: 2, mobile: false });
      await main.evaluate(`document.querySelectorAll('.gb-nav-item')[0]?.click()`);
      await assertViewHealthy(main, '总览页-深色860x580', mainErrors);
      await captureShot(main, screenshotDir, '09-overview-dark-860x580.png');
      await main.evaluate(`document.querySelectorAll('.gb-nav-item')[2]?.click()`);
      await assertViewHealthy(main, '用量页-深色860x580', mainErrors);
      await captureShot(main, screenshotDir, '10-usage-dark-860x580.png');
    });

    await runCheck('系统托盘窗口 (#tray 424x535 浅色/深色与用量/配额/账号三标签)', async () => {
      const { cdp: tray, errors: trayErrors } = await openMockedPage({ hash: '#tray', width: 424, height: 535, initialTheme: 'light', initialLanguage: 'zh-Hans' });
      await waitUntil(async () => tray.evaluate(`document.body.innerText.includes('1.35M') && document.body.innerText.includes('40.2%')`), 8000, 'tray usage loaded');
      await assertViewHealthy(tray, '托盘窗口-用量', trayErrors);
      await captureShot(tray, screenshotDir, '11-tray-usage-light.png');

      // Switch to Quota tab inside TrayWindow
      const switchedQuotaTab = await tray.evaluate(`(() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const target = btns.find(b => /^(配额|Quota)$/i.test((b.textContent || '').trim()));
        if (!target) return false;
        target.click();
        return true;
      })()`);
      assert.equal(switchedQuotaTab, true, '托盘窗口未找到配额标签按钮');
      await waitUntil(async () => tray.evaluate(`document.body.innerText.includes('82%') && document.body.innerText.includes('Gemini 3.1 Pro')`), 5000, 'tray quota tab');
      await assertViewHealthy(tray, '托盘窗口-配额', trayErrors);
      await captureShot(tray, screenshotDir, '12-tray-quota-light.png');

      // Switch to Accounts tab inside TrayWindow
      const switchedAccountsTab = await tray.evaluate(`(() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const target = btns.find(b => /^(账号|Accounts)$/i.test((b.textContent || '').trim()));
        if (!target) return false;
        target.click();
        return true;
      })()`);
      assert.equal(switchedAccountsTab, true, '托盘窗口未找到账号标签按钮');
      await waitUntil(async () => tray.evaluate(`document.body.innerText.includes('alice@example.test') && document.body.innerText.includes('bob@example.test')`), 5000, 'tray accounts tab');
      await assertViewHealthy(tray, '托盘窗口-账号', trayErrors);
      await captureShot(tray, screenshotDir, '13-tray-accounts-light.png');

      // Also verify dark theme on #tray
      const { cdp: trayDark, errors: trayDarkErrors } = await openMockedPage({ hash: '#tray', width: 424, height: 535, initialTheme: 'dark', initialLanguage: 'zh-Hans' });
      await waitUntil(async () => trayDark.evaluate(`document.documentElement.dataset.theme === 'dark' && document.body.innerText.includes('1.35M') && document.body.innerText.includes('40.2%')`), 8000, 'tray dark usage loaded');
      await assertViewHealthy(trayDark, '托盘窗口-深色', trayDarkErrors);
      await captureShot(trayDark, screenshotDir, '14-tray-usage-dark.png');
    });

    const invokedSummary = await main.evaluate(`({
      tauriCount: window.__GB_SMOKE_STATE__.tauriCalls.length,
      backendUnique: [...new Set(window.__GB_SMOKE_STATE__.backendCommands)].sort(),
    })`);
    assert.ok(invokedSummary.backendUnique.includes('dashboard_summary'), '未触发 dashboard_summary');
    assert.ok(invokedSummary.backendUnique.includes('account_list'), '未触发 account_list');
    assert.ok(invokedSummary.backendUnique.includes('usage_summary'), '未触发 usage_summary');
    assert.ok(invokedSummary.backendUnique.includes('dictionary_sync_status'), '未触发 dictionary_sync_status');
    assert.ok(invokedSummary.backendUnique.includes('dictionary_sync_check'), '未触发 dictionary_sync_check');
    assert.ok(invokedSummary.backendUnique.includes('dictionary_sync_set'), '未触发 dictionary_sync_set');
    assert.ok(invokedSummary.backendUnique.includes('proxy_get'), '未触发 proxy_get');
    assert.ok(invokedSummary.backendUnique.includes('maintenance_scan'), '未触发 maintenance_scan');
    process.stdout.write(`[smoke-win-ui] 全部 ${checks.length} 项前端冒烟通过；覆盖后端 IPC 命令 ${invokedSummary.backendUnique.length} 个 (${invokedSummary.backendUnique.join(', ')})\n`);
    if (screenshotDir) {
      process.stdout.write(`[smoke-win-ui] 截图已输出至：${screenshotDir}\n`);
    }
  } finally {
    if (browserCdp) {
      await browserCdp.send('Browser.close').catch(() => {});
    }
    for (const client of openClients) client.close();
    if (browser && browser.exitCode === null) {
      const waitExit = (ms) => new Promise((resolveWait) => {
        if (!browser || browser.exitCode !== null) return resolveWait();
        const done = () => { clearTimeout(t); resolveWait(); };
        const t = setTimeout(() => { browser.off('exit', done); resolveWait(); }, ms);
        browser.once('exit', done);
      });
      await waitExit(600);
      if (browser.exitCode === null) {
        if (process.platform === 'win32' && browser.pid) {
          await new Promise((resolveKill) => {
            execFile('taskkill.exe', ['/T', '/F', '/PID', String(browser.pid)], { windowsHide: true }, () => resolveKill());
          });
        } else {
          try { browser.kill('SIGTERM'); } catch {}
          await waitExit(400);
          if (browser.exitCode === null) {
            try { browser.kill('SIGKILL'); } catch {}
          }
        }
      }
    }
    await new Promise(r => server.close(() => r()));
    await rm(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  }
}

async function runPreview() {
  const pkg = JSON.parse(await readFile(join(appRoot, 'package.json'), 'utf8'));
  const version = pkg.version || '1.3.0';
  if (!existsSync(join(distDir, 'index.html'))) {
    throw new Error(`未找到生产前端构建产物：${join(distDir, 'index.html')}，请先运行 npm --prefix windows/app run build`);
  }
  const { origin } = await startDistServer({ preview: true, version });
  process.stdout.write(`[preview-win-ui] Windows 前端本地 Mock 预览已就绪（按 Ctrl+C 退出）：\n`);
  process.stdout.write(`  主窗口 (1000x700): ${origin}/index.html#main\n`);
  process.stdout.write(`  托盘窗 (424x535):  ${origin}/index.html#tray\n`);
}

const isMain = typeof process.argv[1] === 'string' &&
  resolve(process.argv[1]).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (isMain) {
  const argv = process.argv.slice(2);
  if (argv.includes('--preview')) {
    runPreview().catch(err => {
      console.error(`[preview-win-ui] ${err?.message ?? err}`);
      process.exitCode = 1;
    });
  } else {
    const shotArg = cliFlagValue(argv, '--screenshots');
    const screenshotDir = shotArg ? resolve(shotArg) : null;
    runSmoke({ screenshotDir }).catch(err => {
      console.error(`[smoke-win-ui] ${err?.message ?? err}`);
      process.exitCode = 1;
    });
  }
}
