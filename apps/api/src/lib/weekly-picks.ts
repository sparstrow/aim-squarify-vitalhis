import { SLOT_FINDER_MAX_WEEKS, type RepeatWeeks, type PickSession, type SlotProblem } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { addDaysIso } from './agreed-schedule.ts';
import type { Booking } from './slot-finder.ts';
import { onWeekSql } from './repeat.ts';

/**
 * For a session that repeats every week: what a therapist has then, telling the sessions they have
 * every week from the one-offs. Shared by the therapist picker, proposals and Recommend schedule.
 */

const clock = (min: number) => {
  const m = Math.max(0, Math.min(1440, min));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

export const toPickSession = (b: Booking): PickSession => ({
  kind: b.source.kind,
  id: b.source.id,
  date: b.source.date,
  weekStart: b.source.weekStart,
  clientId: b.clientId,
  clientName: b.clientName,
  serviceName: b.serviceName,
  start: clock(b.from),
  end: clock(b.to),
  location: b.location,
});

/** The same weekday after the days checked, as far ahead as a series can be booked (or up to its last day). `every`: 2 for one that is every 2 weeks. */
export function weeksAfter(dates: readonly string[], until?: string | null, every: RepeatWeeks = 1): string[] {
  const last = dates[dates.length - 1]!;
  return Array.from({ length: Math.max(0, Math.floor(SLOT_FINDER_MAX_WEEKS / every) - dates.length) }, (_, i) => addDaysIso(last, 7 * every * (i + 1))).filter((d) => !until || d <= until);
}

export interface WeeklySources {
  /** A booked or drafted session's recurring session. */
  standingOf: Map<string, string>;
  /** Each recurring session's last day. */
  until: Map<string, string | null>;
}

/** Which of these come from a recurring session of that therapist's, at its own time. */
export async function loadWeeklySources(db: DbClient, tz: string, bookings: readonly Booking[]): Promise<WeeklySources> {
  const ids = (kind: PickSession['kind']) => [...new Set(bookings.flatMap((b) => (b.source.kind === kind ? [b.source.id] : [])))];
  if (!bookings.length) return { standingOf: new Map(), until: new Map() };
  const { rows: from } = await db.query<{ id: string; standing_id: string }>(
    `SELECT e.id, ss.id AS standing_id
       FROM clockify_time_entries e
       JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
       JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
       JOIN standing_sessions ss ON ss.client_id = c.id AND ss.staff_id = st.id AND ss.deleted_at IS NULL
            AND ss.weekday = extract(isodow FROM e.start_at AT TIME ZONE $3) AND ss.start_time = date_trunc('minute', e.start_at AT TIME ZONE $3)::time
            AND ss.starts_on <= (e.start_at AT TIME ZONE $3)::date AND (ss.ends_on IS NULL OR ss.ends_on >= (e.start_at AT TIME ZONE $3)::date)
            AND ${onWeekSql('ss', '(e.start_at AT TIME ZONE $3)::date')}
       JOIN services sv ON sv.id = ss.service_id AND lower(btrim(sv.name)) = lower(btrim(e.task_name))
      WHERE e.id = ANY($1::uuid[])
     UNION ALL
     SELECT d.id, ss.id
       FROM draft_sessions d
       JOIN standing_sessions ss ON ss.id = d.standing_session_id AND ss.staff_id = d.staff_id AND ss.deleted_at IS NULL
            AND ss.weekday = extract(isodow FROM d.on_date) AND ss.start_time = d.start_time AND ${onWeekSql('ss', 'd.on_date')}
      WHERE d.id = ANY($2::uuid[])`,
    [ids('booked'), ids('draft'), tz],
  );
  const standingOf = new Map(from.map((r) => [r.id, r.standing_id]));
  const { rows: ends } = await db.query<{ id: string; ends_on: string | null }>(`SELECT id, to_char(ends_on, 'YYYY-MM-DD') AS ends_on FROM standing_sessions WHERE id = ANY($1::uuid[])`, [
    [...ids('recurring'), ...standingOf.values()],
  ]);
  return { standingOf, until: new Map(ends.map((r) => [r.id, r.ends_on])) };
}

/** One therapist's sessions then, soonest first: a weekly one once, from the first day it's in the way. */
export function weeklySessions(bookings: readonly Booking[], { standingOf, until }: WeeklySources): PickSession[] {
  const seen = new Set<string>();
  return [...bookings]
    .sort((a, b) => a.source.date.localeCompare(b.source.date) || a.from - b.from)
    .flatMap((b): PickSession[] => {
      const s = toPickSession(b);
      const weekly = s.kind === 'recurring' ? s.id : standingOf.get(s.id);
      const id = weekly ?? s.id;
      if (seen.has(id)) return [];
      seen.add(id);
      return [weekly ? { ...s, kind: 'recurring', id: weekly, weekStart: null, until: until.get(weekly) ?? null } : s];
    });
}

/** The single days to sort out before they're free every week. */
export const daysToSort = (problems: readonly Pick<SlotProblem, 'dates'>[], sessions: readonly Pick<PickSession, 'date'>[]) =>
  [...new Set([...sessions.map((s) => s.date), ...problems.flatMap((p) => p.dates)])].sort();
