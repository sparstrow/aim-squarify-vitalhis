import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  APPOINTMENT_READ_PERMISSIONS,
  can,
  canAll,
  isProgramWarningNote,
  programClientLeaveSchema,
  programWeeklyChangeSchema,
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
  type ProgramWarning,
  type ProgramWeekly,
  type ProgramWeeklyPreview,
  type ProgramWeeklyResult,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { ownSessionsUserId, seesBillable } from '../auth/scope.ts';
import type { ClockifyClient } from '../clockify/client.ts';
import type { Jobs } from '../jobs/index.ts';
import { autoSessionsOn } from '../lib/add-standing.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { loadClinicSettings, loadStatusBilling } from '../lib/clinic-settings.ts';
import { HttpError } from '../lib/errors.ts';
import { clientExcluded, isExcluded } from '../lib/exclusions.ts';
import { genderBlocked, isGenderBlocked } from '../lib/gender-rule.ts';
import { bookingRunning, bookProgram, isBookedSql, LIVE_BOOKING_CLAIM_SQL, programNotFound, weeklyDaysFrom } from '../lib/program-booking.ts';
import { checkProgram } from '../lib/program-checks.ts';
import { addComingDates, changeWeekly, loadWeekly, rehearseWeeklyEdit, skippedDates, tryOut, type WeeklyEdit, type WeeklyProgram } from '../lib/program-weeks.ts';
import { isoWeekday } from '../lib/standing-scope.ts';

/**
 * Programs & events (step 1): camps and multi-day group programs. Each day has therapists (one
 * Clockify entry per therapist per day on a shared project) and clients, marked per program as
 * prepaid, regular session, or null (not chosen yet). Booking to Clockify is in lib/program-booking.ts,
 * programs that repeat every week in lib/program-weeks.ts.
 *
 * PHI: every read and write is audited with ids and counts only (never names or labels). Callers
 * without `billing.status` never receive or set client billing fields; therapists with only
 * `appointments.read_own` see only the programs and days they are assigned to, with no billing or
 * Clockify booking internals.
 */

const idParams = z.object({ id: z.string().uuid() });
const clientIdParams = z.object({ clientId: z.string().uuid() });
const programClientParams = z.object({ id: z.string().uuid(), clientId: z.string().uuid() });
const detailQuery = z.object({ earlier: z.enum(['true', 'false']).optional() });

const badChoice = (msg = 'Pick one of the active choices from the list.') => new HttpError(400, 'bad_choice', msg);
const billingOnly = () => new HttpError(403, 'billing_only', 'Your access doesn’t include whether sessions are billable.');
const bookedError = (msg: string) => new HttpError(409, 'booked', msg);

const BOOKED_DAY_MSG = 'This day is already booked. Delete its session first.';
const BOOKED_PROGRAM_MSG = 'This program is already booked. Delete its session first.';
const RESYNC_DELAY_SECONDS = 20;
/** Earlier dates of a weekly program shown at once, newest first. */
const EARLIER_DAYS_MAX = 60;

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
  staff_id: string | null;
  service_id: string | null;
  service_name: string | null;
  left_on: string | null;
}

