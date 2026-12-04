import type { FastifyInstance } from 'fastify';
import {
  appointmentsQuerySchema,
  type AppointmentFilterOptions,
  type FilterOption,
  type AppointmentsResponse,
  type SyncStatus,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { clockifyConfigured, type Jobs } from '../jobs/index.ts';
import { STALE_RUN_MINUTES } from '../clockify/sync.ts';

interface Row {
  id: string;
  workspace_id: string;
  start_at: Date;
  end_at: Date | null;
  duration_seconds: number | null;
  project_name: string | null;
  task_name: string | null;
  user_name: string | null;
  billable: boolean;
  amount_cents: string | null;
  currency: string | null;
  location: string | null;
  room: string | null;
  tags: string[] | null;
}

/** For the audit: which kind of filter, never the value. */
const filterKind = (v: string | null | undefined) => (v === undefined ? 'all' : v === null ? 'not_set' : 'one');

const likePattern = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function appointmentRoutes(
  app: FastifyInstance,
  { config, db, jobs }: { config: Config; db: Db; jobs: Pick<Jobs, 'requestClockifySync'> | null },
) {
  app.post('/api/appointments/query', { preHandler: requirePermission(db, 'appointments.read') }, async (req) => {
    const q = appointmentsQuerySchema.parse(req.body);
    const search = q.search ? likePattern(q.search) : null;
    // location / room: undefined = all, null = not set, a name = that one.
    const filters = [q.from, q.to, q.location ?? null, search, config.clockify.workspaceIds, q.location === null, q.room ?? null, q.room === null];
    // Only workspaces that are still configured: dropping one from the config hides its data.
    const where = `deleted_in_source_at IS NULL
        AND workspace_id = ANY($5::text[])
        AND start_at >= $1 AND start_at < $2
        AND ($3::text IS NULL OR lower(location) = lower($3))
        AND (NOT $6::boolean OR location IS NULL)
        AND ($7::text IS NULL OR lower(room) = lower($7))
        AND (NOT $8::boolean OR room IS NULL)
        AND ($4::text IS NULL OR project_name ILIKE $4 OR task_name ILIKE $4 OR user_name ILIKE $4)`;

    const { rows } = await db.query<Row>(
      `SELECT id, workspace_id, start_at, end_at, duration_seconds, project_name, task_name, user_name,
              billable, amount_cents, currency, location, room, tags
         FROM clockify_time_entries
        WHERE ${where}
        ORDER BY start_at DESC, id DESC
        LIMIT $9 OFFSET $10`,
      [...filters, q.pageSize, (q.page - 1) * q.pageSize],
    );

    const { rows: totals } = await db.query<{ count: number; total_seconds: string; billable_cents: string; currency: string | null }>(
      `SELECT count(*)::int AS count,
              coalesce(sum(duration_seconds), 0)::bigint AS total_seconds,
              coalesce(sum(amount_cents) FILTER (WHERE billable), 0)::bigint AS billable_cents,
              CASE WHEN count(DISTINCT currency) = 1 THEN min(currency) END AS currency
         FROM clockify_time_entries WHERE ${where}`,
      filters,
    );
    const t = totals[0]!;

    // PHI was read: record who, when, how much. Never the search text (it may be a name).
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointments.viewed',
      outcome: 'success',
      entityType: 'clockify_time_entries',
      metadata: { count: rows.length, page: q.page, from: q.from, to: q.to, location: filterKind(q.location), room: filterKind(q.room), hasSearch: !!q.search },
    });

    const body: AppointmentsResponse = {
      appointments: rows.map((r) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        startAt: r.start_at.toISOString(),
        endAt: r.end_at?.toISOString() ?? null,
        durationSeconds: r.duration_seconds,
        clientName: r.project_name,
        serviceName: r.task_name,
        staffName: r.user_name,
        billable: r.billable,
        amountCents: r.amount_cents === null ? null : Number(r.amount_cents),
        currency: r.currency,
        location: r.location,
        room: r.room,
        tags: r.tags ?? [],
      })),
      page: q.page,
      pageSize: q.pageSize,
      summary: { count: t.count, totalSeconds: Number(t.total_seconds), billableAmountCents: Number(t.billable_cents), currency: t.currency },
    };
    return body;
  });

  // Location and room names with counts only (no client data), for the filters. Spellings that
  // differ only in case are one value; the most used spelling is shown.
  app.get('/api/appointments/filter-options', { preHandler: requirePermission(db, 'appointments.read') }, async () => {
    const options = async (column: 'location' | 'room', fieldId: string | null): Promise<FilterOption> => {
      if (!fieldId) return { enabled: false, values: [], notSetCount: 0 };
      const { rows } = await db.query<{ name: string | null; count: number }>(
        `SELECT mode() WITHIN GROUP (ORDER BY ${column}) AS name, count(*)::int AS count
           FROM clockify_time_entries
          WHERE deleted_in_source_at IS NULL AND workspace_id = ANY($1::text[])
          GROUP BY lower(${column})
          ORDER BY count(*) DESC, 1`,
        [config.clockify.workspaceIds],
      );
      return {
        enabled: true,
        values: rows.filter((r) => r.name !== null).map((r) => ({ name: r.name!, count: r.count })),
        notSetCount: rows.find((r) => r.name === null)?.count ?? 0,
      };
    };
    const body: AppointmentFilterOptions = {
      location: await options('location', config.clockify.locationFieldId),
      room: await options('room', config.clockify.roomFieldId),
    };
    return body;
  });

  app.get('/api/clockify/sync-status', { preHandler: requirePermission(db, 'appointments.read') }, async () => {
    const ids = config.clockify.workspaceIds;
    const { rows } = await db.query<{
      id: string;
      name: string | null;
      status: 'running' | 'succeeded' | 'failed' | null;
      stale: boolean;
      started_at: Date | null;
      finished_at: Date | null;
      fetched_count: number;
      inserted_count: number;
      updated_count: number;
      removed_count: number;
      error: string | null;
      last_success_at: Date | null;
    }>(
      `SELECT ids.id, w.name, r.status, r.started_at, r.finished_at, r.fetched_count, r.inserted_count,
              r.updated_count, r.removed_count, r.error,
              (r.status = 'running' AND r.started_at < now() - make_interval(mins => $2)) AS stale,
              (SELECT max(finished_at) FROM clockify_sync_runs WHERE workspace_id = ids.id AND status = 'succeeded') AS last_success_at
         FROM unnest($1::text[]) WITH ORDINALITY AS ids(id, ord)
         LEFT JOIN clockify_workspaces w ON w.id = ids.id
         LEFT JOIN LATERAL (
           SELECT * FROM clockify_sync_runs WHERE workspace_id = ids.id ORDER BY id DESC LIMIT 1
         ) r ON true
        ORDER BY ids.ord`,
      [ids, STALE_RUN_MINUTES],
    );
    const body: SyncStatus = {
      configured: clockifyConfigured(config) && !!jobs,
      workspaces: rows.map((r) => ({
        id: r.id,
        name: r.name ?? 'Clockify workspace',
        lastSuccessAt: r.last_success_at?.toISOString() ?? null,
        lastRun: r.status
          ? {
              status: r.stale ? 'failed' : r.status,
              startedAt: r.started_at!.toISOString(),
              finishedAt: r.finished_at?.toISOString() ?? null,
              fetched: r.fetched_count,
              inserted: r.inserted_count,
              updated: r.updated_count,
              removed: r.removed_count,
              error: r.stale ? 'The sync was interrupted. It will run again on schedule.' : r.error,
            }
          : null,
      })),
    };
    return body;
  });

  app.post('/api/clockify/sync', { preHandler: requirePermission(db, 'clockify.sync') }, async (req, reply) => {
    if (!jobs || !clockifyConfigured(config)) {
      throw new HttpError(409, 'not_configured', 'Clockify isn’t connected yet. Set CLOCKIFY_API_KEY and CLOCKIFY_WORKSPACE_IDS on the server.');
    }
    await jobs.requestClockifySync(req.auth!.user.id);
    await writeAudit(db, { ...auditContext(req), action: 'clockify.sync.requested', outcome: 'success', entityType: 'clockify_workspace' });
    return reply.code(202).send({ queued: true });
  });
}
