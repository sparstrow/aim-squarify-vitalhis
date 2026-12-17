import { useId, type MouseEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { TableColumnDef } from './types';

export interface RowCardGroup<R> {
  id: string;
  label: ReactNode;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  rows: R[];
}

/** Clicks on a control inside a card are that control's, not "open this row". */
const onControl = (e: MouseEvent) => !!(e.target as HTMLElement).closest('button, a, input, label, [role=checkbox], [role=combobox], [role=switch]');

/**
 * A table's rows as cards, for phones (`usePhone()`): the title column on top, an optional badge column
 * beside it, and the other visible columns as labelled values underneath. Same cells as the table.
 */
export function RowCards<R>(props: {
  rows: R[];
  groups?: RowCardGroup<R>[] | null;
  /** The visible columns, in order. */
  columns: Pick<TableColumnDef, 'key' | 'label'>[];
  /** Column shown as the card's heading. */
  titleKey: string;
  /** Column shown at the top right, without its label. */
  badgeKey?: string;
  /** Columns that need the card's full width (long text, badge lists). */
  wideKeys?: readonly string[];
  renderCell: (key: string, row: R) => ReactNode;
  rowId: (row: R) => string;
  rowLabel: (row: R) => string;
  onOpen?: (row: R) => void;
  openId?: string | null;
  selected?: ReadonlySet<string>;
  onToggleSelect?: (row: R) => void;
  /** Shows "Select all" above the cards. */
  selectAll?: { state: boolean | 'indeterminate'; onToggle: () => void };
  loading?: boolean;
  /** Accessible name of the list, e.g. "Clients". */
  label: string;
}) {
  const selectAllId = useId();
  const badge = props.columns.find((c) => c.key === props.badgeKey);
  const details = props.columns.filter((c) => c.key !== props.titleKey && c !== badge);

  const card = (row: R) => {
    const id = props.rowId(row);
    const picked = props.selected?.has(id) ?? false;
    const { onOpen } = props;
    return (
      <li
        key={id}
        data-row-id={id}
        tabIndex={onOpen ? 0 : undefined}
        aria-label={onOpen ? `Open ${props.rowLabel(row)}` : undefined}
        onClick={onOpen && ((e) => !onControl(e) && onOpen(row))}
        onKeyDown={
          onOpen &&
          ((e) => {
            if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
            e.preventDefault();
            onOpen(row);
          })
        }
        className={cn(
          'flex gap-3 border-b px-4 py-3 text-sm outline-none last:border-b-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
          onOpen && 'cursor-pointer active:bg-muted',
          (picked || props.openId === id) && 'bg-accent',
        )}
      >
        {props.onToggleSelect && (
          <Checkbox className="mt-0.5" checked={picked} onCheckedChange={() => props.onToggleSelect!(row)} aria-label={`Select ${props.rowLabel(row)}`} />
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 font-medium">{props.renderCell(props.titleKey, row)}</div>
            {badge && <div className="max-w-[50%] shrink-0">{props.renderCell(badge.key, row)}</div>}
          </div>
          {details.length > 0 && (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
              {details.map((c) => (
                <div key={c.key} className={cn('min-w-0', props.wideKeys?.includes(c.key) && 'col-span-2')}>
                  <dt className="text-[11px] text-muted-foreground">{c.label}</dt>
                  <dd className="min-w-0 break-words">{props.renderCell(c.key, row)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </li>
    );
  };

  if (props.loading)
    return (
      <ul aria-busy="true" aria-label={props.label}>
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i} className="space-y-2 border-b px-4 py-3">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-4/5" />
          </li>
        ))}
      </ul>
    );

  return (
    <>
      {props.selectAll && props.rows.length > 0 && (
        <div className="flex items-center gap-3 border-b bg-muted px-4 py-2.5 text-xs text-muted-foreground">
          <Checkbox id={selectAllId} checked={props.selectAll.state} onCheckedChange={props.selectAll.onToggle} />
          <Label htmlFor={selectAllId} className="text-xs font-normal">
            Select all shown
          </Label>
        </div>
      )}
      {props.groups ? (
        props.groups.map((g) => (
          <section key={g.id}>
            <button type="button" onClick={g.onToggle} aria-expanded={!g.collapsed} className="flex min-h-11 w-full items-center gap-2 border-b bg-muted/60 px-4 text-left text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
              <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-fast)', g.collapsed && '-rotate-90')} aria-hidden="true" />
              <span className="min-w-0 truncate">{g.label}</span>
              <span className="text-muted-foreground tabular-nums">{g.count.toLocaleString()}</span>
            </button>
            {!g.collapsed && <ul aria-label={props.label}>{g.rows.map(card)}</ul>}
          </section>
        ))
      ) : (
        <ul aria-label={props.label}>{props.rows.map(card)}</ul>
      )}
    </>
  );
}

const UNSORTED = '__none__';

/** Cards have no column headers, so sorting is a menu and a direction button. Phones only. */
export function PhoneSort<K extends string>({ columns, sort, onSort }: { columns: TableColumnDef[]; sort: { key: K; dir: 'asc' | 'desc' } | undefined; onSort: (sort: { key: K; dir: 'asc' | 'desc' } | undefined) => void }) {
  return (
    <div className="flex items-center gap-1 md:hidden">
      <Select value={sort?.key ?? UNSORTED} onValueChange={(v) => onSort(v === UNSORTED ? undefined : { key: v as K, dir: sort?.dir ?? 'asc' })}>
        <SelectTrigger size="sm" className="text-xs" aria-label="Sort by">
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
        <Button type="button" variant="outline" size="icon-sm" onClick={() => onSort({ key: sort.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' })} aria-label={sort.dir === 'asc' ? 'Ascending. Change to descending' : 'Descending. Change to ascending'}>
          {sort.dir === 'asc' ? <ArrowUp /> : <ArrowDown />}
        </Button>
      )}
    </div>
  );
}
