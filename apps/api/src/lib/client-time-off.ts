import { clientAwayAt, type ClientAwayReason, type ClientTimeOff, type ClinicSettings } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

/**
 * Client time off: days, or part of one day, a client is away. PHI: callers check the permission and
 * audit. The reason and note go only to `schedule.plan`; everyone else gets the dates ("Away").
 */

interface Row {
  id: string;
  client_id: string;
  starts_on: string;
  ends_on: string;
  start: string | null;
  end: string | null;
  reason: ClientAwayReason;
  note: string | null;
  told_at: Date;
}

const SELECT = `
  SELECT id, client_id, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
         left(start_time::text, 5) AS start, CASE WHEN end_time = '24:00' THEN '24:00' ELSE left(end_time::text, 5) END AS end,
         reason, note, updated_at AS told_at
    FROM client_time_off`;

/** `toldAt`: when it was entered or last changed, the latest the clinic can have been told. Stays on the server. */
export type ClientTimeOffWithClient = ClientTimeOff & { clientId: string; toldAt: Date };

const toTimeOff = (r: Row): ClientTimeOffWithClient => ({
  id: r.id,
  clientId: r.client_id,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  start: r.start,
  end: r.end,
  reason: r.reason,
  note: r.note,
  toldAt: r.told_at,
});

/** Live time off of these clients that touches [from, to] (inclusive dates; to null = no end), by first day. */
export async function loadClientTimeOff(q: DbClient, clientIds: readonly string[], from: string, to: string | null): Promise<ClientTimeOffWithClient[]> {
  if (!clientIds.length) return [];
  const { rows } = await q.query<Row>(
    `${SELECT}
      WHERE client_id = ANY($1::uuid[]) AND deleted_at IS NULL AND ends_on >= $2::date AND ($3::date IS NULL OR starts_on <= $3::date)
      ORDER BY starts_on, start_time NULLS FIRST, id`,
    [clientIds, from, to],
  );
  return rows.map(toTimeOff);
}

/** Grouped by client. */
export function byClient<T extends { clientId: string }>(entries: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const e of entries) out.set(e.clientId, [...(out.get(e.clientId) ?? []), e]);
  return out;
}

/** When a session the client is away for is kept as cancelled by them. */
export interface AwayRule {
  on: boolean;
  noticeHours: number;
}
export const awayRule = (s: Pick<ClinicSettings, 'markClientAwaySessions' | 'statusBilling'>): AwayRule => ({ on: s.markClientAwaySessions, noticeHours: s.statusBilling.noticeHours });

/**
 * The time off that makes a session cancelled by the client, or undefined: they aren't away then, or the
 * clinic was told with less notice than the cancellation policy asks. Then it may be a late cancellation,
 * which costs the family money, so a person decides.
 */
export const cancelledByAway = (entries: readonly ClientTimeOffWithClient[], rule: AwayRule, s: { date: string; startMin: number; endMin: number; startAt: Date }) =>
  rule.on ? clientAwayAt(entries.filter((t) => s.startAt.getTime() - t.toldAt.getTime() >= rule.noticeHours * 3_600_000), s.date, s.startMin, s.endMin) : undefined;

/**
 * For the booking checks: is the client (by Clockify project) away at each clinic-local span?
 * Answers only yes or no (no reason): booking forms show "Client away".
 */
export async function clientAwayAtSpans(
  q: DbClient,
  workspaceId: string,
  projectId: string | null | undefined,
  spans: readonly { date: string; startMin: number; endMin: number }[],
): Promise<boolean[]> {
  if (!projectId || !spans.length) return spans.map(() => false);
  const { rows } = await q.query<{ id: string }>(`SELECT id FROM clients WHERE workspace_id = $1 AND clockify_project_id = $2 AND deleted_at IS NULL`, [workspaceId, projectId]);
  if (!rows[0]) return spans.map(() => false);
  const dates = spans.map((s) => s.date).sort();
  const off = await loadClientTimeOff(q, [rows[0].id], dates[0]!, dates[dates.length - 1]!);
  return spans.map((s) => !!clientAwayAt(off, s.date, s.startMin, s.endMin));
}
