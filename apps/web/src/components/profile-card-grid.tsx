import { useCallback, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, LayoutGrid, List } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import type { TableColumnDef } from '@/components/data-table';
import { PHONE_QUERY } from '@/lib/use-media';
import { TIGHT } from '@/components/data-table/tool-row';
import { cn } from '@/lib/utils';

export type ProfileLayout = 'cards' | 'list';

const GRID_CLASS = 'grid grid-cols-1 gap-3.5 sm:grid-cols-[repeat(auto-fill,minmax(240px,1fr))]';

const shortDateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const shortDateYearFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** Up to two initials from a name, ignoring parenthetical suffixes like "(OTA/SBT)". */
export function getInitials(name: string): string {
  return (
    name
      .replace(/\(.*?\)/g, '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || '?'
  );
}

/** Compact date for a card footer (omits the year when it matches the current year). */
export function formatCardDate(iso: string): string {
  const d = new Date(iso);
  return d.getFullYear() === new Date().getFullYear() ? shortDateFmt.format(d) : shortDateYearFmt.format(d);
}

/**
 * Remembers 'cards' | 'list' per page in localStorage (non-sensitive UI preference).
 * Until someone picks one: the list on a computer (more people in view), cards on a phone.
 */
export function useProfileLayout(storageKey: string): [ProfileLayout, (next: ProfileLayout) => void] {
  const [layout, setLayoutState] = useState<ProfileLayout>(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored === 'list' || stored === 'cards') return stored;
    } catch {
      // Storage unavailable: use the default.
    }
    return window.matchMedia(PHONE_QUERY).matches ? 'cards' : 'list';
  });

  const setLayout = useCallback(
    (next: ProfileLayout) => {
      setLayoutState(next);
      try {
        localStorage.setItem(storageKey, next);
      } catch {
        // Ignore storage errors in private mode or when storage is unavailable.
      }
    },
    [storageKey],
  );

  return [layout, setLayout];
}

/** Two-option Cards / List segmented toggle using small outline buttons with aria-pressed. */
export function LayoutToggle({ value, onChange }: { value: ProfileLayout; onChange: (next: ProfileLayout) => void }) {
  return (
    <div role="group" aria-label="View layout" className="inline-flex items-center">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-pressed={value === 'cards'}
        title="Cards"
        onClick={() => onChange('cards')}
        className={cn(
          'h-8 gap-1.5 rounded-r-none px-2.5 text-xs focus-visible:z-10',
          value === 'cards'
            ? 'z-[1] border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary'
            : 'text-muted-foreground',
        )}
      >
        <LayoutGrid className="size-3.5" aria-hidden="true" />
        <span className={TIGHT.detail}>Cards</span>
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-pressed={value === 'list'}
        title="List"
        onClick={() => onChange('list')}
        className={cn(
          '-ml-px h-8 gap-1.5 rounded-l-none px-2.5 text-xs focus-visible:z-10',
          value === 'list'
            ? 'z-[1] border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary'
            : 'text-muted-foreground',
        )}
      >
        <List className="size-3.5" aria-hidden="true" />
        <span className={TIGHT.detail}>List</span>
      </Button>
    </div>
  );
}

const UNSORTED = '__none__';

