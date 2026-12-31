import {
  availabilityConflict,
  clientAwayAt,
  isAssistantService,
  isOnWeek,
  type RepeatWeeks,
  notOffered,
  clashingSessions,
  pairing,
  type DyadRefusal,
  type DyadSetting,
  type DyadSide,
  sessionSetting,
  settingMismatch,
  slotGroup,
  travelChecked,
  travelGapConflict,
  travelNeeds,
  travelReach,
  type BookingStatus,
  type SlotCandidate,
  type SlotProblem,
  type TimeOffStatus,
  type WorkSetting,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { DbClient } from '../db/pool.ts';
import { HttpError } from './errors.ts';
import { addDaysIso } from './agreed-schedule.ts';
import { clinicToday } from './clinic-time.ts';
import { clientLeftSql, stoppedSql } from './client-left.ts';
import { byClient, loadClientTimeOff } from './client-time-off.ts';
import { keptInstead, loadClientFlags, staffRowOnSql } from './client-flags.ts';
import { cancelledSql, loadClinicSettings, loadNameRules, workSettingsSql } from './clinic-settings.ts';
import { excludedSql } from './exclusions.ts';
import { genderBlockedSql } from './gender-rule.ts';
import { loadDyadServices } from './dyad.ts';
import { loadOffers } from './staff-offers.ts';
import { loadScheduleHours, timeOffHoursSql } from '../routes/staff-profile.ts';
import { repeatColumns } from './repeat.ts';

/**
 * Who can take a slot (scheduling plan step 10): every active therapist checked with the booking
 * rules, services offered, sessions already booked then and their weekly maximum, best first. Who is
 * free is judged as in the draft checks (draft-checks.ts, used by Recommend): a cancelled session, or a
 * recurring one whose client is away or has stopped, keeps nobody busy and adds no hours.
 * Used by the Slot Finder, Recommend schedule (step 11b) and sick-day cover. Reads only; callers audit.
 */

// cancelledSql (a cancelled session: nobody needs to cover it, its therapist is free) is in clinic-settings.ts.

export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const isoWeekday = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};
const weekOf = (date: string) => addDaysIso(date, 1 - isoWeekday(date));
const round1 = (n: number) => Math.round(n * 10) / 10;

interface StaffRow {
  id: string;
  name: string;
  job_title: string | null;
  workspace_id: string;
  clockify_user_id: string;
  booking_status: BookingStatus;
  work_settings: WorkSetting[];
  starts_on: string | null;
  last_day: string | null;
  min_week_hours: number | null;
  max_week_hours: number | null;
  excluded: boolean;
  gender_rule: boolean;
  one_location: boolean;
  sees_client: boolean;
  preferred: boolean;
}

export interface SlotClient {
  id: string;
  workspace_id: string;
  clockify_project_id: string;
}

export interface SlotQuery {
  dates: string[];
  start: string;
  end: string;
  /** Null: not known yet, so what depends on it (offers it, where they work, dyads) isn't checked. */
  serviceId: string | null;
  location: string | null;
  client?: SlotClient;
  /** Where it takes place, when more than the service's name says it (the form's). */
  setting?: WorkSetting | null;
  /**
   * Covering a session on the day: proposal holds don't count, unpublished drafts do. For an
   * assistant service, the client's preferred assistants are the preferred ones.
   */
  cover?: boolean;
  /** Count unpublished drafts, as sessions and in the weekly hours. */
  drafts?: boolean;
  /** A recurring session that has its session already, with whoever has it now, no longer keeps its therapist busy. */
  followSwaps?: boolean;
  /** Leave out times held for proposals. */
  noHolds?: boolean;
  /** Sessions being changed: they're in nobody's way and add no hours. */
  ignore?: { entries: readonly string[]; drafts: readonly string[] };
}

export interface SlotEvaluation {
  service: { id: string; name: string } | null;
  setting: WorkSetting | null;
  candidates: SlotCandidate[];
  /** Sessions already booked at the slot on each day (any client). */
  busy: { workspace_id: string; clockify_user_id: string; clockify_project_id: string | null; task_name: string | null; d: string }[];
  /**
   * Therapists who are booked at the slot, where on every such day it's one other client the slot's
   * client could share them with (a dyad). `lasts`: that client's session covers the whole slot.
   */
  pairs: Map<string, DyadPartner>;
  /** Each therapist's client sessions overlapping the slot on the first date (null client = other work). */
  bookings: Map<string, Booking[]>;
  /** The same on every date asked: what is in each therapist's way. */
  clashes: Map<string, Booking[]>;
  /** Who said no to a dyad, for therapists who are booked with a client then. */
  refused: Map<string, DyadRefusal[]>;
}

