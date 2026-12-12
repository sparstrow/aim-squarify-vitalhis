import { clientAvailableAt, type ClientAvailability } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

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
