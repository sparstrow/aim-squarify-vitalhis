import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  can,
  AVAILABILITY_MAX_SCHEDULES,
  HOURS_OUTSIDE_LISTED,
  STAFF_RECENT_DAYS,
  availabilityMinutes,
  availabilityCheckManyQuerySchema,
  availabilityCheckQuerySchema,
  availabilityChecks,
  availabilityConflict,
  canAny,
  closedAt,
  workLocationAt,
  availabilityPreferenceSchema,
  availabilityScheduleInputSchema,
  rangesOverlap,
  staffDetailsUpdateSchema,
  staffWeekHoursUpdateSchema,
  staffBookingStatusUpdateSchema,
  staffClinicStartUpdateSchema,
  staffWorkSettingsUpdateSchema,
  sessionSetting,
  settingMismatch,
  type WorkSetting,
  timeOffInputSchema,
  isAssistantService,
  clashingSessions,
  pairing,
  type DyadRefusal,
  type BookingStatus,
  type LastDayEffects,
  type AvailabilityCheck,
  type AvailabilityCheckMany,
  type TimeOffStatus,
  type Availability,
  type AvailabilityBlock,
  type AvailabilitySaved,
  type AvailabilitySchedule,
  type HoursOutside,
  type HoursPreview,
  type TimeOff,
  type TimeOffKind,
  type TimeOffList,
  type NameRules,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { tellStaff } from '../lib/my-notifications.ts';
import type { Role } from '@vitalhis/shared';
import { processDepartures, type Departure } from '../lib/staff-departures.ts';
import { needAccount } from '../users/invites.ts';
import { approvedSchedules, dropUnusedPrimary, loadHoursRequests, sessionsOutside } from '../lib/hours-requests.ts';
import { STAFF_SELECT, staffNotFound, toStaffMember, type StaffRow } from './staff.ts';
import { clinicToday, localSpan } from '../lib/clinic-time.ts';
import { loadClosedDays } from '../lib/holidays.ts';
import { clientAwayAtSpans } from '../lib/client-time-off.ts';
import { clientsToHandOver } from '../lib/caseload.ts';
import { serviceHoldAtDates } from '../lib/service-hold.ts';
import { countOutside } from '../lib/planned-sessions.ts';
import { notOfferedAtDates } from '../lib/staff-offers.ts';
import { coveredStaffSql, standingStaffAtSpans } from '../lib/session-type.ts';
import { inPlaceSql, timeOffStateSql } from '../lib/time-off-sessions.ts';
import { clientOutsideAtSpans } from '../lib/client-availability.ts';
import { staffHeldAtSpans } from '../lib/schedule-proposals.ts';
import { cancelledSql, loadClinicSettings, loadNameRules, workSettingsSql } from '../lib/clinic-settings.ts';
import { isExcludedInClockify } from '../lib/exclusions.ts';
import { isGenderBlockedInClockify } from '../lib/gender-rule.ts';
import { travelAtSpans } from '../lib/travel-checks.ts';
import { loadDyads } from '../lib/dyad.ts';
import { keptInstead, loadClientFlags } from '../lib/client-flags.ts';

/**
 * Staff profile (/staff/:id): single staff member, weekly availability, and time off.
 * Workforce scheduling data, not PHI; mutations are audited with ids and counts only.
 */

const idParams = z.object({ id: z.string().uuid() });
const scheduleParams = z.object({ id: z.string().uuid(), scheduleId: z.string().uuid() });
const scheduleQuery = z.object({ preview: z.stringbool().default(false) });
const scheduleNotFound = () => new HttpError(404, 'not_found', 'This schedule no longer exists. Reload the page.');
const timeOffParams = z.object({ id: z.string().uuid(), timeOffId: z.string().uuid() });
const timeOffNotFound = () => new HttpError(404, 'not_found', 'This time-off entry no longer exists. Reload the page.');

/** What decides who can be booked for what; the rest of the profile needs staff.edit. */
const SCHEDULING_DETAILS = ['staff.edit', 'staff.scheduling'] as const;

/** Adding, changing and removing time off on a profile: staff editors, and the scheduling team who approve it. */
const TIME_OFF_MANAGE = ['staff.edit', 'time_off.approve'] as const;
/** Adding and changing it: also an account that may only enter it for approval (time_off.edit). */
const TIME_OFF_ENTER = [...TIME_OFF_MANAGE, 'time_off.edit'] as const;
/** What they enter waits for someone else's OK, and they can't say it was given. */
const entersOnly = (req: FastifyRequest) => !canAny(req.auth!.user.permissions, TIME_OFF_MANAGE);
const needsApprover = () => new HttpError(403, 'needs_approval', 'You can enter time off, but someone else has to approve it.');

/** The day it was asked for: today when left out; never after today (clinic time). */
function checkRequestedOn(requestedOn: string | undefined, timeZone: string): string {
  const today = clinicToday(timeZone);
  if (!requestedOn) return today;
  if (requestedOn > today) throw new HttpError(400, 'requested_in_future', 'The day it was asked for can’t be after today.');
  return requestedOn;
}

/** An entered approval day: not after today, not before the day it was asked for. */
function checkApprovedOn(approvedOn: string, requestedOn: string, timeZone: string): string {
  if (approvedOn > clinicToday(timeZone)) throw new HttpError(400, 'approved_in_future', 'The approval date can’t be after today.');
  if (approvedOn < requestedOn) throw new HttpError(400, 'approved_before_asked', 'The approval date can’t be before the day it was asked for.');
  return approvedOn;
}

export interface TimeOffRow {
  id: string;
  kind: TimeOffKind;
  status: TimeOffStatus;
  decided_by: string | null;
  decided_at: Date | null;
  starts_on: string;
  ends_on: string;
  days: number;
  hours: { start: string; end: string }[];
  note: string | null;
  created_at: Date;
  created_by: string | null;
  booked_sessions: number;
  covered_sessions: number;
  declined_sessions: number;
  next_booked_on: string | null;
  requested_on: string;
  notice_days: number;
  approved_on: string | null;
  approved_on_entered: boolean;
}

/** An entry's time blocks as [{ start, end }] ("HH:MM"), earliest first; [] for whole days. */
export const timeOffHoursSql = (alias: string) =>
  `coalesce((SELECT json_agg(json_build_object('start', left(h.start_time::text, 5), 'end', left(h.end_time::text, 5)) ORDER BY h.start_time)
               FROM staff_time_off_hours h WHERE h.time_off_id = ${alias}.id), '[]'::json)`;

/** Time blocks earliest first, as the database returns them. */
const sortHours = (h: readonly { start: string; end: string }[] | undefined) => [...(h ?? [])].sort((a, b) => a.start.localeCompare(b.start)).map(({ start, end }) => ({ start, end }));

/** Replace an entry's time blocks (none = the whole day). */
export async function saveTimeOffHours(tx: DbClient, timeOffId: string, hours: readonly { start: string; end: string }[] | undefined) {
  await tx.query(`DELETE FROM staff_time_off_hours WHERE time_off_id = $1`, [timeOffId]);
  if (!hours?.length) return;
  await tx.query(
    `INSERT INTO staff_time_off_hours (time_off_id, start_time, end_time)
     SELECT $1, u.s::time, u.e::time FROM unnest($2::text[], $3::text[]) AS u(s, e)`,
    [timeOffId, hours.map((h) => `${h.start}:00`), hours.map((h) => `${h.end}:00`)],
  );
}

/** A string literal for SQL (only for config values such as the clinic time zone). */
const sqlLiteral = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * Sessions the staff member has during time off `t` (inside its time blocks when it has any), in
 * clinic time, cancelled ones left out; 0 once it's over. A count only.
 */
