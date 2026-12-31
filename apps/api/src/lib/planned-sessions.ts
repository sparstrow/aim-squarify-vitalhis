import type { HoursOutside, HoursPreview, Repeats } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { DbClient } from '../db/pool.ts';
import { stoppedSql } from './client-left.ts';
import { cancelledSql, loadNameRules } from './clinic-settings.ts';

/**
 * A therapist's (or one client's) sessions ahead: booked in Clockify, drafts not published yet, and standing
 * ones (not of a client who has stopped). Read before a change to their hours or services, to say which it would leave out.
 */

interface Who {
  client: string;
  staff: string | null;
  service: string;
  serviceId: string;
  location: string | null;
}
export interface PlannedSessions {
  booked: (Who & { startAt: Date; endAt: Date })[];
  drafts: (Who & { date: string; start: string; minutes: number })[];
  standing: (Who & Repeats & { weekday: number; start: string; minutes: number; startsOn: string; endsOn: string | null })[];
}

export async function plannedSessions(q: DbClient, config: Config, who: string | { clientId: string }, from: string, to: string | null = null): Promise<PlannedSessions> {
  /** A therapist by id, or a client. */
  const [id, st, c] = typeof who === 'string' ? [who, 'st.id = $1', 'TRUE'] : [who.clientId, 'TRUE', 'c.id = $1'];
  const rules = await loadNameRules(q);
  // One query at a time: q is a transaction's client.
  // The same client sessions the appointment warnings look at (lib/session-warnings.ts).
  const booked = await q.query<PlannedSessions['booked'][number]>(
    `SELECT e.start_at AS "startAt", e.end_at AS "endAt", nullif(e.location, '') AS location, c.name AS client, st.name AS staff, sv.name AS service, sv.id AS "serviceId"
       FROM clockify_time_entries e
       LEFT JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id
       JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
       JOIN services sv ON sv.workspace_id = e.workspace_id AND sv.name = e.task_name AND sv.kind = 'client'
      WHERE ${st} AND ${c} AND e.deleted_in_source_at IS NULL AND e.start_at > now() AND e.end_at IS NOT NULL
        AND (e.start_at AT TIME ZONE $4)::date >= $2::date AND ($3::date IS NULL OR (e.start_at AT TIME ZONE $4)::date <= $3::date)
        AND NOT ${cancelledSql('e', rules)}`,
    [id, from, to, config.timeZone],
  );
  const drafts = await q.query<PlannedSessions['drafts'][number]>(
    `SELECT to_char(d.on_date, 'YYYY-MM-DD') AS date, left(d.start_time::text, 5) AS start, d.minutes, d.location, c.name AS client, st.name AS staff, sv.name AS service, sv.id AS "serviceId"
       FROM draft_sessions d JOIN clients c ON c.id = d.client_id JOIN services sv ON sv.id = d.service_id LEFT JOIN staff st ON st.id = d.staff_id
      WHERE ${st} AND ${c} AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL AND d.on_date >= $2::date AND ($3::date IS NULL OR d.on_date <= $3::date)`,
    [id, from, to],
  );
  const standing = await q.query<PlannedSessions['standing'][number]>(
    `SELECT s.weekday, s.every_weeks AS "everyWeeks", to_char(s.anchor_week, 'YYYY-MM-DD') AS "anchorWeek", left(s.start_time::text, 5) AS start, s.minutes, s.location, to_char(s.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(s.ends_on, 'YYYY-MM-DD') AS "endsOn",
            c.name AS client, st.name AS staff, sv.name AS service, sv.id AS "serviceId"
       FROM standing_sessions s JOIN clients c ON c.id = s.client_id JOIN services sv ON sv.id = s.service_id LEFT JOIN staff st ON st.id = s.staff_id
      WHERE ${st} AND ${c} AND s.deleted_at IS NULL AND (s.ends_on IS NULL OR s.ends_on >= $2::date)
        AND NOT ${stoppedSql('c', 's.service_id', 'greatest($2::date, s.starts_on)')}`,
    [id, from],
  );
  return { booked: booked.rows, drafts: drafts.rows, standing: standing.rows };
}

type Listed = Pick<HoursPreview['sessions'][number], 'kind' | 'date' | 'start'>;
const rank = { standing: 0, booked: 1, draft: 2 };

/** Standing first, then by date and time. */
export const byKindAndDate = (a: Listed, b: Listed) => rank[a.kind] - rank[b.kind] || a.date.localeCompare(b.date) || a.start.localeCompare(b.start);

export const countOutside = (sessions: readonly Listed[]): HoursOutside => ({
  booked: sessions.filter((s) => s.kind === 'booked').length,
  drafts: sessions.filter((s) => s.kind === 'draft').length,
  standing: sessions.filter((s) => s.kind === 'standing').length,
});

/** Minutes from midnight as "HH:MM". */
export const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