interface SummaryRow {
  weekday: number | null;
  weekly_start: string;
  weekly_minutes: number;
  weekly_ends_on: string | null;
  lead_name: string;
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
 * SQL condition: program client `pc` is on the list. In a weekly program someone who left stays on it
 * while a date from $`from` on still has them. $`today`: the clinic's date; null for a program on set dates.
 */
const onListSql = (today: number, from: number) => `(pc.left_on IS NULL OR pc.left_on > $${today}::date OR EXISTS (
  SELECT 1 FROM program_day_clients _l JOIN program_days _d ON _d.id = _l.day_id AND _d.deleted_at IS NULL
   WHERE _l.program_client_id = pc.id AND _l.deleted_at IS NULL AND _d.on_date >= $${from}::date))`;

/**
 * Load a program detail tailored to the caller's permissions and scope. Throws 404 if missing or outside
 * scope. A weekly program has its dates from this week on; `earlier` reads the ones before (nothing to check there).
 */
async function loadDetail(q: DbClient, config: Config, req: FastifyRequest, programId: string, earlier = false): Promise<ProgramDetail> {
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
  if (!prog) throw programNotFound();

  const pattern = await loadWeekly(q, programId);
  const daysFrom = pattern ? weeklyDaysFrom(config.timeZone) : null;
  const ownDays = `d.program_id = $1 AND d.deleted_at IS NULL AND ($2::uuid IS NULL OR ${ownDaySql(2)})`;
  const past = earlier && daysFrom !== null;
  const { rows: dayRows } = await q.query<DayRow>(
    `SELECT d.id, to_char(d.on_date, 'YYYY-MM-DD') AS on_date, left(d.start_time::text, 5) AS start_time, d.minutes, d.label
       FROM program_days d
      WHERE ${ownDays} AND ($3::date IS NULL OR d.on_date ${past ? '<' : '>='} $3::date)
      ORDER BY d.on_date${past ? ' DESC' : ''}, d.start_time, d.id${past ? ` LIMIT ${EARLIER_DAYS_MAX}` : ''}`,
    [programId, ownUserId, daysFrom],
  );
  if (isOwnOnly && dayRows.length === 0) throw programNotFound();

  const dayIds = dayRows.map((d) => d.id);
  const staffByDay = new Map<string, ProgramDayStaff[]>();
  const clientsByDay = new Map<string, ProgramDayClient[]>();
  const checks =
    canEdit && !isOwnOnly && !past && dayIds.length > 0
      ? await checkProgram(q, config.clockify.workspaceIds, config.timeZone, programId, prog.location, canSeeBilling, { from: daysFrom })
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
      `SELECT pc.id, pc.client_id, c.name, pc.billing, pc.staff_id, pc.service_id, sv.name AS service_name, to_char(pc.left_on, 'YYYY-MM-DD') AS left_on
         FROM program_clients pc
         JOIN clients c ON c.id = pc.client_id
         LEFT JOIN services sv ON sv.id = pc.service_id
        WHERE pc.program_id = $1 AND pc.deleted_at IS NULL AND ${onListSql(2, 3)}
        ORDER BY lower(c.name), pc.client_id`,
      [programId, clinicToday(config.timeZone), daysFrom],
    );
    clients = rows.map((r) => ({
      clientId: r.client_id,
      name: r.name,
      ...(canSeeBilling ? { billing: r.billing, ...(pattern ? { staffId: r.staff_id, serviceId: r.service_id, serviceName: r.service_name } : {}) } : {}),
      ...(pattern ? { leftOn: r.left_on } : {}),
    }));
  }

  let weekly: ProgramWeekly | null = null;
  if (pattern) {
    const { rows } = await q.query<{ name: string; active: boolean; earlier: number }>(
      `SELECT st.name, st.active AND st.deleted_at IS NULL AS active, (SELECT count(*)::int FROM program_days d WHERE ${ownDays} AND d.on_date < $3::date) AS earlier
         FROM staff st WHERE st.id = $4`,
      [programId, ownUserId, daysFrom, pattern.leadStaffId],
    );
    weekly = {
      weekday: pattern.weekday,
      start: pattern.start,
      minutes: pattern.minutes,
      startsOn: pattern.startsOn,
      endsOn: pattern.endsOn,
      lead: { staffId: pattern.leadStaffId, name: rows[0]!.name, active: rows[0]!.active },
      daysFrom: daysFrom!,
      earlierDays: rows[0]!.earlier,
      ...(await skippedDates(q, config, pattern)),
      ...(canEdit ? { jobOn: await autoSessionsOn(q), bookWeekly: pattern.bookWeekly } : {}),
    };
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
    weekly,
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
    action: 'programs.viewed' | 'program.viewed' | 'program.options_viewed' | 'program.created' | 'program.updated' | 'program.deleted' | 'program.weekly_previewed',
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

  async function assertActiveStaff(q: DbClient, staffId: string) {
    const { rowCount } = await q.query(`SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND active AND workspace_id = ANY($2::text[])`, [staffId, ws]);
    if (!rowCount) throw badChoice();
  }

  const queueSync = async (req: FastifyRequest, after: string) => {
    if (!jobs) return;
    await jobs.requestClockifySync(req.auth!.user.id, { delaySeconds: RESYNC_DELAY_SECONDS }).catch((err: Error) => {
      req.log.warn({ err: { message: err.message } }, `clockify: could not queue a sync after ${after}`);
    });
  };

  async function hasBookedStaff(q: DbClient, programId: string, from: string | null = null): Promise<boolean> {
    const { rowCount } = await q.query(
      `SELECT 1
         FROM program_days d
         JOIN program_day_staff pds ON pds.day_id = d.id AND pds.deleted_at IS NULL
         JOIN staff st ON st.id = pds.staff_id
        WHERE d.program_id = $1 AND d.deleted_at IS NULL AND ($2::date IS NULL OR d.on_date >= $2::date)
          AND ${isBookedSql('pds.clockify_entry_id', 'st.workspace_id')}
        LIMIT 1`,
      [programId, from],
    );
    return !!rowCount;
  }

  async function hasBookedClient(q: DbClient, programId: string, from: string | null = null): Promise<boolean> {
    const { rowCount } = await q.query(
      `SELECT 1
         FROM program_days d
         JOIN program_day_clients pdc ON pdc.day_id = d.id AND pdc.deleted_at IS NULL
         JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
         JOIN clients c ON c.id = pc.client_id
        WHERE d.program_id = $1 AND d.deleted_at IS NULL AND ($2::date IS NULL OR d.on_date >= $2::date)
          AND ${isBookedSql('pdc.clockify_entry_id', 'c.workspace_id')}
        LIMIT 1`,
      [programId, from],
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
          WHERE d.deleted_at IS NULL AND (p.weekday IS NULL OR d.on_date >= $2::date)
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
         SELECT pc.program_id, count(*)::int AS roster_count
           FROM program_clients pc
          WHERE pc.deleted_at IS NULL AND (pc.left_on IS NULL OR pc.left_on > $3::date)
          GROUP BY pc.program_id
       )
       SELECT p.id, p.name,
              da.first_date, da.last_date,
              coalesce(da.day_count, 0) AS day_count,
              coalesce(sa.staff_count, 0) AS staff_count,
              CASE WHEN $1::uuid IS NULL THEN coalesce(ra.roster_count, 0) ELSE coalesce(cda.day_client_count, 0) END AS client_count,
              coalesce(sa.staff_slots, 0) AS staff_slots,
              coalesce(sa.staff_booked, 0) AS staff_booked,
              coalesce(cda.client_session_slots, 0) AS client_session_slots,
              coalesce(cda.client_session_booked, 0) AS client_session_booked,
              p.weekday::int AS weekday, left(p.weekly_start::text, 5) AS weekly_start, p.weekly_minutes,
              to_char(p.weekly_ends_on, 'YYYY-MM-DD') AS weekly_ends_on, ls.name AS lead_name
         FROM programs p
         LEFT JOIN staff ls ON ls.id = p.lead_staff_id
         LEFT JOIN day_agg da ON da.program_id = p.id
         LEFT JOIN staff_agg sa ON sa.program_id = p.id
         LEFT JOIN client_day_agg cda ON cda.program_id = p.id
         LEFT JOIN roster_agg ra ON ra.program_id = p.id
        WHERE p.deleted_at IS NULL
          AND ($1::uuid IS NULL OR da.day_count > 0)
        ORDER BY p.weekday IS NOT NULL AND (p.weekly_ends_on IS NULL OR p.weekly_ends_on >= $3::date) DESC, da.first_date DESC NULLS FIRST, p.created_at DESC, lower(p.name)`,
      [ownUserId, weeklyDaysFrom(config.timeZone), clinicToday(config.timeZone)],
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
        weekly: r.weekday === null ? null : { weekday: r.weekday, start: r.weekly_start, minutes: r.weekly_minutes, endsOn: r.weekly_ends_on, leadName: r.lead_name },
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
    const groupAccounts = new Set((await loadClinicSettings(db)).groupStaffIds);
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
      staff: staff.rows.map((r) => ({ ...r, group: groupAccounts.has(r.id) })),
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
    const earlier = detailQuery.parse(req.query).earlier === 'true';
    const detail = await loadDetail(db, config, req, id, earlier);
    await audit(req, db, 'program.viewed', id, {
      ...(earlier ? { earlier } : {}),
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
      const w = input.weekly;
      if (w) await assertActiveStaff(tx, w.leadStaffId);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO programs (name, client_id, service_id, clockify_tag_id, clockify_tag_name, location, room, created_by, updated_by,
                               weekday, weekly_start, weekly_minutes, weekly_starts_on, weekly_ends_on, lead_staff_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $10::time, $11, $12, $13, $14)
         RETURNING id`,
        [
          input.name,
          input.clientId,
          input.serviceId,
          input.tagId,
          input.tagName,
          input.location,
          input.room,
          req.auth!.user.id,
          ...(w ? [w.weekday, w.start, w.minutes, w.startsOn, w.endsOn, w.leadStaffId] : [null, null, null, null, null, null]),
        ],
      );
      const programId = rows[0]!.id;
      await audit(req, tx, 'program.created', programId, {
        hasProject: input.clientId !== null,
        hasService: input.serviceId !== null,
        hasTag: input.tagId !== null || input.tagName !== null,
        hasLocation: input.location !== null,
        hasRoom: input.room !== null,
        weekly: w !== null,
      });
      const pattern = await loadWeekly(tx, programId);
      if (pattern) await addComingDates(tx, config, pattern, auditContext(req));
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
      if (!before) throw programNotFound();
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

      // A weekly program's earlier dates keep the details they had: only the coming ones count.
      const from = (await loadWeekly(tx, id)) ? clinicToday(config.timeZone) : null;
      if (changed.some((k) => k !== 'name')) {
        if (await hasBookedStaff(tx, id, from)) throw bookedError(BOOKED_PROGRAM_MSG);
      }
      if (changed.some((k) => k === 'location' || k === 'room')) {
        if (await hasBookedClient(tx, id, from)) throw bookedError(BOOKED_PROGRAM_MSG);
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
      if (!rows[0]) throw programNotFound();
      if (rows[0].booking_running) throw bookingRunning();

      const weekly = await loadWeekly(tx, id);
      if (weekly && ((await hasBookedStaff(tx, id)) || (await hasBookedClient(tx, id)))) {
        throw bookedError('This group has booked sessions, so it can’t be deleted. Set its last date instead.');
      }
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
        input.clients.some((c) => c.billing !== undefined || c.staffId !== undefined || c.serviceId !== undefined) ||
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
      if (!prog) throw programNotFound();
      if (prog.booking_running) throw bookingRunning();
      if (prog.version !== input.version) {
        throw new HttpError(409, 'changed', 'Someone else changed this program. Reload the page and try again.');
      }

      // A weekly program is saved from the date its page starts at. What came before is history: never read, never changed.
      const weekly = await loadWeekly(tx, id);
      const today = clinicToday(config.timeZone);
      const from = weekly ? (input.daysFrom ?? weeklyDaysFrom(config.timeZone)) : null;
      if (from !== null && input.days.some((d) => d.date < from)) throw badChoice('Earlier dates can’t be changed here.');

      const { rows: existingClients } = await tx.query<{
        id: string;
        client_id: string;
        billing: ProgramBilling | null;
        staff_id: string | null;
        service_id: string | null;
        on_list: boolean;
      }>(
        `SELECT pc.id, pc.client_id, pc.billing, pc.staff_id, pc.service_id, ${onListSql(2, 3)} AS on_list
           FROM program_clients pc WHERE pc.program_id = $1 AND pc.deleted_at IS NULL`,
        [id, today, from],
      );
      const existingClientByClientId = new Map(existingClients.map((c) => [c.client_id, c]));

      const { rows: existingDays } = await tx.query<DayRow>(
        `SELECT id, to_char(on_date, 'YYYY-MM-DD') AS on_date, left(start_time::text, 5) AS start_time, minutes, label
           FROM program_days WHERE program_id = $1 AND deleted_at IS NULL AND ($2::date IS NULL OR on_date >= $2::date)`,
        [id, from],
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

      // Weekly programs: what each new date of a regular session client starts with (no therapist: the lead).
      const eachWeek = new Map(
        input.clients.map((c) => {
          const prev = existingClientByClientId.get(c.clientId);
          const session = weekly !== null && effectiveBilling.get(c.clientId) === 'session';
          return [
            c.clientId,
            {
              staffId: session ? (c.staffId === undefined ? (prev?.staff_id ?? null) : c.staffId) : null,
              serviceId: session ? (c.serviceId === undefined ? (prev?.service_id ?? null) : c.serviceId) : null,
            },
          ] as const;
        }),
      );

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
      for (const w of eachWeek.values()) {
        if (w.staffId) allStaffIds.add(w.staffId);
        if (w.serviceId) allServiceIds.add(w.serviceId);
      }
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
        for (const [cid, w] of eachWeek) {
          if (w.staffId && !byId.get(w.staffId)?.active && existingClientByClientId.get(cid)?.staff_id !== w.staffId) throw badChoice();
        }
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
        for (const [cid, w] of eachWeek) {
          if (w.serviceId && !byId.get(w.serviceId)?.active && existingClientByClientId.get(cid)?.service_id !== w.serviceId) throw badChoice();
        }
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

      // The same for who each new date starts with: a new pair is refused.
      if (weekly) {
        for (const [cid, w] of eachWeek) {
          if (effectiveBilling.get(cid) !== 'session') continue;
          const prev = existingClientByClientId.get(cid);
          if (prev?.on_list && prev.billing === 'session' && prev.staff_id === w.staffId) continue;
          await assertPairAllowed(tx, w.staffId ?? weekly.leadStaffId, cid);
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
      const removedProgramClientIds = existingClients.filter((c) => c.on_list && !nextRosterSet.has(c.client_id)).map((c) => c.id);
      if (weekly && removedProgramClientIds.length > 0) {
        // They stay on the dates they came. The coming ones are changed with their days, below.
        await tx.query(`UPDATE program_clients SET left_on = $2::date, updated_by = $3 WHERE id = ANY($1::uuid[])`, [removedProgramClientIds, today, userId]);
      } else if (removedProgramClientIds.length > 0) {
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
        const { staffId, serviceId } = eachWeek.get(c.clientId)!;
        if (prev) {
          programClientIdByClientId.set(c.clientId, prev.id);
          if (prev.billing !== billing) billingChangedClientIds.add(c.clientId);
          if (prev.billing !== billing || prev.staff_id !== staffId || prev.service_id !== serviceId || !prev.on_list) {
            // Someone who left and is added again is back in the group.
            await tx.query(`UPDATE program_clients SET billing = $2, staff_id = $3, service_id = $4, left_on = CASE WHEN $5 THEN left_on END, updated_by = $6 WHERE id = $1`, [
              prev.id,
              billing,
              staffId,
              serviceId,
              prev.on_list,
              userId,
            ]);
          }
        } else {
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO program_clients (program_id, client_id, billing, staff_id, service_id, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
            [id, c.clientId, billing, staffId, serviceId, userId],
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
            `INSERT INTO program_days (program_id, on_date, start_time, minutes, label, created_by, updated_by, weekly_on)
             VALUES ($1, $2, $3::time, $4, $5, $6, $6, $7::date) RETURNING id`,
            // On the group's own weekday (a date put back) it's one of the weekly ones, and follows its changes.
            [id, inputDay.date, inputDay.start, inputDay.minutes, inputDay.label, userId, weekly && isoWeekday(inputDay.date) === weekly.weekday ? inputDay.date : null],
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

  // ─── Programs that repeat every week ───

  /** Refuses a therapist who can't be booked with a client (clients to avoid, the gender rule). */
  async function assertPairAllowed(q: DbClient, staffId: string, clientId: string) {
    if (await isExcluded(q, staffId, clientId)) throw clientExcluded();
    if (await isGenderBlocked(q, staffId, clientId)) throw genderBlocked();
  }

  /** Whether this person may delete booked sessions and book them again. */
  const canReplace = (req: FastifyRequest) => clockify !== null && canAll(req.auth!.user.permissions, ['appointments.delete', 'schedule.publish', 'billing.status']);

  /** The checks before an edit, on the locked program: its version, and the choices in it. */
  const checkEdit = (req: FastifyRequest, version: string, edit: WeeklyEdit) => async (tx: DbClient, p: WeeklyProgram) => {
    if (p.version !== version) throw new HttpError(409, 'changed', 'Someone else changed this program. Reload the page and try again.');
    if (edit.kind === 'leave') {
      const { rowCount } = await tx.query(`SELECT 1 FROM program_clients WHERE program_id = $1 AND client_id = $2 AND deleted_at IS NULL`, [p.id, edit.clientId]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'This client isn’t in the group any more. Reload the page.');
      return;
    }
    if (edit.next.leadStaffId === p.leadStaffId) return;
    await assertActiveStaff(tx, edit.next.leadStaffId);
    const { rows } = await tx.query<{ client_id: string }>(
      `SELECT client_id FROM program_clients WHERE program_id = $1 AND deleted_at IS NULL AND billing = 'session' AND staff_id IS NULL AND (left_on IS NULL OR left_on > $2::date)`,
      [p.id, clinicToday(config.timeZone)],
    );
    for (const r of rows) await assertPairAllowed(tx, edit.next.leadStaffId, r.client_id);
  };

  const patternEdit = (body: unknown) => {
    const { version, booked, ...next } = programWeeklyChangeSchema.parse(body);
    return { version, booked, edit: { kind: 'pattern', next } satisfies WeeklyEdit };
  };
  const leaveEdit = (clientId: string, body: unknown) => {
    const { version, booked, from } = programClientLeaveSchema.parse(body);
    // Dates that are over are never changed.
    const today = clinicToday(config.timeZone);
    return { version, booked, edit: { kind: 'leave', clientId, from: from !== null && from < today ? today : from } satisfies WeeklyEdit };
  };

  /** What an edit does to the coming dates: tried out in a transaction that is undone, so the warnings are the real ones. */
  async function previewEdit(req: FastifyRequest, id: string, version: string, edit: WeeklyEdit): Promise<ProgramWeeklyPreview> {
    const canBill = seesBillable(req);
    const { noticeHours } = await loadStatusBilling(db);
    const body = await tryOut(db, async (tx): Promise<ProgramWeeklyPreview> => {
      const p = await loadWeekly(tx, id, true);
      if (!p) throw new HttpError(409, 'not_weekly', 'This program doesn’t repeat every week.');
      await checkEdit(req, version, edit)(tx, p);
      const { changes, added, gone } = await rehearseWeeklyEdit(tx, config, p, edit, auditContext(req));
      const location = edit.kind === 'pattern' ? edit.next.location : p.location;
      const checks = edit.kind === 'pattern' && changes.length ? await checkProgram(tx, ws, config.timeZone, id, location, canBill, { from: clinicToday(config.timeZone), gone }) : null;
      const names = new Map(
        checks
          ? (
              await tx.query<{ id: string; name: string }>(
                `SELECT st.id, st.name FROM staff st JOIN program_day_staff x ON x.staff_id = st.id JOIN program_days d ON d.id = x.day_id WHERE d.program_id = $1
                 UNION SELECT c.id, c.name FROM clients c JOIN program_clients pc ON pc.client_id = c.id WHERE pc.program_id = $1`,
                [id],
              )
            ).rows.map((r) => [r.id, r.name])
          : [],
      );
      const warningsOf = (dayId: string) =>
        [checks?.staffWarnings, checks?.clientWarnings].flatMap((m) =>
          [...(m ?? new Map<string, ProgramWarning[]>())].flatMap(([key, list]) =>
            key.startsWith(`${dayId}|`) ? list.filter((w) => !isProgramWarningNote(w)).map((warning) => ({ name: names.get(key.slice(dayId.length + 1)) ?? '', warning })) : [],
          ),
        );
      return {
        days: changes.map((c) => ({
          date: c.day.date,
          start: c.day.start,
          minutes: c.day.minutes,
          to: c.to,
          booked: c.booked.length > 0,
          sessions: canBill ? c.booked.length : null,
          late: c.booked.length > 0 && c.day.start_at.getTime() - Date.now() < noticeHours * 3_600_000,
          warnings: c.to ? warningsOf(c.day.id) : [],
        })),
        added,
        noticeHours,
        canReplace: canReplace(req),
      };
    });
    await audit(req, db, 'program.weekly_previewed', id, { change: edit.kind, days: body.days.length, booked: body.days.filter((d) => d.booked).length, added: body.added.length });
    return body;
  }

  async function saveEdit(req: FastifyRequest, id: string, { version, booked, edit }: { version: string; booked?: 'replace' | 'keep'; edit: WeeklyEdit }): Promise<ProgramWeeklyResult> {
    const { resync, ...done } = await changeWeekly({ db, config, api: canReplace(req) ? clockify : null }, id, edit, auditContext(req), { booked, check: checkEdit(req, version, edit) });
    if (resync) await queueSync(req, 'changing a weekly program');
    return { ...done, detail: await loadDetail(db, config, req, id) };
  }

  /** Change the weekly pattern (day, time, lead, place, first and last date) from now on. */
  app.post('/api/programs/:id/weekly/preview', { preHandler: plan }, async (req) => {
    const { version, edit } = patternEdit(req.body);
    return previewEdit(req, idParams.parse(req.params).id, version, edit);
  });
  app.put('/api/programs/:id/weekly', { preHandler: plan }, async (req) => saveEdit(req, idParams.parse(req.params).id, patternEdit(req.body)));

  /** A client leaves the group from a date on (null: stays after all). */
  app.post('/api/programs/:id/clients/:clientId/leave/preview', { preHandler: plan }, async (req) => {
    const { id, clientId } = programClientParams.parse(req.params);
    const { version, edit } = leaveEdit(clientId, req.body);
    return previewEdit(req, id, version, edit);
  });
  app.post('/api/programs/:id/clients/:clientId/leave', { preHandler: plan }, async (req) => {
    const { id, clientId } = programClientParams.parse(req.params);
    return saveEdit(req, id, leaveEdit(clientId, req.body));
  });

  /** Add the coming dates now, without waiting for the job (for a clinic that has it switched off). */
  app.post('/api/programs/:id/dates', { preHandler: plan }, async (req): Promise<ProgramDetail> => {
    const { id } = idParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const p = await loadWeekly(tx, id, true);
      if (!p) throw new HttpError(409, 'not_weekly', 'This program doesn’t repeat every week.');
      if (p.bookingRunning) throw bookingRunning();
      await addComingDates(tx, config, p, auditContext(req));
      return loadDetail(tx, config, req, id);
    });
  });

  /** Book all unbooked rows of a program to Clockify (lib/program-booking.ts). */
  app.post('/api/programs/:id/book', { preHandler: [publishPerm, billStatus] }, async (req): Promise<ProgramBookResult> => {
    const { id } = idParams.parse(req.params);
    const input = programBookSchema.parse(req.body);
    if (!clockify) throw new HttpError(409, 'not_configured', 'Clockify isn’t connected, so this program can’t be booked.');
    const { created, matched, failed, errors } = await bookProgram({ db, config, api: clockify }, id, auditContext(req), { version: input.version });
    if (created > 0 || errors.has('unconfirmed')) await queueSync(req, 'booking a program');
    const detail = await loadDetail(db, config, req, id);
    return { detail, created, matched, failed, errors: [...errors].map(([code, count]) => ({ code, count })) };
  });
}