/** Sort dropdown and direction button for Cards view (no column headers to click). */
export function CardSort<K extends string>({
  columns,
  sort,
  onSort,
}: {
  columns: TableColumnDef[];
  sort: { key: K; dir: 'asc' | 'desc' } | undefined;
  onSort: (sort: { key: K; dir: 'asc' | 'desc' } | undefined) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <Select
        value={sort?.key ?? UNSORTED}
        onValueChange={(v) => onSort(v === UNSORTED ? undefined : { key: v as K, dir: sort?.dir ?? 'asc' })}
      >
        <SelectTrigger size="sm" className="h-8 text-xs" aria-label="Sort by">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={UNSORTED}>Default order</SelectItem>
          {columns
            .filter((c) => c.sortKey)
            .map((c) => (
              <SelectItem key={c.key} value={c.sortKey!}>
                Sort by {c.label.toLowerCase()}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      {sort && (
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          className="size-8"
          onClick={() => onSort({ key: sort.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}
          aria-label={sort.dir === 'asc' ? 'Ascending. Change to descending' : 'Descending. Change to ascending'}
        >
          {sort.dir === 'asc' ? <ArrowUp className="size-3.5" /> : <ArrowDown className="size-3.5" />}
        </Button>
      )}
    </div>
  );
}

export interface ProfileCardFooterCell {
  label: string;
  value: string;
  muted?: boolean;
  title?: string;
}

export interface ProfileCardItem {
  id: string;
  name: string;
  /** Optional subtitle directly under the name (e.g. full name when different from Clockify name). */
  subtitle?: string;
  /** Status badge(s) shown on the top right. */
  status: ReactNode;
  /** Single truncated secondary line (services offered, or services / price group). */
  secondary: string;
  secondaryMuted?: boolean;
  footerLeft: ProfileCardFooterCell;
  footerRight?: ProfileCardFooterCell;
  onOpen: () => void;
  /** Opens the same profile in a new tab. */
  newTab?: ReactNode;
}

export interface ProfileCardGroup {
  id: string;
  label: string;
  /** Optional badge shown in place of plain text label. */
  swatch?: ReactNode;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  items: ProfileCardItem[];
}

/** The new-tab button sits over the card, beside the avatar: a button can't hold another one. */
function ProfileCard({ item }: { item: ProfileCardItem }) {
  return (
    <div className="relative flex min-w-0 transition-transform duration-(--dur-fast) ease-(--ease-standard) hover:-translate-y-0.5 motion-reduce:hover:translate-y-0">
    <button
      type="button"
      onClick={item.onOpen}
      aria-label={`Open ${item.name} profile`}
      className={cn(
        'group flex w-full min-w-0 cursor-pointer flex-col rounded-xl border bg-card p-5 pb-4 text-left text-card-foreground shadow-sm',
        'transition-[box-shadow,border-color] duration-(--dur-fast) ease-(--ease-standard)',
        'hover:border-foreground/15 hover:shadow-md',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none',
      )}
    >
      <span className="mb-3 flex w-full items-start justify-between gap-2">
        <span
          aria-hidden="true"
          className={cn('flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary', item.newTab && 'mr-7 pointer-coarse:mr-10')}
        >
          {getInitials(item.name)}
        </span>
        <span className="flex min-w-0 flex-wrap items-center justify-end gap-1">{item.status}</span>
      </span>

      <span className="block w-full min-w-0">
        <span className="block truncate text-[15px] leading-snug font-semibold text-foreground" title={item.name}>
          {item.name}
        </span>
        {item.subtitle && (
          <span className="mt-0.5 block truncate text-xs text-muted-foreground" title={item.subtitle}>
            {item.subtitle}
          </span>
        )}
      </span>

      <span
        className={cn(
          'mt-1.5 mb-4 block w-full truncate text-xs',
          item.secondaryMuted ? 'text-muted-foreground/75' : 'text-muted-foreground',
        )}
        title={item.secondary}
      >
        {item.secondary}
      </span>

      <span className="mt-auto flex w-full items-end justify-between gap-3 border-t border-border pt-3">
        <span className="block min-w-0" title={item.footerLeft.title}>
          <span className="block text-[11px] text-muted-foreground">{item.footerLeft.label}</span>
          <span
            className={cn(
              'block truncate text-xs tabular-nums',
              item.footerLeft.muted ? 'font-normal text-muted-foreground' : 'font-medium text-foreground',
            )}
          >
            {item.footerLeft.value}
          </span>
        </span>
        {item.footerRight && (
          <span className="block min-w-0 text-right" title={item.footerRight.title}>
            <span className="block text-[11px] text-muted-foreground">{item.footerRight.label}</span>
            <span
              className={cn(
                'block truncate text-xs tabular-nums',
                item.footerRight.muted ? 'font-normal text-muted-foreground' : 'font-medium text-foreground',
              )}
            >
              {item.footerRight.value}
            </span>
          </span>
        )}
      </span>
    </button>
    {item.newTab && <span className="absolute top-[1.875rem] left-[4.375rem] flex pointer-coarse:top-6">{item.newTab}</span>}
    </div>
  );
}

/** Responsive grid of tappable profile cards, optionally split into collapsible headed group sections. */
export function ProfileCardGrid({
  label,
  items,
  groups,
  dimmed,
}: {
  label: string;
  items: ProfileCardItem[];
  groups?: ProfileCardGroup[] | null;
  dimmed?: boolean;
}) {
  if (groups) {
    return (
      <div
        role="region"
        aria-label={label}
        className={cn('space-y-5 transition-opacity duration-(--dur-fast)', dimmed && 'opacity-60')}
      >
        {groups.map((g) => (
          <section key={g.id} aria-label={`${g.label} (${g.count})`} className="space-y-3">
            <button
              type="button"
              onClick={g.onToggle}
              aria-expanded={!g.collapsed}
              className="flex w-full items-center gap-2 rounded-lg px-1 py-1 text-left text-xs font-semibold text-foreground transition-colors duration-(--dur-fast) hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <ChevronDown
                className={cn(
                  'size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-fast)',
                  g.collapsed && '-rotate-90',
                )}
                aria-hidden="true"
              />
              {g.swatch ? g.swatch : <span className="truncate">{g.label}</span>}
              <span className="text-xs font-normal text-muted-foreground tabular-nums">{g.count.toLocaleString()}</span>
              <span className="h-px flex-1 bg-border" aria-hidden="true" />
            </button>
            {!g.collapsed && (
              <div className={GRID_CLASS}>
                {g.items.map((item) => (
                  <ProfileCard key={item.id} item={item} />
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label={label}
      className={cn(GRID_CLASS, 'transition-opacity duration-(--dur-fast)', dimmed && 'opacity-60')}
    >
      {items.map((item) => (
        <ProfileCard key={item.id} item={item} />
      ))}
    </div>
  );
}

/** Matching skeleton grid while Cards view is loading. */
export function ProfileCardGridSkeleton({ count = 12, label = 'Loading' }: { count?: number; label?: string }) {
  return (
    <div className={GRID_CLASS} aria-busy="true" aria-label={label}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col rounded-xl border bg-card p-5 pb-4 shadow-sm">
          <div className="mb-3 flex items-start justify-between gap-2">
            <Skeleton className="size-11 rounded-full" />
            <Skeleton className="h-5 w-16 rounded-full" />
          </div>
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="mt-2 mb-4 h-3.5 w-4/5" />
          <div className="mt-auto flex items-end justify-between gap-3 border-t border-border pt-3">
            <div className="space-y-1.5">
              <Skeleton className="h-2.5 w-14" />
              <Skeleton className="h-3.5 w-20" />
            </div>
            <div className="flex flex-col items-end space-y-1.5">
              <Skeleton className="h-2.5 w-16" />
              <Skeleton className="h-3.5 w-14" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
