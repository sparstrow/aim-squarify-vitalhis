import type { HoursRequest } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

/**
 * New hours therapists send (scheduling plan step 9): schedules with status pending, approved or
 * declined that a therapist created. One query for the Time off page, My hours and the profile.
 */

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Booked sessions from the schedule's start (or today) to its end that fall outside its hours. */
const outsideSql = (tz: string) => {
  const z = lit(tz);
  const ls = `(e.start_at AT TIME ZONE ${z})`;
  const le = `(coalesce(e.end_at, e.start_at + interval '1 minute') AT TIME ZONE ${z})`;
  return `(SELECT count(*)::int
             FROM clockify_time_entries e
            WHERE e.workspace_id = st.workspace_id AND e.clockify_user_id = st.clockify_user_id AND e.deleted_in_source_at IS NULL
              AND ${ls}::date >= greatest(h.starts_on, (now() AT TIME ZONE ${z})::date)
              AND (h.ends_on IS NULL OR ${ls}::date <= h.ends_on)
              AND NOT EXISTS (SELECT 1 FROM staff_availability a
                               WHERE a.schedule_id = h.id AND a.weekday = extract(isodow FROM ${ls})::int
                                 AND a.start_time <= ${ls}::time AND (a.end_time >= ${le}::time OR ${le}::date > ${ls}::date AND a.end_time = '23:59')))`;
};

interface Row {
  id: string;
  staff_id: string;
  staff_name: string;
  status: HoursRequest['status'];
  label: string | null;
  starts_on: string;
  ends_on: string | null;
  blocks: HoursRequest['blocks'];
  note: string | null;
  created_at: Date;
  created_by: string | null;
  decided_by: string | null;
  decided_at: Date | null;
  notice_days: number;
  outside_sessions: number;
  locked_until: string | null;
}

/** Requests matching `where` (on schedule h and staff st), with $1 = workspace ids. */
export async function loadHoursRequests(q: DbClient, tz: string, where: string, params: unknown[], order = 'h.starts_on, h.created_at, h.id'): Promise<HoursRequest[]> {
  const z = lit(tz);
  const { rows } = await q.query<Row>(
    `SELECT h.id, st.id AS staff_id, st.name AS staff_name, h.status, h.label,
            to_char(h.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(h.ends_on, 'YYYY-MM-DD') AS ends_on,
            coalesce((SELECT json_agg(json_build_object('location', a.location, 'weekday', a.weekday, 'start', left(a.start_time::text, 5), 'end', left(a.end_time::text, 5))
                                      ORDER BY a.location NULLS FIRST, a.weekday, a.start_time)
                        FROM staff_availability a WHERE a.schedule_id = h.id), '[]'::json) AS blocks,
            h.note, h.created_at, c.name AS created_by, d.name AS decided_by, h.decided_at,
            (h.starts_on - (h.created_at AT TIME ZONE ${z})::date)::int AS notice_days,
            CASE WHEN h.status = 'pending' THEN ${outsideSql(tz)} ELSE 0 END AS outside_sessions,
            (SELECT to_char(max(o.locked_until), 'YYYY-MM-DD') FROM staff_availability_schedules o
              WHERE o.staff_id = h.staff_id AND o.status = 'approved' AND o.locked_until >= h.starts_on
                AND (o.ends_on IS NULL OR o.ends_on >= h.starts_on) AND (h.ends_on IS NULL OR o.starts_on IS NULL OR o.starts_on <= h.ends_on)) AS locked_until
       FROM staff_availability_schedules h
       JOIN staff st ON st.id = h.staff_id AND st.deleted_at IS NULL AND st.workspace_id = ANY($1::text[])
       LEFT JOIN users c ON c.id = h.created_by
       LEFT JOIN users d ON d.id = h.decided_by
      WHERE h.starts_on IS NOT NULL AND ${where}
      ORDER BY ${order}`,
    params,
  );
  return rows.map((r) => ({
    id: r.id,
    staff: { id: r.staff_id, name: r.staff_name },
    status: r.status,
    label: r.label,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    blocks: r.blocks,
    note: r.note,
    createdAt: r.created_at.toISOString(),
    createdBy: r.created_by,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at?.toISOString() ?? null,
    noticeDays: r.notice_days,
    outsideSessions: r.outside_sessions,
    lockedUntil: r.locked_until,
  }));
}