/** Where a booking comes from, to say so and to find who could cover it. */
export interface BookingSource {
  kind: 'booked' | 'draft' | 'recurring';
  id: string;
  date: string;
  /** Drafts: the week (Monday) it's in. */
  weekStart: string | null;
}

export interface DyadPartner {
  clientId: string;
  clientName: string;
  start: string;
  end: string;
  lasts: boolean;
}

export interface Booking {
  source: BookingSource;
  /** Null when it isn't a client's session (admin time and the like). */
  clientId: string | null;
  clientName: string | null;
  workspaceId: string;
  projectId: string | null;
  dyad: DyadSetting | null;
  serviceName: string | null;
  dyadService: boolean;
  location: string | null;
  /** Minutes from midnight. */
  from: number;
  to: number;
}

interface BookedRow {
  client_id: string | null;
  client_name: string | null;
  dyad: DyadSetting | null;
  location: string | null;
  from_min: number;
  to_min: number;
}

const booking = (
  source: BookingSource,
  r: Pick<BookedRow, 'client_id' | 'client_name' | 'dyad' | 'location'>,
  workspaceId: string,
  projectId: string | null,
  serviceName: string | null,
  dyadService: boolean,
  from: number,
  to: number,
): Booking => ({ source, clientId: r.client_id, clientName: r.client_name, dyad: r.dyad, location: r.location, workspaceId, projectId, serviceName, dyadService, from, to });
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** SQL text: this recurring session was booked for the week of this day and then deleted, so it isn't happening that week. */
export const deletedThatWeekSql = (standing: string, day: string) => `EXISTS (
      SELECT 1 FROM draft_sessions gd
        JOIN clients gc ON gc.id = gd.client_id
        JOIN clockify_time_entries ge ON ge.workspace_id = gc.workspace_id AND ge.clockify_id = gd.clockify_entry_id
       WHERE gd.standing_session_id = ${standing}.id AND ge.deleted_in_source_at IS NOT NULL
         AND gd.on_date >= date_trunc('week', ${day}::timestamp)::date AND gd.on_date < date_trunc('week', ${day}::timestamp)::date + 7)`;

