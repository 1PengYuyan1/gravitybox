import modelCatalogJson from '@root-assets/model-catalog.json';
import type { DailyTrendRaw, ModelUsageRaw, TrendBarPoint } from './types';
import { translate, type ResolvedLocale } from './i18n';

const CATALOG_NAMES: Record<string, string> =
  ((modelCatalogJson as { names?: Record<string, string> })?.names) ?? {};

const STANDALONE_GEMINI_RE = /^gemini-((?:3\.[5-9]|[4-9](?:\.[0-9]+)?))-([a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/i;
const THINKING_SUFFIX_RE =
  /(?:-(?:tiered|extra-high|extra-low|extrahigh|extralow|x-high|x-low|xhigh|xlow|extra|high|medium|low|minimal|thinking|max))+$/i;

const INT_FORMATTERS: Record<ResolvedLocale, Intl.NumberFormat> = {
  'zh-Hans': new Intl.NumberFormat('zh-CN'),
  en: new Intl.NumberFormat('en-US'),
};
const USD_LARGE_FORMATTER = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const EFFORT_SET = new Set([
  'high', 'medium', 'low', 'extra low', 'extra-low',
  'xhigh', 'extra', 'extra high', 'extra-high',
  'minimal', 'max',
]);

function formatStandaloneGemini(stripped: string): string | null {
  const m = STANDALONE_GEMINI_RE.exec(stripped);
  if (!m) return null;
  const ver = m[1];
  const code = m[2]
    .split('-')
    .map((s) => (s ? s[0].toUpperCase() + s.slice(1) : s))
    .join(' ');
  return `Gemini ${ver} ${code}`;
}

export function modelDisplayName(identifier: string): string {
  const trimmed = identifier.trim();
  if (!trimmed) return identifier;
  const lower = trimmed.toLowerCase();
  if (CATALOG_NAMES[lower]) return CATALOG_NAMES[lower];
  if (lower.startsWith('google/') && CATALOG_NAMES[lower.slice(7)]) {
    return CATALOG_NAMES[lower.slice(7)];
  }

  for (const [open, close] of [[' (', ')'], ['（', '）'], ['(', ')']] as const) {
    if (trimmed.endsWith(close)) {
      const idx = trimmed.lastIndexOf(open);
      if (idx > 0) {
        const baseRaw = trimmed.slice(0, idx).trim();
        const innerRaw = trimmed.slice(idx + open.length, -close.length).trim();
        if (baseRaw && innerRaw) {
          const baseDisplay = CATALOG_NAMES[baseRaw.toLowerCase()] ?? baseRaw;
          if (EFFORT_SET.has(innerRaw.toLowerCase())) return baseDisplay;
          return `${baseDisplay} ${innerRaw}`;
        }
      }
    }
  }

  const suffixTable: Array<[string, string | null]> = [
    ['-extra-high-thinking', 'Thinking'],
    ['-extra-low-thinking', 'Thinking'],
    ['-xhigh-thinking', 'Thinking'],
    ['-extra-thinking', 'Thinking'],
    ['-high-thinking', 'Thinking'],
    ['-medium-thinking', 'Thinking'],
    ['-low-thinking', 'Thinking'],
    ['-minimal-thinking', 'Thinking'],
    ['-max-thinking', 'Thinking'],
    ['-thinking', 'Thinking'],
    ['-extra', null],
    ['-preview', 'Preview'],
  ];
  const stripped = lower.startsWith('google/') ? lower.slice(7) : lower;
  for (const [suffix, label] of suffixTable) {
    if (stripped.endsWith(suffix)) {
      const baseKey = stripped.slice(0, -suffix.length);
      const baseName = CATALOG_NAMES[baseKey] ?? formatStandaloneGemini(baseKey);
      if (baseName) return label ? `${baseName} ${label}` : baseName;
    }
  }

  const standalone = formatStandaloneGemini(stripped);
  if (standalone) return standalone;
  return trimmed;
}

export function localizedModelLabel(raw: string | undefined | null, locale: ResolvedLocale): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed === '未知模型' || trimmed.toLowerCase() === 'unknown model') {
    return translate(locale, 'menu_panel.unknown_model');
  }
  return trimmed;
}

