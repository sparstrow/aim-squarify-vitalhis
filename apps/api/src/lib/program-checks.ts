import {
  availabilityChecks,
  availabilityConflict,
  clientAwayAt,
  closedAt,
  type BookingStatus,
  type ProgramBilling,
  type ProgramWarning,
  type TimeOffStatus,
  type WorkSetting,
} from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { loadScheduleHours, timeOffHoursSql } from '../routes/staff-profile.ts';
import { byClient, loadClientTimeOff } from './client-time-off.ts';
import { cancelledSql, loadClinicSettings, loadNameRules, workSettingsSql } from './clinic-settings.ts';
import { checkDrafts, type DraftToCheck } from './draft-checks.ts';
import { excludedSql } from './exclusions.ts';
import { loadClosedDays } from './holidays.ts';

/**
 * Checks for Programs & events (step 2), returned on GET /api/programs/:id only for callers with
 * `schedule.plan` (omitted otherwise). Reuses `checkDrafts` with `ignoreEntryIds` so the program's
 * own linked Clockify entries never count against it.
 *
 * - Therapist rows: clinic closed, hours, time off, location, employment, not_bookable, other Clockify bookings.
 *   No client-related or dyad warnings; never clashes with this program's own billed sessions.
 * - `session` client rows (when caller has `billing.status`): run through `checkDrafts` together so
 *   two clients on one therapist produce a clash, or `dyad` only when their service allows dyads (`staff_booked` / `dyad_refused`).
 * - Every client row (including `prepaid`, even without `billing.status`): `client_away` and
 *   `client_has_session` (overlapping live, non-cancelled Clockify sessions not belonging to this
 *   program, count only).
 * - `camp_overlap` info (when caller has `billing.status`): a `session` client whose therapist is
 *   also on that day's therapist list (Clockify will count both).
 * - Room capacity is skipped everywhere (a program is one group in one room).
 */

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const isoWeekday = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

interface CheckDayRow {
  id: string;
  date: string;
  start: string;
  minutes: number;
  start_at: Date;
  end_at: Date;
}

interface CheckStaffRow {
  id: string;
  day_id: string;
  staff_id: string;
  clockify_entry_id: string | null;
  workspace_id: string;
  clockify_user_id: string | null;
  staff_starts_on: string | null;
  last_day: string | null;
  booking_status: BookingStatus;
}

interface CheckClientRow {
  id: string;
  day_id: string;
  client_id: string;
  billing: ProgramBilling | null;
  staff_id: string | null;
  service_id: string | null;
  clockify_entry_id: string | null;
  client_workspace_id: string;
  project_id: string;
  service_name: string | null;
  discipline: string | null;
  staff_workspace_id: string | null;
  clockify_user_id: string | null;
  staff_starts_on: string | null;
  last_day: string | null;
  booking_status: BookingStatus | null;
  work_settings: WorkSetting[];
  excluded: boolean;
}

export interface ProgramCheckResult {
  /** Keyed by `${dayId}|${staffId}`. */
  staffWarnings: Map<string, ProgramWarning[]>;
  /** Keyed by `${dayId}|${clientId}`. */
  clientWarnings: Map<string, ProgramWarning[]>;
}

