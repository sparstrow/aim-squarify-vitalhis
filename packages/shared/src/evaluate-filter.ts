import { isFilterGroup, type FilterCondition, type FilterTree } from './table-filter.ts';

/**
 * Pure FilterTree evaluator for rows already in the browser: the small tables (e.g. Services) and the calendars.
 * Mirrors `apps/api/src/lib/filter-sql.ts` semantics:
 * - Case-insensitive text comparisons
 * - `''` and `null` / `undefined` are treated as empty
 * - Numeric and ISO-date comparisons treat empty cells as non-matching for `is`/`gt`/`lt`/`between`,
 *   and matching for `is_not` / `not_contains`
 */

/** `list` is a cell with several values (services, rooms' disciplines): "is" means it has any of them. */
export type EvalFieldKind = 'text' | 'boolean' | 'number' | 'date' | 'list';

export interface EvalFieldDef<Row> {
  kind: EvalFieldKind;
  getValue: (row: Row) => string | number | boolean | readonly string[] | null | undefined;
}

export type EvalFieldMap<Row, F extends string = string> = Record<F, EvalFieldDef<Row>>;

function isEmptyVal(val: unknown, kind: EvalFieldKind): boolean {
  if (val === null || val === undefined) return true;
  if (kind === 'list') return (val as readonly string[]).length === 0;
  if (kind === 'text' || kind === 'date') return String(val) === '';
  if (kind === 'number') return val === '' || !Number.isFinite(Number(val));
  return false;
}

function evalCondition<Row, F extends string>(
  row: Row,
  c: FilterCondition<F>,
  fieldMap: EvalFieldMap<Row, F>,
): boolean | null {
  const def = Object.prototype.hasOwnProperty.call(fieldMap, c.field) ? fieldMap[c.field] : undefined;
  if (!def) return null;

  const raw = def.getValue(row);
  const empty = isEmptyVal(raw, def.kind);

  if (c.op === 'is_empty') return empty;
  if (c.op === 'is_not_empty') return !empty;
  if (c.values.length === 0) return null;

  if (def.kind === 'list') {
    const items = empty ? [] : (raw as readonly string[]).map((v) => v.toLowerCase());
    const wanted = c.values.filter((v) => v !== '').map((v) => v.toLowerCase());
    const orNone = c.values.includes('') && empty;
    if (c.op === 'is' || c.op === 'is_not') {
      const has = orNone || wanted.some((w) => items.includes(w));
      return c.op === 'is' ? has : !has;
    }
    if (c.op === 'contains' || c.op === 'not_contains') {
      if (wanted.length === 0) return null;
      const has = wanted.some((w) => items.some((i) => i.includes(w)));
      return c.op === 'contains' ? has : !has;
    }
    return false;
  }

  if (def.kind === 'text') {
    const str = empty ? '' : String(raw).toLowerCase();
    if (c.op === 'is') {
      const hasEmpty = c.values.some((v) => v === '');
      const nonEmpty = c.values.filter((v) => v !== '').map((v) => v.toLowerCase());
      return (hasEmpty && empty) || (!empty && nonEmpty.includes(str));
    }
    if (c.op === 'is_not') {
      const hasEmpty = c.values.some((v) => v === '');
      const nonEmpty = c.values.filter((v) => v !== '').map((v) => v.toLowerCase());
      if (nonEmpty.length > 0 && hasEmpty) return !empty && !nonEmpty.includes(str);
      if (nonEmpty.length > 0) return empty || !nonEmpty.includes(str);
      return !empty;
    }
    if (c.op === 'contains') {
      const nonEmpty = c.values.filter((v) => v !== '').map((v) => v.toLowerCase());
      if (nonEmpty.length === 0) return null;
      return !empty && nonEmpty.some((needle) => str.includes(needle));
    }
    if (c.op === 'not_contains') {
      const nonEmpty = c.values.filter((v) => v !== '').map((v) => v.toLowerCase());
      if (nonEmpty.length === 0) return null;
      return empty || nonEmpty.every((needle) => !str.includes(needle));
    }
    return false;
  }

  if (def.kind === 'boolean') {
    const bools = c.values
      .map((v) => v.trim().toLowerCase())
      .filter((v) => v === 'true' || v === 'false')
      .map((v) => v === 'true');
    if (bools.length === 0) return null;
    const bVal = typeof raw === 'boolean' ? raw : null;
    if (c.op === 'is') return bVal !== null && bools.includes(bVal);
    if (c.op === 'is_not') return bVal === null || !bools.includes(bVal);
    return false;
  }

  if (def.kind === 'number') {
    const nums = c.values
      .filter((v) => v.trim() !== '')
      .map((v) => Number(v))
      .filter((n) => Number.isFinite(n));
    if (nums.length === 0) return null;
    const nVal = empty ? null : Number(raw);
    if (c.op === 'is') return nVal !== null && nums.includes(nVal);
    if (c.op === 'is_not') return nVal === null || !nums.includes(nVal);
    if (c.op === 'gt') return nVal !== null && nVal > nums[0]!;
    if (c.op === 'lt') return nVal !== null && nVal < nums[0]!;
    if (c.op === 'between') {
      if (nums.length < 2) return null;
      const lo = Math.min(nums[0]!, nums[1]!);
      const hi = Math.max(nums[0]!, nums[1]!);
      return nVal !== null && nVal >= lo && nVal <= hi;
    }
    return false;
  }

  if (def.kind === 'date') {
    const dates = c.values.map((v) => v.trim()).filter((v) => v !== '');
    if (dates.length === 0) return null;
    const dVal = empty ? null : String(raw);
    if (c.op === 'is') return dVal !== null && dates.includes(dVal);
    if (c.op === 'is_not') return dVal === null || !dates.includes(dVal);
    if (c.op === 'gt') return dVal !== null && dVal > dates[0]!;
    if (c.op === 'lt') return dVal !== null && dVal < dates[0]!;
    if (c.op === 'between') {
      if (dates.length < 2) return null;
      const [lo, hi] = dates[0]! <= dates[1]! ? [dates[0]!, dates[1]!] : [dates[1]!, dates[0]!];
      return dVal !== null && dVal >= lo && dVal <= hi;
    }
    return false;
  }

  return false;
}

/** Return true when `row` satisfies `tree` under `fieldMap`. Empty trees always return true. */
export function evaluateFilterTree<Row, F extends string>(
  row: Row,
  tree: FilterTree<F> | undefined | null,
  fieldMap: EvalFieldMap<Row, F>,
): boolean {
  if (!tree || tree.items.length === 0) return true;

  const results: boolean[] = [];
  for (const item of tree.items) {
    if (isFilterGroup(item)) {
      const sub: boolean[] = [];
      for (const c of item.conditions) {
        const r = evalCondition(row, c, fieldMap);
        if (r !== null) sub.push(r);
      }
      if (sub.length > 0) {
        results.push(item.match === 'any' ? sub.some(Boolean) : sub.every(Boolean));
      }
    } else {
      const r = evalCondition(row, item, fieldMap);
      if (r !== null) results.push(r);
    }
  }

  if (results.length === 0) return true;
  return tree.match === 'any' ? results.some(Boolean) : results.every(Boolean);
}