const timeOffBookedSql = (timeZone: string, rules: NameRules) => duringTimeOffSql(timeZone, stillToSort(rules));
/** Still theirs: not marked as time off yet, or marked with nothing decided. */
const stillToSort = (rules: NameRules) => `e.clockify_user_id = st.clockify_user_id AND (NOT ${cancelledSql('e', rules)} OR ${timeOffStateSql('e', rules)} = 'undecided')`;
/** Their sessions during time off `t` that somebody else already has, or that moved to another day. */
const timeOffCoveredSql = (timeZone: string, rules: NameRules) =>
  duringTimeOffSql(
    timeZone,
    `((e.clockify_user_id = st.clockify_user_id AND ${timeOffStateSql('e', rules)} IN ('covered', 'moved'))
      OR (e.clockify_user_id IS DISTINCT FROM st.clockify_user_id AND NOT ${cancelledSql('e', rules)} AND ${coveredStaffSql('e')} = st.id AND NOT ${inPlaceSql('e', rules)}))`,
  );
/** Their sessions during time off `t` the family doesn't want covered, or cancelled after it was. */
const timeOffDeclinedSql = (timeZone: string, rules: NameRules) => duringTimeOffSql(timeZone, `e.clockify_user_id = st.clockify_user_id AND ${timeOffStateSql('e', rules)} IN ('declined', 'clinic_cancelled', 'cancelled')`);
/** The first day from today on that they still have a session booked during time off `t`, or null. */
const timeOffNextBookedSql = (timeZone: string, rules: NameRules) =>
  duringTimeOffSql(timeZone, `${stillToSort(rules)} AND e.start_at >= now()`, `to_char(min(e.start_at AT TIME ZONE ${sqlLiteral(timeZone)}), 'YYYY-MM-DD')`, 'NULL');
const duringTimeOffSql = (timeZone: string, whose: string, pick = 'count(*)::int', none = '0') => {
  const tz = sqlLiteral(timeZone);
  const localStart = `(e.start_at AT TIME ZONE ${tz})`;
  const localEnd = `(coalesce(e.end_at, e.start_at + interval '1 minute') AT TIME ZONE ${tz})`;
  return `CASE WHEN t.ends_on < (now() AT TIME ZONE ${tz})::date THEN ${none} ELSE (
      SELECT ${pick}
        FROM staff st
        JOIN clockify_time_entries e ON e.workspace_id = st.workspace_id
             AND e.start_at >= t.starts_on::timestamp AT TIME ZONE ${tz} AND e.start_at < (t.ends_on + 1)::timestamp AT TIME ZONE ${tz}
       WHERE st.id = t.staff_id AND e.deleted_in_source_at IS NULL AND ${whose}
         AND ${localStart}::date BETWEEN t.starts_on AND t.ends_on
         AND (NOT EXISTS (SELECT 1 FROM staff_time_off_hours h WHERE h.time_off_id = t.id)
              OR EXISTS (SELECT 1 FROM staff_time_off_hours h
                          WHERE h.time_off_id = t.id
                            AND ${localStart} < ${localStart}::date + h.end_time
                            AND ${localEnd} > ${localStart}::date + h.start_time))
    ) END`;
};

/** The day time off t was asked for: entered by the team, else the day it was added (clinic time). */
const requestedOnSql = (timeZone: string) => `coalesce(t.requested_on, (t.created_at AT TIME ZONE ${sqlLiteral(timeZone)})::date)`;

/** Columns of staff_time_off t, with who created and decided it (users c and d joined by TIME_OFF_JOINS). */
export const timeOffColumns = (timeZone: string, rules: NameRules) => `t.id, t.kind, t.status,
       to_char(t.starts_on, 'YYYY-MM-DD') AS starts_on,
       to_char(t.ends_on, 'YYYY-MM-DD') AS ends_on,
       (t.ends_on - t.starts_on + 1)::int AS days,
       ${timeOffHoursSql('t')} AS hours,
       ${timeOffBookedSql(timeZone, rules)} AS booked_sessions,
       ${timeOffCoveredSql(timeZone, rules)} AS covered_sessions,
       ${timeOffDeclinedSql(timeZone, rules)} AS declined_sessions,
       ${timeOffNextBookedSql(timeZone, rules)} AS next_booked_on,
       to_char(${requestedOnSql(timeZone)}, 'YYYY-MM-DD') AS requested_on,
       (t.starts_on - ${requestedOnSql(timeZone)})::int AS notice_days,
       CASE WHEN t.status = 'approved' THEN to_char(coalesce(t.approved_on, (t.decided_at AT TIME ZONE ${sqlLiteral(timeZone)})::date), 'YYYY-MM-DD') END AS approved_on,
       (t.status = 'approved' AND t.approved_on IS NOT NULL) AS approved_on_entered,
       t.note, t.created_at, c.name AS created_by, d.name AS decided_by, t.decided_at`;
export const TIME_OFF_JOINS = `LEFT JOIN users c ON c.id = t.created_by LEFT JOIN users d ON d.id = t.decided_by`;

export const toTimeOff = (r: TimeOffRow): TimeOff => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  decidedBy: r.decided_by,
  decidedAt: r.decided_at?.toISOString() ?? null,
  approvedOn: r.approved_on,
  approvedOnEntered: r.approved_on_entered,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  days: r.days,
  hours: r.hours,
  bookedSessions: r.booked_sessions,
  coveredSessions: r.covered_sessions,
  declinedSessions: r.declined_sessions,
  nextBookedOn: r.next_booked_on,
  requestedOn: r.requested_on,
  noticeDays: r.notice_days,
  note: r.note,
  createdAt: r.created_at.toISOString(),
  createdBy: r.created_by,
});

export async function loadTimeOff(db: DbClient, id: string, timeZone: string): Promise<TimeOffRow> {
  const { rows } = await db.query<TimeOffRow>(`SELECT ${timeOffColumns(timeZone, await loadNameRules(db))} FROM staff_time_off t ${TIME_OFF_JOINS} WHERE t.id = $1`, [id]);
  return rows[0]!;
}

/** Locations on sessions in the last year, as Clockify writes them. */
async function sessionLocations(q: DbClient, ws: readonly string[]): Promise<string[]> {
  const { rows } = await q.query<{ location: string }>(
    `SELECT DISTINCT btrim(location) AS location
       FROM clockify_time_entries
      WHERE workspace_id = ANY($1::text[])
        AND deleted_in_source_at IS NULL
        AND start_at >= now() - interval '365 days'
        AND location IS NOT NULL
        AND btrim(location) <> ''`,
    [ws],
  );
  return rows.map((r) => r.location);
}