export function inferredBrands(title: string): Array<'gemini' | 'claude' | 'openai'> {
  const lower = title.toLowerCase();
  if (lower.includes('claude') && (lower.includes('gpt') || lower.includes('openai'))) {
    return ['claude', 'openai'];
  }
  if (
    lower.includes('gemini') ||
    lower.includes('orchestrator') ||
    lower.includes('argon') ||
    lower.includes('carbon') ||
    lower.includes('neon') ||
    lower.includes('hydrogen')
  ) {
    return ['gemini'];
  }
  if (lower.includes('claude')) return ['claude'];
  if (lower.includes('gpt') || lower.includes('openai') || /(?:^|\b)o[1-9](?:$|[-_\s])/.test(lower)) {
    return ['openai'];
  }
  return [];
}

export function formatInteger(value: number, locale: ResolvedLocale): string {
  const n = Number.isFinite(value) ? Math.round(value) : 0;
  return (INT_FORMATTERS[locale] ?? INT_FORMATTERS['zh-Hans']).format(n);
}

export function formatCompactTokens(count: number, locale: ResolvedLocale, formatSmallWithLocale = false): string {
  const value = Math.max(0, Math.round(Number.isFinite(count) ? count : 0));
  if (value < 1000) {
    return formatSmallWithLocale ? formatInteger(value, locale) : String(value);
  }
  const scale = Math.pow(10, Math.floor(Math.log10(value)) - 2);
  const rounded = Math.round(value / scale) * scale;
  const divisor = rounded >= 1e9 ? 1e9 : rounded >= 1e6 ? 1e6 : 1e3;
  const unit = divisor === 1e9 ? 'B' : divisor === 1e6 ? 'M' : 'K';
  const scaled = rounded / divisor;
  const decimals = Math.max(0, 2 - Math.floor(Math.log10(scaled)));
  let num = scaled.toFixed(decimals);
  if (num.includes('.')) {
    num = num.replace(/0+$/, '').replace(/\.$/, '');
  }
  return num + unit;
}

export function formatCompactCount(
  count: number,
  locale: ResolvedLocale,
  compactThreshold = 10_000,
): string {
  const value = Math.max(0, Math.round(Number.isFinite(count) ? count : 0));
  if (value < Math.max(1000, compactThreshold)) {
    return formatInteger(value, locale);
  }
  return formatCompactTokens(value, locale);
}

export function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0.00';
  if (value < 0.001) return '<$0.001';
  if (value < 0.01) return `$${value.toFixed(3)}`;
  if (value >= 1000) {
    return '$' + USD_LARGE_FORMATTER.format(value);
  }
  return `$${value.toFixed(2)}`;
}

export function formatCompactUsd(value: number): string {
  if (!Number.isFinite(value) || value < 1000) {
    return formatUsd(value);
  }
  const scale = Math.pow(10, Math.floor(Math.log10(value)) - 2);
  const rounded = Math.round(value / scale) * scale;
  const divisor = rounded >= 1e9 ? 1e9 : rounded >= 1e6 ? 1e6 : 1e3;
  const unit = divisor === 1e9 ? 'B' : divisor === 1e6 ? 'M' : 'K';
  const scaled = rounded / divisor;
  const decimals = Math.max(0, 2 - Math.floor(Math.log10(scaled)));
  let num = scaled.toFixed(decimals);
  if (num.includes('.')) {
    num = num.replace(/0+$/, '').replace(/\.$/, '');
  }
  return `$${num}${unit}`;
}