export async function checkProgram(
  q: DbClient,
  ws: readonly string[],
  timeZone: string,
  programId: string,
  location: string | null,
  canSeeBilling: boolean,
  /** `from`: only days from this date. `gone`: Clockify ids to look past, as if they were deleted. */
  opts: { from?: string | null; gone?: readonly string[] } = {},
): Promise<ProgramCheckResult> {
  const staffWarnings = new Map<string, ProgramWarning[]>();
  const clientWarnings = new Map<string, ProgramWarning[]>();

  const { rows: days } = await q.query<CheckDayRow>(
    `SELECT d.id, to_char(d.on_date, 'YYYY-MM-DD') AS date, left(d.start_time::text, 5) AS start, d.minutes,
            (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at,
            ((d.on_date + d.start_time) AT TIME ZONE $2) + make_interval(mins => d.minutes) AS end_at
       FROM program_days d
      WHERE d.program_id = $1 AND d.deleted_at IS NULL AND ($3::date IS NULL OR d.on_date >= $3::date)
      ORDER BY d.on_date, d.start_time, d.id`,
    [programId, timeZone, opts.from ?? null],
  );
  if (!days.length) return { staffWarnings, clientWarnings };

  const dayIds = days.map((d) => d.id);
  const dayById = new Map(days.map((d) => [d.id, d]));

  const { rows: staffRows } = await q.query<CheckStaffRow>(
    `SELECT pds.id, pds.day_id, pds.staff_id, pds.clockify_entry_id,
            st.workspace_id, st.clockify_user_id,
            to_char(st.clinic_start_on, 'YYYY-MM-DD') AS staff_starts_on,
            to_char(st.last_day, 'YYYY-MM-DD') AS last_day,
            st.booking_status
       FROM program_day_staff pds
       JOIN staff st ON st.id = pds.staff_id
      WHERE pds.day_id = ANY($1::uuid[]) AND pds.deleted_at IS NULL`,
    [dayIds],
  );

  const { rows: clientRows } = await q.query<CheckClientRow>(
    `SELECT pdc.id, pdc.day_id, pc.client_id, pc.billing, pdc.staff_id, pdc.service_id, pdc.clockify_entry_id,
            c.workspace_id AS client_workspace_id, c.clockify_project_id AS project_id,
            sv.name AS service_name, dp.name AS discipline,
            st.workspace_id AS staff_workspace_id, st.clockify_user_id,
            to_char(st.clinic_start_on, 'YYYY-MM-DD') AS staff_starts_on,
            to_char(st.last_day, 'YYYY-MM-DD') AS last_day,
            st.booking_status,
            CASE WHEN st.id IS NOT NULL THEN ${workSettingsSql('st.work_settings')} ELSE '{}'::text[] END AS work_settings,
            CASE WHEN pdc.staff_id IS NOT NULL THEN ${excludedSql('pdc.staff_id', 'pc.client_id')} ELSE false END AS excluded
       FROM program_day_clients pdc
       JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
       JOIN clients c ON c.id = pc.client_id
       LEFT JOIN staff st ON st.id = pdc.staff_id
       LEFT JOIN services sv ON sv.id = pdc.service_id
       LEFT JOIN disciplines dp ON dp.id = sv.discipline_id AND dp.deleted_at IS NULL
      WHERE pdc.day_id = ANY($1::uuid[]) AND pdc.deleted_at IS NULL`,
    [dayIds],
  );

  // Exclude all Clockify entries linked to this program so they never count against it.
  const ignoreEntryIds = [
    ...new Set([
      ...(opts.gone ?? []),
      ...staffRows.flatMap((r) => (r.clockify_entry_id ? [r.clockify_entry_id] : [])),
      ...clientRows.flatMap((r) => (r.clockify_entry_id ? [r.clockify_entry_id] : [])),
    ]),
  ];

  const dates = days.map((d) => d.date).sort();
  const minDate = dates[0]!;
  const maxDate = dates[dates.length - 1]!;
  const from = new Date(Math.min(...days.map((d) => d.start_at.getTime())));
  const to = new Date(Math.max(...days.map((d) => d.end_at.getTime())));

  // ─── 1. Therapist rows: hours, time off, location, employment, not_bookable, other bookings ───
  if (staffRows.length > 0) {
    const staffIds = [...new Set(staffRows.map((r) => r.staff_id))];
    const hours = await loadScheduleHours(q, staffIds);
    const closedDays = await loadClosedDays(q, minDate, maxDate);
    const off = await q.query<{ staff_id: string; starts_on: string; ends_on: string; hours: { start: string; end: string }[]; status: TimeOffStatus }>(
      `SELECT t.staff_id, to_char(t.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(t.ends_on, 'YYYY-MM-DD') AS ends_on,
              ${timeOffHoursSql('t')} AS hours, t.status
         FROM staff_time_off t
        WHERE t.staff_id = ANY($1::uuid[]) AND t.deleted_at IS NULL AND t.status <> 'declined'
          AND t.starts_on <= $3::date AND t.ends_on >= $2::date`,
      [staffIds, minDate, maxDate],
    );

    const userIds = [...new Set(staffRows.flatMap((r) => (r.clockify_user_id ? [r.clockify_user_id] : [])))];
    let staffEntries: { workspace_id: string; clockify_user_id: string; start_at: Date; end_at: Date | null }[] = [];
    if (userIds.length > 0) {
      const { rows } = await q.query<{ workspace_id: string; clockify_user_id: string; start_at: Date; end_at: Date | null }>(
        `SELECT e.workspace_id, e.clockify_user_id, e.start_at, e.end_at
           FROM clockify_time_entries e
          WHERE e.workspace_id = ANY($1::text[]) AND e.clockify_user_id = ANY($2::text[])
            AND e.deleted_in_source_at IS NULL
            AND e.start_at < $4 AND coalesce(e.end_at, e.start_at) > $3${
              ignoreEntryIds.length ? `\n            AND NOT (e.id::text = ANY($5::text[]) OR e.clockify_id = ANY($5::text[]))` : ''
            }`,
        ignoreEntryIds.length ? [ws, userIds, from, to, ignoreEntryIds] : [ws, userIds, from, to],
      );
      staffEntries = rows;
    }

    const settings = await loadClinicSettings(q);
    const checks = availabilityChecks(settings);
    for (const r of staffRows) {
      const day = dayById.get(r.day_id)!;
      const warnings: ProgramWarning[] = [];
      const schedules = hours.filter((h) => h.staffId === r.staff_id);
      const timeOff = off.rows
        .filter((t) => t.staff_id === r.staff_id)
        .map((t) => ({ startsOn: t.starts_on, endsOn: t.ends_on, hours: t.hours, status: t.status }));
      const startMin = toMin(day.start);
      const span = { date: day.date, weekday: isoWeekday(day.date), startMin, endMin: startMin + day.minutes };
      const conflict = availabilityConflict(schedules, timeOff, span, location, { startsOn: r.staff_starts_on, lastDay: r.last_day }, checks);
      if (conflict) warnings.push(conflict);
      else if (checks.hours && !schedules.some((h) => (h.startsOn === null || h.startsOn <= day.date) && (h.endsOn === null || day.date <= h.endsOn))) {
        warnings.push({ kind: 'no_hours' });
      }
      const closed = closedAt(closedDays, span, location);
      if (closed) warnings.push({ kind: 'clinic_closed', name: closed.name });
      if (r.booking_status === 'not_bookable') warnings.push({ kind: 'not_bookable' });

      // An account that holds group program clients isn't one person: its other sessions don't matter.
      if (r.clockify_user_id && !settings.groupStaffIds.includes(r.staff_id)) {
        const s = day.start_at.getTime();
        const e = day.end_at.getTime();
        const overlapCount = staffEntries.filter(
          (x) =>
            x.workspace_id === r.workspace_id &&
            x.clockify_user_id === r.clockify_user_id &&
            x.start_at.getTime() < e &&
            (x.end_at ?? x.start_at).getTime() > s,
        ).length;
        if (overlapCount > 0) warnings.push({ kind: 'staff_booked', drafts: 0, clockify: overlapCount });
      }

      staffWarnings.set(`${r.day_id}|${r.staff_id}`, warnings);
    }
  }

  // ─── 2. Session client rows (only when caller has billing.status) ───
  const sessionDrafts: DraftToCheck[] = [];
  if (canSeeBilling) {
    for (const r of clientRows) {
      if (r.billing !== 'session' || !r.staff_id || !r.service_id || !r.service_name || !r.staff_workspace_id || !r.booking_status) continue;
      const day = dayById.get(r.day_id)!;
      sessionDrafts.push({
        id: r.id,
        clientId: r.client_id,
        serviceId: r.service_id,
        projectId: r.project_id,
        staffId: r.staff_id,
        workspaceId: r.staff_workspace_id,
        clockifyUserId: r.clockify_user_id,
        staffStartsOn: r.staff_starts_on,
        lastDay: r.last_day,
        bookingStatus: r.booking_status,
        serviceName: r.service_name,
        discipline: r.discipline,
        workSettings: r.work_settings,
        excluded: r.excluded,
        date: day.date,
        start: day.start,
        minutes: day.minutes,
        startAt: day.start_at,
        endAt: day.end_at,
        location,
        room: null, // Room capacity is skipped for programs (one group in one room).
      });
    }
  }
  const sessionWarnings = sessionDrafts.length > 0 ? await checkDrafts(q, ws, timeZone, sessionDrafts, ignoreEntryIds) : new Map<string, ProgramWarning[]>();

  // ─── 3 & 4. Every client row (client_away, client_has_session) + camp_overlap for session rows ───
  if (clientRows.length > 0) {
    const allClientIds = [...new Set(clientRows.map((r) => r.client_id))];
    const away = byClient(await loadClientTimeOff(q, allClientIds, minDate, maxDate));
    const rules = await loadNameRules(q);
    const { rows: clientEntries } = await q.query<{ client_id: string; start_at: Date; end_at: Date }>(
      `SELECT c.id AS client_id, e.start_at, coalesce(e.end_at, e.start_at) AS end_at
         FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
        WHERE c.id = ANY($1::uuid[])
          AND e.workspace_id = ANY($2::text[])
          AND e.deleted_in_source_at IS NULL
          AND NOT ${cancelledSql('e', rules)}
          AND e.start_at < $4 AND coalesce(e.end_at, e.start_at) > $3${
            ignoreEntryIds.length ? `\n          AND NOT (e.id::text = ANY($5::text[]) OR e.clockify_id = ANY($5::text[]))` : ''
          }`,
      ignoreEntryIds.length ? [allClientIds, ws, from, to, ignoreEntryIds] : [allClientIds, ws, from, to],
    );

    const dayStaffIdsByDay = new Map<string, Set<string>>();
    for (const sr of staffRows) {
      let set = dayStaffIdsByDay.get(sr.day_id);
      if (!set) {
        set = new Set();
        dayStaffIdsByDay.set(sr.day_id, set);
      }
      set.add(sr.staff_id);
    }

    for (const r of clientRows) {
      const day = dayById.get(r.day_id)!;
      let warnings: ProgramWarning[] = canSeeBilling ? [...(sessionWarnings.get(r.id) ?? [])] : [];
      // Stopped service or put on hold since: nothing to say about a day that has been.
      if (day.end_at < new Date()) warnings = warnings.filter((w) => !((w.kind === 'client_left' && !w.lastDay) || w.kind === 'client_on_hold'));

      if (!warnings.some((w) => w.kind === 'client_away')) {
        const startMin = toMin(day.start);
        const clientOff = clientAwayAt(away.get(r.client_id) ?? [], day.date, startMin, startMin + day.minutes);
        if (clientOff) warnings.push({ kind: 'client_away', reason: clientOff.reason });
      }

      const s = day.start_at.getTime();
      const e = day.end_at.getTime();
      const hasSessionCount = clientEntries.filter((x) => x.client_id === r.client_id && x.start_at.getTime() < e && x.end_at.getTime() > s).length;
      if (hasSessionCount > 0) warnings.push({ kind: 'client_has_session', count: hasSessionCount });

      if (canSeeBilling && r.billing === 'session' && r.staff_id && dayStaffIdsByDay.get(r.day_id)?.has(r.staff_id)) {
        warnings.push({ kind: 'camp_overlap' });
      }

      clientWarnings.set(`${r.day_id}|${r.client_id}`, warnings);
    }
  }

  return { staffWarnings, clientWarnings };
}
