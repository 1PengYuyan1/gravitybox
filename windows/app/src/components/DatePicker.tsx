import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  addDaysToIso,
  addMonthsToIso,
  buildMonthGrid,
  formatCalendarMonthTitle,
  parseIsoDay,
  todayIsoDay,
  type CalendarDayCell,
} from '../lib/date';
import type { ResolvedLocale } from '../lib/i18n';

export interface DatePickerProps {
  value: string;
  onChange: (nextIso: string) => void;
  role?: 'single' | 'rangeStart' | 'rangeEnd';
  rangeStart?: string;
  rangeEnd?: string;
  invalid?: boolean;
  disabled?: boolean;
  locale: ResolvedLocale;
  t: (key: string, params?: Record<string, string | number>, fallback?: string) => string;
  ariaLabel: string;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  testId?: string;
}

const POPOVER_WIDTH = 248;
const POPOVER_EST_HEIGHT = 252;
const VIEWPORT_PAD = 12;

export function DatePicker({
  value,
  onChange,
  role = 'single',
  rangeStart,
  rangeEnd,
  invalid = false,
  disabled = false,
  locale,
  t,
  ariaLabel,
  open: controlledOpen,
  onOpenChange,
  testId,
}: DatePickerProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (disabled && next) return;
      if (!isControlled) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [disabled, isControlled, onOpenChange],
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const mainBtnRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const repeatDelayRef = useRef<number | null>(null);
  const repeatIntervalRef = useRef<number | null>(null);

  const clearRepeatTimers = useCallback(() => {
    if (repeatDelayRef.current !== null) {
      window.clearTimeout(repeatDelayRef.current);
      repeatDelayRef.current = null;
    }
    if (repeatIntervalRef.current !== null) {
      window.clearInterval(repeatIntervalRef.current);
      repeatIntervalRef.current = null;
    }
  }, []);

  useEffect(() => clearRepeatTimers, [clearRepeatTimers]);

  useEffect(() => {
    if (disabled) {
      clearRepeatTimers();
      setOpen(false);
    }
  }, [clearRepeatTimers, disabled, setOpen]);

  const parsedValue = useMemo(() => parseIsoDay(value) ?? new Date(), [value]);
  const [viewYM, setViewYM] = useState<{ year: number; month0: number }>(() => ({
    year: parsedValue.getFullYear(),
    month0: parsedValue.getMonth(),
  }));
  const { year: viewYear, month0: viewMonth0 } = viewYM;
  const [focusedIso, setFocusedIso] = useState(value);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  useEffect(() => {
    if (isOpen) {
      const dt = parseIsoDay(value) ?? new Date();
      setViewYM({ year: dt.getFullYear(), month0: dt.getMonth() });
      setFocusedIso(value || todayIsoDay());
    }
  }, [isOpen, value]);

  const updatePopoverPosition = useCallback(() => {
    const anchor = rootRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const popHeight = popoverRef.current?.offsetHeight || POPOVER_EST_HEIGHT;
    const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_PAD;
    const spaceAbove = rect.top - VIEWPORT_PAD;
    let top: number;
    if (spaceBelow >= popHeight + 6) {
      top = rect.bottom + 6;
    } else if (spaceAbove >= popHeight + 6) {
      top = rect.top - popHeight - 6;
    } else if (spaceBelow >= spaceAbove) {
      top = rect.bottom + 6;
    } else {
      top = Math.max(VIEWPORT_PAD, rect.top - popHeight - 6);
    }
    const left = Math.max(
      VIEWPORT_PAD,
      Math.min(window.innerWidth - POPOVER_WIDTH - VIEWPORT_PAD, rect.left),
    );
    setPopoverPos({ top: Math.round(top), left: Math.round(left) });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePopoverPosition();
  }, [isOpen, updatePopoverPosition, viewYear, viewMonth0]);

  useEffect(() => {
    if (!isOpen) return;
    const raf = window.requestAnimationFrame(() => {
      updatePopoverPosition();
      gridRef.current?.focus({ preventScroll: true });
    });
    const onResizeOrScroll = () => updatePopoverPosition();
    const onOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (rootRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        mainBtnRef.current?.focus();
      }
    };
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    document.addEventListener('pointerdown', onOutsidePointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
      document.removeEventListener('pointerdown', onOutsidePointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isOpen, setOpen, updatePopoverPosition]);

  const stepByDirection = useCallback(
    (dir: 1 | -1, modifiers?: { altKey?: boolean; shiftKey?: boolean }) => {
      if (disabled) return;
      const cur = valueRef.current;
      const next = modifiers?.altKey
        ? addMonthsToIso(cur, dir)
        : addDaysToIso(cur, modifiers?.shiftKey ? dir * 7 : dir);
      onChangeRef.current(next);
    },
    [disabled],
  );

  const handleStepPointerDown = (dir: 1 | -1) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    const mods = { altKey: e.altKey, shiftKey: e.shiftKey };
    stepByDirection(dir, mods);
    clearRepeatTimers();
    repeatDelayRef.current = window.setTimeout(() => {
      repeatIntervalRef.current = window.setInterval(() => {
        stepByDirection(dir, mods);
      }, 95);
    }, 380);
  };

  const handleMainKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      stepByDirection(1, { altKey: e.altKey, shiftKey: e.shiftKey });
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      stepByDirection(-1, { altKey: e.altKey, shiftKey: e.shiftKey });
    } else if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      setOpen(false);
    }
  };

  const stepMonth = useCallback((delta: number) => {
    setViewYM((prev) => {
      const nextDate = new Date(prev.year, prev.month0 + delta, 1, 12, 0, 0, 0);
      return { year: nextDate.getFullYear(), month0: nextDate.getMonth() };
    });
  }, []);

  const pickDate = useCallback(
    (iso: string) => {
      onChangeRef.current(iso);
      setOpen(false);
      mainBtnRef.current?.focus();
    },
    [setOpen],
  );

  const handleTodayClick = () => {
    pickDate(todayIsoDay());
  };

  const handleGridKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    let deltaDays = 0;
    if (e.key === 'ArrowLeft') deltaDays = -1;
    else if (e.key === 'ArrowRight') deltaDays = 1;
    else if (e.key === 'ArrowUp') deltaDays = -7;
    else if (e.key === 'ArrowDown') deltaDays = 7;
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pickDate(focusedIso || value || todayIsoDay());
      return;
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      mainBtnRef.current?.focus();
      return;
    }
    if (deltaDays !== 0) {
      e.preventDefault();
      const nextIso = addDaysToIso(focusedIso || value || todayIsoDay(), deltaDays);
      setFocusedIso(nextIso);
      const nextDate = parseIsoDay(nextIso);
      if (nextDate && (nextDate.getFullYear() !== viewYear || nextDate.getMonth() !== viewMonth0)) {
        setViewYM({ year: nextDate.getFullYear(), month0: nextDate.getMonth() });
      }
    }
  };

  const todayIso = todayIsoDay();
  const firstWeekday: 0 | 1 = locale === 'en' ? 0 : 1;
  const cells = useMemo<CalendarDayCell[]>(
    () => buildMonthGrid(viewYear, viewMonth0, firstWeekday, todayIso),
    [firstWeekday, todayIso, viewMonth0, viewYear],
  );

  const weekdayLabels = useMemo(
    () => (locale === 'en' ? ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] : ['一', '二', '三', '四', '五', '六', '日']),
    [locale],
  );

  const monthTitle = useMemo(
    () => formatCalendarMonthTitle(viewYear, viewMonth0, locale),
    [locale, viewMonth0, viewYear],
  );

  const pairedIso = useMemo(() => {
    if (role === 'rangeStart') return rangeEnd;
    if (role === 'rangeEnd') return rangeStart;
    return undefined;
  }, [rangeEnd, rangeStart, role]);

  const rangeBands = useMemo(() => {
    if (invalid || !rangeStart || !rangeEnd || rangeStart >= rangeEnd) return [];
    const bands: Array<{ key: string; left: number; top: number; width: number; radius: string }> = [];
    for (let row = 0; row < 6; row += 1) {
      const rowCells = cells.filter((c) => c.row === row && c.iso >= rangeStart && c.iso <= rangeEnd);
      if (rowCells.length === 0) continue;
      const first = rowCells[0]!;
      const last = rowCells[rowCells.length - 1]!;
      const isStartEdge = first.iso === rangeStart;
      const isEndEdge = last.iso === rangeEnd;
      const left = first.col * 32 + (isStartEdge ? 4 : 0);
      const width = (last.col - first.col + 1) * 32 - (isStartEdge ? 4 : 0) - (isEndEdge ? 4 : 0);
      const leftR = isStartEdge ? '12px' : '3px';
      const rightR = isEndEdge ? '12px' : '3px';
      bands.push({
        key: `band-${row}`,
        left,
        top: row * 28 + 2,
        width: Math.max(0, width),
        radius: `${leftR} ${rightR} ${rightR} ${leftR}`,
      });
    }
    return bands;
  }, [cells, invalid, rangeEnd, rangeStart]);

  const rootClassName = [
    'gb-datepicker',
    isOpen ? 'is-open' : '',
    invalid ? 'is-invalid' : '',
    disabled ? 'is-disabled' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={rootRef} className={rootClassName} data-testid={testId}>
      <button
        ref={mainBtnRef}
        type="button"
        className="gb-datepicker-main"
        disabled={disabled}
        aria-label={`${ariaLabel}: ${value}`}
        aria-description={t('usage.custom.open_calendar')}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        onKeyDown={handleMainKeyDown}
      >
        <CalendarIcon size={12} strokeWidth={1.9} className="gb-datepicker-icon" aria-hidden="true" />
        <span className="gb-datepicker-text tabular">{value || '----/--/--'}</span>
      </button>

      <div className="gb-datepicker-stepper" aria-hidden={disabled}>
        <button
          type="button"
          className="gb-datepicker-step-btn"
          tabIndex={-1}
          disabled={disabled}
          aria-label={`${ariaLabel} · ${t('usage.custom.step_up')}`}
          onPointerDown={handleStepPointerDown(1)}
          onPointerUp={clearRepeatTimers}
          onPointerLeave={clearRepeatTimers}
          onPointerCancel={clearRepeatTimers}
        >
          <svg width="9" height="5.5" viewBox="0 0 9 5.5" fill="none" aria-hidden="true">
            <path
              d="M1.6 4.15L4.5 1.35L7.4 4.15"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <div className="gb-datepicker-step-sep" aria-hidden="true" />
        <button
          type="button"
          className="gb-datepicker-step-btn"
          tabIndex={-1}
          disabled={disabled}
          aria-label={`${ariaLabel} · ${t('usage.custom.step_down')}`}
          onPointerDown={handleStepPointerDown(-1)}
          onPointerUp={clearRepeatTimers}
          onPointerLeave={clearRepeatTimers}
          onPointerCancel={clearRepeatTimers}
        >
          <svg width="9" height="5.5" viewBox="0 0 9 5.5" fill="none" aria-hidden="true">
            <path
              d="M1.6 1.35L4.5 4.15L7.4 1.35"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            className="gb-calendar-popover"
            role="dialog"
            aria-label={ariaLabel}
            style={{ top: popoverPos.top, left: popoverPos.left }}
          >
            <div className="gb-calendar-header">
              <span className="gb-calendar-month-title tabular">{monthTitle}</span>
              <div className="gb-calendar-nav">
                <button
                  type="button"
                  className="gb-calendar-nav-btn"
                  aria-label={t('usage.custom.prev_month')}
                  onClick={() => stepMonth(-1)}
                >
                  <ChevronLeft size={13.5} strokeWidth={2.1} />
                </button>
                <button
                  type="button"
                  className="gb-calendar-today-btn"
                  onClick={handleTodayClick}
                >
                  {t('usage.custom.today')}
                </button>
                <button
                  type="button"
                  className="gb-calendar-nav-btn"
                  aria-label={t('usage.custom.next_month')}
                  onClick={() => stepMonth(1)}
                >
                  <ChevronRight size={13.5} strokeWidth={2.1} />
                </button>
              </div>
            </div>

            <div className="gb-calendar-weekdays" aria-hidden="true">
              {weekdayLabels.map((wd) => (
                <span key={wd} className="gb-calendar-weekday">
                  {wd}
                </span>
              ))}
            </div>

            <div
              ref={gridRef}
              className="gb-calendar-grid-wrap"
              tabIndex={0}
              role="grid"
              aria-label={monthTitle}
              onKeyDown={handleGridKeyDown}
            >
              {rangeBands.map((band) => (
                <div
                  key={band.key}
                  className="gb-calendar-range-band"
                  aria-hidden="true"
                  style={{
                    left: band.left,
                    top: band.top,
                    width: band.width,
                    borderRadius: band.radius,
                  }}
                />
              ))}

              <div className="gb-calendar-grid">
                {cells.map((cell) => {
                  const isSelected = cell.iso === value;
                  const isPaired = !invalid && Boolean(pairedIso && cell.iso === pairedIso && !isSelected);
                  const isKbdFocused = cell.iso === focusedIso && !isSelected;
                  const cls = [
                    'gb-calendar-day',
                    'tabular',
                    cell.inCurrentMonth ? '' : 'is-outside',
                    cell.isToday ? 'is-today' : '',
                    isPaired ? 'is-paired' : '',
                    isKbdFocused ? 'is-kbd-focused' : '',
                    isSelected ? 'is-selected' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      tabIndex={-1}
                      className={cls}
                      aria-label={cell.iso}
                      aria-selected={isSelected}
                      onClick={() => pickDate(cell.iso)}
                    >
                      <span className="gb-calendar-day-circle">
                        <span className="gb-calendar-day-num">{cell.day}</span>
                        {cell.isToday && !isSelected && (
                          <span className="gb-calendar-today-dot" aria-hidden="true" />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
