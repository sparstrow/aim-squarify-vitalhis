import { availabilityChecks, availabilityConflict, toMinutes, type AvailabilitySchedule, type HoursOutside, type HoursPreview, type HoursRequest } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { DbClient } from '../db/pool.ts';
import { nextWeekday } from './agreed-schedule.ts';
import { cancelledSql, loadClinicSettings } from './clinic-settings.ts';
import { localSpan } from './clinic-time.ts';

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

/** PUT /api/staff/:id/availability/from-date. `warnings`: what no longer fits. */
export interface ReplacedHours {
  schedules: AvailabilitySchedule[];
  warnings: string[];
}

export const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

/** Approved schedules of these staff, with hours, earliest first. */
export async function approvedSchedules(q: DbClient, staffIds: string[]): Promise<(AvailabilitySchedule & { staffId: string })[]> {
  if (!staffIds.length) return [];
  const { rows } = await q.query<{ id: string; staff_id: string; label: string | null; starts_on: string | null; ends_on: string | null; locked_until: string | null; blocks: AvailabilitySchedule['blocks'] }>(
    `SELECT s.id, s.staff_id, s.label, to_char(s.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(s.ends_on, 'YYYY-MM-DD') AS ends_on,
            to_char(s.locked_until, 'YYYY-MM-DD') AS locked_until,
            coalesce((SELECT json_agg(json_build_object('location', a.location, 'weekday', a.weekday, 'start', left(a.start_time::text, 5), 'end', left(a.end_time::text, 5))
                                      ORDER BY a.location NULLS FIRST, a.weekday, a.start_time)
                        FROM staff_availability a WHERE a.schedule_id = s.id), '[]'::json) AS blocks
       FROM staff_availability_schedules s
      WHERE s.staff_id = ANY($1::uuid[]) AND s.status = 'approved'
      ORDER BY s.starts_on NULLS FIRST, s.created_at`,
    [staffIds],
  );
  return rows.map((r) => ({ id: r.id, staffId: r.staff_id, label: r.label, startsOn: r.starts_on, endsOn: r.ends_on, lockedUntil: r.locked_until, blocks: r.blocks }));
}

/** The latest lock that hasn't ended on schedules overlapping [from, to]. */
export const lockOn = (schedules: AvailabilitySchedule[], from: string, to: string | null) =>
  schedules
    .filter((s) => s.lockedUntil && s.lockedUntil >= from && (s.endsOn === null || s.endsOn >= from) && (to === null || s.startsOn === null || s.startsOn <= to))
    .map((s) => s.lockedUntil!)
    .sort()
    .at(-1) ?? null;

/**
 * Make room for new hours on [S, E]: schedules before are cut short, ones inside are removed, one
 * spanning it is split.
 */
export async function clearDates(tx: DbClient, staffId: string, S: string, E: string | null, userId: string) {
  const changes = { shortened: 0, removed: 0, split: 0 };
  const overlapping = (await approvedSchedules(tx, [staffId])).filter(
    (o) => (o.endsOn === null || o.endsOn >= S) && (E === null || o.startsOn === null || o.startsOn <= E),
  );
  for (const o of overlapping) {
    const before = o.startsOn === null || o.startsOn < S;
    const after = E !== null && (o.endsOn === null || o.endsOn > E);
    if (before && after) {
      const { rows: copy } = await tx.query<{ id: string }>(
        `INSERT INTO staff_availability_schedules (staff_id, label, starts_on, ends_on, locked_until, created_by)
         SELECT staff_id, label, $2::date, ends_on, locked_until, $3 FROM staff_availability_schedules WHERE id = $1 RETURNING id`,
        [o.id, addDays(E!, 1), userId],
      );
      await tx.query(
        `INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time, created_by)
         SELECT staff_id, $2, location, weekday, start_time, end_time, $3 FROM staff_availability WHERE schedule_id = $1`,
        [o.id, copy[0]!.id, userId],
      );
      await tx.query(`UPDATE staff_availability_schedules SET ends_on = $2::date WHERE id = $1`, [o.id, addDays(S, -1)]);
      changes.split++;
    } else if (before) {
      await tx.query(`UPDATE staff_availability_schedules SET ends_on = $2::date WHERE id = $1`, [o.id, addDays(S, -1)]);
      changes.shortened++;
    } else if (after) {
      await tx.query(`UPDATE staff_availability_schedules SET starts_on = $2::date WHERE id = $1`, [o.id, addDays(E!, 1)]);
      changes.shortened++;
    } else {
      await tx.query(`DELETE FROM staff_availability WHERE schedule_id = $1`, [o.id]);
      await tx.query(`DELETE FROM staff_availability_schedules WHERE id = $1`, [o.id]);
      changes.removed++;
    }
  }
  return changes;
}

export async function insertBlocks(tx: DbClient, staffId: string, scheduleId: string, blocks: AvailabilitySchedule['blocks'], userId: string) {
  if (!blocks.length) return;
  await tx.query(
    `INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time, created_by)
     SELECT $1, $2, u.location, u.weekday, u.start_time::time, u.end_time::time, $3
       FROM unnest($4::text[], $5::smallint[], $6::text[], $7::text[]) AS u(location, weekday, start_time, end_time)`,
    [staffId, scheduleId, userId, blocks.map((b) => b.location), blocks.map((b) => b.weekday), blocks.map((b) => `${b.start}:00`), blocks.map((b) => `${b.end}:00`)],
  );
}

/** The primary location only stays while they have hours there, or hours that aren't tied to a place. */
export const dropUnusedPrimary = (tx: DbClient, staffId: string) =>
  tx.query(
    `UPDATE staff SET primary_location = NULL
      WHERE id = $1 AND primary_location IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM staff_availability a WHERE a.staff_id = $1 AND (a.location IS NULL OR a.location = staff.primary_location))`,
    [staffId],
  );

