import { describe, expect, it } from 'vitest';
import { compileFilterTree, invalidFilter, type SqlFieldMap } from '../src/lib/filter-sql.ts';
import { HttpError } from '../src/lib/errors.ts';

type Field = 'client' | 'billable' | 'duration' | 'date' | 'service';

const FIELDS: SqlFieldMap<Field> = {
  client: { kind: 'text', expr: 'project_name' },
  billable: { kind: 'boolean', expr: 'billable' },
  duration: { kind: 'number', expr: '(duration_seconds / 60.0)' },
  date: { kind: 'date', expr: (bind) => `(start_at AT TIME ZONE ${bind('America/Toronto')})::date` },
  service: {
    kind: 'custom',
    build(op, values, bind, field) {
      if (op === 'is_empty') return 'NOT EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id)';
      if (op === 'is_not_empty') return 'EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id)';
      if (values.length === 0) return null;
      if (op === 'is') {
        const ids = values.filter((v) => v !== '');
        const hasEmpty = values.includes('');
        if (ids.length && hasEmpty) {
          return `(EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.service_id = ANY(${bind(ids)}::text[])) OR NOT EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id))`;
        }
        if (ids.length) return `EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.service_id = ANY(${bind(ids)}::text[]))`;
        return 'NOT EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id)';
      }
      throw invalidFilter(field);
    },
  },
};

