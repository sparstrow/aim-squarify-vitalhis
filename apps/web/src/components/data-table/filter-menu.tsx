import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight, ListFilter, Search } from 'lucide-react';
import {
  emptyFilterTree,
  extractQuickFilters,
  flattenFilterConditions,
  isSimpleFilterTree,
  setQuickFilterCondition,
  setQuickFilterValues,
  type FilterTree,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';
import { RANGE_BOUNDS } from './range';
import { TIGHT } from './tool-row';
import type { FilterFieldDef } from './types';

/** A phone's list gets its own search from this many values. */
const PHONE_SEARCH_FROM = 8;

const hasList = (f: FilterFieldDef) => f.kind === 'enum' || f.kind === 'boolean';

/** "Contains" for text, "From / To" for dates and numbers: what a field without a list of values gets. */
function ValueForm({ field, values, onApply }: { field: FilterFieldDef; values: string[]; onApply: (op: 'contains' | 'between', values: string[]) => void }) {
  const bounds = field.kind === 'date' || field.kind === 'number' ? RANGE_BOUNDS[field.kind] : null;
  const shown = (i: number) => (bounds && values[i] === bounds[i] ? '' : (values[i] ?? ''));
  const [first, setFirst] = useState(shown(0));
  const [second, setSecond] = useState(shown(1));
  const type = field.kind === 'date' ? 'date' : field.kind === 'number' ? 'number' : 'text';

  const apply = () => {
    if (!bounds) return onApply('contains', first.trim() ? [first.trim()] : []);
    const from = first.trim();
    const to = second.trim();
    onApply('between', from || to ? [from || bounds[0], to || bounds[1]] : []);
  };
  const input = (label: string, value: string, set: (v: string) => void, focus: boolean) => (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <Input type={type} min={type === 'number' ? 0 : undefined} value={value} onChange={(e) => set(e.target.value)} className="h-8 text-xs text-foreground" autoFocus={focus} />
    </label>
  );

  return (
    <form
      className="flex flex-col gap-2 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      {bounds ? (
        <>
          {input(field.unit ? `From (${field.unit})` : 'From', first, setFirst, true)}
          {input(field.unit ? `To (${field.unit})` : 'To', second, setSecond, false)}
        </>
      ) : (
        input('Contains', first, setFirst, true)
      )}
      <Button type="submit" size="sm" className="h-7 self-end text-xs">
        Apply
      </Button>
    </form>
  );
}

/**
 * Quick Filter dropdown: search fields -> pick a field -> checkbox list of values with counts
 * (with its own search). Edits the simple FilterTree case (top-level match='all', `is` ops).
 */
