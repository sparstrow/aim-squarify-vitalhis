import { useEffect, useRef, type KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

/**
 * Section tabs on a shaded bar, the open one filled in blue (client and staff profiles, locations, time off,
 * invoices). `edge`: the bar runs from edge to edge of the page, its lines setting a profile's top row apart
 * from the tab below. ARIA tabs: arrow keys, Home and End move between
 * them. The panel for tab `x` should have id `${idPrefix}-${x}` and aria-labelledby `${idPrefix}-btn-${x}`.
 */
export function SectionTabs<T extends string>({
  tabs,
  active,
  onChange,
  label,
  idPrefix,
  edge,
}: {
  tabs: { id: T; label: string; count?: number; /** The count is something to look at (amber), not just a total. */ attention?: boolean }[];
  active: T;
  onChange: (t: T) => void;
  label: string;
  idPrefix: string;
  edge?: boolean;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  // On a narrow screen the row scrolls: keep the open tab in sight.
  useEffect(() => {
    const tab = refs.current[active];
    const row = tab?.parentElement;
    if (tab && row) row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  }, [active]);
  const onKeyDown = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === active);
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const t = tabs[(next + tabs.length) % tabs.length]!;
    onChange(t.id);
    refs.current[t.id]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className={cn('relative flex shrink-0 gap-1 overflow-x-auto overflow-y-hidden bg-muted/50 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', edge ? 'border-y px-2 md:px-4' : 'rounded-lg border px-1')} onKeyDown={onKeyDown}>
      {tabs.map((t) => {
        const on = t.id === active;
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-btn-${t.id}`}
            aria-selected={on}
            aria-controls={`${idPrefix}-${t.id}`}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.id)}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm whitespace-nowrap transition-colors duration-(--dur-fast) ease-(--ease-standard) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset max-md:h-10',
              on ? 'bg-primary/15 font-medium text-sky-800 dark:bg-primary/25 dark:text-sky-300' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {t.label}
            {t.count !== undefined && (
              <span title={t.attention ? `${t.count} to check` : undefined} className={cn('rounded-full px-1.5 text-[11px] tabular-nums', t.attention ? 'bg-amber-500/20 text-amber-700 dark:text-amber-400' : on ? 'bg-background/70' : 'bg-muted text-muted-foreground')}>{t.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