export function formatBytes(bytes: number): string {
  const b = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (b === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = b;
  let idx = 0;
  while (val >= 1000 && idx < units.length - 1) {
    val /= 1000;
    idx++;
  }
  const decimals = idx === 0 ? 0 : val >= 100 ? 0 : val >= 10 ? 1 : 2;
  const s = val.toFixed(decimals).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
  return `${s} ${units[idx]}`;
}

export function formatShortDateTime(timestampSecOrMs: number | Date): string {
  if (typeof timestampSecOrMs === 'number' && (!Number.isFinite(timestampSecOrMs) || timestampSecOrMs <= 0)) {
    return '';
  }
  const d = timestampSecOrMs instanceof Date
    ? timestampSecOrMs
    : new Date(timestampSecOrMs < 1e11 ? timestampSecOrMs * 1000 : timestampSecOrMs);
  if (Number.isNaN(d.getTime())) return '';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

export function formatFullDateTime(timestampSecOrMs: number | Date): string {
  if (typeof timestampSecOrMs === 'number' && (!Number.isFinite(timestampSecOrMs) || timestampSecOrMs <= 0)) {
    return '';
  }
  const d = timestampSecOrMs instanceof Date
    ? timestampSecOrMs
    : new Date(timestampSecOrMs < 1e11 ? timestampSecOrMs * 1000 : timestampSecOrMs);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const sec = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${sec}`;
}

export function bucketDailyTrends(
  daily: DailyTrendRaw[],
  metric: 'tokens' | 'requests' | 'cost',
): TrendBarPoint[] {
  const valOf = (d: DailyTrendRaw): number =>
    metric === 'requests'
      ? Number(d.requestCount ?? d.request_count ?? 0) || 0
      : metric === 'cost'
      ? Number(d.estimatedUsd ?? d.estimated_usd ?? 0) || 0
      : Number(d.totalTokens ?? d.total_tokens ?? 0) || 0;

  if (daily.length > 270) {
    const map = new Map<string, number>();
    const order: string[] = [];
    for (const d of daily) {
      const monthKey = d.date.slice(0, 7);
      if (!map.has(monthKey)) order.push(monthKey);
      map.set(monthKey, (map.get(monthKey) ?? 0) + valOf(d));
    }
    return order.map((m) => ({
      label: m.length >= 7 ? m.slice(2) : m,
      tooltipLabel: m,
      value: map.get(m) ?? 0,
    }));
  }

  if (daily.length > 60) {
    const buckets = new Map<string, { firstShort: string; lastShort: string; value: number }>();
    const order: string[] = [];
    const isoWeekKey = (dateStr: string): string => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
      if (!m) return dateStr;
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
      const dayNum = dt.getUTCDay() || 7;
      dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
      const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
      const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
      return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
    };
    for (const item of daily) {
      const shortDate = item.date.length >= 10 ? item.date.slice(5) : item.date;
      const key = isoWeekKey(item.date);
      const existing = buckets.get(key);
      if (existing) {
        existing.lastShort = shortDate;
        existing.value += valOf(item);
      } else {
        order.push(key);
        buckets.set(key, { firstShort: shortDate, lastShort: shortDate, value: valOf(item) });
      }
    }
    return order.map((k) => {
      const b = buckets.get(k)!;
      return {
        label: b.firstShort,
        tooltipLabel: b.firstShort === b.lastShort ? b.firstShort : `${b.firstShort} ~ ${b.lastShort}`,
        value: b.value,
      };
    });
  }

  return daily.map((d) => ({
    label: d.date.length >= 10 ? d.date.slice(5) : d.date,
    tooltipLabel: d.date,
    value: valOf(d),
  }));
}

export function formatShortTime(timestampSecOrMs: number | Date): string {
  const d = timestampSecOrMs instanceof Date
    ? timestampSecOrMs
    : new Date(timestampSecOrMs < 1e11 ? timestampSecOrMs * 1000 : timestampSecOrMs);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${min}`;
}

export function accountDisplayName(name: string | undefined | null, email: string | undefined | null, locale: ResolvedLocale): string {
  const cleanName = (name ?? '').trim();
  if (cleanName) return cleanName;
  const cleanEmail = (email ?? '').trim();
  if (cleanEmail) {
    const at = cleanEmail.indexOf('@');
    if (at > 0) return cleanEmail.slice(0, at);
    return cleanEmail;
  }
  return translate(locale, 'accounts.unnamed');
}

export function maskLocalSegment(segment: string | undefined | null): string {
  const trimmed = (segment ?? '').trim();
  if (!trimmed) return '';
  const chars = Array.from(trimmed);
  if (chars.length === 1) return '•••';
  if (chars.length <= 3) return `${chars[0]}•••`;
  return `${chars[0]}${chars[1]}•••${chars[chars.length - 1]}`;
}

export function maskEmail(email: string | undefined | null): string {
  const trimmed = (email ?? '').trim();
  if (!trimmed) return '';
  const at = trimmed.indexOf('@');
  if (at <= 0) {
    return maskLocalSegment(trimmed);
  }
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const maskedLocal = maskLocalSegment(local);
  if (!domain) return `${maskedLocal}@•••`;
  const parts = domain.split('.').filter((p) => p.length > 0);
  let maskedDomain: string;
  if (parts.length >= 2) {
    const firstChars = Array.from(parts[0] ?? '');
    const tld = parts[parts.length - 1] ?? '';
    maskedDomain = `${firstChars[0] ?? '•'}•••.${tld}`;
  } else {
    const dChars = Array.from(domain);
    maskedDomain = dChars.length <= 1 ? '•' : `${dChars[0]}•••`;
  }
  return `${maskedLocal}@${maskedDomain}`;
}

export function maskDisplayName(name: string | undefined | null): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return maskEmail(trimmed);
  const chars = Array.from(trimmed);
  if (chars.length === 1) return '••••';
  return `${chars[0]}•••`;
}

export function displayAccountIdentity(
  name: string | undefined | null,
  email: string | undefined | null,
  locale: ResolvedLocale,
  masked: boolean,
): { name: string; email: string } {
  const cleanName = (name ?? '').trim();
  const cleanEmail = (email ?? '').trim();
  let resolvedName: string;
  if (cleanName) {
    resolvedName = masked ? maskDisplayName(cleanName) : cleanName;
  } else if (cleanEmail) {
    const at = cleanEmail.indexOf('@');
    const local = at > 0 ? cleanEmail.slice(0, at) : cleanEmail;
    resolvedName = masked ? maskLocalSegment(local) : local;
  } else {
    resolvedName = translate(locale, 'accounts.unnamed');
  }
  return {
    name: resolvedName,
    email: cleanEmail ? (masked ? maskEmail(cleanEmail) : cleanEmail) : '',
  };
}

export function formatAccountOptionLabel(
  opt: { label?: string; email?: string; name?: string | null; id: string },
  masked: boolean,
): string {
  const rawLabel = (opt.label ?? '').trim();
  const rawEmail = (opt.email ?? '').trim();
  const rawName = (opt.name ?? '').trim();
  if (!masked) {
    return rawLabel || rawEmail || rawName || opt.id;
  }
  if (rawName && rawEmail && rawName.toLowerCase() !== rawEmail.toLowerCase()) {
    return `${maskDisplayName(rawName)} (${maskEmail(rawEmail)})`;
  }
  if (rawEmail) return maskEmail(rawEmail);
  if (rawName) return maskDisplayName(rawName);
  if (rawLabel) {
    return rawLabel.includes('@') ? maskEmailsInText(rawLabel, [], true) : maskDisplayName(rawLabel);
  }
  return opt.id.includes('@') ? maskEmail(opt.id) : maskDisplayName(opt.id);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function maskEmailsInText(
  text: string | undefined | null,
  knownEmails: Array<string | undefined | null> = [],
  masked = true,
): string {
  const raw = text ?? '';
  if (!masked || !raw) return raw;
  let output = raw;
  const uniqueKnown = Array.from(
    new Set(knownEmails.map((e) => (e ?? '').trim()).filter((e) => e.length > 0)),
  ).sort((a, b) => b.length - a.length);
  for (const email of uniqueKnown) {
    output = output.replace(new RegExp(escapeRegExp(email), 'gi'), maskEmail(email));
  }
  return output.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => maskEmail(m));
}

export function normalizeTier(raw: string | undefined | null, locale: ResolvedLocale): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase();
  if (['FREE', 'PRO', 'ULTRA', 'ENTERPRISE', 'TEAM', 'PLUS'].includes(upper)) return upper;
  if (trimmed === '待确认' || upper === 'PENDING') {
    return translate(locale, 'overview.tier_pending');
  }
  return upper;
}