export function FilterMenu<F extends string>({
  fields,
  value,
  onChange,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  initialField,
  disabled,
  sheetDone,
}: {
  fields: FilterFieldDef<F>[];
  value: FilterTree<F>;
  onChange: (next: FilterTree<F>) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  initialField?: F | null;
  disabled?: boolean;
  /** On a phone, open as a sheet from the bottom with this on its button ("Show 12 sessions") instead of a dropdown. */
  sheetDone?: string;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = controlledOnOpenChange ?? setInternalOpen;
  const sheet = usePhone() && sheetDone !== undefined;

  const [activeFieldKey, setActiveFieldKey] = useState<F | null>(null);
  const [valueSearch, setValueSearch] = useState('');

  useEffect(() => {
    if (open) {
      setActiveFieldKey(initialField ?? null);
      setValueSearch('');
    }
  }, [open, initialField]);

  const simple = isSimpleFilterTree(value);
  const quickMap = useMemo(() => extractQuickFilters(value), [value]);
  const conditions = useMemo(() => (simple ? flattenFilterConditions(value) : []), [simple, value]);
  const activeFieldCount = conditions.length;
  const activeField = activeFieldKey ? fields.find((f) => f.key === activeFieldKey) ?? null : null;
  const activeValues = activeField ? (conditions.find((c) => c.field === activeField.key)?.values ?? []) : [];

  const filteredOptions = useMemo(() => {
    if (!activeField) return [];
    const opts = activeField.options ?? [];
    const q = valueSearch.trim().toLowerCase();
    if (!q) return opts;
    return opts.filter((o) => o.label.toLowerCase().includes(q));
  }, [activeField, valueSearch]);

  const toggleValue = (field: F, val: string) => {
    const current = quickMap[field] ?? [];
    const next = current.includes(val) ? current.filter((x) => x !== val) : [...current, val];
    onChange(setQuickFilterValues(value, field, next));
  };

  const trigger = (
    <Button
      variant={simple && activeFieldCount > 0 ? 'secondary' : 'outline'}
      size="sm"
      disabled={disabled}
      className="h-8 gap-1.5"
      title="Filter (F)"
    >
      <ListFilter className="size-3.5 text-muted-foreground" aria-hidden="true" />
      <span className={TIGHT.last}>Filter</span>
      {simple && activeFieldCount > 0 && (
        <Badge variant="secondary" className="h-4 min-w-4 rounded-full bg-primary/15 px-1 text-[10px] font-semibold text-primary">
          {activeFieldCount}
        </Badge>
      )}
    </Button>
  );
  const body = !activeField ? (
    <Command className={cn(sheet && 'bg-transparent')}>
      {!sheet && <CommandInput placeholder="Filter by field…" />}
      <CommandList className={cn(sheet && 'max-h-none')}>
        <CommandEmpty>No matching fields.</CommandEmpty>
        <CommandGroup heading={simple ? 'Fields' : 'Pick a field (replaces advanced filter)'}>
          {fields.map((f) => {
            const Icon = f.icon;
            const condition = conditions.find((c) => c.field === f.key);
            const count = !condition ? 0 : condition.op === 'is' ? condition.values.length : 1;
            return (
              <CommandItem
                key={f.key}
                value={f.label}
                onSelect={() => {
                  setActiveFieldKey(f.key);
                  setValueSearch('');
                }}
                className={cn('flex items-center gap-2', sheet && 'min-h-12 text-base')}
              >
                {Icon && <Icon className="size-4 text-muted-foreground" aria-hidden="true" />}
                <span className="flex-1 truncate">{f.label}</span>
                {count > 0 && (
                  <Badge variant="secondary" className="h-5 rounded-full px-1.5 text-[11px] font-medium tabular-nums">
                    {count}
                  </Badge>
                )}
                <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
    </Command>
  ) : (
    <div className={cn('flex flex-col', sheet && 'min-h-0 flex-1')}>
      <div className="flex items-center gap-1.5 border-b px-2 py-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('shrink-0', sheet ? 'size-9' : 'size-6')}
          onClick={() => {
            setActiveFieldKey(null);
            setValueSearch('');
          }}
          aria-label="Back to fields"
        >
          <ArrowLeft className="size-3.5" />
        </Button>
        <span className="truncate text-sm font-medium">{activeField.label}</span>
        {activeValues.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn('ml-auto px-1.5 text-xs text-muted-foreground', sheet ? 'mr-8 h-9' : 'h-6')}
            onClick={() => onChange(setQuickFilterValues(value, activeField.key, []))}
          >
            Clear
          </Button>
        )}
      </div>
      {!hasList(activeField) ? (
        <ValueForm
          key={`${activeField.key}:${activeValues.join('|')}`}
          field={activeField}
          values={activeValues}
          onApply={(op, next) => {
            onChange(setQuickFilterCondition(value, activeField.key, op, next));
            setOpen(false);
          }}
        />
      ) : (
        <>
      {/* A short list on a phone needs no search. */}
      {(!sheet || (activeField.options?.length ?? 0) > PHONE_SEARCH_FROM) && (
        <div className="relative border-b p-2">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={valueSearch}
            onChange={(e) => setValueSearch(e.target.value)}
            placeholder={`Search ${activeField.label.toLowerCase()}…`}
            className="h-7 pl-7 text-xs"
            autoFocus={!sheet}
          />
        </div>
      )}
      <div className={cn('overflow-y-auto p-1.5', sheet ? 'min-h-0 flex-1' : 'max-h-60')} role="group" aria-label={`Filter by ${activeField.label}`}>
        {filteredOptions.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">No matching values.</p>
        ) : (
          filteredOptions.map((o) => {
            const selected = (quickMap[activeField.key] ?? []).includes(o.value);
            const isEmpty = o.value === '';
            return (
              <label
                key={o.value || '__empty__'}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm transition-colors duration-(--dur-instant) hover:bg-accent',
                  sheet && 'min-h-11 gap-3 text-base',
                  selected && 'bg-accent/50',
                )}
              >
                <Checkbox checked={selected} onCheckedChange={() => toggleValue(activeField.key, o.value)} />
                <span className={cn('flex-1 truncate', isEmpty && 'italic text-muted-foreground')}>{o.label}</span>
                {o.count !== undefined && (
                  <span className="text-xs text-muted-foreground tabular-nums">{o.count.toLocaleString()}</span>
                )}
              </label>
            );
          })
        )}
      </div>
        </>
      )}
    </div>
  );

  if (sheet) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        {/* No focus on open: a text box taking it would bring up the keyboard. */}
        <SheetContent side="bottom" className="max-h-[85dvh] gap-0 rounded-t-2xl pb-[env(safe-area-inset-bottom)]" onOpenAutoFocus={(e) => e.preventDefault()}>
          <SheetTitle className={cn('px-4 pt-4 pb-1', activeField && 'sr-only')}>Filter</SheetTitle>
          <SheetDescription className="sr-only">Pick a field, then tick what to show.</SheetDescription>
          <div className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto', activeField ? 'pt-2' : 'px-1')}>{body}</div>
          <div className="flex gap-2 border-t p-3">
            {activeFieldCount > 0 && (
              <Button type="button" variant="outline" className="h-11" onClick={() => onChange(emptyFilterTree<F>())}>
                Clear all
              </Button>
            )}
            <SheetClose asChild>
              <Button type="button" className="h-11 flex-1">
                {sheetDone}
              </Button>
            </SheetClose>
          </div>
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        {body}
      </PopoverContent>
    </Popover>
  );
}
