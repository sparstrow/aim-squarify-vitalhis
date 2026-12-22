import { isFeeService, notOffered, toMinutes, type NameRules, type NotOffered, type OfferedService, type ServicesPreview } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { DbClient } from '../db/pool.ts';
import { nextWeekday } from './agreed-schedule.ts';
import { loadNameRules } from './clinic-settings.ts';
import { localSpan } from './clinic-time.ts';
import { byKindAndDate, clock, plannedSessions } from './planned-sessions.ts';

/**
 * The services therapists offer (`staff_services`): kept by hand on the profile, each with an
 * optional first and last day. Everything that asks "do they offer this then?" goes through here.
 */

/** SQL: is a staff_services row (alias) in effect on a date expression? */
export const offeredOnSql = (alias: string, date: string) =>
  `(${alias}.deleted_at IS NULL AND (${alias}.starts_on IS NULL OR ${alias}.starts_on <= ${date}) AND (${alias}.ends_on IS NULL OR ${alias}.ends_on >= ${date}))`;

/** SQL: someone's services that have a first or last day, as JSON (serviceDatesSchema). */
export const serviceDatesSql = (staffId: string) =>
  `coalesce((SELECT json_agg(json_build_object('serviceId', sd_.service_id, 'startsOn', to_char(sd_.starts_on, 'YYYY-MM-DD'), 'endsOn', to_char(sd_.ends_on, 'YYYY-MM-DD')) ORDER BY sd_.service_id)
               FROM staff_services sd_
              WHERE sd_.staff_id = ${staffId} AND sd_.deleted_at IS NULL AND (sd_.starts_on IS NOT NULL OR sd_.ends_on IS NOT NULL)), '[]'::json)`;

/** The services each of these people offers, with their dates. Nobody's services entered yet: not in the map; all removed: an empty list. */
export async function loadOffers(q: DbClient, staffIds: readonly string[]): Promise<Map<string, OfferedService[]>> {
  const out = new Map<string, OfferedService[]>();
  if (!staffIds.length) return out;
  const { rows } = await q.query<OfferedService & { staffId: string; removed: boolean }>(
    `SELECT staff_id AS "staffId", service_id AS "serviceId", to_char(starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(ends_on, 'YYYY-MM-DD') AS "endsOn", deleted_at IS NOT NULL AS removed
       FROM staff_services WHERE staff_id = ANY($1::uuid[])`,
    [[...new Set(staffIds)]],
  );
  for (const { staffId, removed, ...o } of rows) out.set(staffId, [...(out.get(staffId) ?? []), ...(removed ? [] : [o])]);
  return out;
}

/** For the booking forms: does the therapist offer the service (by name) on each of these days? null = yes, or nothing to check. */
export async function notOfferedAtDates(
  q: DbClient,
  workspaceId: string,
  staffId: string,
  serviceName: string | null | undefined,
  rules: NameRules,
  dates: readonly string[],
): Promise<(NotOffered | null)[]> {
  const none = dates.map(() => null);
  // Fees (a cancellation fee, a late pick-up) aren't something a therapist offers.
  if (!serviceName || isFeeService(serviceName, rules)) return none;
  const { rows } = await q.query<{ id: string }>(`SELECT id FROM services WHERE workspace_id = $1 AND name = $2 AND kind = 'client'`, [workspaceId, serviceName]);
  if (!rows[0]) return none;
  const offers = (await loadOffers(q, [staffId])).get(staffId);
  return dates.map((d) => notOffered(offers, rows[0]!.id, d));
}

type Listed = ServicesPreview['sessions'][number];

/** Someone's client sessions ahead for a service they offer then now, and wouldn't after a change. */
export async function sessionsNotOffered(
  q: DbClient,
  config: Config,
  staffId: string,
  from: string,
  before: readonly OfferedService[] | undefined,
  after: readonly OfferedService[],
): Promise<Listed[]> {
  const rules = await loadNameRules(q);
  const planned = await plannedSessions(q, config, staffId, from);
  const lost = (r: { serviceId: string; service: string }, date: string) =>
    !isFeeService(r.service, rules) && !notOffered(before, r.serviceId, date) && !!notOffered(after, r.serviceId, date);
  const out: Listed[] = [];
  const add = (kind: Listed['kind'], date: string, startMin: number, endMin: number, r: { client: string; service: string; location: string | null }) =>
    out.push({ kind, date, start: clock(startMin), end: clock(endMin), client: r.client, service: r.service, location: r.location });
  for (const r of planned.booked) {
    const s = localSpan(r.startAt, r.endAt, config.timeZone);
    if (lost(r, s.date)) add('booked', s.date, s.startMin, s.endMin, r);
  }
  for (const r of planned.drafts) if (lost(r, r.date)) add('draft', r.date, toMinutes(r.start), toMinutes(r.start) + r.minutes, r);
  // A standing session goes on for ever: look at its first date after each day the list changes.
  const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const turns = [...(before ?? []), ...after].flatMap((o) => [o.startsOn, o.endsOn && nextDay(o.endsOn)]).filter((d): d is string => !!d && d > from);
  for (const r of planned.standing) {
    const dates = [from, ...turns].map((d) => nextWeekday(d > r.startsOn ? d : r.startsOn, r.weekday)).sort();
    const date = dates.find((d) => (!r.endsOn || d <= r.endsOn) && lost(r, d));
    if (date) add('standing', date, toMinutes(r.start), toMinutes(r.start) + r.minutes, r);
  }
  return out.sort(byKindAndDate);
}