export async function evaluateSlot(db: DbClient, config: Config, q: SlotQuery & { serviceId: string }): Promise<SlotEvaluation & { service: { id: string; name: string } }>;
export async function evaluateSlot(db: DbClient, config: Config, q: SlotQuery): Promise<SlotEvaluation>;
export async function evaluateSlot(db: DbClient, config: Config, q: SlotQuery): Promise<SlotEvaluation> {
  const ws = config.clockify.workspaceIds;
  const tz = config.timeZone;
  const { dates, client } = q;
  const startMin = toMin(q.start);
  const endMin = toMin(q.end);
  const slotHours = (endMin - startMin) / 60;
  const cover = !!q.cover;
  const withDrafts = cover || !!q.drafts;
  const ignoredEntries = q.ignore?.entries ?? [];
  const ignoredDrafts = q.ignore?.drafts ?? [];
  const rules = await loadNameRules(db);
  const settings = await loadClinicSettings(db);
  const needs = travelNeeds(settings);
  const travelGap = travelReach(needs);
  const groupAccounts = new Set(settings.groupStaffIds);

  const service = q.serviceId
    ? (await db.query<{ id: string; name: string; dyad_allowed: boolean }>(`SELECT id, name, dyad_allowed FROM services WHERE id = $1 AND workspace_id = ANY($2::text[])`, [q.serviceId, ws])).rows[0]
    : null;
  if (service === undefined) throw new HttpError(404, 'not_found', 'This service no longer exists. Pick another.');
  const setting = q.setting !== undefined ? q.setting : service ? sessionSetting(service.name, rules) : null;

  // Covering an assistant's session: the family's preferred assistants, not the therapists of the service.
  const preferredAssistants = withDrafts && isAssistantService(service?.name, rules);
  const { rows: staff } = await db.query<StaffRow>(
    `SELECT st.id, st.name, st.job_title, st.workspace_id, st.clockify_user_id, st.booking_status,
            ${workSettingsSql('st.work_settings')} AS work_settings,
            to_char(st.clinic_start_on, 'YYYY-MM-DD') AS starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day, st.one_location_per_day AS one_location,
            st.min_week_hours::float8 AS min_week_hours, st.max_week_hours::float8 AS max_week_hours,
            ($2::uuid IS NOT NULL AND ${excludedSql('st.id', '$2::uuid')}) AS excluded,
            ($2::uuid IS NOT NULL AND ${genderBlockedSql('st.id', '$2::uuid')}) AS gender_rule,
            ($3::text IS NOT NULL AND EXISTS (
              SELECT 1 FROM clockify_time_entries e
               WHERE e.workspace_id = st.workspace_id AND e.clockify_user_id = st.clockify_user_id
                 AND e.clockify_project_id = $3 AND e.deleted_in_source_at IS NULL)) AS sees_client,
            ($2::uuid IS NOT NULL AND EXISTS (
              SELECT 1 FROM ${preferredAssistants ? 'client_preferred_assistants p' : 'client_service_staff p'}
               WHERE p.staff_id = st.id AND p.client_id = $2::uuid AND p.deleted_at IS NULL${preferredAssistants ? '' : ` AND ($4::uuid IS NULL OR p.service_id = $4::uuid) AND ${staffRowOnSql('p', '$5::date')}`})) AS preferred
       FROM staff st
      WHERE st.active AND st.deleted_at IS NULL AND st.workspace_id = ANY($1::text[])
      ORDER BY lower(st.name)`,
    [ws, client?.id ?? null, client?.clockify_project_id ?? null, ...(preferredAssistants ? [] : [q.serviceId, dates[0]])],
  );
  const ids = staff.map((s) => s.id);
  const flags = client ? (await loadClientFlags(db, [], [client.id])).of(client.id) : undefined;

  // One query at a time (the pool is shared with the other routes).
  const schedules = await loadScheduleHours(db, ids);
  const offers = await loadOffers(db, ids);
  const { rows: off } = await db.query<{ staff_id: string; starts_on: string; ends_on: string; hours: { start: string; end: string }[]; status: TimeOffStatus }>(
    `SELECT t.staff_id, to_char(t.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(t.ends_on, 'YYYY-MM-DD') AS ends_on,
            ${timeOffHoursSql('t')} AS hours, t.status
       FROM staff_time_off t
      WHERE t.staff_id = ANY($1::uuid[]) AND t.deleted_at IS NULL AND t.status <> 'declined'
        AND t.starts_on <= $3::date AND t.ends_on >= $2::date`,
    [ids, dates[0], dates[dates.length - 1]],
  );
  // Sessions already booked at the slot on each day (any client, any task).
  const { rows: busy } = await db.query<
    { id: string; workspace_id: string; clockify_user_id: string; clockify_project_id: string | null; task_name: string | null; d: string } & BookedRow
  >(
    `SELECT e.id, e.workspace_id, e.clockify_user_id, e.clockify_project_id, e.task_name, to_char(s.d, 'YYYY-MM-DD') AS d,
            c.id AS client_id, c.name AS client_name, c.dyad, NULLIF(e.location, '') AS location,
            (extract(epoch FROM (e.start_at AT TIME ZONE $5) - s.d::timestamp) / 60)::int AS from_min,
            (extract(epoch FROM (coalesce(e.end_at, e.start_at) AT TIME ZONE $5) - s.d::timestamp) / 60)::int AS to_min
       FROM unnest($2::date[]) AS s(d)
       JOIN clockify_time_entries e
         ON e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL
        AND e.start_at < ((s.d + $4::time) AT TIME ZONE $5) AND coalesce(e.end_at, e.start_at) > ((s.d + $3::time) AT TIME ZONE $5)
        AND NOT ${cancelledSql('e', rules)} AND e.id <> ALL($6::uuid[])
       LEFT JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL`,
    [ws, dates, q.start, q.end, tz, ignoredEntries],
  );
  // Travel: sessions just before or after the slot at another location, or the clinic beside in-home (within the travel time of it).
  // Someone who prefers one location a day looks at the whole day, not just the travel time around the slot.
  const anyOne = staff.some((s) => s.one_location);
  const place = { location: q.location, setting };
  const { rows: nearby } = (travelGap > 0 || anyOne) && travelChecked(place)
    ? await db.query<{ workspace_id: string; clockify_user_id: string; d: string; location: string | null; task_name: string | null; from_min: number; to_min: number }>(
        `SELECT e.workspace_id, e.clockify_user_id, to_char(s.d, 'YYYY-MM-DD') AS d, NULLIF(e.location, '') AS location, e.task_name,
                (extract(epoch FROM (e.start_at AT TIME ZONE $5) - s.d::timestamp) / 60)::int AS from_min,
                (extract(epoch FROM (e.end_at AT TIME ZONE $5) - s.d::timestamp) / 60)::int AS to_min
           FROM unnest($2::date[]) AS s(d)
           JOIN clockify_time_entries e
             ON e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL
            AND e.start_at < ((s.d + $4::time) AT TIME ZONE $5) + make_interval(mins => $6) AND e.end_at > ((s.d + $3::time) AT TIME ZONE $5) - make_interval(mins => $6)
            AND NOT ${cancelledSql('e', rules)} AND e.id <> ALL($7::uuid[])`,
        [ws, dates, q.start, q.end === '24:00' ? '23:59:59' : q.end, tz, anyOne ? Math.max(travelGap, 24 * 60) : travelGap, ignoredEntries],
      )
    : { rows: [] };
  // Booked hours per therapist per week (Monday-start, clinic time).
  const weeks = [...new Set(dates.map(weekOf))];
  const { rows: weekly } = await db.query<{ workspace_id: string; clockify_user_id: string; week: string; hours: number }>(
    `SELECT e.workspace_id, e.clockify_user_id, to_char(date_trunc('week', e.start_at AT TIME ZONE $4), 'YYYY-MM-DD') AS week,
            (sum(extract(epoch FROM e.end_at - e.start_at)) / 3600)::float8 AS hours
       FROM clockify_time_entries e
      WHERE e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL AND NOT ${cancelledSql('e', rules)}
        AND e.start_at >= ($2::date::timestamp AT TIME ZONE $4) AND e.start_at < (($3::date + 7)::timestamp AT TIME ZONE $4) AND e.id <> ALL($5::uuid[])
      GROUP BY 1, 2, 3`,
    [ws, weeks[0], weeks[weeks.length - 1], tz, ignoredEntries],
  );
  const weekHours = new Map(weekly.map((w) => [`${w.workspace_id}|${w.clockify_user_id}|${w.week}`, w.hours]));
  // Other clients' standing sessions: weekly commitments, even in weeks not drafted or synced yet.
  const { rows: standing } = await db.query<
    { id: string; staff_id: string; service_id: string; weekday: number; every_weeks: RepeatWeeks; anchor_week: string | null; minutes: number; starts_on: string; ends_on: string | null } & Omit<BookedRow, 'to_min' | 'client_id'> & {
      client_id: string;
      workspace_id: string;
      project_id: string;
      service_name: string;
      dyad_allowed: boolean;
    }
  >(
    `SELECT ss.id, ss.staff_id, ss.service_id, ss.client_id, ss.weekday, ${repeatColumns('ss')}, (extract(epoch FROM ss.start_time) / 60)::int AS from_min, ss.minutes,
            to_char(ss.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ss.ends_on, 'YYYY-MM-DD') AS ends_on,
            c.name AS client_name, c.dyad, c.workspace_id, c.clockify_project_id AS project_id, ss.location, sv.name AS service_name, sv.dyad_allowed
       FROM standing_sessions ss
       JOIN clients c ON c.id = ss.client_id
       JOIN services sv ON sv.id = ss.service_id
      WHERE ss.deleted_at IS NULL AND ss.staff_id = ANY($1::uuid[]) AND ss.weekday = ANY($2::int[])
        AND extract(epoch FROM ss.start_time) / 60 < $4 AND extract(epoch FROM ss.start_time) / 60 + ss.minutes > $3
        AND ($5::uuid IS NULL OR ss.client_id <> $5::uuid)`,
    [ids, [...new Set(dates.map(isoWeekday))], toMin(q.start), q.end === '24:00' ? 1440 : toMin(q.end), client?.id ?? null],
  );
  // What's drafted on the day.
  let drafted: ({ id: string; week_start: string; staff_id: string; d: string; client_id: string; workspace_id: string; project_id: string; service_name: string; dyad_allowed: boolean } & BookedRow)[] = [];
  if (withDrafts) {
    ({ rows: drafted } = await db.query<(typeof drafted)[number]>(
      `SELECT d.id, to_char(w.week_start, 'YYYY-MM-DD') AS week_start, d.staff_id, to_char(d.on_date, 'YYYY-MM-DD') AS d, d.client_id, c.name AS client_name, c.dyad, c.workspace_id,
              c.clockify_project_id AS project_id, sv.name AS service_name, sv.dyad_allowed, d.location,
              (extract(epoch FROM d.start_time) / 60)::int AS from_min, (extract(epoch FROM d.start_time) / 60)::int + d.minutes AS to_min
         FROM draft_sessions d
         JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL AND w.status <> 'published'
         JOIN clients c ON c.id = d.client_id
         JOIN services sv ON sv.id = d.service_id
        WHERE d.deleted_at IS NULL AND d.clockify_entry_id IS NULL AND d.staff_id = ANY($1::uuid[]) AND d.on_date = ANY($2::date[]) AND NOT ${clientLeftSql('c', 'd.on_date')}
          AND extract(epoch FROM d.start_time) / 60 < $4 AND extract(epoch FROM d.start_time) / 60 + d.minutes > $3 AND d.id <> ALL($5::uuid[])`,
      [ids, dates, startMin, endMin, ignoredDrafts],
    ));
  }
  if (q.drafts) {
    // Drafted hours count too, but not a draft of a session that's in Clockify already.
    const { rows: planned } = await db.query<{ staff_id: string; client_id: string; week: string; d: string; from_min: number; to_min: number }>(
      `SELECT d.staff_id, d.client_id, to_char(w.week_start, 'YYYY-MM-DD') AS week, to_char(d.on_date, 'YYYY-MM-DD') AS d,
              (extract(epoch FROM d.start_time) / 60)::int AS from_min, (extract(epoch FROM d.start_time) / 60)::int + d.minutes AS to_min
         FROM draft_sessions d
         JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL AND w.status <> 'published' AND w.week_start = ANY($2::date[])
         JOIN clients c ON c.id = d.client_id
         JOIN staff st ON st.id = d.staff_id
        WHERE d.deleted_at IS NULL AND d.clockify_entry_id IS NULL AND d.staff_id = ANY($1::uuid[]) AND d.id <> ALL($3::uuid[]) AND NOT ${clientLeftSql('c', 'd.on_date')}
          AND NOT EXISTS (
            SELECT 1 FROM clockify_time_entries e
             WHERE e.workspace_id = st.workspace_id AND e.clockify_user_id = st.clockify_user_id AND e.clockify_project_id = c.clockify_project_id
               AND e.deleted_in_source_at IS NULL AND e.start_at = ((d.on_date + d.start_time) AT TIME ZONE $4))`,
      [ids, weeks, ignoredDrafts, tz],
    );
    const plannedAway = byClient(await loadClientTimeOff(db, [...new Set(planned.map((p) => p.client_id))], weeks[0]!, addDaysIso(weeks[weeks.length - 1]!, 6)));
    const account = new Map(staff.map((s) => [s.id, `${s.workspace_id}|${s.clockify_user_id}`]));
    for (const p of planned) {
      if (clientAwayAt(plannedAway.get(p.client_id) ?? [], p.d, p.from_min, p.to_min)) continue;
      const key = `${account.get(p.staff_id)}|${p.week}`;
      weekHours.set(key, (weekHours.get(key) ?? 0) + (p.to_min - p.from_min) / 60);
    }
  }
  // Recurring sessions that have their session already: at their own time that day, maybe with somebody
  // else (cover), or anywhere in the week as a draft. That one counts, not the agreed one.
  const { rows: made } = q.followSwaps && standing.length
    ? await db.query<{ id: string; d: string }>(
        `SELECT ss.id, to_char(s.d, 'YYYY-MM-DD') AS d
           FROM standing_sessions ss
           JOIN clients c ON c.id = ss.client_id
           JOIN services sv ON sv.id = ss.service_id
          CROSS JOIN unnest($2::date[]) AS s(d)
          WHERE ss.id = ANY($1::uuid[]) AND extract(isodow FROM s.d) = ss.weekday
            AND (EXISTS (
                   SELECT 1 FROM clockify_time_entries e
                    WHERE e.workspace_id = c.workspace_id AND e.clockify_project_id = c.clockify_project_id AND e.deleted_in_source_at IS NULL
                      AND date_trunc('minute', e.start_at) = ((s.d + ss.start_time) AT TIME ZONE $3)
                      AND lower(btrim(e.task_name)) = lower(btrim(sv.name)) AND NOT ${cancelledSql('e', rules)})
                 OR ($4::boolean AND EXISTS (
                   SELECT 1 FROM draft_sessions d
                     JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL AND w.status <> 'published'
                    WHERE d.standing_session_id = ss.id AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL
                      AND s.d BETWEEN w.week_start AND w.week_start + 6)))`,
        [standing.map((r) => r.id), dates, tz, withDrafts],
      )
    : { rows: [] };
  const madeOn = new Set(made.map((m) => `${m.id}|${m.d}`));
  // Sessions that won't happen: that week's was deleted, the client or service has stopped, the client is away, or that day's was cancelled.
  const { rows: gone } = standing.length
    ? await db.query<{ id: string; d: string }>(
        `SELECT ss.id, to_char(s.d, 'YYYY-MM-DD') AS d FROM standing_sessions ss JOIN clients c ON c.id = ss.client_id CROSS JOIN unnest($2::date[]) AS s(d)
          WHERE ss.id = ANY($1::uuid[]) AND extract(isodow FROM s.d) = ss.weekday AND (${deletedThatWeekSql('ss', 's.d')} OR ${stoppedSql('c', 'ss.service_id', 's.d')})`,
        [standing.map((r) => r.id), dates],
      )
    : { rows: [] };
  const goneOn = new Set(gone.map((r) => `${r.id}|${r.d}`));
  const clientAway = byClient(await loadClientTimeOff(db, [...new Set([...standing, ...drafted].map((r) => r.client_id))], dates[0]!, dates[dates.length - 1]!));
  const { rows: cancelled } = await db.query<{ staff_id: string; client_id: string; d: string }>(
    `SELECT st.id AS staff_id, c.id AS client_id, to_char(e.start_at AT TIME ZONE $3, 'YYYY-MM-DD') AS d
       FROM clockify_time_entries e
       JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
       JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
      WHERE e.deleted_in_source_at IS NULL AND st.id = ANY($1::uuid[]) AND (e.start_at AT TIME ZONE $3)::date = ANY($2::date[])
        AND ${cancelledSql('e', rules)}`,
    [ids, dates, tz],
  );
  const happens = (r: (typeof standing)[number], date: string) =>
    !madeOn.has(`${r.id}|${date}`) &&
    !goneOn.has(`${r.id}|${date}`) &&
    !cancelled.some((c) => c.d === date && c.staff_id === r.staff_id && c.client_id === r.client_id) &&
    !clientAwayAt(clientAway.get(r.client_id) ?? [], date, r.from_min, r.from_min + r.minutes);
  // Slots held for another client's proposed schedule (weekly, until the hold ends). Not on the day itself.
  const { rows: held } = await db.query<{ staff_id: string; weekday: number }>(
    `SELECT DISTINCT ps.staff_id, ps.weekday
       FROM schedule_proposal_sessions ps
       JOIN schedule_proposal_versions v ON v.id = ps.version_id AND v.status = 'proposed'
       JOIN schedule_proposals p ON p.id = v.proposal_id AND p.status = 'proposed' AND p.deleted_at IS NULL AND p.hold_until >= $5::date
      WHERE ps.deleted_at IS NULL AND ps.staff_id = ANY($1::uuid[]) AND ps.weekday = ANY($2::int[])
        AND ps.start_time < $4::time AND ps.end_time > $3::time AND ($6::uuid IS NULL OR p.client_id <> $6::uuid)
        AND NOT $7::boolean`,
    [ids, [...new Set(dates.map(isoWeekday))], q.start, q.end === '24:00' ? '23:59:59' : q.end, clinicToday(tz), client?.id ?? null, cover || !!q.noHolds],
  );

  // Whether this slot's client can be in a dyad at all.
  const myDyad = client
    ? ((await db.query<{ dyad: DyadSetting | null }>(`SELECT dyad FROM clients WHERE id = $1`, [client.id])).rows[0]?.dyad ?? null)
    : null;
  const dyadService = busy.length ? await loadDyadServices(db, ws) : () => false;
  const mySide: DyadSide = {
    client: client?.id ?? null,
    dyad: myDyad,
    assistant: isAssistantService(service?.name, rules),
    service: service?.name ?? null,
    dyadService: !!service?.dyad_allowed,
    start: startMin,
    end: endMin,
    location: q.location,
  };
  const bookedOn = (s: StaffRow, date: string): Booking[] => {
    const all: Booking[] = [
      ...busy
        .filter((b) => b.d === date && b.workspace_id === s.workspace_id && b.clockify_user_id === s.clockify_user_id)
        .map((b) => booking({ kind: 'booked', id: b.id, date, weekStart: null }, b, b.workspace_id, b.clockify_project_id, b.task_name, dyadService(b.workspace_id, b.task_name), b.from_min, b.to_min)),
      ...drafted.filter((r) => r.staff_id === s.id && r.d === date && !clientAwayAt(clientAway.get(r.client_id) ?? [], date, r.from_min, r.to_min)).map((r) => booking({ kind: 'draft', id: r.id, date, weekStart: r.week_start }, r, r.workspace_id, r.project_id, r.service_name, r.dyad_allowed, r.from_min, r.to_min)),
      ...standing
        .filter((r) => r.staff_id === s.id && r.weekday === isoWeekday(date) && isOnWeek({ everyWeeks: r.every_weeks, anchorWeek: r.anchor_week }, date) && r.starts_on <= date && (r.ends_on === null || date <= r.ends_on) && happens(r, date))
        .map((r) => booking({ kind: 'recurring', id: r.id, date, weekStart: null }, r, r.workspace_id, r.project_id, r.service_name, r.dyad_allowed, r.from_min, r.from_min + r.minutes)),
    ];
    // The same session can be booked, drafted and standing: once is enough.
    return all.filter((b, i) => !b.clientId || all.findIndex((o) => o.clientId === b.clientId && o.from === b.from && o.to === b.to) === i);
  };
  const pairs = new Map<string, DyadPartner>();
  // Booked on some day with no dyad possible then.
  const noPair = new Set<string>();
  const bookings = new Map<string, Booking[]>();
  const clashes = new Map<string, Booking[]>();
  const refused = new Map<string, DyadRefusal[]>();

  const candidates: SlotCandidate[] = staff.map((s) => {
    const mine = schedules.filter((h) => h.staffId === s.id);
    const timeOff = off.filter((t) => t.staff_id === s.id).map((t) => ({ startsOn: t.starts_on, endsOn: t.ends_on, hours: t.hours, status: t.status }));
    const problems = new Map<string, SlotProblem>();
    const add = (p: SlotProblem, date?: string) => {
      const had = problems.get(p.kind);
      if (had) {
        if (date && !had.dates.includes(date)) had.dates.push(date);
      } else problems.set(p.kind, { ...p, dates: date ? [date] : [] });
    };
    // Here a service has to be on their list: with none listed, they aren't suggested.
    const theirs = offers.get(s.id)?.filter((o) => o.serviceId === q.serviceId) ?? [];
    const offered = dates.map((date) => !q.serviceId || (theirs.length > 0 && !notOffered(theirs, q.serviceId, date)));
    if (!offered.includes(true)) add({ kind: 'no_service', dates: [] });
    if (s.booking_status === 'not_bookable') add({ kind: 'not_bookable', dates: [] });
    if (client && s.booking_status === 'no_new_clients' && !s.sees_client) add({ kind: 'new_client', dates: [] });
    if (s.excluded) add({ kind: 'excluded', dates: [] });
    if (s.gender_rule) add({ kind: 'gender_rule', dates: [] });
    // Per day: a switch to another therapist can fall between the dates.
    const keeps = dates.map((date) => ({ date, names: keptInstead(flags, s.id, service ?? { name: null }, rules, date) }));
    const everyDay = keeps.every((k) => k.names);
    for (const k of keeps) if (k.names) add({ kind: 'keep_therapist', dates: [], names: k.names }, everyDay ? undefined : k.date);
    const wrong = settingMismatch(setting, s.work_settings);
    if (wrong) add({ kind: 'wrong_setting', dates: [], setting: wrong });

    let fitsDays = 0;
    for (const date of dates) {
      let ok = !keeps.find((k) => k.date === date)?.names;
      if (offered.includes(true) && !offered[dates.indexOf(date)]) {
        ok = false;
        add({ kind: 'no_service', dates: [] }, date);
      }
      const span = { date, weekday: isoWeekday(date), startMin, endMin };
      const c = availabilityConflict(mine, timeOff, span, q.location, { startsOn: s.starts_on, lastDay: s.last_day });
      if (c) {
        ok = false;
        if (c.kind === 'not_employed') add({ kind: 'not_employed', dates: [], when: c.when, date: c.date }, date);
        else if (c.kind === 'time_off') add({ kind: 'time_off', dates: [], date: c.startsOn, status: c.status }, date);
        else if (c.kind === 'outside_hours') add({ kind: 'outside_hours', dates: [], hours: c.hours }, date);
        else add({ kind: 'wrong_location', dates: [], locations: c.locations }, date);
      } else if (!mine.some((h) => (h.startsOn === null || h.startsOn <= date) && (h.endsOn === null || date <= h.endsOn))) {
        ok = false;
        add({ kind: 'no_hours', dates: [] }, date);
      }
      if (travelChecked(place)) {
        const travel = travelGapConflict(
          { startMin, endMin },
          place,
          nearby.filter((n) => n.d === date && n.workspace_id === s.workspace_id && n.clockify_user_id === s.clockify_user_id).map((n) => ({ start: n.from_min, end: n.to_min, location: n.location, setting: sessionSetting(n.task_name, rules) })),
          needs,
          s.one_location ? { dayStart: 0, dayEnd: 1440 } : null,
        );
        if (travel) {
          ok = false;
          add({ kind: 'travel_gap', dates: [], travel }, date);
        }
      }
      const there = clashingSessions(groupAccounts.has(s.id), client?.id, bookedOn(s, date), (b) => b.clientId);
      if (date === dates[0]) bookings.set(s.id, there);
      if (there.length) {
        ok = false;
        add({ kind: 'booked', dates: [] }, date);
        clashes.set(s.id, [...(clashes.get(s.id) ?? []), ...there]);
        const sides: DyadSide[] = there.map((b) => ({
          client: b.clientId,
          dyad: b.dyad,
          assistant: isAssistantService(b.serviceName, rules),
          service: b.serviceName,
          dyadService: b.dyadService,
          start: b.from,
          end: b.to,
          location: b.location,
        }));
        // One partner only: a third client is never a dyad.
        if (there[0]!.clientId && there.every((b) => b.clientId === there[0]!.clientId) && sides.every((o) => pairing(mySide, [o])?.kind === 'dyad')) {
          const lasting = there.find((b) => b.from <= startMin && b.to >= endMin);
          const b = lasting ?? there[0]!;
          const had = pairs.get(s.id);
          pairs.set(s.id, { clientId: b.clientId!, clientName: b.clientName!, start: clock(b.from), end: clock(b.to), lasts: !!lasting && had?.lasts !== false });
        } else {
          noPair.add(s.id);
          const pair = pairing(mySide, sides);
          if (pair?.kind === 'clash') refused.set(s.id, [...new Set([...(refused.get(s.id) ?? []), ...pair.refused])]);
        }
      }
      const booked = weekHours.get(`${s.workspace_id}|${s.clockify_user_id}|${weekOf(date)}`) ?? 0;
      if (s.max_week_hours !== null && booked + slotHours > s.max_week_hours) {
        ok = false;
        const had = problems.get('over_max');
        if (!had) add({ kind: 'over_max', dates: [], weekHours: round1(booked + slotHours), max: s.max_week_hours }, date);
        else add(had, date);
      }
      if (!groupAccounts.has(s.id) && held.some((h) => h.staff_id === s.id && h.weekday === isoWeekday(date))) {
        ok = false;
        add({ kind: 'on_hold', dates: [] }, date);
      }
      if (ok) fitsDays++;
    }
    const list = [...problems.values()];
    // Problems about the person (not a day) mean no day fits.
    if (list.some((p) => !p.dates.length)) fitsDays = 0;
    return {
      staffId: s.id,
      name: s.name,
      jobTitle: s.job_title,
      group: slotGroup(list),
      fitsDays,
      problems: list,
      bookingStatus: s.booking_status,
      seesClient: s.sees_client,
      preferred: s.preferred,
      weekHours: round1(weekHours.get(`${s.workspace_id}|${s.clockify_user_id}|${weeks[0]}`) ?? 0),
      minWeekHours: s.min_week_hours,
      maxWeekHours: s.max_week_hours,
    };
  });

  // Best first: sees this client, wants more hours (under their minimum), fits more days, fewest hours booked.
  const wantsMore = (c: SlotCandidate) => (c.minWeekHours !== null && c.weekHours < c.minWeekHours ? 1 : 0);
  const load = (c: SlotCandidate) => (c.maxWeekHours ? c.weekHours / c.maxWeekHours : c.weekHours / 40);
  candidates.sort(
    (a, b) =>
      Number(b.preferred) - Number(a.preferred) ||
      Number(b.seesClient) - Number(a.seesClient) ||
      wantsMore(b) - wantsMore(a) ||
      b.fitsDays - a.fitsDays ||
      a.problems.length - b.problems.length ||
      load(a) - load(b) ||
      a.name.localeCompare(b.name),
  );
  for (const id of noPair) pairs.delete(id);
  return { service: service && { id: service.id, name: service.name }, setting, candidates, busy, pairs, bookings, clashes, refused };
}
