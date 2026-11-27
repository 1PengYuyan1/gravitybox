import { bt } from './i18n.js';
import type { CustomDateRange } from './usage-types.js';

export const MAX_CUSTOM_DATE_RANGE_DAYS = 3660;
export const MIN_SPEED_DURATION_SECONDS = 0.1;
export const MIN_SPEED_OUTPUT_TOKENS = 10;

export interface OutputSpeedSampleInput {
  output_tokens: number;
  streaming_duration_seconds?: number;
  timestamp_seconds?: number;
}

export interface OutputSpeedSummary {
  avg_output_tps: number | null;
  /** 兼容旧字段别名，值与 `avg_output_tps` 完全一致 */
  median_output_tps: number | null;
  speed_sample_count: number;
  speed_output_tokens: number;
  speed_duration_seconds: number;
}

/** Round output speed consistently to 1 decimal place per Apple HIG precision guidelines. */
export function roundOutputTps(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Compute raw per-event output speed (tokens/second) when output_tokens >= 10
 * and streaming_duration_seconds >= 0.1s to filter sub-threshold noise bursts.
 */
export function computeEventOutputTps(
  ev: Pick<OutputSpeedSampleInput, 'output_tokens' | 'streaming_duration_seconds'> | null | undefined
): number | null {
  if (!ev) return null;
  const out = ev.output_tokens;
  const dur = ev.streaming_duration_seconds;
  if (
    typeof out !== 'number' ||
    !Number.isFinite(out) ||
    out < MIN_SPEED_OUTPUT_TOKENS ||
    typeof dur !== 'number' ||
    !Number.isFinite(dur) ||
    dur < MIN_SPEED_DURATION_SECONDS
  ) {
    return null;
  }
  const tps = out / dur;
  return Number.isFinite(tps) && tps > 0 ? tps : null;
}

/**
 * Accumulates output tokens and streaming duration across all valid samples in a period/model
 * (`output_tokens >= 10` and `streaming_duration_seconds >= 0.1s`) to compute weighted throughput.
 */
export class WeightedSpeedTracker {
  private totalOutputTokens = 0;
  private totalStreamingSeconds = 0;
  private sampleCount = 0;

  add(ev: OutputSpeedSampleInput): boolean {
    if (computeEventOutputTps(ev) === null) return false;
    this.totalOutputTokens += ev.output_tokens;
    this.totalStreamingSeconds += ev.streaming_duration_seconds!;
    this.sampleCount += 1;
    return true;
  }

  summary(): OutputSpeedSummary {
    if (this.sampleCount === 0 || this.totalStreamingSeconds <= 0) {
      return {
        avg_output_tps: null,
        median_output_tps: null,
        speed_sample_count: 0,
        speed_output_tokens: 0,
        speed_duration_seconds: 0,
      };
    }
    const raw = this.totalOutputTokens / this.totalStreamingSeconds;
    const tps = Number.isFinite(raw) && raw > 0 ? roundOutputTps(raw) : null;
    return {
      avg_output_tps: tps,
      median_output_tps: tps,
      speed_sample_count: this.sampleCount,
      speed_output_tokens: this.totalOutputTokens,
      speed_duration_seconds: Math.round(this.totalStreamingSeconds * 1e6) / 1e6,
    };
  }
}

const ISO_LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseCalendarDateParts(
  raw: unknown,
  label: string
): { dateStr: string; year: number; month: number; day: number; midnightMs: number } {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const match = text.match(ISO_LOCAL_DATE_RE);
  if (!match) {
    throw new Error(
      bt('usage.err.invalid_date_format', { field: label }, `Invalid ${label}: expected YYYY-MM-DD`)
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    throw new Error(
      bt('usage.err.invalid_calendar_date', { date: text }, `Invalid calendar date: ${text}`)
    );
  }
  return { dateStr: text, year, month, day, midnightMs: d.getTime() };
}

/**
 * Validate a YYYY-MM-DD local calendar date range and return local midnight half-open bounds
 * `[startSec, endExclusiveSec)`.
 */
export function parseLocalDateRange(startDate: unknown, endDate: unknown): CustomDateRange {
  const start = parseCalendarDateParts(startDate, 'startDate');
  const end = parseCalendarDateParts(endDate, 'endDate');
  if (start.dateStr > end.dateStr) {
    throw new Error(
      bt(
        'usage.err.invalid_date_range',
        undefined,
        'Start date must be on or before end date'
      )
    );
  }
  const utcStart = Date.UTC(start.year, start.month - 1, start.day);
  const utcEnd = Date.UTC(end.year, end.month - 1, end.day);
  const dayCount = Math.round((utcEnd - utcStart) / 86_400_000) + 1;
  if (dayCount > MAX_CUSTOM_DATE_RANGE_DAYS) {
    throw new Error(
      bt(
        'usage.err.date_range_too_large',
        { max: MAX_CUSTOM_DATE_RANGE_DAYS },
        `Custom date range cannot exceed ${MAX_CUSTOM_DATE_RANGE_DAYS} days`
      )
    );
  }
  const endExclusiveDate = new Date(end.year, end.month - 1, end.day + 1, 0, 0, 0, 0);
  return {
    startDate: start.dateStr,
    endDate: end.dateStr,
    startSec: Math.floor(start.midnightMs / 1000),
    endExclusiveSec: Math.floor(endExclusiveDate.getTime() / 1000),
    isSingleDay: dayCount === 1,
    dayCount,
  };
}
