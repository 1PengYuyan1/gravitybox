import type { ResolvedLocale } from './i18n';

export interface CalendarDayCell {
  iso: string;
  day: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  row: number;
  col: number;
}

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIsoDay(raw: string | null | undefined): Date | null {
  const trimmed = (raw ?? '').trim();
  const match = ISO_DAY_RE.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // 始终以本地正午构造 Date，彻底规避 UTC 午夜在负时区或夏令时切换日发生±1天偏移
  const dt = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    return null;
  }
  return dt;
}

export function formatIsoDay(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayIsoDay(reference: Date = new Date()): string {
  return formatIsoDay(new Date(reference.getFullYear(), reference.getMonth(), reference.getDate(), 12, 0, 0, 0));
}

export function addDaysToIso(iso: string, deltaDays: number, fallbackDate: Date = new Date()): string {
  const base = parseIsoDay(iso) ?? new Date(fallbackDate.getFullYear(), fallbackDate.getMonth(), fallbackDate.getDate(), 12, 0, 0, 0);
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays, 12, 0, 0, 0);
  return formatIsoDay(next);
}

export function addMonthsToIso(iso: string, deltaMonths: number, fallbackDate: Date = new Date()): string {
  const base = parseIsoDay(iso) ?? new Date(fallbackDate.getFullYear(), fallbackDate.getMonth(), fallbackDate.getDate(), 12, 0, 0, 0);
  const targetDay = base.getDate();
  const firstOfTargetMonth = new Date(base.getFullYear(), base.getMonth() + deltaMonths, 1, 12, 0, 0, 0);
  const maxDayInMonth = new Date(
    firstOfTargetMonth.getFullYear(),
    firstOfTargetMonth.getMonth() + 1,
    0,
    12,
    0,
    0,
    0,
  ).getDate();
  const clamped = new Date(
    firstOfTargetMonth.getFullYear(),
    firstOfTargetMonth.getMonth(),
    Math.min(targetDay, maxDayInMonth),
    12,
    0,
    0,
    0,
  );
  return formatIsoDay(clamped);
}

export function countInclusiveDays(startIso: string, endIso: string): number | null {
  const s = parseIsoDay(startIso);
  const e = parseIsoDay(endIso);
  if (!s || !e || startIso > endIso) return null;
  const sUtc = Date.UTC(s.getFullYear(), s.getMonth(), s.getDate());
  const eUtc = Date.UTC(e.getFullYear(), e.getMonth(), e.getDate());
  const days = Math.round((eUtc - sUtc) / 86_400_000) + 1;
  return days >= 1 ? days : null;
}

export function startOfMonthLocal(year: number, monthIndex0: number): Date {
  return new Date(year, monthIndex0, 1, 12, 0, 0, 0);
}

export function buildMonthGrid(
  year: number,
  monthIndex0: number,
  firstWeekday: 0 | 1,
  todayIso: string,
): CalendarDayCell[] {
  const firstOfMonth = startOfMonthLocal(year, monthIndex0);
  const resolvedYear = firstOfMonth.getFullYear();
  const resolvedMonth = firstOfMonth.getMonth();
  const weekday = firstOfMonth.getDay();
  const leadingDays = (weekday - firstWeekday + 7) % 7;
  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 42; i += 1) {
    const cellDate = new Date(resolvedYear, resolvedMonth, 1 - leadingDays + i, 12, 0, 0, 0);
    const iso = formatIsoDay(cellDate);
    cells.push({
      iso,
      day: cellDate.getDate(),
      inCurrentMonth: cellDate.getFullYear() === resolvedYear && cellDate.getMonth() === resolvedMonth,
      isToday: iso === todayIso,
      row: Math.floor(i / 7),
      col: i % 7,
    });
  }
  return cells;
}

const EN_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function formatCalendarMonthTitle(year: number, monthIndex0: number, locale: ResolvedLocale): string {
  const d = startOfMonthLocal(year, monthIndex0);
  const y = d.getFullYear();
  const m = d.getMonth();
  if (locale === 'en') {
    return `${EN_MONTH_NAMES[m] ?? ''} ${y}`;
  }
  return `${y}年${m + 1}月`;
}
