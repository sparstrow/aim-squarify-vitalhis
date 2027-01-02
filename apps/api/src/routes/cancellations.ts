import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CANCELLATION_MONTHS,
  cancellationHistoryQuerySchema,
  cancellationKind,
  cancellationsQuerySchema,
  freeRemaining,
  therapyKind,
  type CancellationCounts,
  type CancellationHistory,
  type CancellationKind,
  type Cancellations,
  type CancelledSession,
  type NameRules,
  type StatusBilling,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { seesBillable } from '../auth/scope.ts';
import { loadNameRules, loadStatusBilling, nameLiteral, normNameSql, startsWithAnySql } from '../lib/clinic-settings.ts';
import { clinicMidnight, clinicToday } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { loadTimeOffInfo } from '../lib/time-off-sessions.ts';

interface Row {
  id: string;
  start_at: Date;
  end_at: Date | null;
  client_id: string;
  client_name: string;
  task_name: string | null;
  clockify_user_id: string | null;
  user_name: string | null;
  session_status: string | null;
  free_cancellation: boolean;
  billable: boolean;
}
type Found = Row & { kind: CancellationKind; day: string; month: string };

const addMonths = (month: string, n: number) => {
  const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}`;
};
/** The twelve months to show: up to now, or up to the picked one when it's further back or still to come. */
const windowFor = (month: string, thisMonth: string) => {
  const last = month > thisMonth || month < addMonths(thisMonth, 1 - CANCELLATION_MONTHS) ? month : thisMonth;
  return Array.from({ length: CANCELLATION_MONTHS }, (_, i) => addMonths(last, i + 1 - CANCELLATION_MONTHS));
};

/** Could be a cancellation: anything but a normal status. `cancellationKind` decides. */
const maybeSql = (rules: NameRules) => `((e.session_status IS NOT NULL AND ${normNameSql('e.session_status')} <> ${nameLiteral(rules.completedStatus) ?? "''"}) OR ${startsWithAnySql('e.task_name', rules.cancellationServices)})`;

/**
 * Cancellations: sessions cancelled or missed, by kind, and who still has a free emergency cancellation.
 * Worked out from the sessions each time. Reads only.
 */
export async function cancellationsRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;
  const tz = config.timeZone;
  const access = requirePermission(db, 'appointments.read');

  const bounds = (months: readonly string[]) => [clinicMidnight(tz, `${months[0]}-01`), clinicMidnight(tz, `${addMonths(months.at(-1)!, 1)}-01`)];

  async function load(months: readonly string[], rules: NameRules, policy: StatusBilling, clientId: string | null = null): Promise<Found[]> {
    const { rows } = await db.query<Row>(
      `SELECT e.id, e.start_at, e.end_at, c.id AS client_id, c.name AS client_name, e.task_name, e.clockify_user_id, coalesce(st.name, e.user_name) AS user_name, e.session_status, e.free_cancellation, e.billable
         FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
         LEFT JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
        WHERE e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND e.start_at >= $2 AND e.start_at < $3
          AND ($4::uuid IS NULL OR c.id = $4) AND ${maybeSql(rules)}
        ORDER BY e.start_at DESC, e.id`,
      [ws, ...bounds(months), clientId],
    );
    return rows.flatMap((r) => {
      const kind = cancellationKind({ status: r.session_status, serviceName: r.task_name, free: r.free_cancellation }, rules, policy);
      const day = clinicToday(tz, r.start_at);
      return kind ? [{ ...r, kind, day, month: day.slice(0, 7) }] : [];
    });
  }

  /** As the page shows them, with what was decided for the therapist's ones. */
  async function shown(req: FastifyRequest, rows: readonly Found[], rules: NameRules): Promise<CancelledSession[]> {
    const info = await loadTimeOffInfo(db, rows.filter((r) => r.kind === 'therapist').map((r) => r.id), rules);
    const billing = seesBillable(req);
    return rows.map((r) => {
      const timeOff = info.get(r.id)?.timeOff;
      return {
        id: r.id,
        startAt: r.start_at.toISOString(),
        endAt: r.end_at?.toISOString() ?? null,
        clientId: r.client_id,
        clientName: r.client_name,
        serviceName: r.task_name,
        staffName: r.user_name,
        kind: r.kind,
        ...(billing ? { billed: r.billable } : {}),
        ...(timeOff ? { timeOff } : {}),
      };
    });
  }

  app.get('/api/cancellations', { preHandler: access }, async (req): Promise<Cancellations> => {
    const q = cancellationsQuerySchema.parse(req.query);
    const thisMonth = clinicToday(tz).slice(0, 7);
    const month = q.month ?? thisMonth;
    const months = windowFor(month, thisMonth);
    const [rules, policy] = await Promise.all([loadNameRules(db), loadStatusBilling(db)]);
    const inTherapy = (service: string | null) => !q.therapy || therapyKind(rules, service) === q.therapy;
    const [every, { rows: booked }, { rows: ahead }] = await Promise.all([
      load(months, rules, policy),
      // Who had sessions, per month: only they can use a free one.
      db.query<{ id: string; name: string; month: string; services: (string | null)[] }>(
        `SELECT c.id, c.name, to_char(e.start_at AT TIME ZONE $4, 'YYYY-MM') AS month, array_agg(DISTINCT e.task_name ORDER BY e.task_name) AS services
           FROM clockify_time_entries e
           JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
          WHERE e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND e.start_at >= $2 AND e.start_at < $3
          GROUP BY c.id, c.name, 3`,
        [ws, ...bounds(months), tz],
      ),
      db.query<{ last: string | null }>(
        `SELECT to_char(max(e.start_at) AT TIME ZONE $2, 'YYYY-MM') AS last FROM clockify_time_entries e WHERE e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND ${maybeSql(rules)}`,
        [ws, tz],
      ),
    ]);
    const billing = seesBillable(req);
    const isBilled = (r: Found) => r.billable && (r.kind === 'late' || r.kind === 'no_show');
    const found = every.filter((r) => inTherapy(r.task_name));

    const people = (key: (r: Found) => string | null, name: (r: Found) => string) => {
      const out = new Map<string, { id: string; name: string; counts: CancellationCounts }>();
      for (const r of found) {
        const id = key(r);
        if (!id) continue;
        const p = out.get(id) ?? { id, name: name(r), counts: {} };
        p.counts[r.kind] = (p.counts[r.kind] ?? 0) + 1;
        out.set(id, p);
      }
      return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
    };

    // A free one is the client's, whatever the service, so these count every therapy.
    const byClient = new Map<string, Found[]>();
    for (const r of every) byClient.set(r.client_id, [...(byClient.get(r.client_id) ?? []), r]);
    const active = new Map<string, Set<string>>();
    for (const b of booked) active.set(b.id, (active.get(b.id) ?? new Set()).add(b.month));
    const clients = booked
      .filter((b) => b.month === month && b.services.some(inTherapy))
      .map((b) => {
        const mine = byClient.get(b.id) ?? [];
        const usedIn = (m: string) => {
          const free = mine.filter((r) => r.month === m && r.kind === 'free');
          return { free, left: freeRemaining(free.map((r) => r.day), policy), used: policy.freeCovers === 'session' ? free.length : new Set(free.map((r) => r.day)).size };
        };
        const billedIn = (m: string) => (billing ? { billed: mine.filter((r) => r.month === m && isBilled(r)).length } : {});
        const now = usedIn(month);
        return {
          id: b.id,
          name: b.name,
          serviceNames: b.services.filter((s): s is string => !!s),
          used: now.used,
          left: now.left,
          usedAt: now.free.map((r) => r.start_at.toISOString()).reverse(),
          ...billedIn(month),
          history: months.map((m) => (active.get(b.id)!.has(m) ? { used: usedIn(m).used, ...billedIn(m) } : null)),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const sessions = await shown(req, found.filter((r) => r.month === month), rules);
    const last = ahead[0]?.last;
    await writeAudit(db, { ...auditContext(req), action: 'cancellations.viewed', outcome: 'success', metadata: { month, sessions: sessions.length, clients: clients.length } });
    return {
      month,
      thisMonth,
      lastMonth: last && last > thisMonth ? last : thisMonth,
      months: months.map((m) => {
        const counts: CancellationCounts = {};
        const rows = found.filter((r) => r.month === m);
        for (const r of rows) counts[r.kind] = (counts[r.kind] ?? 0) + 1;
        return { month: m, counts, ...(billing ? { billed: rows.filter(isBilled).length } : {}) };
      }),
      rules: { freePerMonth: policy.freePerMonth, noticeHours: policy.noticeHours },
      sessions,
      clients,
      byClient: people((r) => r.client_id, (r) => r.client_name),
      byTherapist: people((r) => r.clockify_user_id, (r) => r.user_name ?? ''),
    };
  });

  /** One client's cancellations over the same twelve months. */
  app.get('/api/cancellations/clients/:id', { preHandler: access }, async (req): Promise<CancellationHistory> => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const q = cancellationHistoryQuerySchema.parse(req.query);
    const { rows } = await db.query<{ name: string }>(`SELECT name FROM clients WHERE id = $1 AND workspace_id = ANY($2::text[]) AND deleted_at IS NULL`, [id, ws]);
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This client doesn’t exist any more.');
    const thisMonth = clinicToday(tz).slice(0, 7);
    const months = windowFor(q.month ?? thisMonth, thisMonth);
    const [rules, policy] = await Promise.all([loadNameRules(db), loadStatusBilling(db)]);
    const sessions = await shown(req, await load(months, rules, policy, id), rules);
    await writeAudit(db, { ...auditContext(req), action: 'cancellations.viewed', outcome: 'success', entityType: 'client', entityId: id, metadata: { sessions: sessions.length } });
    return { clientName: rows[0].name, from: months[0]!, to: months.at(-1)!, sessions };
  });
}