export function localizeCountdown(raw: string, locale: ResolvedLocale): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (locale === 'en') {
    if (trimmed === '即将重置') return translate(locale, 'quota.countdown.soon');
    if (trimmed === '已过' || trimmed === '重置时间已过') return translate(locale, 'quota.countdown.passed');
    const re = /([0-9]+)\s*(天|小时|分钟|分|秒)/g;
    const parts: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(trimmed)) !== null) {
      const unitMap: Record<string, string> = { 天: 'd', 小时: 'h', 分钟: 'm', 分: 'm', 秒: 's' };
      parts.push(`${m[1]}${unitMap[m[2]] ?? m[2]}`);
    }
    if (parts.length > 0) {
      const dur = parts.join(' ');
      return trimmed.includes('后重置') ? translate(locale, 'quota.countdown.resets_in', { duration: dur }) : dur;
    }
    return trimmed;
  }
  if (/resetting soon/i.test(trimmed)) return translate(locale, 'quota.countdown.soon');
  if (/^passed$/i.test(trimmed) || /time passed/i.test(trimmed)) return translate(locale, 'quota.countdown.passed');
  if (!/[天小时分钟秒]/.test(trimmed)) {
    const enRe = /([0-9]+)\s*(d|h|m|s)\b/gi;
    const parts: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = enRe.exec(trimmed)) !== null) {
      const unitMap: Record<string, string> = { d: '天', h: '小时', m: '分钟', s: '秒' };
      parts.push(`${m[1]} ${unitMap[m[2].toLowerCase()] ?? m[2]}`);
    }
    if (parts.length > 0) {
      const dur = parts.join(' ');
      return /reset/i.test(trimmed) ? translate(locale, 'quota.countdown.resets_in', { duration: dur }) : dur;
    }
  }
  return trimmed;
}

