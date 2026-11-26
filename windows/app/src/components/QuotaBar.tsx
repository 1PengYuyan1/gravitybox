import type { QuotaGroupView, QuotaWindowView } from '../lib/quota';
import { formatBarTitle, formatPctNumber } from '../lib/quota';
import { translate, type ResolvedLocale } from '../lib/i18n';
import { BrandIcons } from './ModelIcon';

function barTone(pct: number | null, stale: boolean): { fill: string; textColor: string } {
  if (pct === null) {
    return { fill: 'transparent', textColor: 'var(--text-secondary)' };
  }
  if (stale) {
    return { fill: 'var(--text-tertiary)', textColor: 'var(--warning)' };
  }
  if (pct <= 10) {
    return { fill: 'var(--quota-low)', textColor: 'var(--danger)' };
  }
  if (pct <= 20) {
    return { fill: 'var(--quota-warn)', textColor: 'var(--warning)' };
  }
  return { fill: 'var(--blue-bright)', textColor: 'var(--text)' };
}

export function QuotaMeterRow({
  title,
  brands,
  showBrands = true,
  window: win,
  isDark,
  compact = false,
  poolKey,
  locale = 'zh-Hans',
  weeklyHintByPool,
}: {
  title: string;
  brands?: Array<'gemini' | 'claude' | 'openai'>;
  showBrands?: boolean;
  window: QuotaWindowView;
  isDark: boolean;
  compact?: boolean;
  poolKey?: string;
  locale?: ResolvedLocale;
  weeklyHintByPool?: ReadonlyMap<string, number>;
}) {
  const { fill, textColor } = barTone(win.percentage, win.stale);
  const pct = win.percentage;
  const fillWidth = pct === null ? 0 : pct === 0 ? 0 : Math.max(2, Math.min(100, pct));
  const normalizedPoolKey = (poolKey ?? '').trim().toLowerCase();
  const confirmedOtherPct =
    win.period.trim().toLowerCase() === 'weekly' && normalizedPoolKey && weeklyHintByPool
      ? weeklyHintByPool.get(normalizedPoolKey)
      : undefined;
  const hintPctText =
    typeof confirmedOtherPct === 'number' && Number.isFinite(confirmedOtherPct) && confirmedOtherPct >= 1.0
      ? formatPctNumber(confirmedOtherPct)
      : null;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: compact ? 4 : 5,
        minWidth: 0,
      }}
      title={win.unknownReason || undefined}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          minWidth: 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            minWidth: 0,
            flex: 1,
          }}
        >
          {showBrands && <BrandIcons brands={brands} fallbackName={title} size={compact ? 14 : 15} isDark={isDark} />}
          <span
            style={{
              fontSize: compact ? 12 : 12.5,
              fontWeight: 600,
              color: 'var(--text)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {title}
          </span>
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            gap: 6,
            flexShrink: 0,
          }}
        >
          {win.resetText && (
            <span
              className="tabular"
              style={{
                fontSize: 11,
                color: win.stale ? 'var(--warning)' : 'var(--text-secondary)',
                whiteSpace: 'nowrap',
              }}
            >
              {win.resetText}
            </span>
          )}
          <span
            className="tabular"
            style={{
              fontSize: compact ? 12.5 : 13,
              fontWeight: 700,
              color: textColor,
              minWidth: 34,
              textAlign: 'right',
            }}
          >
            {pct !== null ? `${pct}%` : win.placeholder}
          </span>
        </div>
      </div>

      <div
        style={{
          height: compact ? 6 : 6.5,
          borderRadius: 999,
          background: 'var(--track)',
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {fillWidth > 0 && (
          <div
            className="gb-quota-fill"
            style={{
              width: `${fillWidth}%`,
              height: '100%',
              borderRadius: 999,
              background: fill,
              transition: 'width 260ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        )}
      </div>

      {hintPctText && (
        <div
          className="tabular"
          title={translate(locale, 'weekly_attribution.hint.tooltip', { pct: hintPctText })}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            fontSize: 10,
            lineHeight: 1.25,
            color: 'var(--warning)',
            minWidth: 0,
          }}
        >
          <span
            style={{
              width: 5,
              height: 5,
              borderRadius: '50%',
              background: 'var(--weekly-other)',
              flexShrink: 0,
            }}
          />
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0,
            }}
          >
            {translate(locale, 'weekly_attribution.hint.confirmed_other', { pct: hintPctText })}
          </span>
        </div>
      )}
    </div>
  );
}

export function QuotaGroupsGrid({
  coreGroups,
  standaloneGroups,
  locale,
  isDark,
  compact = false,
  weeklyHintByPool,
}: {
  coreGroups: QuotaGroupView[];
  standaloneGroups: QuotaGroupView[];
  locale: ResolvedLocale;
  isDark: boolean;
  compact?: boolean;
  weeklyHintByPool?: ReadonlyMap<string, number>;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? 9 : 11 }}>
      {coreGroups.map((group) => (
        <div
          key={group.key}
          style={{
            display: 'grid',
            gridTemplateColumns: group.windows.length > 1 ? 'repeat(2, minmax(0, 1fr))' : '1fr',
            gap: compact ? 12 : 16,
          }}
        >
          {group.windows.map((win) => (
            <QuotaMeterRow
              key={`${group.key}-${win.id}`}
              title={formatBarTitle(group, win, locale)}
              brands={group.brands}
              window={win}
              isDark={isDark}
              compact={compact}
              poolKey={group.key}
              locale={locale}
              weeklyHintByPool={weeklyHintByPool}
            />
          ))}
        </div>
      ))}

      {standaloneGroups.length > 0 && (
        <>
          {coreGroups.length > 0 && <div className="gb-divider" />}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: compact ? 12 : 16,
            }}
          >
            {standaloneGroups.map((group) =>
              group.windows.map((win) => (
                <QuotaMeterRow
                  key={`${group.key}-${win.id}`}
                  title={formatBarTitle(group, win, locale)}
                  brands={group.brands}
                  window={win}
                  isDark={isDark}
                  compact={compact}
                  poolKey={group.key}
                  locale={locale}
                  weeklyHintByPool={weeklyHintByPool}
                />
              )),
            )}
          </div>
        </>
      )}
    </div>
  );
}
