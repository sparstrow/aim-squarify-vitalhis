import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';

/**
 * Column header menu (the prototype's "column header menu" option): click a header for sort and a
 * filter that fits the column: a checklist for a few fixed values, contains / is for text,
 * = > < between for numbers.
 */

export type FilterKind = 'enum' | 'text' | 'number';
export type ColumnFilter =
  | { kind: 'enum'; values: string[] }
  | { kind: 'text'; op: TextOp; value: string }
  | { kind: 'number'; op: NumberOp; value: string; value2: string };
type TextOp = 'contains' | 'ncontains' | 'is';
type NumberOp = 'eq' | 'gt' | 'lt' | 'between';
export type SortDir = 'asc' | 'desc';
export type SortState = { key: string; dir: SortDir } | null;

const TEXT_OPS: [TextOp, string][] = [
  ['contains', 'contains'],
  ['ncontains', 'doesn’t contain'],
  ['is', 'is exactly'],
];
const NUMBER_OPS: [NumberOp, string][] = [
  ['eq', '='],
  ['gt', '>'],
  ['lt', '<'],
  ['between', 'between'],
];

export function blankFilter(kind: FilterKind): ColumnFilter {
  if (kind === 'enum') return { kind, values: [] };
  if (kind === 'text') return { kind, op: 'contains', value: '' };
  return { kind, op: 'eq', value: '', value2: '' };
}

export function filterActive(f: ColumnFilter | undefined): f is ColumnFilter {
  if (!f) return false;
  if (f.kind === 'enum') return f.values.length > 0;
  if (f.kind === 'number' && f.op === 'between') return f.value !== '' && f.value2 !== '';
  return f.value.trim() !== '';
}

/** Does a cell value pass the column's filter? Empty cells only pass an inactive filter. */
export function matchFilter(value: string | number | null, f: ColumnFilter | undefined): boolean {
  if (!filterActive(f)) return true;
  if (f.kind === 'enum') return value !== null && f.values.includes(String(value));
  if (value === null) return false;
  if (f.kind === 'text') {
    const s = String(value).toLowerCase();
    const q = f.value.trim().toLowerCase();
    return f.op === 'contains' ? s.includes(q) : f.op === 'ncontains' ? !s.includes(q) : s === q;
  }
  const n = Number(value);
  const x = Number(f.value);
  if (f.op === 'gt') return n > x;
  if (f.op === 'lt') return n < x;
  if (f.op === 'between') return n >= Math.min(x, Number(f.value2)) && n <= Math.max(x, Number(f.value2));
  return n === x;
}

/** Short text for a filter chip, e.g. "Type: Internal" or "Brampton > 60". */
export function describeFilter(label: string, f: ColumnFilter): string {
  if (f.kind === 'enum') return `${label}: ${f.values.join(', ')}`;
  if (f.kind === 'text') return `${label} ${TEXT_OPS.find((o) => o[0] === f.op)![1]} “${f.value.trim()}”`;
  if (f.op === 'between') return `${label} between ${f.value} and ${f.value2}`;
  return `${label} ${NUMBER_OPS.find((o) => o[0] === f.op)![1]} ${f.value}`;
}

export interface EnumOption {
  value: string;
  count: number;
}

export function ColumnHeaderMenu(props: {
  label: string;
  kind: FilterKind;
  filter: ColumnFilter | undefined;
  onFilter: (f: ColumnFilter | undefined) => void;
  sort: SortDir | null;
  onSort: (dir: SortDir | null) => void;
  /** Values (with row counts) for an enum column. */
  options?: EnumOption[];
  /** e.g. "$ per hour": shown as the number input's placeholder. */
  unit?: string;
  align?: 'start' | 'end';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const active = filterActive(props.filter);
  const f = props.filter ?? blankFilter(props.kind);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            '-mx-1.5 inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-1 text-left transition-colors duration-(--dur-fast) hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            props.align === 'end' && 'flex-row-reverse text-right',
            active && 'text-primary',
            props.className,
          )}
          aria-label={`${props.label}: sort and filter${active ? ' (filtered)' : ''}${props.sort ? `, sorted ${props.sort === 'asc' ? 'ascending' : 'descending'}` : ''}`}
        >
          <span className="truncate">{props.label}</span>
          {props.sort && (props.sort === 'asc' ? <ArrowUp className="size-3.5 shrink-0" aria-hidden="true" /> : <ArrowDown className="size-3.5 shrink-0" aria-hidden="true" />)}
          {active && <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />}
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align={props.align ?? 'start'} className="w-60 p-1.5">
        <MenuButton active={props.sort === 'asc'} onClick={() => (props.onSort('asc'), setOpen(false))}>
          <ArrowUp aria-hidden="true" /> Sort ascending
        </MenuButton>
        <MenuButton active={props.sort === 'desc'} onClick={() => (props.onSort('desc'), setOpen(false))}>
          <ArrowDown aria-hidden="true" /> Sort descending
        </MenuButton>
        {props.sort && (
          <MenuButton onClick={() => (props.onSort(null), setOpen(false))}>
            <X aria-hidden="true" /> Clear sort
          </MenuButton>
        )}
        <Separator className="my-1.5" />
        <p className="px-2 pb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">Filter</p>
        <div className="px-1.5 pb-1">
          {f.kind === 'enum' ? (
            <div className="max-h-56 space-y-0.5 overflow-y-auto" role="group" aria-label={`Filter ${props.label}`}>
              {(props.options ?? []).map((o) => {
                const on = f.values.includes(o.value);
                return (
                  <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-sm px-1.5 py-1.5 text-sm hover:bg-muted">
                    <Checkbox
                      checked={on}
                      onCheckedChange={() => props.onFilter({ kind: 'enum', values: on ? f.values.filter((v) => v !== o.value) : [...f.values, o.value] })}
                    />
                    <span className="flex-1 truncate">{o.value}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{o.count}</span>
                  </label>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2">
              <Select
                value={f.op}
                onValueChange={(op) => props.onFilter(f.kind === 'text' ? { ...f, op: op as TextOp } : { ...f, op: op as NumberOp, value2: '' })}
              >
                <SelectTrigger size="sm" className="w-full" aria-label="Condition">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(f.kind === 'text' ? TEXT_OPS : NUMBER_OPS).map(([k, l]) => (
                    <SelectItem key={k} value={k}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                type={f.kind === 'number' ? 'number' : 'text'}
                inputMode={f.kind === 'number' ? 'decimal' : undefined}
                className="h-8"
                aria-label={`${props.label} value`}
                placeholder={f.kind === 'number' ? (props.unit ?? 'Number') : 'Text'}
                value={f.value}
                onChange={(e) => props.onFilter({ ...f, value: e.target.value })}
                autoFocus
              />
              {f.kind === 'number' && f.op === 'between' && (
                <Input
                  type="number"
                  inputMode="decimal"
                  className="h-8"
                  aria-label={`${props.label} upper value`}
                  placeholder="and"
                  value={f.value2}
                  onChange={(e) => props.onFilter({ ...f, value2: e.target.value })}
                />
              )}
            </div>
          )}
        </div>
        {active && (
          <MenuButton onClick={() => props.onFilter(undefined)}>
            <X aria-hidden="true" /> Clear filter
          </MenuButton>
        )}
      </PopoverContent>
    </Popover>
  );
}

function MenuButton({ active, onClick, children }: { active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn('h-8 w-full justify-start gap-2 px-2 font-normal [&_svg]:size-3.5 [&_svg]:text-muted-foreground', active && 'bg-muted')}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