export function baseModelKey(rawModel: string): string {
  const trimmed = rawModel.trim();
  if (!trimmed || trimmed === '未知模型' || trimmed.toLowerCase() === 'unknown model') {
    return trimmed;
  }
  const stripped = trimmed.replace(THINKING_SUFFIX_RE, '').trim();
  return stripped || trimmed;
}

export interface FoldedModelUsage {
  model: string;
  modelId: string;
  thinkingEffort?: string | null;
  totalTokens: number;
  promptTokens: number;
  candidatesTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  requestCount: number;
  estimatedUsd: number;
  unpricedTokens: number;
  priced: boolean;
  partiallyPriced: boolean;
  pricingStatus: string;
  avgOutputTps?: number | null;
  medianOutputTps?: number | null;
  speedSampleCount?: number;
  speedOutputTokens?: number;
  speedDurationSeconds?: number;
}

function readOptionalPositiveTps(item: {
  avgOutputTps?: number | null;
  avg_output_tps?: number | null;
  medianOutputTps?: number | null;
  median_output_tps?: number | null;
  outputTps?: number | null;
  output_tps?: number | null;
}): number | null {
  const raw =
    item.avgOutputTps ??
    item.avg_output_tps ??
    item.medianOutputTps ??
    item.median_output_tps ??
    item.outputTps ??
    item.output_tps;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
}

