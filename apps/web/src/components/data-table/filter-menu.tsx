import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight, ListFilter, Search } from 'lucide-react';
import {
  extractQuickFilters,
  isSimpleFilterTree,
  setQuickFilterValues,
  type FilterTree,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { FilterFieldDef } from './types';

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
}: {
  fields: FilterFieldDef<F>[];
  value: FilterTree<F>;
  onChange: (next: FilterTree<F>) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  initialField?: F | null;
  disabled?: boolean;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = controlledOnOpenChange ?? setInternalOpen;

  const [activeFieldKey, setActiveFieldKey] = useState<F | null>(null);
  const [valueSearch, setValueSearch] = useState('');

  useEffect(() => {
    if (open) {
      setActiveFieldKey(initialField ?? null);
      setValueSearch('');
    }
  }, [open, initialField]);

  const quickFields = useMemo(
    () => fields.filter((f) => f.quickFilter !== false && (f.kind === 'enum' || f.kind === 'boolean')),
    [fields],
  );

  const simple = isSimpleFilterTree(value);
  const quickMap = useMemo(() => extractQuickFilters(value), [value]);
  const activeFieldCount = Object.keys(quickMap).length;
  const activeField = activeFieldKey ? quickFields.find((f) => f.key === activeFieldKey) ?? null : null;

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

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant={simple && activeFieldCount > 0 ? 'secondary' : 'outline'}
          size="sm"
          disabled={disabled}
          className="h-8 gap-1.5"
          title="Filter (F)"
        >
          <ListFilter className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span>Filter</span>
          {simple && activeFieldCount > 0 && (
            <Badge variant="secondary" className="h-4 min-w-4 rounded-full bg-primary/15 px-1 text-[10px] font-semibold text-primary">
              {activeFieldCount}
            </Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        {!activeField ? (
          <Command>
            <CommandInput placeholder="Filter by field…" />
            <CommandList>
              <CommandEmpty>No matching fields.</CommandEmpty>
              <CommandGroup heading={simple ? 'Fields' : 'Pick a field (replaces advanced filter)'}>
                {quickFields.map((f) => {
                  const Icon = f.icon;
                  const count = (quickMap[f.key] ?? []).length;
                  return (
                    <CommandItem
                      key={f.key}
                      value={f.label}
                      onSelect={() => {
                        setActiveFieldKey(f.key);
                        setValueSearch('');
                      }}
                      className="flex items-center gap-2"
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
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5 border-b px-2 py-2">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6 shrink-0"
                onClick={() => {
                  setActiveFieldKey(null);
                  setValueSearch('');
                }}
                aria-label="Back to fields"
              >
                <ArrowLeft className="size-3.5" />
              </Button>
              <span className="truncate text-sm font-medium">{activeField.label}</span>
              {(quickMap[activeField.key]?.length ?? 0) > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ml-auto h-6 px-1.5 text-xs text-muted-foreground"
                  onClick={() => onChange(setQuickFilterValues(value, activeField.key, []))}
                >
                  Clear
                </Button>
              )}
            </div>
            <div className="relative border-b p-2">
              <Search className="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={valueSearch}
                onChange={(e) => setValueSearch(e.target.value)}
                placeholder={`Search ${activeField.label.toLowerCase()}…`}
                className="h-7 pl-7 text-xs"
                autoFocus
              />
            </div>
            <div className="max-h-60 overflow-y-auto p-1.5" role="group" aria-label={`Filter by ${activeField.label}`}>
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
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