type OutsideSession = HoursPreview['sessions'][number];

/** Someone's client sessions ahead, from a day (to a day), that fit their hours now and wouldn't after a change. */
export async function sessionsOutside(
  q: DbClient,
  config: Config,
  staffId: string,
  from: string,
  to: string | null,
  before: readonly AvailabilitySchedule[],
  after: readonly AvailabilitySchedule[],
): Promise<OutsideSession[]> {
  const settings = await loadClinicSettings(q);
  const checks = availabilityChecks(settings);
  const problem = (date: string, startMin: number, endMin: number, location: string | null): OutsideSession['problem'] | null => {
    const span = { date, weekday: new Date(`${date}T00:00:00Z`).getUTCDay() || 7, startMin, endMin };
    const check = (s: readonly AvailabilitySchedule[]) => availabilityConflict(s, [], span, location, null, checks);
    const now = check(before) ? null : check(after);
    return now?.kind === 'outside_hours' || now?.kind === 'wrong_location' ? now.kind : null;
  };
  // One query at a time: q is a transaction's client.
  // The same client sessions the appointment warnings look at (lib/session-warnings.ts).
  const booked = await q.query<{ start_at: Date; end_at: Date; location: string | null; client: string; service: string }>(
    `SELECT e.start_at, e.end_at, nullif(e.location, '') AS location, c.name AS client, sv.name AS service
       FROM clockify_time_entries e
       JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id
       JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
       JOIN services sv ON sv.workspace_id = e.workspace_id AND sv.name = e.task_name AND sv.kind = 'client'
      WHERE st.id = $1 AND e.deleted_in_source_at IS NULL AND e.start_at > now() AND e.end_at IS NOT NULL
        AND (e.start_at AT TIME ZONE $4)::date >= $2::date AND ($3::date IS NULL OR (e.start_at AT TIME ZONE $4)::date <= $3::date)
        AND NOT ${cancelledSql('e', settings.nameRules)}`,
    [staffId, from, to, config.timeZone],
  );
  const drafts = await q.query<{ on_date: string; start: string; minutes: number; location: string | null; client: string; service: string }>(
    `SELECT to_char(d.on_date, 'YYYY-MM-DD') AS on_date, left(d.start_time::text, 5) AS start, d.minutes, d.location, c.name AS client, sv.name AS service
       FROM draft_sessions d JOIN clients c ON c.id = d.client_id JOIN services sv ON sv.id = d.service_id
      WHERE d.staff_id = $1 AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL AND d.on_date >= $2::date AND ($3::date IS NULL OR d.on_date <= $3::date)`,
    [staffId, from, to],
  );
  const standing = await q.query<{ weekday: number; start: string; minutes: number; location: string | null; starts_on: string; ends_on: string | null; client: string; service: string }>(
    `SELECT s.weekday, left(s.start_time::text, 5) AS start, s.minutes, s.location, to_char(s.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(s.ends_on, 'YYYY-MM-DD') AS ends_on,
            c.name AS client, sv.name AS service
       FROM standing_sessions s JOIN clients c ON c.id = s.client_id JOIN services sv ON sv.id = s.service_id
      WHERE s.staff_id = $1 AND s.deleted_at IS NULL AND (s.ends_on IS NULL OR s.ends_on >= $2::date)`,
    [staffId, from],
  );
  const out: OutsideSession[] = [];
  const add = (kind: OutsideSession['kind'], date: string, startMin: number, endMin: number, r: { client: string; service: string; location: string | null }) => {
    const why = problem(date, startMin, endMin, r.location);
    if (why) out.push({ kind, date, start: clock(startMin), end: clock(endMin), client: r.client, service: r.service, location: r.location, problem: why });
    return !!why;
  };
  for (const r of booked.rows) {
    const s = localSpan(r.start_at, r.end_at, config.timeZone);
    add('booked', s.date, s.startMin, s.endMin, r);
  }
  for (const r of drafts.rows) add('draft', r.on_date, toMinutes(r.start), toMinutes(r.start) + r.minutes, r);
  // A standing session goes on for ever: look at its first date after each day the hours change.
  const turns = [from, ...[...before, ...after].map((s) => s.startsOn).filter((d): d is string => !!d && d > from)].sort();
  for (const r of standing.rows)
    for (const d of turns) {
      const date = nextWeekday(d > r.starts_on ? d : r.starts_on, r.weekday);
      if ((to && date > to) || (r.ends_on && date > r.ends_on)) continue;
      if (add('standing', date, toMinutes(r.start), toMinutes(r.start) + r.minutes, r)) break;
    }
  const rank = { standing: 0, booked: 1, draft: 2 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
}

const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export const countOutside = (sessions: readonly OutsideSession[]): HoursOutside => ({
  booked: sessions.filter((s) => s.kind === 'booked').length,
  drafts: sessions.filter((s) => s.kind === 'draft').length,
  standing: sessions.filter((s) => s.kind === 'standing').length,
});

/** The same, as lines for the assistant's connector: counts only. */
export async function hoursBreaks(...args: Parameters<typeof sessionsOutside>): Promise<string[]> {
  const n = countOutside(await sessionsOutside(...args));
  return [
    n.booked > 0 && `Booked sessions outside the new hours: ${n.booked}`,
    n.drafts > 0 && `Draft sessions outside the new hours: ${n.drafts}`,
    n.standing > 0 && `Standing sessions outside the new hours: ${n.standing}`,
  ].filter((x): x is string => !!x);
}