export function formatOutputTps(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return `${value.toFixed(1)} tok/s`;
}

export function thinkingEffortDisplayLabel(raw: string | null | undefined): string | null {
  const key = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  switch (key) {
    case 'minimal':
      return 'Minimal';
    case 'extra_low':
    case 'extralow':
      return 'Extra Low';
    case 'low':
      return 'Low';
    case 'medium':
      return 'Medium';
    case 'high':
      return 'High';
    case 'xhigh':
    case 'extra_high':
    case 'extrahigh':
    case 'extra':
      return 'XHigh';
    case 'max':
      return 'Max';
    case 'thinking':
      return 'Thinking';
    default:
      return null;
  }
}

export function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function defaultCustomDateRange(now: Date = new Date()): { startDate: string; endDate: string } {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  return {
    startDate: formatLocalIsoDate(start),
    endDate: formatLocalIsoDate(end),
  };
}

export function normalizeEffortModelRows(rows: ModelUsageRaw[]): FoldedModelUsage[] {
  const out: FoldedModelUsage[] = rows.map((item) => {
    const raw = (item.model ?? '').trim();
    const total = Number(item.totalTokens ?? item.total_tokens ?? 0) || 0;
    const input = Number(item.promptTokens ?? item.input_tokens ?? 0) || 0;
    const output = Number(item.candidatesTokens ?? item.output_tokens ?? 0) || 0;
    const cached = Number(item.cachedTokens ?? item.cached_tokens ?? 0) || 0;
    const cacheWrite = Number(item.cacheWriteTokens ?? item.cache_write_tokens ?? 0) || 0;
    const req = Number(item.requestCount ?? item.request_count ?? 0) || 0;
    const usd = Number(item.estimatedUsd ?? item.estimated_usd ?? 0) || 0;
    const unpriced = Number(item.unpricedTokens ?? item.unpriced_tokens ?? 0) || 0;
    const itemPartial = item.partiallyPriced === true;
    const itemPriced = item.priced ?? (usd > 0 || (unpriced === 0 && total > 0 && item.priced === undefined));
    return {
      model: raw,
      modelId: String(item.modelId ?? item.model_id ?? raw),
      thinkingEffort: item.thinkingEffort ?? item.thinking_effort ?? null,
      totalTokens: total,
      promptTokens: input,
      candidatesTokens: output,
      cachedTokens: cached,
      cacheWriteTokens: cacheWrite,
      requestCount: req,
      estimatedUsd: usd,
      unpricedTokens: unpriced,
      priced: Boolean(itemPriced && !itemPartial && unpriced === 0),
      partiallyPriced: Boolean(itemPartial || ((itemPriced || usd > 0) && unpriced > 0)),
      pricingStatus: String(item.pricingStatus ?? ''),
      avgOutputTps: readOptionalPositiveTps(item),
      medianOutputTps: readOptionalPositiveTps(item),
      speedSampleCount: Number(item.speedSampleCount ?? item.speed_sample_count ?? 0) || 0,
      speedOutputTokens: Number(item.speedOutputTokens ?? item.speed_output_tokens ?? 0) || 0,
      speedDurationSeconds: Number(item.speedDurationSeconds ?? item.speed_duration_seconds ?? 0) || 0,
    };
  });
  return sortModelsByUsage(out);
}

