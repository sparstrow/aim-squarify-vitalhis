import { isFilterGroup, type FilterCondition, type FilterOp, type FilterTree } from '@vitalhis/shared';
import { HttpError } from './errors.ts';

/**
 * Pure SQL filter tree compiler.
 *
 * Translates a validated FilterTree into a parameterised Postgres WHERE fragment.
 * Every column expression comes strictly from the caller's whitelist map; every
 * user-supplied value is bound as a $N parameter (never interpolated).
 */

export type SqlFieldKind = 'text' | 'boolean' | 'number' | 'date' | 'custom';

export type SqlCustomBuilder = (
  op: FilterOp,
  values: string[],
  bind: (value: unknown) => string,
  field: string,
) => string | null;

export type SqlFieldDef =
  | {
      kind: 'text' | 'boolean' | 'number' | 'date';
      /** Trusted SQL column expression, or factory that can bind extra parameters (e.g. time zone). */
      expr: string | ((bind: (value: unknown) => string) => string);
    }
  | {
      kind: 'custom';
      /** Custom SQL predicate builder (e.g. EXISTS / NOT EXISTS). Every user value must be bound via `bind`. */
      build: SqlCustomBuilder;
    };

export type SqlFieldMap<F extends string = string> = Record<F, SqlFieldDef>;

