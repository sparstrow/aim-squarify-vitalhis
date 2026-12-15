import { z } from 'zod';

/**
 * Shared filter tree model for data tables.
 *
 * One nesting level only: top-level items are either individual conditions or
 * a single group of conditions. Each table whitelists its own field names via
 * `filterTreeSchema(fields)`, so unknown fields are rejected with 400.
 */

export const FILTER_OPS = [
  'is',
  'is_not',
  'contains',
  'not_contains',
  'is_empty',
  'is_not_empty',
  'gt',
  'lt',
  'between',
] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export const FILTER_MATCH = ['all', 'any'] as const;
export type FilterMatch = (typeof FILTER_MATCH)[number];

export interface FilterCondition<F extends string = string> {
  field: F;
  op: FilterOp;
  values: string[];
}

export interface FilterGroup<F extends string = string> {
  match: FilterMatch;
  conditions: FilterCondition<F>[];
}

export type FilterItem<F extends string = string> = FilterCondition<F> | FilterGroup<F>;

export interface FilterTree<F extends string = string> {
  match: FilterMatch;
  items: FilterItem<F>[];
}

/** Build a Zod schema for a filter tree restricted to the given field names. */
export function filterTreeSchema<F extends string>(fields: readonly [F, ...F[]]) {
  const fieldSchema = z.enum(fields);
  const conditionSchema = z.object({
    field: fieldSchema,
    op: z.enum(FILTER_OPS),
    values: z.array(z.string().max(200)).max(50).default([]),
  });
  const groupSchema = z.object({
    match: z.enum(FILTER_MATCH),
    conditions: z.array(conditionSchema).max(20),
  });
  return z.object({
    match: z.enum(FILTER_MATCH),
    items: z.array(z.union([conditionSchema, groupSchema])).max(20),
  });
}

/** Generic filter tree schema (used for saved views whose table key varies). */
export const genericFilterTreeSchema = z.object({
  match: z.enum(FILTER_MATCH),
  items: z
    .array(
      z.union([
        z.object({
          field: z.string().min(1).max(40),
          op: z.enum(FILTER_OPS),
          values: z.array(z.string().max(200)).max(50).default([]),
        }),
        z.object({
          match: z.enum(FILTER_MATCH),
          conditions: z
            .array(
              z.object({
                field: z.string().min(1).max(40),
                op: z.enum(FILTER_OPS),
                values: z.array(z.string().max(200)).max(50).default([]),
              }),
            )
            .max(20),
        }),
      ]),
    )
    .max(20),
});

export function isFilterGroup<F extends string>(item: FilterItem<F>): item is FilterGroup<F> {
  return 'conditions' in item;
}

export function emptyFilterTree<F extends string = string>(): FilterTree<F> {
  return { match: 'all', items: [] };
}

/** Return every leaf condition in the tree (flat and inside groups). */
export function flattenFilterConditions<F extends string>(tree: FilterTree<F> | undefined | null): FilterCondition<F>[] {
  if (!tree) return [];
  const out: FilterCondition<F>[] = [];
  for (const item of tree.items) {
    if (isFilterGroup(item)) {
      for (const c of item.conditions) out.push(c);
    } else {
      out.push(item);
    }
  }
  return out;
}

/** Total number of leaf conditions in the tree. */
export function countFilterConditions<F extends string>(tree: FilterTree<F> | undefined | null): number {
  return flattenFilterConditions(tree).length;
}

/** Distinct field names referenced in the tree, sorted. Safe for audit metadata (no values). */
export function filterFieldNames<F extends string>(tree: FilterTree<F> | undefined | null): F[] {
  const names = new Set<F>();
  for (const c of flattenFilterConditions(tree)) names.add(c.field);
  return [...names].sort() as F[];
}

/** What the Filter dropdown can make: a value list, a text match or a from–to range. */
const QUICK_OPS: readonly FilterOp[] = ['is', 'contains', 'between'];

/**
 * True when the tree represents the simple case editable by the Filter dropdown:
 * empty, OR top-level match='all' with flat `is` / `contains` / `between` conditions (at most one per field).
 */
export function isSimpleFilterTree<F extends string>(tree: FilterTree<F> | undefined | null): boolean {
  if (!tree || tree.items.length === 0) return true;
  if (tree.match !== 'all') return false;
  const seen = new Set<F>();
  for (const item of tree.items) {
    if (isFilterGroup(item)) return false;
    if (!QUICK_OPS.includes(item.op)) return false;
    if (seen.has(item.field)) return false;
    seen.add(item.field);
  }
  return true;
}

/** Extract field -> values map (the ticked values) from a simple filter tree. */
export function extractQuickFilters<F extends string>(tree: FilterTree<F> | undefined | null): Partial<Record<F, string[]>> {
  if (!tree || !isSimpleFilterTree(tree)) return {};
  const map: Partial<Record<F, string[]>> = {};
  for (const item of tree.items) {
    if (!isFilterGroup(item) && item.op === 'is' && item.values.length > 0) {
      map[item.field] = item.values;
    }
  }
  return map;
}

/** Set or clear one field's condition on a simple filter tree (preserves other simple conditions). */
export function setQuickFilterCondition<F extends string>(tree: FilterTree<F>, field: F, op: FilterOp, values: string[]): FilterTree<F> {
  const baseItems: FilterCondition<F>[] = isSimpleFilterTree(tree)
    ? (tree.items.filter((i): i is FilterCondition<F> => !isFilterGroup(i) && i.field !== field))
    : [];
  if (values.length > 0) {
    baseItems.push({ field, op, values });
  }
  return { match: 'all', items: baseItems };
}

/** Set or clear one field's ticked values on a simple filter tree. */
export function setQuickFilterValues<F extends string>(tree: FilterTree<F>, field: F, values: string[]): FilterTree<F> {
  return setQuickFilterCondition(tree, field, 'is', values);
}
