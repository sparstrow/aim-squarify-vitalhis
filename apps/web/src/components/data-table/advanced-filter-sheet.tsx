import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, FolderPlus, Loader2, Plus, RotateCcw, Search, SlidersHorizontal, Trash2 } from 'lucide-react';
import {
  emptyFilterTree,
  isFilterGroup,
  type FilterCondition,
  type FilterGroup,
  type FilterItem,
  type FilterMatch,
  type FilterOp,
  type FilterTree,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HelpTarget } from '@/components/help/help-target';
import { APPOINTMENTS_HELP } from '@/components/appointments-help';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { TIGHT } from './tool-row';
import type { FilterFieldDef, FilterFieldKind } from './types';

const OP_LABELS: Record<FilterOp, string> = {
  is: 'is',
  is_not: 'is not',
  contains: 'contains',
  not_contains: 'does not contain',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
  gt: 'is greater than',
  lt: 'is less than',
  between: 'is between',
};

const DATE_OP_LABELS: Partial<Record<FilterOp, string>> = {
  gt: 'is after',
  lt: 'is before',
  between: 'is between',
};

function opsForKind(kind: FilterFieldKind): FilterOp[] {
  switch (kind) {
    case 'enum':
    case 'text':
      return ['is', 'is_not', 'contains', 'not_contains', 'is_empty', 'is_not_empty'];
    case 'boolean':
      return ['is', 'is_not'];
    case 'number':
    case 'date':
      return ['is', 'is_not', 'gt', 'lt', 'between', 'is_empty', 'is_not_empty'];
  }
}

function opsForField(def: FilterFieldDef): FilterOp[] {
  return def.ops && def.ops.length > 0 ? def.ops : opsForKind(def.kind);
}

function defaultOpForField(def: FilterFieldDef): FilterOp {
  const ops = opsForField(def);
  return ops.includes('is') ? 'is' : (ops[0] ?? 'is');
}

function isConditionComplete<F extends string>(c: FilterCondition<F>, kind: FilterFieldKind): boolean {
  if (c.op === 'is_empty' || c.op === 'is_not_empty') return true;
  if (c.op === 'between') {
    return c.values.length >= 2 && c.values[0]!.trim() !== '' && c.values[1]!.trim() !== '';
  }
  if (kind === 'enum' && (c.op === 'is' || c.op === 'is_not')) {
    return c.values.length > 0;
  }
  return c.values.some((v) => v.trim() !== '');
}

/** Strip half-filled conditions so preview/apply queries are always valid. */
export function sanitizeFilterTree<F extends string>(tree: FilterTree<F>, fields: FilterFieldDef<F>[]): FilterTree<F> {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const keepCond = (c: FilterCondition<F>) => {
    const def = byKey.get(c.field);
    return !!def && isConditionComplete(c, def.kind);
  };
  const items: FilterItem<F>[] = [];
  for (const item of tree.items) {
    if (isFilterGroup(item)) {
      const conditions = item.conditions.filter(keepCond);
      if (conditions.length > 0) items.push({ match: item.match, conditions });
    } else if (keepCond(item)) {
      items.push(item);
    }
  }
  return { match: tree.match, items };
}

function MatchToggle({ value, onChange, size = 'default' }: { value: FilterMatch; onChange: (m: FilterMatch) => void; size?: 'default' | 'sm' }) {
  return (
    <div className="inline-flex rounded-md border bg-muted/60 p-0.5" role="radiogroup" aria-label="Match logic">
      {(['all', 'any'] as const).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={value === m}
          onClick={() => onChange(m)}
          className={cn(
            'rounded-sm px-2.5 font-medium transition-colors duration-(--dur-instant) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            size === 'sm' ? 'h-6 text-[11px]' : 'h-7 text-xs',
            value === m ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {m === 'all' ? 'All (AND)' : 'Any (OR)'}
        </button>
      ))}
    </div>
  );
}