export interface CompiledFilter {
  /** Parenthesised SQL boolean expression, or null when the tree has no active clauses. */
  sql: string | null;
  params: unknown[];
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function invalidFilter(field: string): HttpError {
  // Never echo input values (they may be PHI).
  return new HttpError(400, 'validation_failed', `Check filter condition on ${field}.`);
}

function parseBool(v: string, field: string): boolean {
  const low = v.trim().toLowerCase();
  if (low === 'true') return true;
  if (low === 'false') return false;
  throw invalidFilter(field);
}

function parseNum(v: string, field: string): number {
  if (v.trim() === '') throw invalidFilter(field);
  const n = Number(v);
  if (!Number.isFinite(n)) throw invalidFilter(field);
  return n;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIsoDate(v: string, field: string): string {
  const m = ISO_DATE_RE.exec(v.trim());
  if (!m) throw invalidFilter(field);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw invalidFilter(field);
  }
  return v.trim();
}

function compileCondition<F extends string>(
  c: FilterCondition<F>,
  fieldMap: SqlFieldMap<F>,
  bind: (value: unknown) => string,
): string | null {
  const def = Object.prototype.hasOwnProperty.call(fieldMap, c.field) ? fieldMap[c.field] : undefined;
  if (!def) throw new HttpError(400, 'validation_failed', 'Unknown filter field.');

  if (def.kind === 'custom') {
    return def.build(c.op, c.values, bind, c.field);
  }

  const col = typeof def.expr === 'function' ? def.expr(bind) : def.expr;

  if (c.op === 'is_empty') {
    return def.kind === 'text' ? `(${col} IS NULL OR ${col} = '')` : `(${col} IS NULL)`;
  }
  if (c.op === 'is_not_empty') {
    return def.kind === 'text' ? `(${col} IS NOT NULL AND ${col} <> '')` : `(${col} IS NOT NULL)`;
  }

  if (c.values.length === 0) return null;

  if (def.kind === 'text') {
    if (c.op === 'is') {
      const hasEmpty = c.values.some((v) => v === '');
      const nonEmpty = c.values.filter((v) => v !== '').map((v) => v.toLowerCase());
      if (nonEmpty.length > 0 && hasEmpty) {
        return `(lower(${col}) = ANY(${bind(nonEmpty)}::text[]) OR ${col} IS NULL OR ${col} = '')`;
      }
      if (nonEmpty.length > 0) {
        return `lower(${col}) = ANY(${bind(nonEmpty)}::text[])`;
      }
      return `(${col} IS NULL OR ${col} = '')`;
    }
    if (c.op === 'is_not') {
      const hasEmpty = c.values.some((v) => v === '');
      const nonEmpty = c.values.filter((v) => v !== '').map((v) => v.toLowerCase());
      if (nonEmpty.length > 0 && hasEmpty) {
        return `(${col} IS NOT NULL AND ${col} <> '' AND NOT (lower(${col}) = ANY(${bind(nonEmpty)}::text[])))`;
      }
      if (nonEmpty.length > 0) {
        return `(${col} IS NULL OR NOT (lower(${col}) = ANY(${bind(nonEmpty)}::text[])))`;
      }
      return `(${col} IS NOT NULL AND ${col} <> '')`;
    }
    if (c.op === 'contains') {
      const nonEmpty = c.values.filter((v) => v !== '');
      if (nonEmpty.length === 0) return null;
      const parts = nonEmpty.map((v) => `${col} ILIKE ${bind(`%${escapeLike(v)}%`)} ESCAPE '\\'`);
      return parts.length === 1 ? parts[0]! : `(${parts.join(' OR ')})`;
    }
    if (c.op === 'not_contains') {
      const nonEmpty = c.values.filter((v) => v !== '');
      if (nonEmpty.length === 0) return null;
      const parts = nonEmpty.map((v) => `NOT (${col} ILIKE ${bind(`%${escapeLike(v)}%`)} ESCAPE '\\')`);
      return `(${col} IS NULL OR (${parts.join(' AND ')}))`;
    }
    throw invalidFilter(c.field);
  }

  if (def.kind === 'boolean') {
    const bools = c.values.map((v) => parseBool(v, c.field));
    if (c.op === 'is') return `${col} = ANY(${bind(bools)}::boolean[])`;
    if (c.op === 'is_not') return `(${col} IS NULL OR NOT (${col} = ANY(${bind(bools)}::boolean[])))`;
    throw invalidFilter(c.field);
  }

  if (def.kind === 'number') {
    const nums = c.values.map((v) => parseNum(v, c.field));
    if (c.op === 'is') return `${col} = ANY(${bind(nums)}::numeric[])`;
    if (c.op === 'is_not') return `(${col} IS NULL OR NOT (${col} = ANY(${bind(nums)}::numeric[])))`;
    if (c.op === 'gt') return `(${col} > ${bind(nums[0])}::numeric)`;
    if (c.op === 'lt') return `(${col} < ${bind(nums[0])}::numeric)`;
    if (c.op === 'between') {
      if (nums.length < 2) throw invalidFilter(c.field);
      const lo = Math.min(nums[0]!, nums[1]!);
      const hi = Math.max(nums[0]!, nums[1]!);
      return `(${col} >= ${bind(lo)}::numeric AND ${col} <= ${bind(hi)}::numeric)`;
    }
    throw invalidFilter(c.field);
  }

  if (def.kind === 'date') {
    const dates = c.values.map((v) => parseIsoDate(v, c.field));
    if (c.op === 'is') return `${col} = ANY(${bind(dates)}::date[])`;
    if (c.op === 'is_not') return `(${col} IS NULL OR NOT (${col} = ANY(${bind(dates)}::date[])))`;
    if (c.op === 'gt') return `(${col} > ${bind(dates[0])}::date)`;
    if (c.op === 'lt') return `(${col} < ${bind(dates[0])}::date)`;
    if (c.op === 'between') {
      if (dates.length < 2) throw invalidFilter(c.field);
      const [lo, hi] = dates[0]! <= dates[1]! ? [dates[0]!, dates[1]!] : [dates[1]!, dates[0]!];
      return `(${col} >= ${bind(lo)}::date AND ${col} <= ${bind(hi)}::date)`;
    }
    throw invalidFilter(c.field);
  }

  throw invalidFilter(c.field);
}

/**
 * Compile a FilterTree into a parameterised SQL WHERE clause.
 * @param tree The validated filter tree (optional/undefined yields `{ sql: null, params: [] }`).
 * @param fieldMap Whitelist map of allowed field names to SQL column expressions.
 * @param startIndex 1-based starting parameter index (e.g. if $1..$8 are already used, pass 9).
 */
export function compileFilterTree<F extends string>(
  tree: FilterTree<F> | undefined | null,
  fieldMap: SqlFieldMap<F>,
  startIndex = 1,
): CompiledFilter {
  if (!tree || tree.items.length === 0) return { sql: null, params: [] };

  const params: unknown[] = [];
  const bind = (value: unknown) => {
    params.push(value);
    return `$${startIndex + params.length - 1}`;
  };

  const clauses: string[] = [];
  for (const item of tree.items) {
    if (isFilterGroup(item)) {
      const sub: string[] = [];
      for (const c of item.conditions) {
        const s = compileCondition(c, fieldMap, bind);
        if (s) sub.push(s);
      }
      if (sub.length > 0) {
        const joiner = item.match === 'any' ? ' OR ' : ' AND ';
        clauses.push(`(${sub.join(joiner)})`);
      }
    } else {
      const s = compileCondition(item, fieldMap, bind);
      if (s) clauses.push(s);
    }
  }

  if (clauses.length === 0) return { sql: null, params: [] };
  const joiner = tree.match === 'any' ? ' OR ' : ' AND ';
  return { sql: `(${clauses.join(joiner)})`, params };
}
