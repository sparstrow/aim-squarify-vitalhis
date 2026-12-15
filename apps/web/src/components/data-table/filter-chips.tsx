import { SlidersHorizontal, X } from 'lucide-react';
import {
  countFilterConditions,
  emptyFilterTree,
  isFilterGroup,
  isSimpleFilterTree,
  setQuickFilterValues,
  type FilterCondition,
  type FilterTree,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { rangeLabel } from './range';
import type { FilterFieldDef } from './types';

/**
 * Removable active filter chips under the toolbar + Clear all.
 * - Simple trees (flat, all-AND; `is`, `contains` or `between`) render one chip per field.
 * - Anything else (a group, match Any, is_not, etc.) renders
 *   one "Advanced filter (N conditions)" chip that reopens the Advanced sheet.
 */
export function FilterChips<F extends string>({
  fields,
  value,
  onChange,
  onOpenAdvanced,
  onOpenField,
}: {
  fields: FilterFieldDef<F>[];
  value: FilterTree<F>;
  onChange: (next: FilterTree<F>) => void;
  /** Left out on the small tables that only have the Filter dropdown. */
  onOpenAdvanced?: () => void;
  onOpenField?: (field: F) => void;
}) {
  const count = countFilterConditions(value);
  if (count === 0) return null;

  const byField = new Map(fields.map((f) => [f.key, f]));
  const simple = isSimpleFilterTree(value);

  const labelForValue = (field: F, val: string): string => {
    const def = byField.get(field);
    const match = def?.options?.find((o) => o.value.toLowerCase() === val.toLowerCase());
    if (match) return match.label;
    return val === '' ? 'Not set' : val;
  };

  if (!simple) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge
          variant="secondary"
          className="h-7 gap-1.5 border border-primary/30 bg-primary/10 pr-1 pl-2.5 text-xs font-medium text-primary"
        >
          <button
            type="button"
            onClick={onOpenAdvanced}
            className="inline-flex items-center gap-1.5 hover:underline focus-visible:outline-none"
          >
            <SlidersHorizontal className="size-3" aria-hidden="true" />
            <span>
              Advanced filter ({count} {count === 1 ? 'condition' : 'conditions'})
            </span>
          </button>
          <button
            type="button"
            onClick={() => onChange(emptyFilterTree<F>())}
            className="rounded-sm p-0.5 hover:bg-primary/15"
            aria-label="Clear advanced filter"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </Badge>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => onChange(emptyFilterTree<F>())}>
          Clear all
        </Button>
      </div>
    );
  }

  const conditions = value.items.filter((i): i is FilterCondition<F> => !isFilterGroup(i) && i.values.length > 0);
  if (conditions.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {conditions.map((c) => {
        const def = byField.get(c.field);
        const label = def?.label ?? c.field;
        const formatted = c.values.map((v) => labelForValue(c.field, v));
        const text =
          c.op === 'contains'
            ? `contains “${c.values[0]}”`
            : c.op === 'between'
              ? `${rangeLabel(c.values)}${def?.unit ? ` ${def.unit}` : ''}`
              : null;
        const preview = text ?? (formatted.length <= 2 ? formatted.join(', ') : `${formatted[0]}, ${formatted[1]} +${formatted.length - 2}`);
        return (
          <Badge key={c.field} variant="secondary" className="h-7 max-w-72 gap-1 pr-1 pl-2.5 text-xs font-normal">
            <button
              type="button"
              onClick={() => onOpenField?.(c.field)}
              className="flex min-w-0 items-center gap-1 hover:underline focus-visible:outline-none"
              title={`${label}: ${text ?? formatted.join(', ')}`}
            >
              <span className="shrink-0 text-muted-foreground">{label}:</span>
              <span className="truncate font-medium text-foreground">{preview}</span>
            </button>
            <button
              type="button"
              onClick={() => onChange(setQuickFilterValues(value, c.field, []))}
              className="shrink-0 rounded-sm p-0.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
              aria-label={`Clear ${label} filter`}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </Badge>
        );
      })}
      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => onChange(emptyFilterTree<F>())}>
        Clear all
      </Button>
    </div>
  );
}
