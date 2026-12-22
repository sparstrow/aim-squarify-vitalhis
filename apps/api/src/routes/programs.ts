import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  APPOINTMENT_READ_PERMISSIONS,
  can,
  closedAt,
  programBookSchema,
  programInputSchema,
  programPatchSchema,
  programPlanSchema,
  type ProgramBilling,
  type ProgramBookedState,
  type ProgramBookResult,
  type ProgramClientServices,
  type ProgramDayClient,
  type ProgramDayStaff,
  type ProgramDetail,
  type ProgramDetailClient,
  type ProgramListResponse,
  type ProgramOptions,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { ownSessionsUserId, seesBillable } from '../auth/scope.ts';
import { ClockifyError, type ClockifyClient, type EntryUpdate } from '../clockify/client.ts';
import type { Jobs } from '../jobs/index.ts';
import { bookSession } from '../lib/book-session.ts';
import { localSpan } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { clientExcluded, excludedSql, isExcluded } from '../lib/exclusions.ts';
import { genderBlocked, genderBlockedSql, isGenderBlocked } from '../lib/gender-rule.ts';
import { loadClosedDays } from '../lib/holidays.ts';
import { checkProgram } from '../lib/program-checks.ts';
import { fetchStatusOptions } from '../lib/session-status.ts';

/**
 * Programs & events (step 1): camps and multi-day group programs. Each day has therapists (one
 * Clockify entry per therapist per day on a shared project) and clients, marked per program as
 * prepaid, regular session, or null (not chosen yet). Booking to Clockify is step 2.
 *
 * PHI: every read and write is audited with ids and counts only (never names or labels). Callers
 * without `billing.status` never receive or set client billing fields; therapists with only
 * `appointments.read_own` see only the programs and days they are assigned to, with no billing or
 * Clockify booking internals.
 */

const idParams = z.object({ id: z.string().uuid() });
const clientIdParams = z.object({ clientId: z.string().uuid() });

const notFound = () => new HttpError(404, 'not_found', 'This program no longer exists. Reload the page.');
const badChoice = (msg = 'Pick one of the active choices from the list.') => new HttpError(400, 'bad_choice', msg);
const billingOnly = () => new HttpError(403, 'billing_only', 'Your access doesn’t include whether sessions are billable.');
const bookedError = (msg: string) => new HttpError(409, 'booked', msg);
const bookingRunning = () => new HttpError(409, 'booking_running', 'This program is being booked already. Wait a moment, then reload.');

const BOOKED_DAY_MSG = 'This day is already booked. Delete its session first.';
const BOOKED_PROGRAM_MSG = 'This program is already booked. Delete its session first.';
const LIVE_BOOKING_CLAIM_SQL = `(booking_at IS NOT NULL AND booking_at >= now() - interval '10 minutes')`;
const BOOK_CONCURRENCY = 4;
const RESYNC_DELAY_SECONDS = 20;

interface ProgramHeaderRow {
  id: string;
  name: string;
  version: string;
  client_id: string | null;
  project_name: string | null;
  service_id: string | null;
  service_name: string | null;
  clockify_tag_id: string | null;
  clockify_tag_name: string | null;
  location: string | null;
  room: string | null;
}

interface DayRow {
  id: string;
  on_date: string;
  start_time: string;
  minutes: number;
  label: string | null;
}

interface DayStaffRow {
  id: string;
  day_id: string;
  staff_id: string;
  staff_name: string;
  clockify_entry_id: string | null;
  book_error: string | null;
  booked: boolean;
  entry_id: string | null;
  entry_raw: Record<string, unknown> | null;
}

function entryHasTag(raw: Record<string, unknown>, tagId: string): boolean {
  if (Array.isArray(raw.tags)) {
    for (const t of raw.tags) {
      if (t && typeof t === 'object') {
        const id = (t as Record<string, unknown>)._id ?? (t as Record<string, unknown>).id;
        if (String(id ?? '') === tagId) return true;
      }
    }
  }
  if (Array.isArray(raw.tagIds) && raw.tagIds.includes(tagId)) return true;
  return false;
}

interface DayClientRow {
  id: string;
  day_id: string;
  program_client_id: string;
  client_id: string;
  client_name: string;
  billing: ProgramBilling | null;
  staff_id: string | null;
  service_id: string | null;
  service_name: string | null;
  clockify_entry_id: string | null;
  book_error: string | null;
  booked: boolean;
  entry_id: string | null;
  entry_billable: boolean | null;
}

interface ProgramClientRow {
  id: string;
  client_id: string;
  name: string;
  billing: ProgramBilling | null;
}

interface SummaryRow {
  id: string;
  name: string;
  first_date: string | null;
  last_date: string | null;
  day_count: number;
  staff_count: number;
  client_count: number;
  staff_slots: number;
  staff_booked: number;
  client_session_slots: number;
  client_session_booked: number;
}

/** SQL condition: the program day `d` has a staff member linked to user `$param` assigned to it. */
const ownDaySql = (param: number) => `(
  EXISTS (
    SELECT 1 FROM program_day_staff pds
      JOIN staff st ON st.id = pds.staff_id AND st.deleted_at IS NULL
     WHERE pds.day_id = d.id AND pds.deleted_at IS NULL AND st.user_id = $${param}::uuid
  ) OR EXISTS (
    SELECT 1 FROM program_day_clients pdc
      JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
      JOIN staff st ON st.id = pdc.staff_id AND st.deleted_at IS NULL
     WHERE pdc.day_id = d.id AND pdc.deleted_at IS NULL AND pc.billing = 'session' AND st.user_id = $${param}::uuid
  )
)`;

/**
 * Shared SQL predicate for whether a program row is booked in Clockify: `clockify_entry_id` is set
 * and our mirror does NOT have a matching row marked `deleted_in_source_at`. A row whose mirror
 * hasn't synced (or failed to mirror) still counts as booked so a retry never bills twice.
 */
export const isBookedSql = (entryIdCol: string, wsCol: string) =>
  `(${entryIdCol} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clockify_time_entries _te WHERE _te.workspace_id = ${wsCol} AND _te.clockify_id = ${entryIdCol} AND _te.deleted_in_source_at IS NOT NULL))`;

const syncedSinceErrorSql = (wsCol: string, errorAtCol: string) =>
  `EXISTS (SELECT 1 FROM clockify_sync_runs _sr WHERE _sr.workspace_id = ${wsCol} AND _sr.status = 'succeeded' AND _sr.started_at > ${errorAtCol})`;