describe('compileFilterTree', () => {
  it('returns null sql for empty or missing trees', () => {
    expect(compileFilterTree(undefined, FIELDS)).toEqual({ sql: null, params: [] });
    expect(compileFilterTree({ match: 'all', items: [] }, FIELDS)).toEqual({ sql: null, params: [] });
  });

  it('compiles all text operators with parameterised values and LIKE escaping', () => {
    const isRes = compileFilterTree({ match: 'all', items: [{ field: 'client', op: 'is', values: ['Alice', 'Bob'] }] }, FIELDS);
    expect(isRes.sql).toBe('(lower(project_name) = ANY($1::text[]))');
    expect(isRes.params).toEqual([['alice', 'bob']]);

    const isMixed = compileFilterTree({ match: 'all', items: [{ field: 'client', op: 'is', values: ['Alice', ''] }] }, FIELDS);
    expect(isMixed.sql).toBe("((lower(project_name) = ANY($1::text[]) OR project_name IS NULL OR project_name = ''))");
    expect(isMixed.params).toEqual([['alice']]);

    const isNot = compileFilterTree({ match: 'all', items: [{ field: 'client', op: 'is_not', values: ['Alice'] }] }, FIELDS);
    expect(isNot.sql).toBe('((project_name IS NULL OR NOT (lower(project_name) = ANY($1::text[]))))');
    expect(isNot.params).toEqual([['alice']]);

    const contains = compileFilterTree({ match: 'all', items: [{ field: 'client', op: 'contains', values: ['100%_test\\x'] }] }, FIELDS);
    expect(contains.sql).toBe("(project_name ILIKE $1 ESCAPE '\\')");
    expect(contains.params).toEqual(['%100\\%\\_test\\\\x%']);

    const notContains = compileFilterTree({ match: 'all', items: [{ field: 'client', op: 'not_contains', values: ['foo'] }] }, FIELDS);
    expect(notContains.sql).toBe("((project_name IS NULL OR (NOT (project_name ILIKE $1 ESCAPE '\\'))))");
    expect(notContains.params).toEqual(['%foo%']);

    const empty = compileFilterTree({ match: 'all', items: [{ field: 'client', op: 'is_empty', values: [] }] }, FIELDS);
    expect(empty.sql).toBe("((project_name IS NULL OR project_name = ''))");
    expect(empty.params).toEqual([]);

    const notEmpty = compileFilterTree({ match: 'all', items: [{ field: 'client', op: 'is_not_empty', values: [] }] }, FIELDS);
    expect(notEmpty.sql).toBe("((project_name IS NOT NULL AND project_name <> ''))");
    expect(notEmpty.params).toEqual([]);
  });

  it('compiles boolean, numeric, and date operators with startIndex offset', () => {
    const res = compileFilterTree(
      {
        match: 'all',
        items: [
          { field: 'billable', op: 'is', values: ['true'] },
          { field: 'duration', op: 'between', values: ['90', '30'] },
          { field: 'date', op: 'gt', values: ['2026-06-01'] },
        ],
      },
      FIELDS,
      5,
    );
    expect(res.sql).toBe(
      "(billable = ANY($5::boolean[]) AND ((duration_seconds / 60.0) >= $6::numeric AND (duration_seconds / 60.0) <= $7::numeric) AND ((start_at AT TIME ZONE $8)::date > $9::date))",
    );
    expect(res.params).toEqual([[true], 30, 90, 'America/Toronto', '2026-06-01']);
  });

  it('compiles groups and match=any', () => {
    const res = compileFilterTree(
      {
        match: 'any',
        items: [
          { field: 'client', op: 'is', values: ['Alpha'] },
          {
            match: 'all',
            conditions: [
              { field: 'billable', op: 'is', values: ['false'] },
              { field: 'duration', op: 'lt', values: ['45'] },
            ],
          },
        ],
      },
      FIELDS,
    );
    expect(res.sql).toBe(
      '(lower(project_name) = ANY($1::text[]) OR (billable = ANY($2::boolean[]) AND ((duration_seconds / 60.0) < $3::numeric)))',
    );
    expect(res.params).toEqual([['alpha'], [false], 45]);
  });

  it('keeps SQL injection attempts strictly inside bound parameters', () => {
    const payload = "'; DROP TABLE users; --";
    const res = compileFilterTree({ match: 'all', items: [{ field: 'client', op: 'contains', values: [payload] }] }, FIELDS);
    expect(res.sql).toBe("(project_name ILIKE $1 ESCAPE '\\')");
    expect(res.sql).not.toContain('DROP');
    expect(res.params).toEqual([`%${payload}%`]);
  });

  it('rejects unknown fields, invalid ops, and malformed values with 400 without echoing values', () => {
    expect(() =>
      compileFilterTree({ match: 'all', items: [{ field: 'evil' as Field, op: 'is', values: ['x'] }] }, FIELDS),
    ).toThrow(HttpError);

    try {
      compileFilterTree({ match: 'all', items: [{ field: 'duration', op: 'gt', values: ['SecretClientName'] }] }, FIELDS);
      expect.unreachable('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).statusCode).toBe(400);
      expect((err as HttpError).message).not.toContain('SecretClientName');
    }

    expect(() =>
      compileFilterTree({ match: 'all', items: [{ field: 'date', op: 'is', values: ['2026-02-30'] }] }, FIELDS),
    ).toThrow(HttpError);

    expect(() =>
      compileFilterTree({ match: 'all', items: [{ field: 'client', op: 'gt', values: ['a'] }] }, FIELDS),
    ).toThrow(HttpError);
  });

  it('supports custom SQL builders with parameter binding, startIndex, groups, and safe error handling', () => {
    const existsRes = compileFilterTree(
      {
        match: 'all',
        items: [
          { field: 'service', op: 'is', values: ['svc-1', ''] },
          {
            match: 'any',
            conditions: [
              { field: 'service', op: 'is_empty', values: [] },
              { field: 'client', op: 'is', values: ['Alice'] },
            ],
          },
        ],
      },
      FIELDS,
      3,
    );
    expect(existsRes.sql).toBe(
      '((EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.service_id = ANY($3::text[])) OR NOT EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id)) AND (NOT EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id) OR lower(project_name) = ANY($4::text[])))',
    );
    expect(existsRes.params).toEqual([['svc-1'], ['alice']]);

    // Empty values on a custom builder that returns null yields null sql
    expect(compileFilterTree({ match: 'all', items: [{ field: 'service', op: 'is', values: [] }] }, FIELDS)).toEqual({
      sql: null,
      params: [],
    });

    // SQL injection payload in custom builder stays bound
    const inj = "'; DROP TABLE client_services; --";
    const injRes = compileFilterTree({ match: 'all', items: [{ field: 'service', op: 'is', values: [inj] }] }, FIELDS);
    expect(injRes.sql).not.toContain('DROP');
    expect(injRes.params).toEqual([[inj]]);

    // Unsupported op throws 400 without echoing input values
    try {
      compileFilterTree({ match: 'all', items: [{ field: 'service', op: 'gt', values: ['PrivateValue'] }] }, FIELDS);
      expect.unreachable('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).statusCode).toBe(400);
      expect((err as HttpError).message).not.toContain('PrivateValue');
    }
  });
});