async function loadAvailability(db: Db, ws: readonly string[], id: string, timeZone: string): Promise<Availability> {
  const { rows: staffRows } = await db.query<{ primary_location: string | null; one_location_per_day: boolean }>(
    `SELECT primary_location, one_location_per_day FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
    [id, ws],
  );
  if (!staffRows[0]) throw staffNotFound();

  const [scheduleRes, blockRes, knownRes] = await Promise.all([
    db.query<{ id: string; label: string | null; starts_on: string | null; ends_on: string | null; locked_until: string | null }>(
      `SELECT id, label, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
              to_char(locked_until, 'YYYY-MM-DD') AS locked_until
         FROM staff_availability_schedules
        WHERE staff_id = $1 AND status = 'approved'
        ORDER BY starts_on NULLS FIRST, created_at`,
      [id],
    ),
    db.query<AvailabilityBlock & { schedule_id: string }>(
      `SELECT schedule_id,
              location,
              weekday,
              left(start_time::text, 5) AS start,
              left(end_time::text, 5) AS "end"
         FROM staff_availability
        WHERE staff_id = $1
        ORDER BY lower(location) NULLS FIRST, location, weekday, start_time`,
      [id],
    ),
    sessionLocations(db, ws),
  ]);

  const known = new Set<string>(knownRes);
  for (const b of blockRes.rows) if (b.location !== null) known.add(b.location);
  const knownLocations = [...known].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()) || a.localeCompare(b));

  const schedules: AvailabilitySchedule[] = scheduleRes.rows.map((r) => ({
    id: r.id,
    label: r.label,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    blocks: blockRes.rows.filter((b) => b.schedule_id === r.id).map(({ location, weekday, start, end }) => ({ location, weekday, start, end })),
    lockedUntil: r.locked_until,
  }));
  const requests = await loadHoursRequests(db, timeZone, `h.staff_id = $2 AND h.status = 'pending'`, [ws, id]);
  return { schedules, primaryLocation: staffRows[0].primary_location, oneLocationPerDay: staffRows[0].one_location_per_day, knownLocations, requests };
}

/**
 * Every schedule of these staff with its weekly hours, for the calendars and the session check.
 * Dates as YYYY-MM-DD; a schedule with no hours is left out (nothing to mark).
 */
type HoursBlock = { weekday: number; start: string; end: string; location: string | null };
export async function loadScheduleHours(db: DbClient, staffIds: readonly string[]): Promise<{ staffId: string; startsOn: string | null; endsOn: string | null; blocks: HoursBlock[] }[]> {
  if (!staffIds.length) return [];
  const { rows } = await db.query<{ staff_id: string; starts_on: string | null; ends_on: string | null; blocks: HoursBlock[] }>(
    `SELECT s.staff_id,
            to_char(s.starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(s.ends_on, 'YYYY-MM-DD') AS ends_on,
            json_agg(json_build_object('weekday', a.weekday, 'start', left(a.start_time::text, 5), 'end', left(a.end_time::text, 5), 'location', a.location)
                     ORDER BY a.weekday, a.start_time) AS blocks
       FROM staff_availability_schedules s
       JOIN staff_availability a ON a.schedule_id = s.id
      WHERE s.staff_id = ANY($1::uuid[]) AND s.status = 'approved'
      GROUP BY s.id
      ORDER BY s.staff_id, s.starts_on NULLS FIRST`,
    [staffIds],
  );
  return rows.map((r) => ({ staffId: r.staff_id, startsOn: r.starts_on, endsOn: r.ends_on, blocks: r.blocks }));
}

/** One of the therapist's sessions overlapping a time being booked. */
interface OverlapRow {
  start_at: Date;
  end_at: Date | null;
  clockify_project_id: string | null;
  task_name: string | null;
  location: string | null;
}

/** For each time: what the overlapping sessions make of a dyad with this client. */
async function dyadAtSpans(
  q: Db,
  workspace: string,
  projectId: string | null,
  overlaps: OverlapRow[][],
  times: { start: string; end: string; service: string | null; location: string | null }[],
): Promise<('ok' | DyadRefusal[] | null)[]> {
  const rules = await loadNameRules(q);
  if (!overlaps.some((o) => o.length)) return times.map(() => null);
  const dyads = await loadDyads(q, [workspace], [], [...overlaps.flat().flatMap((r) => (r.clockify_project_id ? [r.clockify_project_id] : [])), ...(projectId ? [projectId] : [])]);
  return times.map((t, i) => {
    const pair = pairing(
      {
        client: projectId,
        dyad: dyads.ofProject(workspace, projectId),
        assistant: isAssistantService(t.service, rules),
        service: t.service,
        dyadService: dyads.service(workspace, t.service),
        start: Date.parse(t.start),
        end: Date.parse(t.end),
        location: t.location,
      },
      overlaps[i]!.map((r) => ({
        client: r.clockify_project_id,
        dyad: dyads.ofProject(workspace, r.clockify_project_id),
        assistant: isAssistantService(r.task_name, rules),
        service: r.task_name,
        dyadService: dyads.service(workspace, r.task_name),
        start: r.start_at.getTime(),
        end: (r.end_at ?? r.start_at).getTime(),
        location: r.location,
      })),
    );
    if (!pair) return null;
    if (pair.kind === 'dyad') return 'ok';
    return pair.refused.length ? pair.refused : null;
  });
}

export async function staffProfileRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;

  app.get('/api/staff/:id', { preHandler: requirePermission(db, 'staff.read') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { rows } = await db.query<StaffRow>(`${STAFF_SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    if (!rows[0]) throw staffNotFound();
    return toStaffMember(rows[0]);
  });

  /**
   * Header details: full name, job title, clinic start date, career start (years of experience come from it),
   * last day, booking status and status note (full name and the last three kept when left out).
   */
  app.put('/api/staff/:id/details', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const d = staffDetailsUpdateSchema.parse(req.body);
    let autoBooking: BookingStatus | null = null;
    let bookingFrom: BookingStatus | null = null;
    let lastDaySet = false;
    const left: { departed: Departure | null } = { departed: null };
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{
        full_name: string | null;
        job_title: string | null;
        clinic_start_on: string | null;
        career_start_year: number | null;
        career_start_month: number | null;
        last_day: string | null;
        booking_status: BookingStatus;
        status_note: string | null;
        active: boolean;
        account_role: Role | null;
      }>(
        `SELECT full_name, job_title, to_char(clinic_start_on, 'YYYY-MM-DD') AS clinic_start_on, career_start_year, career_start_month,
                to_char(last_day, 'YYYY-MM-DD') AS last_day, booking_status, status_note, active,
                (SELECT u.role FROM users u WHERE u.id = staff.user_id AND u.deleted_at IS NULL) AS account_role
           FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      const cur = rows[0];
      if (!cur) throw staffNotFound();
      const year = d.careerStart?.year ?? null;
      const month = d.careerStart?.month ?? null;
      const fullName = d.fullName === undefined ? cur.full_name : d.fullName;
      const lastDay = d.lastDay === undefined ? cur.last_day : d.lastDay;
      // A new last day closes them to new clients, unless booking was changed in the same save. One
      // already past makes them inactive (below), and an inactive therapist is never bookable.
      const lastDayNew = !!lastDay && lastDay !== cur.last_day;
      // Their account is turned off after it (now, or by the nightly job), so it takes the right to do that. Owner accounts never are.
      if (lastDayNew && cur.account_role && cur.account_role !== 'owner') await needAccount(db, req, cur.account_role);
      lastDaySet = lastDayNew;
      const lastDayPast = lastDayNew && lastDay! < clinicToday(config.timeZone);
      const bookingLeft = d.bookingStatus === undefined || d.bookingStatus === cur.booking_status;
      if (lastDayPast) autoBooking = cur.booking_status !== 'not_bookable' ? 'not_bookable' : null;
      else if (cur.active && lastDayNew && bookingLeft && cur.booking_status === 'open') autoBooking = 'no_new_clients';
      const bookingStatus = autoBooking ?? (cur.active ? (d.bookingStatus ?? cur.booking_status) : 'not_bookable');
      bookingFrom = autoBooking && cur.booking_status;
      const statusNote = d.statusNote === undefined ? cur.status_note : d.statusNote;
      if (lastDay && d.clinicStartOn && lastDay < d.clinicStartOn) throw new HttpError(400, 'bad_dates', 'The last day can’t be before they joined.');
      const changed = [
        ...(fullName !== cur.full_name ? ['fullName'] : []),
        ...(d.jobTitle !== cur.job_title ? ['jobTitle'] : []),
        ...(d.clinicStartOn !== cur.clinic_start_on ? ['clinicStartOn'] : []),
        ...(year !== cur.career_start_year || month !== cur.career_start_month ? ['careerStart'] : []),
        ...(lastDay !== cur.last_day ? ['lastDay'] : []),
        ...(bookingStatus !== cur.booking_status ? ['bookingStatus'] : []),
        ...(statusNote !== cur.status_note ? ['statusNote'] : []),
      ];
      if (!changed.length) return;
      await tx.query(
        `UPDATE staff SET job_title = $2, clinic_start_on = $3::date, career_start_year = $4, career_start_month = $5,
                          last_day = $6::date, booking_status = $7, status_note = $8, full_name = $9
          WHERE id = $1`,
        [id, d.jobTitle, d.clinicStartOn, year, month, lastDay, bookingStatus, statusNote, fullName],
      );
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.details_updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: autoBooking ? { changed, autoBookingStatus: autoBooking } : { changed },
      });
      // A last day already past: act on it now rather than at the next nightly run.
      if (changed.includes('lastDay')) left.departed = (await processDepartures(tx, { timeZone: config.timeZone, workspaceIds: ws, staffId: id, actorUserId: req.auth!.user.id, via: 'save' }))[0] ?? null;
    });
    const { rows } = await db.query<StaffRow>(`${STAFF_SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    const { departed } = left;
    const s = rows[0]!;
    const clients =
      lastDaySet && can(req.auth!.user.permissions, 'schedule.plan')
        ? await clientsToHandOver(db, { id, name: s.name, workspace_id: s.workspace_id, clockify_user_id: s.clockify_user_id, active: s.active, last_day: s.last_day }, clinicToday(config.timeZone), config.timeZone)
        : { handOver: 0, check: 0 };
    const lastDayEffects: LastDayEffects | null =
      bookingFrom || departed || clients.handOver || clients.check ? { bookingFrom, setInactive: !!departed, accountTurnedOff: departed?.accountTurnedOff ?? false, clientsToHandOver: clients.handOver, clientsToCheck: clients.check } : null;
    return { ...toStaffMember(rows[0]!), lastDayEffects };
  });

  /**
   * The day they joined the clinic (their first day with clients) alone, for the assistant connector.
   * The profile's form saves it with the other details. Sessions before it are flagged, never changed.
   */
  app.put('/api/staff/:id/clinic-start', { preHandler: requirePermission(db, SCHEDULING_DETAILS) }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { clinicStartOn } = staffClinicStartUpdateSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ clinic_start_on: string | null; last_day: string | null }>(
        `SELECT to_char(clinic_start_on, 'YYYY-MM-DD') AS clinic_start_on, to_char(last_day, 'YYYY-MM-DD') AS last_day
           FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      const cur = rows[0];
      if (!cur) throw staffNotFound();
      if (clinicStartOn && cur.last_day && cur.last_day < clinicStartOn) throw new HttpError(400, 'bad_dates', 'The last day can’t be before they joined.');
      if (cur.clinic_start_on === clinicStartOn) return;
      await tx.query(`UPDATE staff SET clinic_start_on = $2::date WHERE id = $1`, [id, clinicStartOn]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.details_updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { changed: ['clinicStartOn'] },
      });
    });
    const { rows } = await db.query<StaffRow>(`${STAFF_SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    return toStaffMember(rows[0]!);
  });

  /** Booking status alone. The profile's form saves it with the other details (above). */
  app.put('/api/staff/:id/booking-status', { preHandler: requirePermission(db, SCHEDULING_DETAILS) }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { bookingStatus } = staffBookingStatusUpdateSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ booking_status: BookingStatus; active: boolean }>(
        `SELECT booking_status, active FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      const cur = rows[0];
      if (!cur) throw staffNotFound();
      if (cur.booking_status === bookingStatus) return;
      if (!cur.active) throw new HttpError(409, 'inactive', 'This therapist is inactive, so they can’t be booked. Make them active first.');
      await tx.query(`UPDATE staff SET booking_status = $2 WHERE id = $1`, [id, bookingStatus]);
      await writeAudit(tx, { ...auditContext(req), action: 'staff.details_updated', outcome: 'success', entityType: 'staff', entityId: id, metadata: { changed: ['bookingStatus'] } });
    });
    const { rows } = await db.query<StaffRow>(`${STAFF_SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    return toStaffMember(rows[0]!);
  });

  /**
   * Weekly hours goal (scheduling assistant step 4): min and max hours a week, either null for no
   * limit. Its own save on the profile Overview. Not PHI; audited with the changed field only.
   */
  app.put('/api/staff/:id/week-hours', { preHandler: requirePermission(db, SCHEDULING_DETAILS) }, async (req) => {
    const { id } = idParams.parse(req.params);
    const d = staffWeekHoursUpdateSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ min_week_hours: number | null; max_week_hours: number | null }>(
        `SELECT min_week_hours::float8 AS min_week_hours, max_week_hours::float8 AS max_week_hours
           FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      const cur = rows[0];
      if (!cur) throw staffNotFound();
      if (cur.min_week_hours === d.minWeekHours && cur.max_week_hours === d.maxWeekHours) return;
      await tx.query(`UPDATE staff SET min_week_hours = $2, max_week_hours = $3 WHERE id = $1`, [id, d.minWeekHours, d.maxWeekHours]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.details_updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { changed: ['weekHours'] },
      });
    });
    const { rows } = await db.query<StaffRow>(`${STAFF_SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    return toStaffMember(rows[0]!);
  });

  /**
   * Where they work (scheduling plan step 5): the settings they work in (Clinic, In-home, Online,
   * Community, School). Empty = not set, so nothing is checked. Not PHI; audited with the changed field.
   */
  app.put('/api/staff/:id/work-settings', { preHandler: requirePermission(db, SCHEDULING_DETAILS) }, async (req) => {
    const { id } = idParams.parse(req.params);
    const d = staffWorkSettingsUpdateSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ work_settings: WorkSetting[] }>(
        `SELECT work_settings FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      const cur = rows[0];
      if (!cur) throw staffNotFound();
      if (cur.work_settings.join() === d.workSettings.join()) return;
      await tx.query(`UPDATE staff SET work_settings = $2::text[] WHERE id = $1`, [id, d.workSettings]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.details_updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { changed: ['workSettings'], settings: d.workSettings.length },
      });
    });
    const { rows } = await db.query<StaffRow>(`${STAFF_SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    return toStaffMember(rows[0]!);
  });

  /**
   * The session form's warning: is the session's staff member away (time off), outside their weekly
   * hours or at another location at the new time, and do they have another session then? Returns no
   * names, notes or client data (a count only).
   */
  app.post('/api/staff-availability/check', { preHandler: requirePermission(db, 'appointments.edit') }, async (req) => {
    const settings = await loadClinicSettings(db);
    const rules = settings.nameRules;
    const checks = availabilityChecks(settings);
    const q = availabilityCheckQuerySchema.parse(req.body);
    const { rows } = await db.query<{
      staff_id: string | null;
      workspace_id: string;
      clockify_user_id: string | null;
      clockify_project_id: string | null;
      starts_on: string | null;
      last_day: string | null;
      location: string | null;
      task_name: string | null;
      work_settings: WorkSetting[] | null;
      start_at: Date;
      end_at: Date | null;
    }>(
      `SELECT st.id AS staff_id, e.start_at, e.end_at, e.workspace_id, e.clockify_user_id, e.clockify_project_id, e.location, e.task_name, ${workSettingsSql('st.work_settings')} AS work_settings,
              to_char(st.clinic_start_on, 'YYYY-MM-DD') AS starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day
         FROM clockify_time_entries e
         LEFT JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
        WHERE e.id = $1 AND e.deleted_in_source_at IS NULL AND e.workspace_id = ANY($2::text[])`,
      [q.appointmentId, ws],
    );
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This session no longer exists. Reload the list.');
    if (q.staffId) {
      // The form may change the therapist: check the one picked instead.
      const picked = await db.query<{ id: string; clockify_user_id: string; starts_on: string | null; last_day: string | null; work_settings: WorkSetting[] | null }>(
        `SELECT st.id, st.clockify_user_id, to_char(st.clinic_start_on, 'YYYY-MM-DD') AS starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day, ${workSettingsSql('st.work_settings')} AS work_settings
           FROM staff st WHERE st.id = $1 AND st.workspace_id = $2 AND st.deleted_at IS NULL`,
        [q.staffId, rows[0].workspace_id],
      );
      if (!picked.rows[0]) throw new HttpError(404, 'not_found', 'This therapist can’t be booked. Reload the list.');
      Object.assign(rows[0], { staff_id: picked.rows[0].id, clockify_user_id: picked.rows[0].clockify_user_id, starts_on: picked.rows[0].starts_on, last_day: picked.rows[0].last_day, work_settings: picked.rows[0].work_settings });
    }
    const staffId = rows[0].staff_id;
    // Their other sessions at the new time (this one left out).
    const { rows: sameTime } = await db.query<OverlapRow>(
      `SELECT start_at, end_at, clockify_project_id, task_name, location FROM clockify_time_entries e
        WHERE workspace_id = $1 AND clockify_user_id = $2 AND id <> $3 AND deleted_in_source_at IS NULL AND NOT ${cancelledSql('e', rules)}
          AND start_at < $5 AND coalesce(end_at, start_at) > $4`,
      [rows[0].workspace_id, rows[0].clockify_user_id, q.appointmentId, q.start, q.end],
    );
    const span = localSpan(new Date(q.start), new Date(q.end), config.timeZone);
    // The form's client when it sent one (it may have changed the client), else the session's own.
    const projectId = q.projectId !== undefined ? q.projectId : rows[0].clockify_project_id;
    const overlap = clashingSessions(!!staffId && settings.groupStaffIds.includes(staffId), projectId, sameTime, (r) => r.clockify_project_id);
    const booked = rows[0].clockify_user_id ? overlap.length : 0;
    const [clientAway] = await clientAwayAtSpans(db, rows[0].workspace_id, projectId, [span]);
    const [serviceHold] = await serviceHoldAtDates(db, rows[0].workspace_id, projectId, q.service ?? rows[0].task_name, [span.date]);
    const location = q.location !== undefined ? q.location : rows[0].location;
    const closed = closedAt(await loadClosedDays(db, span.date, span.date), span, location)?.name ?? null;
    const [outsideAvailability] = settings.checkClientAvailability ? await clientOutsideAtSpans(db, rows[0].workspace_id, projectId, [span]) : [false];
    const excluded = !!(rows[0].clockify_user_id && projectId && (await isExcludedInClockify(db, rows[0].workspace_id, rows[0].clockify_user_id, projectId)));
    const genderRule = !!(rows[0].clockify_user_id && projectId && (await isGenderBlockedInClockify(db, rows[0].workspace_id, rows[0].clockify_user_id, projectId)));
    const service = q.service ?? rows[0].task_name;
    const mine = { start: q.start, end: q.end, projectId, service, location: q.location ?? null };
    const [dyad] = await dyadAtSpans(db, rows[0].workspace_id, mine.projectId, [booked ? overlap : []], [mine]);
    const own = rows[0].clockify_project_id;
    const flags = await loadClientFlags(db, [rows[0].workspace_id], [], [own, projectId].filter((p): p is string => !!p));
    const keep = keptInstead(flags.ofProject(rows[0].workspace_id, projectId), staffId, { name: service }, rules, span.date);
    // The family whose session is being changed is the session's own, not one picked in the form.
    // To the minute: the form drops the seconds a timer records.
    const moved = (iso: string, was: Date) => Math.abs(Date.parse(iso) - was.getTime()) >= 60_000;
    const changing = projectId !== own || moved(q.start, rows[0].start_at) || (!!rows[0].end_at && moved(q.end, rows[0].end_at));
    const notice = changing && !!flags.ofProject(rows[0].workspace_id, own)?.notice;
    const [standingStaffId = null] = await standingStaffAtSpans(db, rows[0].workspace_id, projectId, service, [span]);
    // The form's setting when it sent one (it may have changed the service), else the session's own.
    const setting = q.setting !== undefined ? q.setting : sessionSetting(service, rules);
    const [travel] = await travelAtSpans(db, rows[0].workspace_id, rows[0].clockify_user_id, [{ start: new Date(q.start), end: new Date(q.end) }], { location, setting }, config.timeZone, q.appointmentId);
    if (!staffId) return { staffId: null, hoursSet: false, conflict: null, travel: null, booked, dyad: dyad!, keep, notice, clientAway: !!clientAway, serviceHold: serviceHold ?? null, closed, outsideAvailability: !!outsideAvailability, wrongSetting: null, notOffered: null, excluded, genderRule, standingStaffId } satisfies AvailabilityCheck;
    const [schedules, off] = await Promise.all([
      loadScheduleHours(db, [staffId]),
      db.query<{ starts_on: string; ends_on: string; hours: { start: string; end: string }[]; status: TimeOffStatus }>(
        `SELECT to_char(t.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(t.ends_on, 'YYYY-MM-DD') AS ends_on,
                ${timeOffHoursSql('t')} AS hours, t.status
           FROM staff_time_off t
          WHERE t.staff_id = $1 AND t.deleted_at IS NULL AND t.status <> 'declined' AND t.starts_on <= $2::date AND t.ends_on >= $2::date`,
        [staffId, span.date],
      ),
    ]);
    const body: AvailabilityCheck = {
      staffId,
      clientAway: !!clientAway,
      serviceHold: serviceHold ?? null,
      closed,
      outsideAvailability: !!outsideAvailability,
      wrongSetting: settingMismatch(setting, rows[0].work_settings),
      notOffered: (await notOfferedAtDates(db, rows[0].workspace_id, staffId, service, rules, [span.date]))[0] ?? null,
      excluded,
      genderRule,
      hoursSet: !checks.hours || schedules.some((sc) => (sc.startsOn === null || sc.startsOn <= span.date) && (sc.endsOn === null || span.date <= sc.endsOn)),
      conflict: availabilityConflict(
        schedules,
        off.rows.map((t) => ({ startsOn: t.starts_on, endsOn: t.ends_on, hours: t.hours, status: t.status })),
        span,
        q.location,
        { startsOn: rows[0].starts_on, lastDay: rows[0].last_day },
        checks,
      ),
      booked,
      travel: travel ?? null,
      dyad: dyad!,
      keep,
      notice,
      standingStaffId,
    };
    return body;
  });

  /**
   * Booking form: for each time of a new session (or series), is the therapist inside their hours (at
   * that location) and not away, how many sessions do they already have then, and where do their hours
   * put them? Counts only; no names or client data.
   */
  app.post('/api/staff-availability/check-many', { preHandler: requirePermission(db, ['appointments.create', 'appointments.edit']) }, async (req) => {
    const settings = await loadClinicSettings(db);
    const rules = settings.nameRules;
    const checks = availabilityChecks(settings);
    const q = availabilityCheckManyQuerySchema.parse(req.body);
    const {
      rows: [staff],
    } = await db.query<{
      workspace_id: string;
      clockify_user_id: string;
      primary_location: string | null;
      starts_on: string | null;
      last_day: string | null;
      booking_status: BookingStatus;
      work_settings: WorkSetting[];
    }>(
      `SELECT workspace_id, clockify_user_id, primary_location, booking_status, ${workSettingsSql('work_settings')} AS work_settings,
              to_char(clinic_start_on, 'YYYY-MM-DD') AS starts_on, to_char(last_day, 'YYYY-MM-DD') AS last_day
         FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
      [q.staffId, ws],
    );
    if (!staff) throw new HttpError(404, 'not_found', 'This therapist no longer exists. Reload the list.');

    const spans = q.sessions.map((s) => localSpan(new Date(s.start), new Date(s.end), config.timeZone));
    const dates = spans.map((s) => s.date).sort();
    const [schedules, off, booked, closedDays] = await Promise.all([
      loadScheduleHours(db, [q.staffId]),
      db.query<{ starts_on: string; ends_on: string; hours: { start: string; end: string }[]; status: TimeOffStatus }>(
        `SELECT to_char(t.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(t.ends_on, 'YYYY-MM-DD') AS ends_on,
                ${timeOffHoursSql('t')} AS hours, t.status
           FROM staff_time_off t
          WHERE t.staff_id = $1 AND t.deleted_at IS NULL AND t.status <> 'declined' AND t.starts_on <= $3::date AND t.ends_on >= $2::date`,
        [q.staffId, dates[0], dates[dates.length - 1]],
      ),
      db.query<OverlapRow & { i: number }>(
        `SELECT s.i::int AS i, e.start_at, e.end_at, e.clockify_project_id, e.task_name, e.location
           FROM unnest($3::timestamptz[], $4::timestamptz[]) WITH ORDINALITY AS s(st, en, i)
           JOIN clockify_time_entries e
             ON e.workspace_id = $1 AND e.clockify_user_id = $2 AND e.deleted_in_source_at IS NULL AND NOT ${cancelledSql('e', rules)}
            AND e.start_at < s.en AND coalesce(e.end_at, e.start_at) > s.st`,
        [staff.workspace_id, staff.clockify_user_id, q.sessions.map((s) => s.start), q.sessions.map((s) => s.end)],
      ),
      loadClosedDays(db, dates[0]!, dates[dates.length - 1]!),
    ]);
    const timeOff = off.rows.map((t) => ({ startsOn: t.starts_on, endsOn: t.ends_on, hours: t.hours, status: t.status }));
    const employment = { startsOn: staff.starts_on, lastDay: staff.last_day };
    // No new clients: a client counts as theirs once they've had a session with them (any time).
    let bookingNote: AvailabilityCheckMany['bookingNote'] = null;
    if (staff.booking_status === 'not_bookable') bookingNote = 'not_bookable';
    else if (staff.booking_status === 'no_new_clients' && q.projectId) {
      const { rowCount } = await db.query(
        `SELECT 1 FROM clockify_time_entries
          WHERE workspace_id = $1 AND clockify_user_id = $2 AND clockify_project_id = $3 AND deleted_in_source_at IS NULL LIMIT 1`,
        [staff.workspace_id, staff.clockify_user_id, q.projectId],
      );
      if (!rowCount) bookingNote = 'new_client';
    }
    const away = await clientAwayAtSpans(db, staff.workspace_id, q.projectId, spans);
    const holds = await serviceHoldAtDates(db, staff.workspace_id, q.projectId, q.service, spans.map((sp) => sp.date));
    const unoffered = await notOfferedAtDates(db, staff.workspace_id, q.staffId, q.service, rules, spans.map((sp) => sp.date));
    const standingStaff = await standingStaffAtSpans(db, staff.workspace_id, q.projectId, q.service, spans);
    const outside = settings.checkClientAvailability ? await clientOutsideAtSpans(db, staff.workspace_id, q.projectId, spans) : [];
    const held = await staffHeldAtSpans(db, config, q.staffId, q.projectId, spans);
    const travel = await travelAtSpans(
      db,
      staff.workspace_id,
      staff.clockify_user_id,
      q.sessions.map((s) => ({ start: new Date(s.start), end: new Date(s.end) })),
      { location: q.location, setting: q.setting !== undefined ? q.setting : sessionSetting(q.service, rules) },
      config.timeZone,
    );
    const group = settings.groupStaffIds.includes(q.staffId);
    const overlaps = q.sessions.map((_, i) => clashingSessions(group, q.projectId, booked.rows.filter((r) => r.i === i + 1), (r) => r.clockify_project_id));
    const service = q.service ?? null;
    const dyad = await dyadAtSpans(
      db,
      staff.workspace_id,
      q.projectId ?? null,
      overlaps,
      q.sessions.map((s) => ({ ...s, service, location: q.location ?? null })),
    );
    const flags = q.projectId ? await loadClientFlags(db, [staff.workspace_id], [], [q.projectId]) : null;
    // A series can run past a switch to another therapist: the first day somebody else is kept.
    const clientFlags = flags?.ofProject(staff.workspace_id, q.projectId);
    const keep = spans.map((sp) => keptInstead(clientFlags, q.staffId, { name: q.service }, rules, sp.date)).find((names) => names) ?? null;
    const body: AvailabilityCheckMany = {
      bookingNote,
      keep,
      wrongSetting: settingMismatch(q.setting ?? null, staff.work_settings),
      excluded: !!q.projectId && (await isExcludedInClockify(db, staff.workspace_id, staff.clockify_user_id, q.projectId)),
      genderRule: !!q.projectId && (await isGenderBlockedInClockify(db, staff.workspace_id, staff.clockify_user_id, q.projectId)),
      results: spans.map((span, i) => ({
        conflict: availabilityConflict(schedules, timeOff, span, q.location, employment, checks),
        hoursSet: !checks.hours || schedules.some((sc) => (sc.startsOn === null || sc.startsOn <= span.date) && (sc.endsOn === null || span.date <= sc.endsOn)),
        booked: overlaps[i]!.length,
        dyad: dyad[i]!,
        clientAway: away[i] ?? false,
        serviceHold: holds[i] ?? null,
        notOffered: unoffered[i] ?? null,
        closed: closedAt(closedDays, span, q.location)?.name ?? null,
        outsideAvailability: outside[i] ?? false,
        onHold: held[i] ?? false,
        travel: travel[i] ?? null,
        standingStaffId: standingStaff[i] ?? null,
        workLocation: workLocationAt(schedules, span) ?? staff.primary_location,
      })),
    };
    return body;
  });

  /** Prefers one location per day (staff.edit): a session at another location the same day is then flagged. Not PHI. */
  app.put('/api/staff/:id/availability/preference', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { oneLocationPerDay } = availabilityPreferenceSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ one_location_per_day: boolean }>(
        `SELECT one_location_per_day FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      if (!rows[0]) throw staffNotFound();
      if (rows[0].one_location_per_day === oneLocationPerDay) return;
      await tx.query(`UPDATE staff SET one_location_per_day = $2 WHERE id = $1`, [id, oneLocationPerDay]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.details_updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { changed: ['oneLocationPerDay'], oneLocationPerDay },
      });
    });
    return loadAvailability(db, ws, id, config.timeZone);
  });

  app.get('/api/staff/:id/availability', { preHandler: requirePermission(db, 'staff.read') }, async (req) => {
    const { id } = idParams.parse(req.params);
    return loadAvailability(db, ws, id, config.timeZone);
  });

  /**
   * Save one schedule (its dates, label and hours) and the primary location. Locks the staff row so
   * two saves can't create overlapping dates. `scheduleId` null adds a new schedule. Sessions ahead
   * that fitted before and don't now never stop the save: they're counted in `outside`, and flagged
   * wherever they show. `?preview=true` does the same and undoes it, listing those sessions.
   */
  async function saveSchedule(req: FastifyRequest, id: string, scheduleId: string | null): Promise<AvailabilitySaved | HoursPreview> {
    const { preview } = scheduleQuery.parse(req.query);
    const input = availabilityScheduleInputSchema.parse(req.body);
    const done = await withTransaction(db, async (tx): Promise<HoursOutside | HoursPreview> => {
      await tx.query('SAVEPOINT before_save');
      const { rowCount } = await tx.query(
        `SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      if (!rowCount) throw staffNotFound();
      const others = await approvedSchedules(tx, [id]);
      if (scheduleId && !others.some((o) => o.id === scheduleId)) throw scheduleNotFound();
      if (!scheduleId && others.length >= AVAILABILITY_MAX_SCHEDULES) {
        throw new HttpError(400, 'too_many_schedules', `Up to ${AVAILABILITY_MAX_SCHEDULES} schedules per person. Delete an old one first.`);
      }
      const clash = others.some((o) => o.id !== scheduleId && rangesOverlap(o, input));
      if (clash) throw new HttpError(409, 'schedule_overlap', 'These dates overlap another schedule. Change the dates of one of them first.');

      let sid = scheduleId;
      if (sid) {
        await tx.query(
          `UPDATE staff_availability_schedules SET label = $2, starts_on = $3::date, ends_on = $4::date,
                  locked_until = CASE WHEN $5 THEN $6::date ELSE locked_until END WHERE id = $1`,
          [sid, input.label, input.startsOn, input.endsOn, input.lockedUntil !== undefined, input.lockedUntil ?? null],
        );
        await tx.query(`DELETE FROM staff_availability WHERE schedule_id = $1`, [sid]);
      } else {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO staff_availability_schedules (staff_id, label, starts_on, ends_on, locked_until, created_by) VALUES ($1, $2, $3::date, $4::date, $5::date, $6) RETURNING id`,
          [id, input.label, input.startsOn, input.endsOn, input.lockedUntil ?? null, req.auth!.user.id],
        );
        sid = rows[0]!.id;
      }
      const { blocks } = input;
      if (blocks.length > 0) {
        await tx.query(
          `INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time, created_by)
           SELECT $1, $7, u.location, u.weekday, u.start_time::time, u.end_time::time, $6
             FROM unnest($2::text[], $3::smallint[], $4::text[], $5::text[])
               AS u(location, weekday, start_time, end_time)`,
          [
            id,
            blocks.map((b) => b.location),
            blocks.map((b) => b.weekday),
            blocks.map((b) => `${b.start}:00`),
            blocks.map((b) => `${b.end}:00`),
            req.auth!.user.id,
            sid,
          ],
        );
      }
      if (input.primaryLocation !== null) {
        // Hours there, or hours that aren't tied to a place: then it's the one they prefer.
        const { rows } = await tx.query<{ here: boolean | null; any: boolean | null }>(
          `SELECT bool_or(a.location = $2) AS here, bool_or(a.location IS NULL) AS any
             FROM staff_availability a JOIN staff_availability_schedules s ON s.id = a.schedule_id AND s.status = 'approved'
            WHERE a.staff_id = $1`,
          [id, input.primaryLocation],
        );
        if (!rows[0]?.here && !rows[0]?.any) throw new HttpError(400, 'validation_error', 'The primary location needs hours in a schedule.');
        if (!rows[0].here && !(await sessionLocations(tx, ws)).includes(input.primaryLocation)) {
          throw new HttpError(400, 'validation_error', 'Pick the preferred location from the list.');
        }
      }
      await tx.query(`UPDATE staff SET primary_location = $2 WHERE id = $1`, [id, input.primaryLocation]);

      const sessions = await sessionsOutside(tx, config, id, clinicToday(config.timeZone), null, others, await approvedSchedules(tx, [id]));
      const outside = countOutside(sessions);
      if (preview) {
        await tx.query('ROLLBACK TO SAVEPOINT before_save');
        const { permissions } = req.auth!.user;
        const seen = sessions.filter((s) => can(permissions, s.kind === 'booked' ? 'appointments.read' : 'schedule.plan')).slice(0, HOURS_OUTSIDE_LISTED);
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'staff.availability_previewed',
          outcome: 'success',
          entityType: 'staff',
          entityId: id,
          metadata: { ...(scheduleId ? { scheduleId } : {}), ...outside, listed: seen.length },
        });
        return { ...outside, sessions: seen };
      }

      const locations = new Set(blocks.map((b) => b.location).filter((l): l is string => l !== null)).size;
      await writeAudit(tx, {
        ...auditContext(req),
        action: scheduleId ? 'staff.availability_updated' : 'staff.availability_schedule_added',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { scheduleId: sid, blocks: blocks.length, locations, minutesPerWeek: availabilityMinutes(blocks), outside: outside.booked + outside.drafts + outside.standing },
      });
      // Only a new label or preferred location isn't news.
      const was = others.find((o) => o.id === scheduleId);
      const shape = (s: Pick<AvailabilitySchedule, 'startsOn' | 'endsOn' | 'blocks'>) =>
        JSON.stringify([s.startsOn, s.endsOn, s.blocks.map((b) => [b.weekday, b.start, b.end, b.location].join()).sort()]);
      if (!was || shape(was) !== shape(input)) await tellStaff(tx, id, req.auth!.user.id, { kind: 'hours', details: { action: 'changed', startsOn: input.startsOn, endsOn: input.endsOn } });
      return outside;
    });
    if ('sessions' in done) return done;
    return { ...(await loadAvailability(db, ws, id, config.timeZone)), outside: done };
  }

  app.post('/api/staff/:id/availability/schedules', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    return saveSchedule(req, id, null);
  });

  app.put('/api/staff/:id/availability/schedules/:scheduleId', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id, scheduleId } = scheduleParams.parse(req.params);
    return saveSchedule(req, id, scheduleId);
  });

  /** Delete a schedule and its hours. Clears the primary location if no hours there (or anywhere) remain. */
  app.delete('/api/staff/:id/availability/schedules/:scheduleId', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id, scheduleId } = scheduleParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(
        `SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      if (!rowCount) throw staffNotFound();
      const { rows } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM staff_availability WHERE schedule_id = $1 AND staff_id = $2`, [scheduleId, id]);
      const { rows: found } = await tx.query<{ status: string; starts_on: string | null; ends_on: string | null }>(
        `SELECT status, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on FROM staff_availability_schedules WHERE id = $1 AND staff_id = $2`,
        [scheduleId, id],
      );
      const gone = found[0];
      if (!gone) throw scheduleNotFound();
      await tx.query(`DELETE FROM staff_availability WHERE schedule_id = $1`, [scheduleId]);
      await tx.query(`DELETE FROM staff_availability_schedules WHERE id = $1`, [scheduleId]);
      await dropUnusedPrimary(tx, id);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.availability_schedule_deleted',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { scheduleId, blocks: rows[0]!.n },
      });
      if (gone.status === 'approved') await tellStaff(tx, id, req.auth!.user.id, { kind: 'hours', details: { action: 'changed', startsOn: gone.starts_on, endsOn: gone.ends_on } });
    });
    return loadAvailability(db, ws, id, config.timeZone);
  });

  app.get('/api/staff/:id/time-off', { preHandler: requirePermission(db, 'staff.read') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { rowCount } = await db.query(
      `SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
      [id, ws],
    );
    if (!rowCount) throw staffNotFound();

    const { rows } = await db.query<TimeOffRow>(
      `SELECT ${timeOffColumns(config.timeZone, await loadNameRules(db))}
         FROM staff_time_off t ${TIME_OFF_JOINS}
        WHERE t.staff_id = $1 AND t.deleted_at IS NULL
        ORDER BY t.starts_on DESC, t.ends_on DESC, t.created_at DESC, t.id`,
      [id],
    );
    const body: TimeOffList = { timeOff: rows.map(toTimeOff) };
    return body;
  });

  app.post('/api/staff/:id/time-off', { preHandler: requirePermission(db, TIME_OFF_ENTER) }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const input = timeOffInputSchema.parse(req.body);
    const note = input.note ? input.note : null;
    const requestedOn = checkRequestedOn(input.requestedOn, config.timeZone);
    if (entersOnly(req) && (input.status === 'approved' || input.approvedOn)) throw needsApprover();
    const status = input.status ?? (entersOnly(req) ? 'pending' : 'approved');
    if (input.approvedOn && status !== 'approved') throw new HttpError(400, 'not_approved', 'Only approved time off has an approval date.');
    const approvedOn = input.approvedOn ? checkApprovedOn(input.approvedOn, requestedOn, config.timeZone) : null;

    const item = await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(
        `SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR SHARE`,
        [id, ws],
      );
      if (!rowCount) throw staffNotFound();

      // Entered on the profile: approved as entered, or waiting for the owner's OK (decided later).
      const approved = status === 'approved';
      const { rows: ins } = await tx.query<{ id: string }>(
        `INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on, note, created_by, status, decided_by, decided_at, requested_on, approved_on)
         VALUES ($1, $2, $3::date, $4::date, $5, $6, $7, CASE WHEN $8 THEN $6::uuid END, CASE WHEN $8 THEN now() END, $9::date, $10::date)
         RETURNING id`,
        [id, input.kind, input.startsOn, input.endsOn, note, req.auth!.user.id, status, approved, requestedOn, approvedOn],
      );
      await saveTimeOffHours(tx, ins[0]!.id, input.hours);
      const created = await loadTimeOff(tx, ins[0]!.id, config.timeZone);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.time_off_created',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: {
          timeOffId: created.id,
          kind: created.kind,
          days: created.days,
          timeBlocks: created.hours.length,
          status,
          noticeDays: created.notice_days,
          approvedOnEntered: approvedOn !== null,
        },
      });
      await tellStaff(tx, id, req.auth!.user.id, { kind: 'time_off', details: { action: 'added', kind: created.kind, startsOn: created.starts_on, endsOn: created.ends_on, status: created.status } });
      return toTimeOff(created);
    });

    return reply.code(201).send(item);
  });

  /** Changing an approved entry without being able to approve puts it back to waiting (a new note alone doesn't). */
  app.put('/api/staff/:id/time-off/:timeOffId', { preHandler: requirePermission(db, TIME_OFF_ENTER) }, async (req) => {
    const { id, timeOffId } = timeOffParams.parse(req.params);
    const input = timeOffInputSchema.parse(req.body);
    const note = input.note ? input.note : null;
    // Left out = unchanged (the status is changed with a decision, not here).
    const requestedOn = input.requestedOn === undefined ? undefined : checkRequestedOn(input.requestedOn, config.timeZone);

    return withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(
        `SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR SHARE`,
        [id, ws],
      );
      if (!rowCount) throw staffNotFound();

      const { rows } = await tx.query<TimeOffRow>(
        `SELECT ${timeOffColumns(config.timeZone, await loadNameRules(db))}
           FROM staff_time_off t ${TIME_OFF_JOINS}
          WHERE t.id = $1 AND t.staff_id = $2 AND t.deleted_at IS NULL
          FOR UPDATE OF t`,
        [timeOffId, id],
      );
      const cur = rows[0];
      if (!cur) throw timeOffNotFound();
      if (entersOnly(req) && input.approvedOn !== undefined) throw needsApprover();
      if (entersOnly(req) && cur.status === 'declined') throw new HttpError(409, 'declined', 'This time off was declined. Add new time off instead.');

      // The approval date: approved entries only; left out = unchanged, null = back to the day approved in the app.
      let approvedOn: string | null | undefined;
      if (input.approvedOn !== undefined) {
        if (cur.status !== 'approved' && input.approvedOn !== null) throw new HttpError(400, 'not_approved', 'Only approved time off has an approval date.');
        approvedOn = input.approvedOn === null ? null : checkApprovedOn(input.approvedOn, requestedOn ?? cur.requested_on, config.timeZone);
      }
      const curApprovedOn = cur.approved_on_entered ? cur.approved_on : null;
      const changed = [
        ...(input.kind !== cur.kind ? ['kind'] : []),
        ...(input.startsOn !== cur.starts_on ? ['startsOn'] : []),
        ...(input.endsOn !== cur.ends_on ? ['endsOn'] : []),
        ...(JSON.stringify(sortHours(input.hours)) !== JSON.stringify(cur.hours) ? ['times'] : []),
        ...(note !== cur.note ? ['note'] : []),
        ...(requestedOn !== undefined && requestedOn !== cur.requested_on ? ['requestedOn'] : []),
        ...(approvedOn !== undefined && cur.status === 'approved' && approvedOn !== curApprovedOn ? ['approvedOn'] : []),
      ];
      if (!changed.length) return toTimeOff(cur);

      await tx.query(
        `UPDATE staff_time_off SET kind = $2, starts_on = $3::date, ends_on = $4::date, note = $5,
                requested_on = CASE WHEN $6::date IS NULL THEN requested_on ELSE $6::date END,
                approved_on = CASE WHEN $7 THEN $8::date ELSE approved_on END
          WHERE id = $1`,
        [
          timeOffId,
          input.kind,
          input.startsOn,
          input.endsOn,
          note,
          changed.includes('requestedOn') ? requestedOn : null,
          changed.includes('approvedOn'),
          approvedOn ?? null,
        ],
      );
      if (changed.includes('times')) await saveTimeOffHours(tx, timeOffId, input.hours);
      const reopened = entersOnly(req) && cur.status === 'approved' && changed.some((k) => k !== 'note' && k !== 'requestedOn');
      if (reopened) await tx.query(`UPDATE staff_time_off SET status = 'pending', decided_by = NULL, decided_at = NULL, approved_on = NULL WHERE id = $1`, [timeOffId]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.time_off_updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { timeOffId, changed, ...(reopened ? { reopened } : {}) },
      });
      const saved = await loadTimeOff(tx, timeOffId, config.timeZone);
      if (reopened || changed.some((k) => ['kind', 'startsOn', 'endsOn', 'times'].includes(k))) {
        await tellStaff(tx, id, req.auth!.user.id, { kind: 'time_off', details: { action: 'changed', kind: saved.kind, startsOn: saved.starts_on, endsOn: saved.ends_on, status: saved.status } });
      }
      return toTimeOff(saved);
    });
  });

  app.delete('/api/staff/:id/time-off/:timeOffId', { preHandler: requirePermission(db, TIME_OFF_MANAGE) }, async (req, reply) => {
    const { id, timeOffId } = timeOffParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const { rowCount: staffExists } = await tx.query(
        `SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR SHARE`,
        [id, ws],
      );
      if (!staffExists) throw staffNotFound();

      const { rows } = await tx.query<{ kind: TimeOffKind; status: TimeOffStatus; starts_on: string; ends_on: string }>(
        `UPDATE staff_time_off SET deleted_at = now() WHERE id = $1 AND staff_id = $2 AND deleted_at IS NULL
         RETURNING kind, status, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on`,
        [timeOffId, id],
      );
      const gone = rows[0];
      if (!gone) throw timeOffNotFound();
      await tellStaff(tx, id, req.auth!.user.id, { kind: 'time_off', details: { action: 'removed', kind: gone.kind, startsOn: gone.starts_on, endsOn: gone.ends_on, status: gone.status } });

      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.time_off_deleted',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { timeOffId },
      });
    });
    return reply.code(204).send();
  });
}
