import { sessionSetting, travelChecked, travelGapConflict, travelNeeds, travelReach, type TravelGap, type TravelPlace } from '@vitalhis/shared';
import { localSpan } from './clinic-time.ts';
import type { DbClient } from '../db/pool.ts';
import { cancelledSql, loadClinicSettings } from './clinic-settings.ts';

/**
 * Booking form and session form: for each time, does the therapist have another session at a
 * different location, or at the clinic beside an in-home one, closer than the clinic's travel times
 * (Settings)? One entry per span, null when fine or nothing to check. Says nothing about clients: only
 * the other session's location name, or that it's a clinic or in-home one.
 * `ignoreEntryId`: the session being edited, never counted against itself.
 */
export async function travelAtSpans(
  q: DbClient,
  workspaceId: string,
  clockifyUserId: string | null,
  spans: readonly { start: Date; end: Date }[],
  place: TravelPlace,
  timeZone: string,
  ignoreEntryId?: string,
): Promise<(TravelGap | null)[]> {
  const none = spans.map(() => null);
  if (!clockifyUserId || !travelChecked(place) || !spans.length) return none;
  const settings = await loadClinicSettings(q);
  const { nameRules } = settings;
  const needs = travelNeeds(settings);
  const needed = travelReach(needs);
  // Their preference: one location a day (any other location that day counts, however far apart).
  const one = !!(
    await q.query<{ one: boolean }>(`SELECT bool_or(one_location_per_day) AS one FROM staff WHERE workspace_id = $1 AND clockify_user_id = $2 AND deleted_at IS NULL`, [workspaceId, clockifyUserId])
  ).rows[0]?.one;
  if (needed <= 0 && !one) return none;
  const reach = (one ? Math.max(needed, 24 * 60) : needed) * 60_000;
  const from = new Date(Math.min(...spans.map((s) => s.start.getTime())) - reach);
  const to = new Date(Math.max(...spans.map((s) => s.end.getTime())) + reach);
  const { rows } = await q.query<{ start_at: Date; end_at: Date; location: string | null; task_name: string | null }>(
    `SELECT start_at, end_at, NULLIF(location, '') AS location, task_name FROM clockify_time_entries e
      WHERE workspace_id = $1 AND clockify_user_id = $2 AND deleted_in_source_at IS NULL AND end_at IS NOT NULL AND NOT ${cancelledSql('e', nameRules)}
        AND start_at < $4 AND end_at > $3${ignoreEntryId ? ' AND id <> $5' : ''}`,
    ignoreEntryId ? [workspaceId, clockifyUserId, from, to, ignoreEntryId] : [workspaceId, clockifyUserId, from, to],
  );
  return spans.map((s) => {
    // Minutes from this session's start; the clinic day it is on runs from -startOfDay to 1440 - startOfDay.
    const startOfDay = localSpan(s.start, s.end, timeZone).startMin;
    return travelGapConflict(
      { startMin: 0, endMin: Math.round((s.end.getTime() - s.start.getTime()) / 60_000) },
      place,
      rows.map((r) => ({
        start: Math.round((r.start_at.getTime() - s.start.getTime()) / 60_000),
        end: Math.round((r.end_at.getTime() - s.start.getTime()) / 60_000),
        location: r.location,
        setting: sessionSetting(r.task_name, nameRules),
      })),
      needs,
      one ? { dayStart: -startOfDay, dayEnd: 1440 - startOfDay } : null,
    );
  });
}