export function foldThinkingVariants(rows: ModelUsageRaw[]): FoldedModelUsage[] {
  const order: string[] = [];
  const map = new Map<string, {
    model: string;
    modelId: string;
    total: number;
    input: number;
    output: number;
    cached: number;
    cacheWrite: number;
    req: number;
    usd: number;
    unpriced: number;
    anyPriced: boolean;
    allPriced: boolean;
    anyExpired: boolean;
    pricingStatus: string;
    medianOutputTps: number | null;
    bestSpeedSampleCount: number;
    speedSampleCount: number;
    speedOutputTokens: number;
    speedDurationSeconds: number;
  }>();

  for (const item of rows) {
    const raw = (item.model ?? '').trim();
    const folded = baseModelKey(raw);
    const key = folded ? folded.toLowerCase() : `__empty__:${order.length}`;
    const total = Number(item.totalTokens ?? item.total_tokens ?? 0) || 0;
    const input = Number(item.promptTokens ?? item.input_tokens ?? 0) || 0;
    const output = Number(item.candidatesTokens ?? item.output_tokens ?? 0) || 0;
    const cached = Number(item.cachedTokens ?? item.cached_tokens ?? 0) || 0;
    const cacheWrite = Number(item.cacheWriteTokens ?? item.cache_write_tokens ?? 0) || 0;
    const req = Number(item.requestCount ?? item.request_count ?? 0) || 0;
    const usd = Number(item.estimatedUsd ?? item.estimated_usd ?? 0) || 0;
    const unpriced = Number(item.unpricedTokens ?? item.unpriced_tokens ?? 0) || 0;
    const itemPartial = item.partiallyPriced === true;
    const itemPriced = item.priced ?? (usd > 0 || (unpriced === 0 && total > 0 && item.priced === undefined));
    const effectivePriced = itemPriced || itemPartial;
    const status = String(item.pricingStatus ?? '');
    const itemExpired = status === 'expired';
    const rawId = String(item.modelId ?? item.model_id ?? raw);
    const tps = readOptionalPositiveTps(item);
    const sampleCount = Number(item.speedSampleCount ?? item.speed_sample_count ?? 0) || 0;
    const speedTokens = Math.max(0, Number(item.speedOutputTokens ?? item.speed_output_tokens ?? 0) || 0);
    const speedDuration = Math.max(0, Number(item.speedDurationSeconds ?? item.speed_duration_seconds ?? 0) || 0);

    const existing = map.get(key);
    if (existing) {
      existing.total += total;
      existing.input += input;
      existing.output += output;
      existing.cached += cached;
      existing.cacheWrite += cacheWrite;
      existing.req += req;
      existing.usd += usd;
      existing.unpriced += unpriced;
      existing.anyPriced = existing.anyPriced || effectivePriced;
      existing.allPriced = existing.allPriced && itemPriced && !itemPartial;
      existing.anyExpired = existing.anyExpired || itemExpired;
      if (raw.toLowerCase() === folded.toLowerCase()) {
        existing.model = raw;
      }
      if ((!existing.pricingStatus || existing.pricingStatus === 'unpriced') && status && status !== 'unpriced') {
        existing.pricingStatus = status;
      }
      if (speedTokens > 0 && speedDuration > 0) {
        existing.speedOutputTokens += speedTokens;
        existing.speedDurationSeconds += speedDuration;
      }
      if (tps !== null && (existing.medianOutputTps === null || sampleCount > existing.bestSpeedSampleCount)) {
        existing.medianOutputTps = tps;
        existing.bestSpeedSampleCount = sampleCount;
      }
      existing.speedSampleCount += sampleCount;
    } else {
      order.push(key);
      const hasWeightedParts = speedTokens > 0 && speedDuration > 0;
      map.set(key, {
        model: folded || raw,
        modelId: rawId || folded || raw,
        total,
        input,
        output,
        cached,
        cacheWrite,
        req,
        usd,
        unpriced,
        anyPriced: effectivePriced,
        allPriced: itemPriced && !itemPartial,
        anyExpired: itemExpired,
        pricingStatus: status,
        medianOutputTps: tps,
        bestSpeedSampleCount: tps !== null ? sampleCount : -1,
        speedSampleCount: sampleCount,
        speedOutputTokens: hasWeightedParts ? speedTokens : 0,
        speedDurationSeconds: hasWeightedParts ? speedDuration : 0,
      });
    }
  }

  return order.map((k) => {
    const b = map.get(k)!;
    const partiallyPriced = b.anyPriced && (!b.allPriced || b.unpriced > 0);
    const priced = b.allPriced && b.unpriced === 0;
    const weightedTps =
      b.speedOutputTokens > 0 && b.speedDurationSeconds > 0
        ? Math.round((b.speedOutputTokens / b.speedDurationSeconds) * 10) / 10
        : null;
    const resolvedTps = weightedTps && weightedTps > 0 ? weightedTps : b.medianOutputTps;
    return {
      model: b.model,
      modelId: b.modelId,
      totalTokens: b.total,
      promptTokens: b.input,
      candidatesTokens: b.output,
      cachedTokens: b.cached,
      cacheWriteTokens: b.cacheWrite,
      requestCount: b.req,
      estimatedUsd: b.usd,
      unpricedTokens: b.unpriced,
      priced,
      partiallyPriced,
      pricingStatus: b.anyExpired ? 'expired' : b.pricingStatus,
      avgOutputTps: resolvedTps,
      medianOutputTps: resolvedTps,
      speedSampleCount: b.speedSampleCount,
      speedOutputTokens: b.speedOutputTokens,
      speedDurationSeconds: b.speedDurationSeconds,
    };
  });
}

