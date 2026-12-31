import { clientAvailableAt, nextRepeat, toMinutes, type ClientAvailability, type ClientAvailabilityPreview } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { DbClient } from '../db/pool.ts';
import { loadClinicSettings } from './clinic-settings.ts';
import { clinicToday, localSpan } from './clinic-time.ts';
import { addDays } from './hours-requests.ts';
import { byKindAndDate, clock, plannedSessions } from './planned-sessions.ts';

/**
 * When a client can come (scheduling plan step 11a): weekly windows with a setting, location and
 * optional dates. Booking, standing and draft checks warn on a session outside them. PHI: callers
 * check permissions and audit.
 */

export type ClientAvailabilityWithClient = ClientAvailability & { clientId: string };

interface Row {
  id: string;
  client_id: string;
  weekday: number;
  start: string;
  end: string;
  setting: ClientAvailability['setting'];
  location: string | null;
  starts_on: string | null;
  ends_on: string | null;
}

/** 24:00 is stored as time 24:00:00. */
const hhmm = (t: string) => t.slice(0, 5);

/** Live windows of these clients, by client, weekday then start. */
export async function loadClientAvailability(q: DbClient, clientIds: readonly string[]): Promise<ClientAvailabilityWithClient[]> {
  if (!clientIds.length) return [];
  const { rows } = await q.query<Row>(
    `SELECT id, client_id, weekday, start_time::text AS start, end_time::text AS "end", setting, location,
            to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on
       FROM client_availability
      WHERE client_id = ANY($1::uuid[]) AND deleted_at IS NULL
      ORDER BY client_id, weekday, start_time, id`,
    [clientIds],
  );
  return rows.map((r) => ({
    id: r.id,
    clientId: r.client_id,
    weekday: r.weekday,
    start: hhmm(r.start),
    end: hhmm(r.end),
    setting: r.setting,
    location: r.location,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
  }));
}

/**
 * For the booking checks: is each clinic-local span outside the client's (by Clockify project)
 * availability? False when they have none set.
 */
export async function clientOutsideAtSpans(
  q: DbClient,
  workspaceId: string,
  projectId: string | null | undefined,
  spans: readonly { date: string; weekday: number; startMin: number; endMin: number }[],
): Promise<boolean[]> {
  if (!projectId || !spans.length) return spans.map(() => false);
  const { rows } = await q.query<{ id: string }>(`SELECT id FROM clients WHERE workspace_id = $1 AND clockify_project_id = $2 AND deleted_at IS NULL`, [workspaceId, projectId]);
  if (!rows[0]) return spans.map(() => false);
  const windows = await loadClientAvailability(q, [rows[0].id]);
  return spans.map((s) => clientAvailableAt(windows, s.date, s.weekday, s.startMin, s.endMin) === false);
}

type Windows = readonly Pick<ClientAvailability, 'weekday' | 'start' | 'end' | 'startsOn' | 'endsOn'>[];
type OutsideSession = ClientAvailabilityPreview['sessions'][number];

/** A client's sessions ahead that fit when they can come now, and wouldn't after a change to it. None when the clinic doesn't check it. */
export async function clientSessionsOutside(q: DbClient, config: Config, clientId: string, before: Windows, after: Windows): Promise<OutsideSession[]> {
  if (!(await loadClinicSettings(q)).checkClientAvailability) return [];
  const today = clinicToday(config.timeZone);
  const breaks = (date: string, startMin: number, endMin: number) => {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
    const fits = (w: Windows) => clientAvailableAt(w, date, weekday, startMin, endMin) !== false;
    return fits(before) && !fits(after);
  };
  const planned = await plannedSessions(q, config, { clientId }, today);
  const out: OutsideSession[] = [];
  const add = (kind: OutsideSession['kind'], date: string, startMin: number, endMin: number, r: { staff: string | null; service: string; location: string | null }) => {
    const left = breaks(date, startMin, endMin);
    if (left) out.push({ kind, date, start: clock(startMin), end: clock(endMin), staff: r.staff, service: r.service, location: r.location });
    return left;
  };
  for (const r of planned.booked) {
    const s = localSpan(r.startAt, r.endAt, config.timeZone);
    add('booked', s.date, s.startMin, s.endMin, r);
  }
  for (const r of planned.drafts) add('draft', r.date, toMinutes(r.start), toMinutes(r.start) + r.minutes, r);
  // A standing session has no last date to walk to: look at its first one after each day the times change.
  const turns = [today, ...[...before, ...after].flatMap((w) => [w.startsOn, w.endsOn && addDays(w.endsOn, 1)]).filter((d): d is string => !!d && d > today)].sort();
  for (const r of planned.standing)
    for (const d of turns) {
      const date = nextRepeat(r, r.weekday, d > r.startsOn ? d : r.startsOn);
      if (r.endsOn && date > r.endsOn) continue;
      if (add('standing', date, toMinutes(r.start), toMinutes(r.start) + r.minutes, r)) break;
    }
  return out.sort(byKindAndDate);
}
