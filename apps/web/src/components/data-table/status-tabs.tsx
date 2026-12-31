import { TIGHT } from '@/components/data-table/tool-row';
import { cn } from '@/lib/utils';
import type { StatusTabItem } from './types';

/**
 * Pill/segmented status tabs with count badges (prototype's TAB_ITEMS look).
 * Keyboard: `[` and `]` move between tabs (handled by `useTableKeyboard`).
 */
export function StatusTabs<T extends string>({
  items,
  value,
  onChange,
  className,
  label = 'Filter by status',
}: {
  items: StatusTabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
  /** What the tabs choose, for screen readers. */
  label?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        'inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border bg-muted/70 p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className,
      )}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={cn(
              'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 pointer-coarse:h-9 text-xs font-medium whitespace-nowrap transition-colors duration-(--dur-fast) ease-(--ease-standard) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              active
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-background/70 hover:text-foreground',
              TIGHT.tab,
            )}
          >
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span
                className={cn(
                  'inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0 text-[11px] leading-4 font-semibold tabular-nums',
                  active
                    ? 'bg-primary-foreground/20 text-primary-foreground'
                    : 'bg-background text-muted-foreground',
                )}
              >
                {item.count.toLocaleString()}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