function EnumMultiSelect({
  field,
  values,
  onChange,
}: {
  field: FilterFieldDef;
  values: string[];
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const options = field.options ?? [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, search]);

  const toggle = (v: string) => {
    onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v]);
  };

  const label = useMemo(() => {
    if (values.length === 0) return `Select ${field.label.toLowerCase()}…`;
    const names = values.map((v) => options.find((o) => o.value === v)?.label ?? (v === '' ? 'Not set' : v));
    return names.length <= 2 ? names.join(', ') : `${names[0]}, ${names[1]} +${names.length - 2}`;
  }, [values, options, field.label]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 w-full justify-between px-2.5 text-xs font-normal">
          <span className={cn('truncate', values.length === 0 && 'text-muted-foreground')}>{label}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <div className="relative border-b p-2">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${field.label.toLowerCase()}…`}
            className="h-7 pl-7 text-xs"
            autoFocus
          />
        </div>
        <div className="max-h-56 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">No values found.</p>
          ) : (
            filtered.map((o) => {
              const checked = values.includes(o.value);
              return (
                <label
                  key={o.value || '__empty__'}
                  className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-xs hover:bg-accent"
                >
                  <Checkbox checked={checked} onCheckedChange={() => toggle(o.value)} />
                  <span className={cn('flex-1 truncate', o.value === '' && 'italic text-muted-foreground')}>{o.label}</span>
                  {o.count !== undefined && (
                    <span className="text-[11px] text-muted-foreground tabular-nums">{o.count.toLocaleString()}</span>
                  )}
                </label>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ConditionRow<F extends string>({
  condition,
  fields,
  onChange,
  onRemove,
}: {
  condition: FilterCondition<F>;
  fields: FilterFieldDef<F>[];
  onChange: (next: FilterCondition<F>) => void;
  onRemove: () => void;
}) {
  const def = fields.find((f) => f.key === condition.field) ?? fields[0]!;
  const ops = opsForField(def);
  const noValue = condition.op === 'is_empty' || condition.op === 'is_not_empty';

  const handleFieldChange = (newFieldKey: F) => {
    const nextDef = fields.find((f) => f.key === newFieldKey) ?? fields[0]!;
    const nextOps = opsForField(nextDef);
    const nextOp = nextOps.includes(condition.op) ? condition.op : defaultOpForField(nextDef);
    onChange({
      field: newFieldKey,
      op: nextOp,
      values: nextDef.kind === 'boolean' ? ['true'] : [],
    });
  };

  const handleOpChange = (nextOp: FilterOp) => {
    if (nextOp === 'is_empty' || nextOp === 'is_not_empty') {
      onChange({ ...condition, op: nextOp, values: [] });
    } else if (nextOp === 'between') {
      onChange({ ...condition, op: nextOp, values: [condition.values[0] ?? '', condition.values[1] ?? ''] });
    } else if (def.kind === 'boolean') {
      onChange({ ...condition, op: nextOp, values: condition.values.length ? [condition.values[0]!] : ['true'] });
    } else if (def.kind === 'enum' && (nextOp === 'contains' || nextOp === 'not_contains')) {
      onChange({ ...condition, op: nextOp, values: condition.values[0] ? [condition.values[0]] : [''] });
    } else {
      onChange({ ...condition, op: nextOp });
    }
  };

  const opLabel = (op: FilterOp) => (def.kind === 'date' ? DATE_OP_LABELS[op] : undefined) ?? OP_LABELS[op];

  return (
    <div className="flex flex-col gap-2 rounded-md border bg-card p-2.5">
      <div className="flex items-center gap-1.5">
        <Select value={condition.field} onValueChange={(v) => handleFieldChange(v as F)}>
          <SelectTrigger size="sm" className="h-8 w-36 text-xs" aria-label="Field">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {fields.map((f) => (
              <SelectItem key={f.key} value={f.key}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={condition.op} onValueChange={(v) => handleOpChange(v as FilterOp)}>
          <SelectTrigger size="sm" className="h-8 flex-1 text-xs" aria-label="Operator">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ops.map((op) => (
              <SelectItem key={op} value={op}>
                {opLabel(op)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
          onClick={onRemove}
          aria-label="Remove condition"
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
        </Button>
      </div>

      {!noValue && (
        <div>
          {def.kind === 'boolean' ? (
            <Select value={condition.values[0] ?? 'true'} onValueChange={(v) => onChange({ ...condition, values: [v] })}>
              <SelectTrigger size="sm" className="h-8 w-full text-xs" aria-label={`${def.label} value`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(def.options ?? [
                  { value: 'true', label: 'Yes' },
                  { value: 'false', label: 'No' },
                ]).map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : def.kind === 'enum' && (condition.op === 'is' || condition.op === 'is_not') ? (
            <EnumMultiSelect field={def} values={condition.values} onChange={(values) => onChange({ ...condition, values })} />
          ) : def.kind === 'number' && condition.op === 'between' ? (
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                inputMode="decimal"
                className="h-8 text-xs"
                placeholder={def.unit ? `Min (${def.unit})` : 'Min'}
                aria-label={`${def.label} minimum`}
                value={condition.values[0] ?? ''}
                onChange={(e) => onChange({ ...condition, values: [e.target.value, condition.values[1] ?? ''] })}
              />
              <span className="text-xs text-muted-foreground">to</span>
              <Input
                type="number"
                inputMode="decimal"
                className="h-8 text-xs"
                placeholder={def.unit ? `Max (${def.unit})` : 'Max'}
                aria-label={`${def.label} maximum`}
                value={condition.values[1] ?? ''}
                onChange={(e) => onChange({ ...condition, values: [condition.values[0] ?? '', e.target.value] })}
              />
            </div>
          ) : def.kind === 'number' ? (
            <Input
              type="number"
              inputMode="decimal"
              className="h-8 text-xs"
              placeholder={def.unit ? `Value (${def.unit})` : 'Number'}
              aria-label={`${def.label} value`}
              value={condition.values[0] ?? ''}
              onChange={(e) => onChange({ ...condition, values: [e.target.value] })}
            />
          ) : def.kind === 'date' && condition.op === 'between' ? (
            <div className="flex items-center gap-1.5">
              <Input
                type="date"
                className="h-8 text-xs"
                aria-label={`${def.label} start`}
                value={condition.values[0] ?? ''}
                onChange={(e) => onChange({ ...condition, values: [e.target.value, condition.values[1] ?? ''] })}
              />
              <span className="text-xs text-muted-foreground">to</span>
              <Input
                type="date"
                className="h-8 text-xs"
                aria-label={`${def.label} end`}
                value={condition.values[1] ?? ''}
                onChange={(e) => onChange({ ...condition, values: [condition.values[0] ?? '', e.target.value] })}
              />
            </div>
          ) : def.kind === 'date' ? (
            <Input
              type="date"
              className="h-8 text-xs"
              aria-label={`${def.label} value`}
              value={condition.values[0] ?? ''}
              onChange={(e) => onChange({ ...condition, values: [e.target.value] })}
            />
          ) : (
            <Input
              type="text"
              className="h-8 text-xs"
              placeholder={`Enter ${def.label.toLowerCase()}…`}
              aria-label={`${def.label} value`}
              value={condition.values[0] ?? ''}
              onChange={(e) => onChange({ ...condition, values: [e.target.value] })}
            />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Right-side Advanced Filter Sheet: Match All/Any, condition rows, 1-level nested groups,
 * Reset, and "Show N <noun>" button backed by a debounced count preview. Applies ONLY on click.
 */
export function AdvancedFilterSheet<F extends string>({
  open,
  onOpenChange,
  fields,
  value,
  onApply,
  onDraftChange,
  previewCount,
  previewLoading,
  resultNoun = 'results',
  triggerBadgeCount = 0,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fields: FilterFieldDef<F>[];
  value: FilterTree<F>;
  onApply: (next: FilterTree<F>) => void;
  /** Called whenever the sanitized draft changes while open, so the page can run a debounced preview count query. */
  onDraftChange?: (sanitizedDraft: FilterTree<F>) => void;
  previewCount: number | null;
  previewLoading?: boolean;
  resultNoun?: string;
  triggerBadgeCount?: number;
}) {
  const [draft, setDraft] = useState<FilterTree<F>>(value);

  useEffect(() => {
    if (open) {
      setDraft(structuredClone(value));
    }
  }, [open, value]);

  const sanitized = useMemo(() => sanitizeFilterTree(draft, fields), [draft, fields]);

  useEffect(() => {
    if (open) onDraftChange?.(sanitized);
  }, [open, sanitized, onDraftChange]);

  const firstField = fields[0];

  const makeBlankCondition = (): FilterCondition<F> => ({
    field: firstField!.key,
    op: defaultOpForField(firstField!),
    values: firstField!.kind === 'boolean' ? ['true'] : [],
  });

  const addCondition = () => {
    if (!firstField || draft.items.length >= 20) return;
    setDraft((d) => ({ ...d, items: [...d.items, makeBlankCondition()] }));
  };

  const addGroup = () => {
    if (!firstField || draft.items.length >= 20) return;
    const group: FilterGroup<F> = { match: 'any', conditions: [makeBlankCondition()] };
    setDraft((d) => ({ ...d, items: [...d.items, group] }));
  };

  const updateItem = (idx: number, next: FilterItem<F>) => {
    setDraft((d) => ({ ...d, items: d.items.map((it, i) => (i === idx ? next : it)) }));
  };

  const removeItem = (idx: number) => {
    setDraft((d) => ({ ...d, items: d.items.filter((_, i) => i !== idx) }));
  };

  const apply = () => {
    onApply(sanitized);
    onOpenChange(false);
  };

  return (
    <>
      <Button
        variant={triggerBadgeCount > 0 ? 'secondary' : 'outline'}
        size="sm"
        className={cn('h-8 gap-1.5', triggerBadgeCount > 0 && 'border-primary/30 text-primary')}
        onClick={() => onOpenChange(true)}
        title="Advanced filter (Shift+F)"
      >
        <SlidersHorizontal className="size-3.5" aria-hidden="true" />
        <span className={TIGHT.label}>Advanced</span>
        {triggerBadgeCount > 0 && (
          <Badge variant="secondary" className="h-4 min-w-4 rounded-full bg-primary/15 px-1 text-[10px] font-semibold text-primary">
            {triggerBadgeCount}
          </Badge>
        )}
      </Button>

      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="border-b px-5 py-4">
            <HelpTarget help={APPOINTMENTS_HELP.advancedFilter}>
              <SheetTitle>Advanced filter</SheetTitle>
            </HelpTarget>
            <SheetDescription>Combine conditions and groups. Changes apply when you click Show.</SheetDescription>
          </SheetHeader>

          <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
            <div className="flex items-center justify-between gap-2">
              <HelpTarget help={APPOINTMENTS_HELP.matchLogic}>
                <span className="text-xs font-medium text-muted-foreground">Match top-level rules</span>
              </HelpTarget>
              <MatchToggle value={draft.match} onChange={(match) => setDraft((d) => ({ ...d, match }))} />
            </div>

            {draft.items.length === 0 ? (
              <div className="rounded-lg border border-dashed px-4 py-8 text-center">
                <p className="text-sm text-muted-foreground">No conditions yet.</p>
                <p className="mt-1 text-xs text-muted-foreground">Add a condition or group below to narrow what is shown.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {draft.items.map((item, idx) =>
                  isFilterGroup(item) ? (
                    <div key={idx} className="space-y-2 rounded-lg border bg-muted/35 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Group</span>
                          <MatchToggle
                            size="sm"
                            value={item.match}
                            onChange={(match) => updateItem(idx, { ...item, match })}
                          />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-7 text-muted-foreground hover:text-destructive"
                          onClick={() => removeItem(idx)}
                          aria-label="Remove group"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                      <div className="space-y-2">
                        {item.conditions.map((cond, cIdx) => (
                          <ConditionRow
                            key={cIdx}
                            condition={cond}
                            fields={fields}
                            onChange={(nextCond) =>
                              updateItem(idx, {
                                ...item,
                                conditions: item.conditions.map((c, j) => (j === cIdx ? nextCond : c)),
                              })
                            }
                            onRemove={() => {
                              const nextConds = item.conditions.filter((_, j) => j !== cIdx);
                              if (nextConds.length === 0) removeItem(idx);
                              else updateItem(idx, { ...item, conditions: nextConds });
                            }}
                          />
                        ))}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs text-primary hover:text-primary"
                        disabled={!firstField || item.conditions.length >= 20}
                        onClick={() =>
                          updateItem(idx, { ...item, conditions: [...item.conditions, makeBlankCondition()] })
                        }
                      >
                        <Plus className="size-3.5" aria-hidden="true" /> Add condition
                      </Button>
                    </div>
                  ) : (
                    <ConditionRow
                      key={idx}
                      condition={item}
                      fields={fields}
                      onChange={(nextCond) => updateItem(idx, nextCond)}
                      onRemove={() => removeItem(idx)}
                    />
                  ),
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                disabled={!firstField || draft.items.length >= 20}
                onClick={addCondition}
              >
                <Plus className="size-3.5" aria-hidden="true" /> Add condition
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                disabled={!firstField || draft.items.length >= 20}
                onClick={addGroup}
              >
                <FolderPlus className="size-3.5" aria-hidden="true" /> Add group
              </Button>
            </div>
          </div>

          <SheetFooter className="flex-row items-center justify-between gap-2 border-t px-5 py-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="gap-1.5"
              onClick={() => setDraft(emptyFilterTree<F>())}
              disabled={draft.items.length === 0}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" /> Reset
            </Button>
            <Button type="button" size="sm" onClick={apply} disabled={previewLoading}>
              {previewLoading ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Counting…
                </>
              ) : previewCount !== null ? (
                `Show ${previewCount.toLocaleString()} ${resultNoun}`
              ) : (
                `Show ${resultNoun}`
              )}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
