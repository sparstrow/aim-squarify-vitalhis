import type { FastifyInstance } from 'fastify';
import {
  CHANGE_RECORDS,
  CHANGE_TYPES,
  can,
  changeFieldLabel,
  changeQuerySchema,
  filterFieldNames,
  type ChangeFilterField,
  type ChangeQueryResponse,
  type ChangeRecord,
  type ChangeType,
  type Permission,
  type RecordChange,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { withoutBillingWords } from '../lib/billing-words.ts';
import { forbidden } from '../lib/errors.ts';
import { compileFilterTree, invalidFilter, type SqlFieldMap } from '../lib/filter-sql.ts';

interface Row {
  id: string;
  changed_at: Date;
  actor_email: string | null;
  source: string | null;
  table_name: string;
  record_key: string;
  keys: string[];
  change_type: ChangeType;
  field: string;
  old_value: string | null;
  new_value: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Events tab shows a record as "clients:<id>"; pasting that works too. */
export function searchedKey(value: string): string {
  const v = value.trim();
  const colon = v.indexOf(':');
  return colon > 0 && Object.hasOwn(CHANGE_RECORDS, v.slice(0, colon)) ? v.slice(colon + 1) : v;
}

function changeFieldMap(timeZone: string): SqlFieldMap<ChangeFilterField> {
  return {
    // Matches the record itself or anything that belongs to it (a client's contacts and sessions).
    key: {
      kind: 'custom',
      build: (op, values, bind, field) => {
        if (op !== 'is' && op !== 'contains') throw invalidFilter(field);
        const wanted = values.map(searchedKey).filter(Boolean);
        if (!wanted.length) return null;
        // A whole id uses the index; part of one has to look through every row.
        if (wanted.every((v) => UUID.test(v))) {
          const ids = bind(wanted.map((v) => v.toLowerCase()));
          return `(keys && ${ids}::text[] OR record_key = ANY(${ids}::text[]))`;
        }
        const patterns = bind(wanted.map((v) => `%${v.replace(/[\\%_]/g, (c) => `\\${c}`)}%`));
        return `(record_key ILIKE ANY(${patterns}::text[]) OR EXISTS (SELECT 1 FROM unnest(keys) AS k WHERE k ILIKE ANY(${patterns}::text[])))`;
      },
    },
    when: { kind: 'date', expr: (bind) => `(changed_at AT TIME ZONE ${bind(timeZone)})::date` },
    user: { kind: 'text', expr: 'coalesce(actor_email, source)' },
    record: { kind: 'text', expr: 'table_name' },
    field: { kind: 'text', expr: "replace(field, '_', ' ')" },
    type: { kind: 'text', expr: 'change_type' },
  };
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONEY_FIELD = /_cents$|^price_group_id$|^rate_match$|^invoiced$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Which table an id column points at, to show a name instead of the id. */
const NAMED: Record<string, { table: 'clients' | 'staff' | 'services' | 'locations' | 'users'; needs: Permission }> = {
  client_id: { table: 'clients', needs: 'clients.read' },
  staff_id: { table: 'staff', needs: 'staff.read' },
  replacement_id: { table: 'staff', needs: 'staff.read' },
  covered_staff_id: { table: 'staff', needs: 'staff.read' },
  lead_staff_id: { table: 'staff', needs: 'staff.read' },
  service_id: { table: 'services', needs: 'services.read' },
  location_id: { table: 'locations', needs: 'locations.read' },
  user_id: { table: 'users', needs: 'users.manage' },
  decided_by: { table: 'users', needs: 'users.manage' },
};

export async function recordChangeRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const look = [
    requirePermission(db, 'audit.read'),
    requirePermission(db, 'settings.access'),
  ];
  const localTime = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  /** Names for the ids on this page, only of the kinds this person may see. */
  async function namesFor(ids: string[], allowed: (p: Permission) => boolean): Promise<Map<string, { table: string; name: string }>> {
    const names = new Map<string, { table: string; name: string }>();
    const wanted = [...new Set(ids.filter((id) => UUID.test(id)))];
    if (!wanted.length) return names;
    const sources = [
      { table: 'clients', column: 'name', needs: 'clients.read' },
      { table: 'staff', column: 'name', needs: 'staff.read' },
      { table: 'services', column: 'name', needs: 'services.read' },
      { table: 'locations', column: 'name', needs: 'locations.read' },
      { table: 'users', column: 'email', needs: 'users.manage' },
    ] as const;
    for (const s of sources) {
      if (!allowed(s.needs)) continue;
      const { rows } = await db.query<{ id: string; name: string }>(`SELECT id::text AS id, ${s.column} AS name FROM ${s.table} WHERE id = ANY($1::uuid[])`, [wanted]);
      for (const r of rows) names.set(r.id, { table: s.table, name: r.name });
    }
    return names;
  }

  /** A stored value as words: clinic time, dollars, yes or no, names instead of ids. */
  function shown(field: string, value: string | null, names: Map<string, { name: string }>, billable: boolean): string | null {
    if (value === null || value === '(not kept)') return value;
    if (NAMED[field]) return names.get(value)?.name ?? value;
    if (value === 'true') return 'Yes';
    if (value === 'false') return 'No';
    if (field === 'weekday') return WEEKDAYS[Number(value) - 1] ?? value;
    if (field.endsWith('_cents') && /^-?\d+$/.test(value)) return `$${(Number(value) / 100).toFixed(2)}`;
    if (DATE_TIME.test(value)) {
      const at = new Date(value);
      if (!Number.isNaN(at.getTime())) return localTime.format(at).replace(',', '');
    }
    // Older changes, from when the app kept Clockify's tags.
    if (field === 'tags') {
      const tags = JSON.parse(value) as string[];
      return (billable ? tags : tags.map(withoutBillingWords).filter((t) => t !== null)).join(', ');
    }
    if (field === 'session_status' && !billable) return withoutBillingWords(value) ?? 'Hidden';
    return value;
  }

  app.post('/api/record-changes/query', { preHandler: look }, async (req) => {
    // Values include names and contact details, which the assistant's view of the log never had.
    if (req.auth!.apiKeyId) {
      await writeAudit(db, { ...auditContext(req), action: 'access.denied', outcome: 'denied', metadata: { reason: 'not_for_keys', route: req.routeOptions.url } });
      throw forbidden();
    }
    const q = changeQuerySchema.parse(req.body);
    const allowed = (p: Permission) => can(req.auth!.user.permissions, p);
    const billable = allowed('billing.status');

    const upTo = q.upTo ?? (await db.query<{ id: string | null }>('SELECT max(id) AS id FROM record_changes')).rows[0]!.id;
    const search = compileFilterTree(q.filter, changeFieldMap(config.timeZone), 1);
    const n = search.params.length;
    const { rows } = await db.query<Row>(
      `SELECT id, changed_at, actor_email, source, table_name, record_key, keys, change_type, field, old_value, new_value
         FROM record_changes
        WHERE ${search.sql ? `${search.sql} AND ` : ''}id <= $${n + 1}::bigint
        ORDER BY id DESC
        LIMIT $${n + 2} OFFSET $${n + 3}`,
      [...search.params, upTo, q.limit + 1, (q.page - 1) * q.limit],
    );
    const page = rows.slice(0, q.limit);

    const names = await namesFor(
      page.flatMap((r) => [...r.keys, ...(NAMED[r.field] ? [r.old_value, r.new_value].filter((v): v is string => v !== null) : [])]),
      allowed,
    );

    const changes: RecordChange[] = page.map((r) => {
      const record = CHANGE_RECORDS[r.table_name as ChangeRecord] as { label: string; needs: Permission } | undefined;
      // A record kind this person can't open, or a money field, still shows that it changed.
      const needs = NAMED[r.field]?.needs;
      const visible =
        !!record &&
        allowed(record.needs) &&
        (!needs || allowed(needs)) &&
        (!MONEY_FIELD.test(r.field) || allowed('billing.read')) &&
        ((r.field !== 'billable' && r.field !== 'billing') || billable);
      const value = (v: string | null) => (v === null ? null : visible ? shown(r.field, v, names, billable) : '(no access)');
      const about = r.keys.flatMap((k) => {
        const found = names.get(k);
        return found && (found.table === 'clients' || found.table === 'staff') ? [found.name] : [];
      });
      return {
        id: String(r.id),
        changedAt: r.changed_at.toISOString(),
        actorEmail: r.actor_email,
        source: r.source,
        table: r.table_name,
        recordLabel: record?.label ?? r.table_name,
        recordKey: r.record_key,
        about: about.length ? [...new Set(about)].sort().join(' · ') : null,
        field: r.field,
        fieldLabel: changeFieldLabel(r.field),
        type: CHANGE_TYPES.includes(r.change_type) ? r.change_type : 'update',
        oldValue: value(r.old_value),
        newValue: value(r.new_value),
      };
    });

    // Reading values is reading the records. Column names only: searched values may name people.
    await writeAudit(db, {
      ...auditContext(req),
      action: 'audit.viewed',
      outcome: 'success',
      entityType: 'record_changes',
      metadata: { count: changes.length, page: q.page, filterFields: filterFieldNames(q.filter) },
    });

    const body: ChangeQueryResponse = { changes, upTo: upTo === null ? null : String(upTo), hasMore: rows.length > q.limit };
    return body;
  });
}
