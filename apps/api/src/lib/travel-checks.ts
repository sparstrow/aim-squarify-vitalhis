import { travelGapConflict, type TravelGap } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { loadClinicSettings } from './clinic-settings.ts';

/**
 * Booking form and session form: for each time, does the therapist have another session at a
 * different location closer than the clinic's travel time (Settings)? One entry per span, null when
 * fine or nothing to check. Counts nothing about clients: only the other session's location name.
 * `ignoreEntryId`: the session being edited, never counted against itself.
 */
export async function travelAtSpans(
  q: DbClient,
  workspaceId: string,
  clockifyUserId: string | null,
  spans: readonly { start: Date; end: Date }[],
  location: string | null | undefined,
  ignoreEntryId?: string,
): Promise<(TravelGap | null)[]> {
  const none = spans.map(() => null);
  if (!clockifyUserId || !location?.trim() || !spans.length) return none;
  const needed = (await loadClinicSettings(q)).travelGapMinutes;
  if (needed <= 0) return none;
  const reach = needed * 60_000;
  const from = new Date(Math.min(...spans.map((s) => s.start.getTime())) - reach);
  const to = new Date(Math.max(...spans.map((s) => s.end.getTime())) + reach);
  const { rows } = await q.query<{ start_at: Date; end_at: Date; location: string | null }>(
    `SELECT start_at, end_at, NULLIF(location, '') AS location FROM clockify_time_entries
      WHERE workspace_id = $1 AND clockify_user_id = $2 AND deleted_in_source_at IS NULL AND end_at IS NOT NULL
        AND start_at < $4 AND end_at > $3${ignoreEntryId ? ' AND id <> $5' : ''}`,
    ignoreEntryId ? [workspaceId, clockifyUserId, from, to, ignoreEntryId] : [workspaceId, clockifyUserId, from, to],
  );
  return spans.map((s) =>
    travelGapConflict(
      { startMin: 0, endMin: Math.round((s.end.getTime() - s.start.getTime()) / 60_000) },
      location,
      rows.map((r) => ({
        start: Math.round((r.start_at.getTime() - s.start.getTime()) / 60_000),
        end: Math.round((r.end_at.getTime() - s.start.getTime()) / 60_000),
        location: r.location,
      })),
      needed,
    ),
  );
}