/** Load a program detail tailored to the caller's permissions and scope. Throws 404 if missing or outside scope. */
async function loadDetail(q: DbClient, config: Config, req: FastifyRequest, programId: string): Promise<ProgramDetail> {
  const ownUserId = ownSessionsUserId(req);
  const isOwnOnly = ownUserId !== null;
  const canSeeBilling = !isOwnOnly && seesBillable(req);
  const canEdit = can(req.auth!.user.permissions, 'schedule.plan');

  const { rows: progRows } = await q.query<ProgramHeaderRow>(
    `SELECT p.id, p.name,
            to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version,
            p.client_id, c.name AS project_name,
            p.service_id, sv.name AS service_name,
            p.clockify_tag_id, p.clockify_tag_name,
            p.location, p.room
       FROM programs p
       LEFT JOIN clients c ON c.id = p.client_id
       LEFT JOIN services sv ON sv.id = p.service_id
      WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [programId],
  );
  const prog = progRows[0];
  if (!prog) throw notFound();

  const { rows: dayRows } = await q.query<DayRow>(
    `SELECT d.id, to_char(d.on_date, 'YYYY-MM-DD') AS on_date, left(d.start_time::text, 5) AS start_time, d.minutes, d.label
       FROM program_days d
      WHERE d.program_id = $1 AND d.deleted_at IS NULL
        AND ($2::uuid IS NULL OR ${ownDaySql(2)})
      ORDER BY d.on_date, d.start_time, d.id`,
    [programId, ownUserId],
  );
  if (isOwnOnly && dayRows.length === 0) throw notFound();

  const dayIds = dayRows.map((d) => d.id);
  const staffByDay = new Map<string, ProgramDayStaff[]>();
  const clientsByDay = new Map<string, ProgramDayClient[]>();
  const checks =
    canEdit && !isOwnOnly && dayIds.length > 0
      ? await checkProgram(q, config.clockify.workspaceIds, config.timeZone, programId, prog.location, canSeeBilling)
      : null;

  if (dayIds.length > 0) {
    const { rows: staffRows } = await q.query<DayStaffRow>(
      `SELECT pds.id, pds.day_id, pds.staff_id, st.name AS staff_name,
              pds.clockify_entry_id, pds.book_error,
              ${isBookedSql('pds.clockify_entry_id', 'st.workspace_id')} AS booked,
              te.id AS entry_id, te.raw AS entry_raw
         FROM program_day_staff pds
         JOIN staff st ON st.id = pds.staff_id
         LEFT JOIN clockify_time_entries te
           ON te.workspace_id = st.workspace_id AND te.clockify_id = pds.clockify_entry_id AND te.deleted_in_source_at IS NULL
        WHERE pds.day_id = ANY($1::uuid[]) AND pds.deleted_at IS NULL
        ORDER BY lower(st.name), st.id`,
      [dayIds],
    );
    for (const r of staffRows) {
      const booked = r.booked;
      const tagMissing = !isOwnOnly && booked && !!prog.clockify_tag_id && r.entry_raw !== null && !entryHasTag(r.entry_raw, prog.clockify_tag_id);
      const item: ProgramDayStaff = isOwnOnly
        ? { staffId: r.staff_id, name: r.staff_name, booked }
        : {
            staffId: r.staff_id,
            name: r.staff_name,
            booked,
            entryId: r.entry_id,
            bookError: booked ? null : r.book_error,
            ...(tagMissing ? { tagMissing: true } : {}),
            ...(checks ? { warnings: checks.staffWarnings.get(`${r.day_id}|${r.staff_id}`) ?? [] } : {}),
          };
      const list = staffByDay.get(r.day_id);
      if (list) list.push(item);
      else staffByDay.set(r.day_id, [item]);
    }

    const { rows: dcRows } = await q.query<DayClientRow>(
      `SELECT pdc.id, pdc.day_id, pdc.program_client_id, pc.client_id, c.name AS client_name,
              pc.billing,
              pdc.staff_id, pdc.service_id, sv.name AS service_name,
              pdc.clockify_entry_id, pdc.book_error,
              ${isBookedSql('pdc.clockify_entry_id', 'c.workspace_id')} AS booked,
              ce.id AS entry_id, ce.billable AS entry_billable
         FROM program_day_clients pdc
         JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
         JOIN clients c ON c.id = pc.client_id
         LEFT JOIN services sv ON sv.id = pdc.service_id
         LEFT JOIN clockify_time_entries ce
           ON ce.workspace_id = c.workspace_id AND ce.clockify_id = pdc.clockify_entry_id AND ce.deleted_in_source_at IS NULL
        WHERE pdc.day_id = ANY($1::uuid[]) AND pdc.deleted_at IS NULL
        ORDER BY lower(c.name), c.id`,
      [dayIds],
    );
    for (const r of dcRows) {
      const booked = r.booked;
      const notBillable = canSeeBilling && booked && r.billing === 'session' && r.entry_billable === false;
      const item: ProgramDayClient = canSeeBilling
        ? {
            clientId: r.client_id,
            name: r.client_name,
            staffId: r.staff_id,
            serviceId: r.service_id,
            serviceName: r.service_name,
            booked,
            entryId: r.entry_id,
            bookError: booked ? null : r.book_error,
            ...(notBillable ? { notBillable: true } : {}),
            ...(checks ? { warnings: checks.clientWarnings.get(`${r.day_id}|${r.client_id}`) ?? [] } : {}),
          }
        : {
            clientId: r.client_id,
            name: r.client_name,
            ...(checks ? { warnings: checks.clientWarnings.get(`${r.day_id}|${r.client_id}`) ?? [] } : {}),
          };
      const list = clientsByDay.get(r.day_id);
      if (list) list.push(item);
      else clientsByDay.set(r.day_id, [item]);
    }
  }

  let clients: ProgramDetailClient[];
  if (isOwnOnly) {
    const { rows } = await q.query<{ client_id: string; name: string }>(
      `SELECT DISTINCT pc.client_id, c.name, lower(c.name) AS sort_name
         FROM program_day_clients pdc
         JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
         JOIN clients c ON c.id = pc.client_id
        WHERE pdc.day_id = ANY($1::uuid[]) AND pdc.deleted_at IS NULL
        ORDER BY sort_name, pc.client_id`,
      [dayIds],
    );
    clients = rows.map((r) => ({ clientId: r.client_id, name: r.name }));
  } else {
    const { rows } = await q.query<ProgramClientRow>(
      `SELECT pc.id, pc.client_id, c.name, pc.billing
         FROM program_clients pc
         JOIN clients c ON c.id = pc.client_id
        WHERE pc.program_id = $1 AND pc.deleted_at IS NULL
        ORDER BY lower(c.name), pc.client_id`,
      [programId],
    );
    clients = rows.map((r) => (canSeeBilling ? { clientId: r.client_id, name: r.name, billing: r.billing } : { clientId: r.client_id, name: r.name }));
  }

  return {
    id: prog.id,
    name: prog.name,
    version: prog.version,
    canEdit,
    project: isOwnOnly || !prog.client_id ? null : { clientId: prog.client_id, name: prog.project_name! },
    service: isOwnOnly || !prog.service_id ? null : { id: prog.service_id, name: prog.service_name! },
    tag:
      isOwnOnly || (prog.clockify_tag_id === null && prog.clockify_tag_name === null)
        ? null
        : { id: prog.clockify_tag_id ?? '', name: prog.clockify_tag_name ?? '' },
    location: prog.location,
    room: prog.room,
    clients,
    days: dayRows.map((d) => ({
      id: d.id,
      date: d.on_date,
      start: d.start_time,
      minutes: d.minutes,
      label: d.label,
      staff: staffByDay.get(d.id) ?? [],
      clients: clientsByDay.get(d.id) ?? [],
    })),
  };
}

export async function programRoutes(
  app: FastifyInstance,
  { config, db, jobs = null, clockify = null }: { config: Config; db: Db; jobs?: Pick<Jobs, 'requestClockifySync'> | null; clockify?: ClockifyClient | null },
) {
  const read = requirePermission(db, APPOINTMENT_READ_PERMISSIONS);
  const plan = requirePermission(db, 'schedule.plan');
  const publishPerm = requirePermission(db, 'schedule.publish');
  const billStatus = requirePermission(db, 'billing.status');
  const ws = config.clockify.workspaceIds;

  const audit = (
    req: FastifyRequest,
    q: DbClient,
    action: 'programs.viewed' | 'program.viewed' | 'program.options_viewed' | 'program.created' | 'program.updated' | 'program.deleted' | 'program.booked',
    entityId: string | null,
    metadata: Record<string, unknown>,
    entityType = 'programs',
  ) => writeAudit(q, { ...auditContext(req), action, outcome: 'success', entityType, entityId, metadata });

  async function assertValidClient(q: DbClient, clientId: string) {
    const { rowCount } = await q.query(
      `SELECT 1 FROM clients WHERE id = $1 AND deleted_at IS NULL AND NOT archived AND workspace_id = ANY($2::text[])`,
      [clientId, ws],
    );
    if (!rowCount) throw badChoice();
  }

  async function assertValidService(q: DbClient, serviceId: string) {
    const { rowCount } = await q.query(`SELECT 1 FROM services WHERE id = $1 AND active AND workspace_id = ANY($2::text[])`, [serviceId, ws]);
    if (!rowCount) throw badChoice();
  }

  async function hasBookedStaff(q: DbClient, programId: string): Promise<boolean> {
    const { rowCount } = await q.query(
      `SELECT 1
         FROM program_days d
         JOIN program_day_staff pds ON pds.day_id = d.id AND pds.deleted_at IS NULL
         JOIN staff st ON st.id = pds.staff_id
        WHERE d.program_id = $1 AND d.deleted_at IS NULL
          AND ${isBookedSql('pds.clockify_entry_id', 'st.workspace_id')}
        LIMIT 1`,
      [programId],
    );
    return !!rowCount;
  }

  async function hasBookedClient(q: DbClient, programId: string): Promise<boolean> {
    const { rowCount } = await q.query(
      `SELECT 1
         FROM program_days d
         JOIN program_day_clients pdc ON pdc.day_id = d.id AND pdc.deleted_at IS NULL
         JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
         JOIN clients c ON c.id = pc.client_id
        WHERE d.program_id = $1 AND d.deleted_at IS NULL
          AND ${isBookedSql('pdc.clockify_entry_id', 'c.workspace_id')}
        LIMIT 1`,
      [programId],
    );
    return !!rowCount;
  }

  /** List programs visible to the signed-in user. */
  app.get('/api/programs', { preHandler: read }, async (req): Promise<ProgramListResponse> => {
    const ownUserId = ownSessionsUserId(req);
    const isOwnOnly = ownUserId !== null;
    const canSeeBilling = !isOwnOnly && seesBillable(req);

    const { rows } = await db.query<SummaryRow>(
      `WITH visible_days AS (
         SELECT d.id, d.program_id, d.on_date
           FROM program_days d
           JOIN programs p ON p.id = d.program_id AND p.deleted_at IS NULL
          WHERE d.deleted_at IS NULL
            AND ($1::uuid IS NULL OR ${ownDaySql(1)})
       ),
       day_agg AS (
         SELECT program_id,
                to_char(min(on_date), 'YYYY-MM-DD') AS first_date,
                to_char(max(on_date), 'YYYY-MM-DD') AS last_date,
                count(*)::int AS day_count
           FROM visible_days
          GROUP BY program_id
       ),
       staff_agg AS (
         SELECT vd.program_id,
                count(DISTINCT pds.staff_id)::int AS staff_count,
                count(*)::int AS staff_slots,
                count(*) FILTER (WHERE ${isBookedSql('pds.clockify_entry_id', 'st.workspace_id')})::int AS staff_booked
           FROM visible_days vd
           JOIN program_day_staff pds ON pds.day_id = vd.id AND pds.deleted_at IS NULL
           JOIN staff st ON st.id = pds.staff_id
          GROUP BY vd.program_id
       ),
       client_day_agg AS (
         SELECT vd.program_id,
                count(DISTINCT pc.client_id)::int AS day_client_count,
                count(*) FILTER (WHERE pc.billing = 'session')::int AS client_session_slots,
                count(*) FILTER (WHERE pc.billing = 'session' AND ${isBookedSql('pdc.clockify_entry_id', 'c.workspace_id')})::int AS client_session_booked
           FROM visible_days vd
           JOIN program_day_clients pdc ON pdc.day_id = vd.id AND pdc.deleted_at IS NULL
           JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
           JOIN clients c ON c.id = pc.client_id
          GROUP BY vd.program_id
       ),
       roster_agg AS (
         SELECT program_id, count(*)::int AS roster_count
           FROM program_clients
          WHERE deleted_at IS NULL
          GROUP BY program_id
       )
       SELECT p.id, p.name,
              da.first_date, da.last_date,
              coalesce(da.day_count, 0) AS day_count,
              coalesce(sa.staff_count, 0) AS staff_count,
              CASE WHEN $1::uuid IS NULL THEN coalesce(ra.roster_count, 0) ELSE coalesce(cda.day_client_count, 0) END AS client_count,
              coalesce(sa.staff_slots, 0) AS staff_slots,
              coalesce(sa.staff_booked, 0) AS staff_booked,
              coalesce(cda.client_session_slots, 0) AS client_session_slots,
              coalesce(cda.client_session_booked, 0) AS client_session_booked
         FROM programs p
         LEFT JOIN day_agg da ON da.program_id = p.id
         LEFT JOIN staff_agg sa ON sa.program_id = p.id
         LEFT JOIN client_day_agg cda ON cda.program_id = p.id
         LEFT JOIN roster_agg ra ON ra.program_id = p.id
        WHERE p.deleted_at IS NULL
          AND ($1::uuid IS NULL OR da.day_count > 0)
        ORDER BY da.first_date DESC NULLS FIRST, p.created_at DESC, lower(p.name)`,
      [ownUserId],
    );

    const programs = rows.map((r) => {
      const total = r.staff_slots + (canSeeBilling ? r.client_session_slots : 0);
      const booked = r.staff_booked + (canSeeBilling ? r.client_session_booked : 0);
      const bookedState: ProgramBookedState = total === 0 || booked === 0 ? 'none' : booked === total ? 'all' : 'some';
      return {
        id: r.id,
        name: r.name,
        firstDate: r.first_date,
        lastDate: r.last_date,
        dayCount: r.day_count,
        staffCount: r.staff_count,
        clientCount: r.client_count,
        bookedState,
      };
    });

    await audit(req, db, 'programs.viewed', null, { count: programs.length, ownOnly: isOwnOnly });
    return { programs };
  });

  /** Options for creating and planning programs: active staff, unarchived clients/projects, active services, locations. */
  app.get('/api/programs/options', { preHandler: plan }, async (req): Promise<ProgramOptions> => {
    const clients = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM clients
        WHERE deleted_at IS NULL AND NOT archived AND workspace_id = ANY($1::text[])
        ORDER BY lower(name), id`,
      [ws],
    );
    const staff = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM staff
        WHERE deleted_at IS NULL AND active AND workspace_id = ANY($1::text[])
        ORDER BY lower(name), id`,
      [ws],
    );
    const services = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM services
        WHERE active AND workspace_id = ANY($1::text[])
        ORDER BY lower(name), id`,
      [ws],
    );
    const locations = await db.query<{
      id: string;
      name: string;
      clockifyValue: string;
      rooms: { id: string; name: string; clockifyValue: string }[];
    }>(
      `SELECT l.id, l.name, l.clockify_value AS "clockifyValue",
              coalesce(
                (SELECT json_agg(json_build_object('id', r.id, 'name', r.name, 'clockifyValue', r.clockify_value) ORDER BY lower(r.name), r.id)
                   FROM rooms r WHERE r.location_id = l.id AND r.deleted_at IS NULL),
                '[]'
              ) AS rooms
         FROM locations l
        WHERE l.deleted_at IS NULL
        ORDER BY lower(l.name), l.id`,
    );

    await audit(req, db, 'program.options_viewed', null, {
      clients: clients.rows.length,
      staff: staff.rows.length,
      services: services.rows.length,
      locations: locations.rows.length,
    });
    return {
      clients: clients.rows,
      projects: clients.rows,
      staff: staff.rows,
      services: services.rows,
      locations: locations.rows,
    };
  });

  /** One client's client-kind services, for choosing a regular session's service. */
  app.get('/api/programs/options/clients/:clientId/services', { preHandler: [plan, billStatus] }, async (req): Promise<ProgramClientServices> => {
    const { clientId } = clientIdParams.parse(req.params);
    const { rowCount } = await db.query(`SELECT 1 FROM clients WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`, [clientId, ws]);
    if (!rowCount) throw new HttpError(404, 'not_found', 'This client no longer exists. Reload the page.');
    const { rows } = await db.query<{ id: string; name: string }>(
      `SELECT s.id, s.name
         FROM client_services cs
         JOIN services s ON s.id = cs.service_id
        WHERE cs.client_id = $1 AND cs.deleted_at IS NULL AND s.kind = 'client' AND s.active AND s.workspace_id = ANY($2::text[])
        ORDER BY lower(s.name), s.id`,
      [clientId, ws],
    );
    await audit(req, db, 'program.options_viewed', clientId, { services: rows.length }, 'clients');
    return { services: rows };
  });

  /** One program's detail. */
  app.get('/api/programs/:id', { preHandler: read }, async (req): Promise<ProgramDetail> => {
    const { id } = idParams.parse(req.params);
    const detail = await loadDetail(db, config, req, id);
    await audit(req, db, 'program.viewed', id, {
      days: detail.days.length,
      clients: detail.clients.length,
      ownOnly: ownSessionsUserId(req) !== null,
    });
    return detail;
  });

  /** Create a program. */
  app.post('/api/programs', { preHandler: plan }, async (req, reply) => {
    const input = programInputSchema.parse(req.body);
    const detail = await withTransaction(db, async (tx) => {
      if (input.clientId) await assertValidClient(tx, input.clientId);
      if (input.serviceId) await assertValidService(tx, input.serviceId);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO programs (name, client_id, service_id, clockify_tag_id, clockify_tag_name, location, room, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
         RETURNING id`,
        [input.name, input.clientId, input.serviceId, input.tagId, input.tagName, input.location, input.room, req.auth!.user.id],
      );
      const programId = rows[0]!.id;
      await audit(req, tx, 'program.created', programId, {
        hasProject: input.clientId !== null,
        hasService: input.serviceId !== null,
        hasTag: input.tagId !== null || input.tagName !== null,
        hasLocation: input.location !== null,
        hasRoom: input.room !== null,
      });
      return loadDetail(tx, config, req, programId);
    });
    return reply.code(201).send(detail);
  });

  /** Update program details. */
  app.patch('/api/programs/:id', { preHandler: plan }, async (req): Promise<ProgramDetail> => {
    const { id } = idParams.parse(req.params);
    const input = programPatchSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{
        name: string;
        client_id: string | null;
        service_id: string | null;
        clockify_tag_id: string | null;
        clockify_tag_name: string | null;
        location: string | null;
        room: string | null;
        booking_running: boolean;
      }>(
        `SELECT name, client_id, service_id, clockify_tag_id, clockify_tag_name, location, room,
                ${LIVE_BOOKING_CLAIM_SQL} AS booking_running
           FROM programs WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [id],
      );
      const before = rows[0];
      if (!before) throw notFound();
      if (before.booking_running) throw bookingRunning();

      const next = {
        name: input.name !== undefined ? input.name : before.name,
        clientId: input.clientId !== undefined ? input.clientId : before.client_id,
        serviceId: input.serviceId !== undefined ? input.serviceId : before.service_id,
        tagId: input.tagId !== undefined ? input.tagId : before.clockify_tag_id,
        tagName: input.tagName !== undefined ? input.tagName : before.clockify_tag_name,
        location: input.location !== undefined ? input.location : before.location,
        room: input.room !== undefined ? input.room : before.room,
      };

      const changed = (
        [
          ['name', next.name !== before.name],
          ['project', next.clientId !== before.client_id],
          ['service', next.serviceId !== before.service_id],
          ['tag', next.tagId !== before.clockify_tag_id || next.tagName !== before.clockify_tag_name],
          ['location', next.location !== before.location],
          ['room', next.room !== before.room],
        ] as const
      )
        .filter(([, c]) => c)
        .map(([k]) => k);

      if (changed.some((k) => k !== 'name')) {
        if (await hasBookedStaff(tx, id)) throw bookedError(BOOKED_PROGRAM_MSG);
      }
      if (changed.some((k) => k === 'location' || k === 'room')) {
        if (await hasBookedClient(tx, id)) throw bookedError(BOOKED_PROGRAM_MSG);
      }

      if (input.clientId !== undefined && input.clientId !== null && input.clientId !== before.client_id) {
        await assertValidClient(tx, input.clientId);
      }
      if (input.serviceId !== undefined && input.serviceId !== null && input.serviceId !== before.service_id) {
        await assertValidService(tx, input.serviceId);
      }

      if (changed.length > 0) {
        await tx.query(
          `UPDATE programs
              SET name = $2, client_id = $3, service_id = $4, clockify_tag_id = $5, clockify_tag_name = $6, location = $7, room = $8, updated_by = $9
            WHERE id = $1`,
          [id, next.name, next.clientId, next.serviceId, next.tagId, next.tagName, next.location, next.room, req.auth!.user.id],
        );
        await audit(req, tx, 'program.updated', id, { changed });
      }
      return loadDetail(tx, config, req, id);
    });
  });

  /** Soft-delete a program and all its child rows, unless any row is booked in Clockify. */
  app.delete('/api/programs/:id', { preHandler: plan }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const canBill = seesBillable(req);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ booking_running: boolean }>(
        `SELECT ${LIVE_BOOKING_CLAIM_SQL} AS booking_running FROM programs WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [id],
      );
      if (!rows[0]) throw notFound();
      if (rows[0].booking_running) throw bookingRunning();

      if (await hasBookedStaff(tx, id)) throw bookedError(BOOKED_PROGRAM_MSG);
      if (await hasBookedClient(tx, id)) {
        throw bookedError(canBill ? 'This program has a booked client session. Delete its session first.' : BOOKED_PROGRAM_MSG);
      }

      const userId = req.auth!.user.id;
      await tx.query(
        `UPDATE program_day_clients SET deleted_at = now(), updated_by = $2
          WHERE day_id IN (SELECT id FROM program_days WHERE program_id = $1) AND deleted_at IS NULL`,
        [id, userId],
      );
      await tx.query(
        `UPDATE program_day_staff SET deleted_at = now(), updated_by = $2
          WHERE day_id IN (SELECT id FROM program_days WHERE program_id = $1) AND deleted_at IS NULL`,
        [id, userId],
      );
      const { rowCount: clients } = await tx.query(
        `UPDATE program_clients SET deleted_at = now(), updated_by = $2 WHERE program_id = $1 AND deleted_at IS NULL`,
        [id, userId],
      );
      const { rowCount: days } = await tx.query(
        `UPDATE program_days SET deleted_at = now(), updated_by = $2 WHERE program_id = $1 AND deleted_at IS NULL`,
        [id, userId],
      );
      await tx.query(`UPDATE programs SET deleted_at = now(), updated_by = $2 WHERE id = $1`, [id, userId]);
      await audit(req, tx, 'program.deleted', id, { days: days ?? 0, clients: clients ?? 0 });
    });
    return reply.code(204).send();
  });

  /** Save the whole plan (roster and days) at once, keeping existing row ids so booking state survives. */
  app.put('/api/programs/:id/plan', { preHandler: plan }, async (req): Promise<ProgramDetail> => {
    const { id } = idParams.parse(req.params);
    const input = programPlanSchema.parse(req.body);
    const canBill = seesBillable(req);

    if (!canBill) {
      const sentBilling =
        input.clients.some((c) => c.billing !== undefined) ||
        input.days.some((d) => d.clients.some((c) => c.staffId !== undefined || c.serviceId !== undefined));
      if (sentBilling) throw billingOnly();
    }

    return withTransaction(db, async (tx) => {
      const { rows: progRows } = await tx.query<{ version: string; booking_running: boolean }>(
        `SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version,
                ${LIVE_BOOKING_CLAIM_SQL} AS booking_running
           FROM programs WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [id],
      );
      const prog = progRows[0];
      if (!prog) throw notFound();
      if (prog.booking_running) throw bookingRunning();
      if (prog.version !== input.version) {
        throw new HttpError(409, 'changed', 'Someone else changed this program. Reload the page and try again.');
      }

      const { rows: existingClients } = await tx.query<{ id: string; client_id: string; billing: ProgramBilling | null }>(
        `SELECT id, client_id, billing FROM program_clients WHERE program_id = $1 AND deleted_at IS NULL`,
        [id],
      );
      const existingClientByClientId = new Map(existingClients.map((c) => [c.client_id, c]));

      const { rows: existingDays } = await tx.query<DayRow>(
        `SELECT id, to_char(on_date, 'YYYY-MM-DD') AS on_date, left(start_time::text, 5) AS start_time, minutes, label
           FROM program_days WHERE program_id = $1 AND deleted_at IS NULL`,
        [id],
      );
      const existingDayById = new Map(existingDays.map((d) => [d.id, d]));
      const existingDayByDate = new Map(existingDays.map((d) => [d.on_date, d]));
      const existingDayIds = existingDays.map((d) => d.id);

      const existingStaffByDay = new Map<string, Map<string, { id: string; staff_id: string; clockify_entry_id: string | null; booked: boolean }>>();
      const existingClientByDay = new Map<
        string,
        Map<
          string,
          {
            id: string;
            program_client_id: string;
            client_id: string;
            staff_id: string | null;
            service_id: string | null;
            clockify_entry_id: string | null;
            booked: boolean;
          }
        >
      >();

      if (existingDayIds.length > 0) {
        const { rows: staffRows } = await tx.query<{
          id: string;
          day_id: string;
          staff_id: string;
          clockify_entry_id: string | null;
          booked: boolean;
        }>(
          `SELECT pds.id, pds.day_id, pds.staff_id, pds.clockify_entry_id,
                  ${isBookedSql('pds.clockify_entry_id', 'st.workspace_id')} AS booked
             FROM program_day_staff pds
             JOIN staff st ON st.id = pds.staff_id
            WHERE pds.day_id = ANY($1::uuid[]) AND pds.deleted_at IS NULL`,
          [existingDayIds],
        );
        for (const r of staffRows) {
          let m = existingStaffByDay.get(r.day_id);
          if (!m) {
            m = new Map();
            existingStaffByDay.set(r.day_id, m);
          }
          m.set(r.staff_id, r);
        }

        const { rows: dcRows } = await tx.query<{
          id: string;
          day_id: string;
          program_client_id: string;
          client_id: string;
          staff_id: string | null;
          service_id: string | null;
          clockify_entry_id: string | null;
          booked: boolean;
        }>(
          `SELECT pdc.id, pdc.day_id, pdc.program_client_id, pc.client_id, pdc.staff_id, pdc.service_id,
                  pdc.clockify_entry_id, ${isBookedSql('pdc.clockify_entry_id', 'c.workspace_id')} AS booked
             FROM program_day_clients pdc
             JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
             JOIN clients c ON c.id = pc.client_id
            WHERE pdc.day_id = ANY($1::uuid[]) AND pdc.deleted_at IS NULL`,
          [existingDayIds],
        );
        for (const r of dcRows) {
          let m = existingClientByDay.get(r.day_id);
          if (!m) {
            m = new Map();
            existingClientByDay.set(r.day_id, m);
          }
          m.set(r.client_id, r);
        }
      }

      // Match incoming days to existing days: explicit id first, then by date so callers omitting id keep row identity.
      const matchedExistingDayIds = new Set<string>();
      const dayMatches: { inputDay: (typeof input.days)[number]; existing: DayRow | null }[] = input.days.map((d) => ({
        inputDay: d,
        existing: null,
      }));
      for (const m of dayMatches) {
        if (m.inputDay.id !== undefined) {
          const found = existingDayById.get(m.inputDay.id);
          if (!found) throw badChoice('This day doesn’t belong to this program. Reload the page.');
          m.existing = found;
          matchedExistingDayIds.add(found.id);
        }
      }
      for (const m of dayMatches) {
        if (m.existing === null) {
          const found = existingDayByDate.get(m.inputDay.date);
          if (found && !matchedExistingDayIds.has(found.id)) {
            m.existing = found;
            matchedExistingDayIds.add(found.id);
          }
        }
      }

      // Effective billing per client in the plan (omitted keeps stored; new client defaults to null).
      const effectiveBilling = new Map<string, ProgramBilling | null>();
      for (const c of input.clients) {
        const prev = existingClientByClientId.get(c.clientId);
        effectiveBilling.set(c.clientId, c.billing === undefined ? (prev?.billing ?? null) : c.billing);
      }

      // Effective staffId / serviceId per (dayIndex, clientId); non-session clients always store null.
      const resolvedDayClients = dayMatches.map(({ inputDay, existing }) => {
        const prevMap = existing ? existingClientByDay.get(existing.id) : undefined;
        return inputDay.clients.map((dc) => {
          const prev = prevMap?.get(dc.clientId) ?? null;
          const billing = effectiveBilling.get(dc.clientId) ?? null;
          const staffId = billing === 'session' ? (dc.staffId === undefined ? (prev?.staff_id ?? null) : dc.staffId) : null;
          const serviceId = billing === 'session' ? (dc.serviceId === undefined ? (prev?.service_id ?? null) : dc.serviceId) : null;
          return { input: dc, prev, billing, staffId, serviceId };
        });
      });

      // ─── Protect booked rows (409 'booked') ───
      for (const ed of existingDays) {
        if (!matchedExistingDayIds.has(ed.id)) {
          const bookedStaff = [...(existingStaffByDay.get(ed.id)?.values() ?? [])].some((s) => s.booked);
          if (bookedStaff) throw bookedError(BOOKED_DAY_MSG);
          const bookedClient = [...(existingClientByDay.get(ed.id)?.values() ?? [])].some((c) => c.booked);
          if (bookedClient) {
            throw bookedError(canBill ? 'This day has a booked client session. Delete its session first.' : BOOKED_DAY_MSG);
          }
        }
      }

      for (let i = 0; i < dayMatches.length; i++) {
        const { inputDay, existing } = dayMatches[i]!;
        if (!existing) continue;
        const prevStaffMap = existingStaffByDay.get(existing.id) ?? new Map();
        const prevClientMap = existingClientByDay.get(existing.id) ?? new Map();
        const anyBookedStaff = [...prevStaffMap.values()].some((s) => s.booked);
        const anyBookedClient = [...prevClientMap.values()].some((c) => c.booked);

        if (
          (anyBookedStaff || anyBookedClient) &&
          (inputDay.date !== existing.on_date || inputDay.start !== existing.start_time || inputDay.minutes !== existing.minutes)
        ) {
          throw bookedError(BOOKED_DAY_MSG);
        }

        const nextStaffIds = new Set(inputDay.staffIds);
        for (const s of prevStaffMap.values()) {
          if (s.booked && !nextStaffIds.has(s.staff_id)) {
            throw bookedError('This therapist is already booked on this day. Delete its session first.');
          }
        }

        const nextClientIds = new Set(inputDay.clients.map((c) => c.clientId));
        for (const c of prevClientMap.values()) {
          if (c.booked && !nextClientIds.has(c.client_id)) {
            throw bookedError(canBill ? 'This client is already booked on this day. Delete its session first.' : BOOKED_DAY_MSG);
          }
        }

        for (const rdc of resolvedDayClients[i]!) {
          if (rdc.prev?.booked) {
            const prevClient = existingClientByClientId.get(rdc.input.clientId)!;
            if (rdc.billing !== prevClient.billing) {
              throw bookedError('This client has a booked session. Delete its session first.');
            }
            if (rdc.staffId !== rdc.prev.staff_id || rdc.serviceId !== rdc.prev.service_id) {
              throw bookedError('This client’s session is already booked. Delete its session first.');
            }
          }
        }
      }

      // Also catch changing billing of a client who is booked on any day (covered above, double-checked here).
      for (const m of existingClientByDay.values()) {
        for (const ec of m.values()) {
          if (!ec.booked) continue;
          const prevClient = existingClientByClientId.get(ec.client_id)!;
          if (!effectiveBilling.has(ec.client_id)) {
            throw bookedError(canBill ? 'This client is already booked on this day. Delete its session first.' : BOOKED_DAY_MSG);
          }
          if (effectiveBilling.get(ec.client_id) !== prevClient.billing) {
            throw bookedError('This client has a booked session. Delete its session first.');
          }
        }
      }

      // ─── Validate referenced ids (400 'bad_choice') ───
      const allClientIds = input.clients.map((c) => c.clientId);
      if (allClientIds.length > 0) {
        const { rows } = await tx.query<{ id: string; archived: boolean }>(
          `SELECT id, archived FROM clients WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
          [allClientIds, ws],
        );
        const byId = new Map(rows.map((r) => [r.id, r]));
        for (const cid of allClientIds) {
          const r = byId.get(cid);
          if (!r || (r.archived && !existingClientByClientId.has(cid))) throw badChoice();
        }
      }

      const allStaffIds = new Set<string>();
      const allServiceIds = new Set<string>();
      for (let i = 0; i < dayMatches.length; i++) {
        for (const sid of dayMatches[i]!.inputDay.staffIds) allStaffIds.add(sid);
        for (const rdc of resolvedDayClients[i]!) {
          if (rdc.staffId) allStaffIds.add(rdc.staffId);
          if (rdc.input.staffId) allStaffIds.add(rdc.input.staffId);
          if (rdc.serviceId) allServiceIds.add(rdc.serviceId);
          if (rdc.input.serviceId) allServiceIds.add(rdc.input.serviceId);
        }
      }

      if (allStaffIds.size > 0) {
        const { rows } = await tx.query<{ id: string; active: boolean }>(
          `SELECT id, active FROM staff WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
          [[...allStaffIds], ws],
        );
        const byId = new Map(rows.map((r) => [r.id, r]));
        for (let i = 0; i < dayMatches.length; i++) {
          const existing = dayMatches[i]!.existing;
          const prevStaff = existing ? existingStaffByDay.get(existing.id) : undefined;
          for (const sid of dayMatches[i]!.inputDay.staffIds) {
            const r = byId.get(sid);
            if (!r || (!r.active && !prevStaff?.has(sid))) throw badChoice();
          }
          for (const rdc of resolvedDayClients[i]!) {
            for (const sid of [rdc.staffId, rdc.input.staffId]) {
              if (!sid) continue;
              const r = byId.get(sid);
              if (!r || (!r.active && rdc.prev?.staff_id !== sid)) throw badChoice();
            }
          }
        }
      }

      if (allServiceIds.size > 0) {
        const { rows } = await tx.query<{ id: string; active: boolean }>(
          `SELECT id, active FROM services WHERE id = ANY($1::uuid[]) AND workspace_id = ANY($2::text[])`,
          [[...allServiceIds], ws],
        );
        const byId = new Map(rows.map((r) => [r.id, r]));
        for (let i = 0; i < dayMatches.length; i++) {
          for (const rdc of resolvedDayClients[i]!) {
            for (const svId of [rdc.serviceId, rdc.input.serviceId]) {
              if (!svId) continue;
              const r = byId.get(svId);
              if (!r || (!r.active && rdc.prev?.service_id !== svId)) throw badChoice();
            }
          }
        }
      }

      // ─── Avoid list check for session therapists (409 'client_excluded') ───
      const checkedPairs = new Set<string>();
      for (const rdcList of resolvedDayClients) {
        for (const rdc of rdcList) {
          if (rdc.billing !== 'session' || !rdc.staffId || rdc.prev?.booked) continue;
          const key = `${rdc.staffId}|${rdc.input.clientId}`;
          if (checkedPairs.has(key)) continue;
          checkedPairs.add(key);
          if (await isExcluded(tx, rdc.staffId, rdc.input.clientId)) throw clientExcluded();
          // The gender rule: a new pair is refused; one already saved may stay (it shows a warning, and booking refuses it).
          if (rdc.staffId !== rdc.prev?.staff_id && (await isGenderBlocked(tx, rdc.staffId, rdc.input.clientId))) throw genderBlocked();
        }
      }

      // ─── Apply diffs ───
      const userId = req.auth!.user.id;

      // 1. Soft-delete removed days and their children first (frees unique (program_id, on_date)).
      const removedDayIds = existingDays.filter((d) => !matchedExistingDayIds.has(d.id)).map((d) => d.id);
      if (removedDayIds.length > 0) {
        await tx.query(`UPDATE program_day_clients SET deleted_at = now(), updated_by = $2 WHERE day_id = ANY($1::uuid[]) AND deleted_at IS NULL`, [
          removedDayIds,
          userId,
        ]);
        await tx.query(`UPDATE program_day_staff SET deleted_at = now(), updated_by = $2 WHERE day_id = ANY($1::uuid[]) AND deleted_at IS NULL`, [
          removedDayIds,
          userId,
        ]);
        await tx.query(`UPDATE program_days SET deleted_at = now(), updated_by = $2 WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`, [
          removedDayIds,
          userId,
        ]);
      }

      // 2. Soft-delete removed program clients (and any day_client rows still pointing to them).
      const nextRosterSet = new Set(input.clients.map((c) => c.clientId));
      const removedProgramClientIds = existingClients.filter((c) => !nextRosterSet.has(c.client_id)).map((c) => c.id);
      if (removedProgramClientIds.length > 0) {
        await tx.query(
          `UPDATE program_day_clients SET deleted_at = now(), updated_by = $2 WHERE program_client_id = ANY($1::uuid[]) AND deleted_at IS NULL`,
          [removedProgramClientIds, userId],
        );
        await tx.query(`UPDATE program_clients SET deleted_at = now(), updated_by = $2 WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`, [
          removedProgramClientIds,
          userId,
        ]);
      }

      // 3. Upsert program_clients (keeping existing row ids).
      const programClientIdByClientId = new Map<string, string>();
      const billingChangedClientIds = new Set<string>();
      for (const c of input.clients) {
        const billing = effectiveBilling.get(c.clientId) ?? null;
        const prev = existingClientByClientId.get(c.clientId);
        if (prev) {
          programClientIdByClientId.set(c.clientId, prev.id);
          if (prev.billing !== billing) {
            billingChangedClientIds.add(c.clientId);
            await tx.query(`UPDATE program_clients SET billing = $2, updated_by = $3 WHERE id = $1`, [prev.id, billing, userId]);
          }
        } else {
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO program_clients (program_id, client_id, billing, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $4) RETURNING id`,
            [id, c.clientId, billing, userId],
          );
          programClientIdByClientId.set(c.clientId, rows[0]!.id);
        }
      }

      // 4. Update or insert program_days (shift changed dates temporarily so date swaps never collide).
      const movedDayIds = dayMatches.filter((m) => m.existing && m.inputDay.date !== m.existing.on_date).map((m) => m.existing!.id);
      if (movedDayIds.length > 0) {
        await tx.query(`UPDATE program_days SET on_date = on_date + 40000 WHERE id = ANY($1::uuid[])`, [movedDayIds]);
      }

      let totalStaffAssignments = 0;
      let totalClientAssignments = 0;

      for (let i = 0; i < dayMatches.length; i++) {
        const { inputDay, existing } = dayMatches[i]!;
        let dayId: string;
        let timingChanged = false;
        if (existing) {
          dayId = existing.id;
          timingChanged = inputDay.date !== existing.on_date || inputDay.start !== existing.start_time || inputDay.minutes !== existing.minutes;
          if (timingChanged || inputDay.label !== existing.label) {
            await tx.query(
              `UPDATE program_days SET on_date = $2, start_time = $3::time, minutes = $4, label = $5, updated_by = $6 WHERE id = $1`,
              [dayId, inputDay.date, inputDay.start, inputDay.minutes, inputDay.label, userId],
            );
          }
        } else {
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO program_days (program_id, on_date, start_time, minutes, label, created_by, updated_by)
             VALUES ($1, $2, $3::time, $4, $5, $6, $6) RETURNING id`,
            [id, inputDay.date, inputDay.start, inputDay.minutes, inputDay.label, userId],
          );
          dayId = rows[0]!.id;
        }

        // 5. Diff program_day_staff for this day.
        const prevStaffMap = existing ? existingStaffByDay.get(existing.id) ?? new Map() : new Map();
        const nextStaffSet = new Set(inputDay.staffIds);
        const removeStaffRowIds = [...prevStaffMap.values()].filter((s) => !nextStaffSet.has(s.staff_id)).map((s) => s.id);
        if (removeStaffRowIds.length > 0) {
          await tx.query(`UPDATE program_day_staff SET deleted_at = now(), updated_by = $2 WHERE id = ANY($1::uuid[])`, [
            removeStaffRowIds,
            userId,
          ]);
        }
        for (const staffId of inputDay.staffIds) {
          totalStaffAssignments++;
          const prev = prevStaffMap.get(staffId);
          if (prev) {
            if (!prev.booked && prev.clockify_entry_id !== null && timingChanged) {
              await tx.query(`UPDATE program_day_staff SET clockify_entry_id = NULL, book_error = NULL, book_error_at = NULL, updated_by = $2 WHERE id = $1`, [
                prev.id,
                userId,
              ]);
            }
          } else {
            await tx.query(
              `INSERT INTO program_day_staff (day_id, staff_id, created_by, updated_by) VALUES ($1, $2, $3, $3)`,
              [dayId, staffId, userId],
            );
          }
        }

        // 6. Diff program_day_clients for this day.
        const prevClientMap = existing ? existingClientByDay.get(existing.id) ?? new Map() : new Map();
        const nextClientSet = new Set(inputDay.clients.map((c) => c.clientId));
        const removeClientRowIds = [...prevClientMap.values()].filter((c) => !nextClientSet.has(c.client_id)).map((c) => c.id);
        if (removeClientRowIds.length > 0) {
          await tx.query(`UPDATE program_day_clients SET deleted_at = now(), updated_by = $2 WHERE id = ANY($1::uuid[])`, [
            removeClientRowIds,
            userId,
          ]);
        }
        for (const rdc of resolvedDayClients[i]!) {
          totalClientAssignments++;
          const pcId = programClientIdByClientId.get(rdc.input.clientId)!;
          if (rdc.prev) {
            const fieldsChanged = rdc.prev.staff_id !== rdc.staffId || rdc.prev.service_id !== rdc.serviceId;
            const clearStaleEntry =
              !rdc.prev.booked && rdc.prev.clockify_entry_id !== null && (fieldsChanged || timingChanged || billingChangedClientIds.has(rdc.input.clientId));
            if (fieldsChanged || clearStaleEntry) {
              await tx.query(
                clearStaleEntry
                  ? `UPDATE program_day_clients SET staff_id = $2, service_id = $3, clockify_entry_id = NULL, book_error = NULL, book_error_at = NULL, updated_by = $4 WHERE id = $1`
                  : `UPDATE program_day_clients SET staff_id = $2, service_id = $3, updated_by = $4 WHERE id = $1`,
                [rdc.prev.id, rdc.staffId, rdc.serviceId, userId],
              );
            }
          } else {
            await tx.query(
              `INSERT INTO program_day_clients (day_id, program_client_id, staff_id, service_id, created_by, updated_by)
               VALUES ($1, $2, $3, $4, $5, $5)`,
              [dayId, pcId, rdc.staffId, rdc.serviceId, userId],
            );
          }
        }
      }

      // 7. Bump programs.updated_at (trigger sets updated_at = now()).
      await tx.query(`UPDATE programs SET updated_by = $2 WHERE id = $1`, [id, userId]);

      await audit(req, tx, 'program.updated', id, {
        days: input.days.length,
        clients: input.clients.length,
        staffAssignments: totalStaffAssignments,
        clientAssignments: totalClientAssignments,
      });

      return loadDetail(tx, config, req, id);
    });
  });

  interface BookStaffRow {
    id: string;
    day_id: string;
    staff_id: string;
    old_clockify_entry_id: string | null;
    book_error: string | null;
    synced_since_error: boolean;
    start_at: Date;
    end_at: Date;
    workspace_id: string;
    clockify_user_id: string;
    staff_name: string;
    project_workspace_id: string;
    project_id: string;
    service_name: string;
    excluded: boolean;
    gender_rule: boolean;
  }

  interface BookClientRow extends BookStaffRow {
    client_id: string;
    billing: ProgramBilling | null;
  }

  type BookTask = ({ kind: 'staff' } & BookStaffRow) | ({ kind: 'client' } & BookClientRow);

  /**
   * Book all unbooked rows of a program to Clockify (step 2):
   * - program_day_staff -> billable entry on program's project + service + tag
   * - program_day_clients (billing = 'session' ONLY) -> billable entry on client's project + service, NO tag
   * - prepaid clients NEVER create, link or touch anything in Clockify.
   */
  app.post('/api/programs/:id/book', { preHandler: [publishPerm, billStatus] }, async (req): Promise<ProgramBookResult> => {
    const { id } = idParams.parse(req.params);
    const input = programBookSchema.parse(req.body);
    if (!clockify) throw new HttpError(409, 'not_configured', 'Clockify isn’t connected, so this program can’t be booked.');
    const api = clockify;
    const userId = req.auth!.user.id;

    const prog = await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        version: string;
        client_id: string | null;
        service_id: string | null;
        clockify_tag_id: string | null;
        clockify_tag_name: string | null;
        location: string | null;
        room: string | null;
        booking_running: boolean;
      }>(
        `SELECT id,
                to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version,
                client_id, service_id, clockify_tag_id, clockify_tag_name, location, room,
                ${LIVE_BOOKING_CLAIM_SQL} AS booking_running
           FROM programs
          WHERE id = $1 AND deleted_at IS NULL
          FOR UPDATE`,
        [id],
      );
      const p = rows[0];
      if (!p) throw notFound();
      if (p.booking_running) throw bookingRunning();
      if (p.version !== input.version) {
        throw new HttpError(409, 'changed', 'Someone else changed this program. Reload the page and try again.');
      }

      // Validate everything before writing anything (400, no names).
      const { rows: dayCountRows } = await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM program_days WHERE program_id = $1 AND deleted_at IS NULL`,
        [id],
      );
      if (dayCountRows[0]!.n === 0) {
        throw new HttpError(400, 'no_days', 'Add at least one day before booking.');
      }

      const { rowCount: unsetBilling } = await tx.query(
        `SELECT 1 FROM program_clients WHERE program_id = $1 AND deleted_at IS NULL AND billing IS NULL LIMIT 1`,
        [id],
      );
      if (unsetBilling) {
        throw new HttpError(400, 'billing_not_set', 'Choose Prepaid or Regular session for every client before booking.');
      }

      const { rowCount: anyStaff } = await tx.query(
        `SELECT 1 FROM program_day_staff pds
           JOIN program_days d ON d.id = pds.day_id AND d.deleted_at IS NULL
          WHERE d.program_id = $1 AND pds.deleted_at IS NULL
          LIMIT 1`,
        [id],
      );
      if (anyStaff && (!p.client_id || !p.service_id || !p.clockify_tag_id)) {
        throw new HttpError(400, 'details_missing', 'Choose a project, service and tag before booking therapists.');
      }

      const { rowCount: incompleteSession } = await tx.query(
        `SELECT 1 FROM program_day_clients pdc
           JOIN program_days d ON d.id = pdc.day_id AND d.deleted_at IS NULL
           JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
          WHERE d.program_id = $1 AND pdc.deleted_at IS NULL
            AND pc.billing = 'session'
            AND (pdc.staff_id IS NULL OR pdc.service_id IS NULL)
          LIMIT 1`,
        [id],
      );
      if (incompleteSession) {
        throw new HttpError(400, 'session_incomplete', 'Choose a therapist and service for every regular session before booking.');
      }

      const { rowCount: claimed } = await tx.query(
        `UPDATE programs SET booking_at = now()
          WHERE id = $1 AND (booking_at IS NULL OR booking_at < now() - interval '10 minutes')`,
        [id],
      );
      if (!claimed) throw bookingRunning();
      return p;
    });

    let created = 0;
    let matched = 0;
    const errors = new Map<string, number>();

    try {
      const customFields: EntryUpdate['customFields'] = [];
      if (prog.location && config.clockify.locationFieldId) customFields.push({ customFieldId: config.clockify.locationFieldId, value: prog.location });
      if (prog.room && config.clockify.roomFieldId) customFields.push({ customFieldId: config.clockify.roomFieldId, value: prog.room });

      const staffRows =
        prog.client_id && prog.service_id
          ? (
              await db.query<BookStaffRow>(
                `SELECT pds.id, pds.day_id, pds.staff_id, pds.clockify_entry_id AS old_clockify_entry_id,
                        pds.book_error, ${syncedSinceErrorSql('st.workspace_id', 'pds.book_error_at')} AS synced_since_error,
                        (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at,
                        ((d.on_date + d.start_time) AT TIME ZONE $2) + make_interval(mins => d.minutes) AS end_at,
                        st.workspace_id, st.clockify_user_id, st.name AS staff_name,
                        c.workspace_id AS project_workspace_id, c.clockify_project_id AS project_id,
                        sv.name AS service_name,
                        ${excludedSql('pds.staff_id', 'p.client_id')} AS excluded,
                        ${genderBlockedSql('pds.staff_id', 'p.client_id')} AS gender_rule
                   FROM program_day_staff pds
                   JOIN program_days d ON d.id = pds.day_id AND d.deleted_at IS NULL
                   JOIN programs p ON p.id = d.program_id AND p.deleted_at IS NULL
                   JOIN staff st ON st.id = pds.staff_id
                   JOIN clients c ON c.id = p.client_id
                   JOIN services sv ON sv.id = p.service_id
                  WHERE d.program_id = $1 AND pds.deleted_at IS NULL
                    AND NOT ${isBookedSql('pds.clockify_entry_id', 'st.workspace_id')}
                  ORDER BY d.on_date, d.start_time, pds.id`,
                [id, config.timeZone],
              )
            ).rows
          : [];

      // Explicit SQL guard: only billing = 'session' clients are ever selected; prepaid clients never touch Clockify.
      const clientRows = (
        await db.query<BookClientRow>(
          `SELECT pdc.id, pdc.day_id, pdc.staff_id, pc.client_id, pc.billing,
                  pdc.clockify_entry_id AS old_clockify_entry_id,
                  pdc.book_error, ${syncedSinceErrorSql('st.workspace_id', 'pdc.book_error_at')} AS synced_since_error,
                  (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at,
                  ((d.on_date + d.start_time) AT TIME ZONE $2) + make_interval(mins => d.minutes) AS end_at,
                  st.workspace_id, st.clockify_user_id, st.name AS staff_name,
                  c.workspace_id AS project_workspace_id, c.clockify_project_id AS project_id,
                  sv.name AS service_name,
                  ${excludedSql('pdc.staff_id', 'pc.client_id')} AS excluded,
                  ${genderBlockedSql('pdc.staff_id', 'pc.client_id')} AS gender_rule
             FROM program_day_clients pdc
             JOIN program_days d ON d.id = pdc.day_id AND d.deleted_at IS NULL
             JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
             JOIN staff st ON st.id = pdc.staff_id
             JOIN clients c ON c.id = pc.client_id
             JOIN services sv ON sv.id = pdc.service_id
            WHERE d.program_id = $1 AND pdc.deleted_at IS NULL
              AND pc.billing = 'session'
              AND NOT ${isBookedSql('pdc.clockify_entry_id', 'c.workspace_id')}
            ORDER BY d.on_date, d.start_time, pdc.id`,
          [id, config.timeZone],
        )
      ).rows;

      const tasks: BookTask[] = [
        ...staffRows.map((r) => ({ kind: 'staff' as const, ...r })),
        ...clientRows.map((r) => ({ kind: 'client' as const, ...r })),
      ];

      const spans = new Map(tasks.map((t) => [t.id, localSpan(t.start_at, t.end_at, config.timeZone)]));
      const dates = [...spans.values()].map((s) => s.date).sort();
      const closedDays = dates.length ? await loadClosedDays(db, dates[0]!, dates[dates.length - 1]!) : [];

      // New entries start with the status field's default; if it can't be read, the field is left out.
      const defaultStatuses = new Map<string, Promise<string | null>>();
      const defaultStatusOf = (w: string) => {
        let p = defaultStatuses.get(w);
        if (!p) {
          p = fetchStatusOptions(api, w, config.clockify.statusFieldId)
            .then((o) => o.defaultValue)
            .catch(() => null);
          defaultStatuses.set(w, p);
        }
        return p;
      };

      // Clockify's active project and task lists, fetched once per workspace / project for this run.
      const projectLists = new Map<string, Promise<{ id: string; name: string }[]>>();
      const taskLists = new Map<string, Promise<{ id: string; name: string }[]>>();
      const projectsOf = (w: string) => projectLists.get(w) ?? (projectLists.set(w, api.listProjects(w)), projectLists.get(w)!);
      const tasksOf = (w: string, p: string) => taskLists.get(`${w}|${p}`) ?? (taskLists.set(`${w}|${p}`, api.listTasks(w, p)), taskLists.get(`${w}|${p}`)!);

      const fail = async (t: BookTask, code: string) => {
        errors.set(code, (errors.get(code) ?? 0) + 1);
        await db.query(
          t.kind === 'staff'
            ? `UPDATE program_day_staff SET book_error = $2, book_error_at = now(), updated_by = $3 WHERE id = $1`
            : `UPDATE program_day_clients SET book_error = $2, book_error_at = now(), updated_by = $3 WHERE id = $1`,
          [t.id, code, userId],
        );
      };
      const clearOldEntry = (t: BookTask) =>
        db.query(
          t.kind === 'staff'
            ? `UPDATE program_day_staff SET clockify_entry_id = NULL, updated_by = $2 WHERE id = $1 AND clockify_entry_id = $3`
            : `UPDATE program_day_clients SET clockify_entry_id = NULL, updated_by = $2 WHERE id = $1 AND clockify_entry_id = $3`,
          [t.id, userId, t.old_clockify_entry_id],
        );
      const link = (t: BookTask, entryId: string) =>
        db.query(
          t.kind === 'staff'
            ? `UPDATE program_day_staff SET clockify_entry_id = $2, book_error = NULL, book_error_at = NULL, updated_by = $3 WHERE id = $1 AND clockify_entry_id IS NULL`
            : `UPDATE program_day_clients SET clockify_entry_id = $2, book_error = NULL, book_error_at = NULL, updated_by = $3 WHERE id = $1 AND clockify_entry_id IS NULL`,
          [t.id, entryId, userId],
        );

      const one = async (t: BookTask) => {
        // Explicit code guard: prepaid clients NEVER create, link or touch anything in Clockify.
        if (t.kind === 'client' && t.billing !== 'session') return;

        // Clockify may have saved an unconfirmed entry: wait for a successful sync that started after it was marked.
        if (t.book_error === 'unconfirmed' && !t.synced_since_error) {
          errors.set('unconfirmed', (errors.get('unconfirmed') ?? 0) + 1);
          return;
        }

        // If the previously linked entry was deleted in Clockify, clear it before booking again.
        if (t.old_clockify_entry_id !== null) await clearOldEntry(t);

        if (t.excluded) return fail(t, 'client_excluded');
        if (t.gender_rule) return fail(t, 'gender_rule');
        if (t.workspace_id !== t.project_workspace_id) return fail(t, 'client_not_in_clockify');

        let project: { id: string; name: string } | undefined;
        let clockifyTask: { id: string; name: string } | undefined;
        try {
          project = (await projectsOf(t.workspace_id)).find((p) => p.id === t.project_id);
          if (project) clockifyTask = (await tasksOf(t.workspace_id, project.id)).find((tk) => tk.name === t.service_name);
        } catch (err) {
          if (!(err instanceof ClockifyError)) throw err;
          return fail(t, 'clockify_failed');
        }
        if (!project) return fail(t, 'client_not_in_clockify');
        if (!clockifyTask) return fail(t, 'service_not_on_project');

        const status = await defaultStatusOf(t.workspace_id);
        const res = await bookSession({
          db,
          api,
          req,
          workspaceId: t.workspace_id,
          workspaceIds: ws,
          staff: { clockifyUserId: t.clockify_user_id, name: t.staff_name },
          project,
          task: clockifyTask,
          tags: t.kind === 'staff' && prog.clockify_tag_id ? [{ id: prog.clockify_tag_id, name: prog.clockify_tag_name ?? '' }] : [],
          billable: true,
          start: t.start_at,
          end: t.end_at,
          location: prog.location,
          room: prog.room,
          customFields:
            status && config.clockify.statusFieldId ? [...customFields, { customFieldId: config.clockify.statusFieldId, value: status }] : customFields,
          status,
          closed: closedAt(closedDays, spans.get(t.id)!, prog.location),
          checkRoom: false,
          onCreated: async (createdEntry) => {
            await link(t, createdEntry.id);
          },
          auditMetadata: {
            programId: id,
            programDayId: t.day_id,
            ...(t.kind === 'staff' ? { programDayStaffId: t.id } : { programDayClientId: t.id }),
          },
        });

        if (res.status === 'duplicate') {
          try {
            await link(t, res.entry.clockifyId);
            matched++;
          } catch (err) {
            if ((err as { code?: string }).code !== '23505') throw err;
            await fail(t, 'already_linked');
          }
          return;
        }
        if (res.status === 'failed') return fail(t, res.code);
        created++;
      };

      const queue = [...tasks];
      let firstErr: unknown;
      let aborted = false;
      await Promise.allSettled(
        Array.from({ length: Math.min(BOOK_CONCURRENCY, queue.length) }, async () => {
          while (!aborted) {
            const t = queue.shift();
            if (t === undefined) break;
            try {
              await one(t);
            } catch (err) {
              if (!aborted) {
                aborted = true;
                firstErr = err;
              }
              return;
            }
          }
        }),
      );
      if (aborted) throw firstErr;
    } finally {
      await db.query(`UPDATE programs SET booking_at = NULL WHERE id = $1`, [id]);
    }

    const failed = [...errors.values()].reduce((a, b) => a + b, 0);
    await writeAudit(db, {
      ...auditContext(req),
      action: 'program.booked',
      outcome: created + matched > 0 || failed === 0 ? 'success' : 'failure',
      entityType: 'programs',
      entityId: id,
      metadata: { created, matched, failed },
    });
    if ((created > 0 || errors.has('unconfirmed')) && jobs) {
      await jobs.requestClockifySync(userId, { delaySeconds: RESYNC_DELAY_SECONDS }).catch((err: Error) => {
        req.log.warn({ err: { message: err.message } }, 'clockify: could not queue a sync after booking a program');
      });
    }

    const detail = await loadDetail(db, config, req, id);
    return { detail, created, matched, failed, errors: [...errors].map(([code, count]) => ({ code, count })) };
  });
}
