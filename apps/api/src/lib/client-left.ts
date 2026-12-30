import type { DbClient } from '../db/pool.ts';

/**
 * Clients who aren't receiving service on a session's day: they have left (after their last day, or stopped
 * service without one; the last day itself still counts as service), or their status is On hold. Their
 * recurring sessions stay on the profile, but a draft of one is never published (`publishWeek`), however
 * it got into the week. One paused service isn't this: the client's others carry on (`service-hold.ts`).
 */

/** SQL: has the client (alias `c`) left by `date`? A last day decides when there is one, whatever the status is by now. */
export const clientLeftSql = (c: string, date: string) => `coalesce(${date} > ${c}.last_day, ${c}.care_status = 'discharged')`;

/** SQL: has the client (alias `c`) left by `date`, or has this service of theirs ended by then? Their recurring session stays as a record, but nobody comes. */
export const stoppedSql = (c: string, service: string, date: string) =>
  `(${clientLeftSql(c, date)} OR EXISTS (SELECT 1 FROM client_services s_ WHERE s_.client_id = ${c}.id AND s_.service_id = ${service} AND s_.deleted_at IS NULL AND ${date} > s_.ended_on))`;

/** SQL: is the client (alias `c`) on hold? It has no dates, so it holds for every session not published yet. */
export const clientOnHoldSql = (c: string) => `(${c}.care_status = 'on_hold')`;

/** The clients who have a last day (`lastDay`), stopped service or are on hold. */
export async function loadClientsNotReceiving(q: DbClient, clientIds: readonly string[]): Promise<Map<string, { lastDay: string | null; stopped: boolean; onHold: boolean }>> {
  if (!clientIds.length) return new Map();
  const { rows } = await q.query<{ id: string; last_day: string | null; stopped: boolean; on_hold: boolean }>(
    `SELECT c.id, to_char(c.last_day, 'YYYY-MM-DD') AS last_day, c.care_status = 'discharged' AS stopped, ${clientOnHoldSql('c')} AS on_hold
       FROM clients c WHERE c.id = ANY($1::uuid[]) AND (c.last_day IS NOT NULL OR c.care_status IN ('discharged', 'on_hold'))`,
    [clientIds],
  );
  return new Map(rows.map((r) => [r.id, { lastDay: r.last_day, stopped: r.stopped, onHold: r.on_hold }]));
}