export function sortModelsByUsage(rows: FoldedModelUsage[]): FoldedModelUsage[] {
  return [...rows].sort((a, b) => {
    if (a.totalTokens !== b.totalTokens) return b.totalTokens - a.totalTokens;
    if (Math.abs(a.estimatedUsd - b.estimatedUsd) > 1e-12) return b.estimatedUsd - a.estimatedUsd;
    return b.requestCount - a.requestCount;
  });
}

export function usageScopeText(
  scanned: number,
  discovered: number,
  failed: number,
  skipped: number,
  unknown: number,
  locale: ResolvedLocale,
): string {
  const parts: string[] = [
    discovered > scanned
      ? translate(locale, 'usage.scope.dbs_fraction', { scanned, discovered })
      : translate(locale, 'usage.scope.dbs_count', { scanned }),
  ];
  if (failed > 0) parts.push(translate(locale, 'usage.scope.failed_dbs', { count: failed }));
  if (skipped > 0) parts.push(translate(locale, 'usage.scope.skipped_records', { count: skipped }));
  if (unknown > 0) parts.push(translate(locale, 'usage.scope.unknown_time', { count: unknown }));
  return parts.join(' · ');
}

/**
 * Parse an hourly bucket index (0..23) from backend `todayHourly` rows.
 * Backend emits `hour: "YYYY-MM-DD HH:00"`, while tests/mocks may pass integer `hour` or `"00:00"`/`"00时"`.
 */
export function parseHourIndex(item: { hour?: number | string; label?: string }): number | null {
  if (typeof item.hour === 'number' && Number.isInteger(item.hour) && item.hour >= 0 && item.hour < 24) {
    return item.hour;
  }
  const raw = String(item.hour ?? item.label ?? '').trim();
  if (!raw) return null;
  const match = raw.match(/(?:^|[\sT])(\d{1,2})(?::\d{2}|时|h|$)/i);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) && parsed >= 0 && parsed < 24 ? parsed : null;
}

export function formatDetachedDaemonKinds(
  kinds: string[] | undefined,
  t: (key: string) => string,
  locale: ResolvedLocale,
): string {
  const unique = Array.from(new Set((kinds ?? []).map((k) => k.trim()).filter(Boolean)));
  const labels = (unique.length > 0 ? unique : ['language_server']).map((kind) =>
    t(`process.daemon_kind.${kind}`),
  );
  return labels.join(locale === 'en' ? ', ' : '、');
}
