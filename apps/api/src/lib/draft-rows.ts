import type { BookingStatus, WorkSetting } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { workSettingsSql } from './clinic-settings.ts';
import type { DraftToCheck } from './draft-checks.ts';
import { excludedSql } from './exclusions.ts';
import { serviceOffSql } from './service-hold.ts';
import { onWeekSql } from './repeat.ts';

/** A draft session with the names for the calendars and what the checks need. */
export interface DraftSessionRow {
  id: string;
  standing_session_id: string | null;
  client_id: string;
  client_name: string;
  service_id: string;
  service_name: string;
  discipline: string | null;
  discipline_id: string | null;
  staff_id: string;
  staff_name: string;
  date: string;
  start: string;
  minutes: number;
  start_at: Date;
  end_at: Date;
  location: string | null;
  room: string | null;
  clockify_entry_id: string | null;
  publish_error: string | null;
  /** For the checks only; not returned. */
  project_id: string;
  workspace_id: string;
  clockify_user_id: string | null;
  staff_starts_on: string | null;
  last_day: string | null;
  booking_status: BookingStatus;
  work_settings: WorkSetting[];
  excluded: boolean;
}

/** The columns of a DraftSessionRow, from any set of rows `d` with a draft session's own columns. */
const rowsSql = (from: string) => `
  SELECT d.id, d.standing_session_id, d.client_id, c.name AS client_name, d.service_id, sv.name AS service_name, sv.discipline_id, dp.name AS discipline,
         d.staff_id, st.name AS staff_name, to_char(d.on_date, 'YYYY-MM-DD') AS date, left(d.start_time::text, 5) AS start, d.minutes,
         (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at,
         ((d.on_date + d.start_time) AT TIME ZONE $2) + make_interval(mins => d.minutes) AS end_at,
         d.location, d.room, d.clockify_entry_id, d.publish_error, c.clockify_project_id AS project_id, st.workspace_id, st.clockify_user_id,
         to_char(st.clinic_start_on, 'YYYY-MM-DD') AS staff_starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day, st.booking_status, ${workSettingsSql('st.work_settings')} AS work_settings,
         ${excludedSql('d.staff_id', 'd.client_id')} AS excluded
    FROM ${from} d
    JOIN clients c ON c.id = d.client_id
    JOIN services sv ON sv.id = d.service_id
    LEFT JOIN disciplines dp ON dp.id = sv.discipline_id AND dp.deleted_at IS NULL
    JOIN staff st ON st.id = d.staff_id`;
const ORDER = 'ORDER BY d.on_date, d.start_time, lower(c.name), d.id';

/** The sessions of a draft week, by day and time. */
export async function loadDraftRows(q: DbClient, timeZone: string, weekId: string): Promise<DraftSessionRow[]> {
  const { rows } = await q.query<DraftSessionRow>(`${rowsSql('draft_sessions')} WHERE d.week_id = $1 AND d.deleted_at IS NULL ${ORDER}`, [weekId, timeZone]);
  return rows;
}

/** A session that isn't a draft (yet), with what the checks need of one. */
export type RowToCheck = Pick<DraftSessionRow, 'id' | 'standing_session_id' | 'client_id' | 'service_id' | 'staff_id' | 'date' | 'start' | 'minutes' | 'location' | 'room'>;

/** These sessions as draft rows, by day and time. */
export async function loadRowsToCheck(q: DbClient, timeZone: string, list: readonly RowToCheck[]): Promise<DraftSessionRow[]> {
  const from = `(SELECT u.*, NULL::text AS clockify_entry_id, NULL::text AS publish_error
    FROM unnest($1::uuid[], $3::uuid[], $4::uuid[], $5::uuid[], $6::uuid[], $7::date[], $8::time[], $9::int[], $10::text[], $11::text[])
      AS u(id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room))`;
  const col = <K extends keyof RowToCheck>(k: K) => list.map((r) => r[k]);
  const { rows } = await q.query<DraftSessionRow>(`${rowsSql(from)} ${ORDER}`, [
    col('id'), timeZone, col('standing_session_id'), col('client_id'), col('service_id'), col('staff_id'), col('date'), col('start'), col('minutes'), col('location'), col('room'),
  ]);
  return rows;
}

/** A recurring session in a week, as the draft session it would be (its `id` is the recurring session's). */
export interface AgreedRow extends DraftSessionRow {
  standing_session_id: string;
  /** The week has it, or somebody took it off: nothing to add. */
  known: boolean;
}

/**
 * The recurring sessions that fall in a week, for clients receiving service then and services that
 * aren't paused or ended (as `fillWeek` adds them).
 */
export async function loadAgreedRows(q: DbClient, timeZone: string, week: { id: string; weekStart: string }, ws: readonly string[]): Promise<AgreedRow[]> {
  const agreed = `(
    SELECT ss.id, ss.id AS standing_session_id, ss.client_id, ss.service_id, ss.staff_id, x.d AS on_date, ss.start_time, ss.minutes, ss.location, ss.room,
           NULL::text AS clockify_entry_id, NULL::text AS publish_error,
           EXISTS (SELECT 1 FROM draft_sessions had
                    WHERE had.standing_session_id = ss.id AND had.on_date BETWEEN $1::date AND $1::date + 6 AND (had.week_id = $3 OR had.week_id IS NULL)
                      -- Added by a recommendation that was undone since: nobody took it off.
                      AND NOT (had.deleted_at IS NOT NULL AND EXISTS (
                        SELECT 1 FROM schedule_recommendations r, jsonb_array_elements(r.changes) c
                         WHERE r.week_id = $3 AND r.undone_at IS NOT NULL AND c->>'kind' = 'add' AND c->>'id' = had.id::text))) AS known
      FROM standing_sessions ss
      CROSS JOIN LATERAL (SELECT $1::date + (ss.weekday - 1) AS d) x
      JOIN clients c ON c.id = ss.client_id AND c.deleted_at IS NULL AND c.care_status NOT IN ('on_hold', 'discharged')
       AND (c.start_date IS NULL OR c.start_date <= x.d) AND (c.last_day IS NULL OR c.last_day >= x.d)
     WHERE ss.deleted_at IS NULL AND ss.starts_on <= x.d AND (ss.ends_on IS NULL OR ss.ends_on >= x.d) AND ${onWeekSql('ss', 'x.d')} AND c.workspace_id = ANY($4::text[])
       AND NOT ${serviceOffSql('ss.client_id', 'ss.service_id', 'x.d')}
  )`;
  const { rows } = await q.query<AgreedRow>(`${rowsSql(agreed).replace(' AS excluded', ' AS excluded, d.known')} ${ORDER}`, [week.weekStart, timeZone, week.id, ws]);
  return rows;
}

export const draftToCheckRow = (r: DraftSessionRow): DraftToCheck => ({
  id: r.id,
  clientId: r.client_id,
  serviceId: r.service_id,
  projectId: r.project_id,
  staffId: r.staff_id,
  workspaceId: r.workspace_id,
  clockifyUserId: r.clockify_user_id,
  staffStartsOn: r.staff_starts_on,
  lastDay: r.last_day,
  bookingStatus: r.booking_status,
  serviceName: r.service_name,
  discipline: r.discipline,
  workSettings: r.work_settings,
  excluded: r.excluded,
  date: r.date,
  start: r.start,
  minutes: r.minutes,
  startAt: r.start_at,
  endAt: r.end_at,
  location: r.location,
  room: r.room,
  ...(r.standing_session_id ? { recurring: true } : {}),
});
