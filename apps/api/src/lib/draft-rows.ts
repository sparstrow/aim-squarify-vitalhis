import type { BookingStatus, WorkSetting } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { workSettingsSql } from './clinic-settings.ts';
import type { DraftToCheck } from './draft-checks.ts';
import { excludedSql } from './exclusions.ts';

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

/** The sessions of a draft week, by day and time. */
export async function loadDraftRows(q: DbClient, timeZone: string, weekId: string): Promise<DraftSessionRow[]> {
  const { rows } = await q.query<DraftSessionRow>(
    `SELECT d.id, d.standing_session_id, d.client_id, c.name AS client_name, d.service_id, sv.name AS service_name, sv.discipline_id, dp.name AS discipline,
            d.staff_id, st.name AS staff_name, to_char(d.on_date, 'YYYY-MM-DD') AS date, left(d.start_time::text, 5) AS start, d.minutes,
            (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at,
            ((d.on_date + d.start_time) AT TIME ZONE $2) + make_interval(mins => d.minutes) AS end_at,
            d.location, d.room, d.clockify_entry_id, d.publish_error, c.clockify_project_id AS project_id, st.workspace_id, st.clockify_user_id,
            to_char(st.clinic_start_on, 'YYYY-MM-DD') AS staff_starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day, st.booking_status, ${workSettingsSql('st.work_settings')} AS work_settings,
            ${excludedSql('d.staff_id', 'd.client_id')} AS excluded
       FROM draft_sessions d
       JOIN clients c ON c.id = d.client_id
       JOIN services sv ON sv.id = d.service_id
       LEFT JOIN disciplines dp ON dp.id = sv.discipline_id AND dp.deleted_at IS NULL
       JOIN staff st ON st.id = d.staff_id
      WHERE d.week_id = $1 AND d.deleted_at IS NULL
      ORDER BY d.on_date, d.start_time, lower(c.name), d.id`,
    [weekId, timeZone],
  );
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
});
