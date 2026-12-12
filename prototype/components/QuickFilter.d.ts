import type { FilterSectionDef } from './FilterDrawer';

export type { FilterOption, FilterSectionDef } from './FilterDrawer';

/** Per-facet operator. Absent / 'is' = include (OR within the facet, shown as
 * "is" for one value, "is any of" for several); 'is not' = exclude. */
export type QuickFilterOperator = 'is' | 'is not';

export interface QuickFilterProps {
  /** One entry per filterable field — SAME shape as FilterDrawer's sections, so a page can drive both from one state */
  sections: FilterSectionDef[];
  /** Currently-selected values, keyed by section key */
  value: Record<string, string[]>;
  /** Per-facet operator, keyed by section key. Missing key ⇒ 'is'. */
  operators?: Record<string, QuickFilterOperator>;
  /** Called with the next value map AND the next operators map on any edit (add/remove chip, toggle value, flip operator, clear) */
  onChange: (nextValue: Record<string, string[]>, nextOperators: Record<string, QuickFilterOperator>) => void;
  /** Icon name per section key for the chip + palette (tag, user, clipboard, pin, circle, clock, calendar). Falls back to a dot. */
  icons?: Record<string, string>;
  /** Optional grouping of section keys in the "+ Filter" palette; each inner array becomes a separated group, in order. Omit for a single flat list. */
  groups?: string[][];
  /** Label of the clear-all button. Default "Clear". */
  clearLabel?: string;
}

/**
 * QuickFilter — inline filter-chip builder (Linear/Notion style) for a list
 * toolbar. A "+ Filter" command palette adds a facet as an editable chip:
 * `[field] [operator] [value(s)] [✕]`, with the operator (is / is any of /
 * is not) and value set editable in place. Consumes the same facet-section
 * shape as {@link FilterDrawer} and is fully controlled — the host owns
 * `value` + `operators` and receives both back from every `onChange`, so one
 * page can offer the quick chips and the drawer against a single filter state.
 * Scales to many facets/values via searchable value lists and palette search.
 */
export declare function QuickFilter(props: QuickFilterProps): JSX.Element;
