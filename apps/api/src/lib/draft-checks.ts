import { availabilityChecks, availabilityConflict, clashingSessions, clientAvailableAt, clientAwayAt, closedAt, countConcurrent, isAssistantService, isFeeService, notOffered, pairing, sessionSetting, settingMismatch, travelGapConflict, type WorkSetting, type BookingStatus, type DraftWarning, type TimeOffStatus, type TimedEntry, type DyadSide } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { loadScheduleHours, timeOffHoursSql } from '../routes/staff-profile.ts';
import { loadLocations, norm } from '../routes/locations.ts';
import { byClient, loadClientTimeOff } from './client-time-off.ts';
import { loadDyads } from './dyad.ts';
import { groupSession, groupedIds, groupingOf, loadGrouping } from './client-grouping.ts';
import { cancelledSql, loadClinicSettings, loadNameRules } from './clinic-settings.ts';
import { keptInstead, loadClientFlags } from './client-flags.ts';
import { loadClientAvailability } from './client-availability.ts';
import { loadClosedDays } from './holidays.ts';
import { loadServiceHolds } from './service-hold.ts';
import { loadOffers } from './staff-offers.ts';
import { loadGenderBlocked } from './gender-rule.ts';
import { therapistOffSql } from './time-off-sessions.ts';

/**
 * Scheduling assistant step 6: the checks on a week's draft sessions. Run whenever the week is read,
 * so time off approved after the draft was made shows straight away. Warnings only; nothing blocks.
 * Reuses the booking checks (`availabilityConflict`, room occupancy rules) with the draft's
 * clinic-local date and time.
 */

/** What the checks need of one draft session (internal ids stay on the server). */
export interface DraftToCheck {
  id: string;
  /**
   * Set for a session that already is in Clockify (`clockify_time_entries.id`; `id` is the same value):
   * it is one of the entries seen by the others, never counted against itself.
   */
  entryId?: string;
  clientId: string;
  /** The client service the session is for, to warn when it's on hold or ended. */
  serviceId?: string | null;
  projectId: string;
  staffId: string;
  workspaceId: string;
  clockifyUserId: string | null;
  staffStartsOn: string | null;
  lastDay: string | null;
  bookingStatus: BookingStatus;
  /** The service's name (its setting is checked against workSettings). */
  serviceName: string;
  discipline: string | null;
  workSettings: WorkSetting[];
  /** On the clients-to-avoid list: publishing refuses it. */
  excluded: boolean;
  date: string;
  start: string;
  minutes: number;
  startAt: Date;
  endAt: Date;
  location: string | null;
  room: string | null;
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const isoWeekday = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

interface EntryRow {
  id: string;
  start_at: Date;
  end_at: Date | null;
  workspace_id: string;
  clockify_user_id: string;
  clockify_project_id: string | null;
  task_name: string | null;
  location: string | null;
  room: string | null;
}

/**
 * Grouping issues per draft: each client's week is their drafts plus what's in Clockify for them and
 * their siblings, not cancelled.
 */
async function draftGrouping(q: DbClient, ws: readonly string[], timeZone: string, drafts: readonly DraftToCheck[], ignored: readonly string[]) {
  let ignore = ignored;
  const out = new Map<string, DraftWarning[]>();
  const grouping = await loadGrouping(q, [...new Set(drafts.map((d) => d.clientId))]);
  if (!grouping.size) return out;
  const rules = await loadNameRules(q);
  ignore = [...ignore, ...drafts.flatMap((d) => (d.entryId ? [d.entryId] : []))];
  const dates = drafts.map((d) => d.date).sort();
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  const { rows: booked } = await q.query<{ client_id: string; day: string; start: number; minutes: number; location: string | null; task_name: string | null }>(
    `SELECT c.id AS client_id, to_char(e.start_at AT TIME ZONE $3, 'YYYY-MM-DD') AS day,
            (extract(hour FROM e.start_at AT TIME ZONE $3) * 60 + extract(minute FROM e.start_at AT TIME ZONE $3))::int AS start,
            (extract(epoch FROM e.end_at - e.start_at) / 60)::int AS minutes, NULLIF(e.location, '') AS location, e.task_name
       FROM clockify_time_entries e
       JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
      WHERE c.id = ANY($1::uuid[]) AND e.workspace_id = ANY($2::text[]) AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL
        AND NOT ${cancelledSql('e', rules)}
        AND e.start_at >= date_trunc('week', $4::date)::timestamp AT TIME ZONE $3
        AND e.start_at < (date_trunc('week', $5::date) + interval '7 days') AT TIME ZONE $3${
          ignore.length ? `\n        AND NOT (e.id::text = ANY($6::text[]) OR e.clockify_id = ANY($6::text[]))` : ''
        }`,
    ignore.length ? [groupedIds(grouping), ws, timeZone, first, last, ignore] : [groupedIds(grouping), ws, timeZone, first, last],
  );
  const sessions = [
    ...booked.map((b) => ({ id: null, client: b.client_id, session: groupSession(rules, b.day, b.start, b.start + b.minutes, b.location, b.task_name) })),
    ...drafts.map((d) => ({ id: d.id, client: d.clientId, session: groupSession(rules, d.date, toMin(d.start), toMin(d.start) + d.minutes, d.location, d.serviceName, d.discipline) })),
  ];
  const perClient = new Map<string, ReturnType<typeof groupSession>[]>();
  for (const s of sessions) perClient.set(s.client, [...(perClient.get(s.client) ?? []), s.session]);
  const of = (client: string) => perClient.get(client) ?? [];
  for (const s of sessions) if (s.id) out.set(s.id, groupingOf(grouping, s.client, s.session, of));
  return out;
}

/**
 * Warnings per draft session id. `ws`: the configured workspaces.
 * Optional `ignoreEntryIds`: our `clockify_time_entries.id` UUIDs or Clockify `clockify_id` strings
 * to exclude (e.g. a program's own linked entries).
 */
export async function checkDrafts(
  q: DbClient,
  ws: readonly string[],
  timeZone: string,
  drafts: readonly DraftToCheck[],
  ignoreEntryIds?: readonly string[],
): Promise<Map<string, DraftWarning[]>> {
  const out = new Map<string, DraftWarning[]>();
  if (!drafts.length) return out;
  const ignore = ignoreEntryIds?.length ? [...new Set(ignoreEntryIds.filter(Boolean))] : [];
  const rules = await loadNameRules(q);
  const settings = await loadClinicSettings(q);
  const travelGap = settings.travelGapMinutes;
  const checks = availabilityChecks(settings);
  const groupAccounts = new Set(settings.groupStaffIds);
  const staffIds = [...new Set(drafts.map((d) => d.staffId))];
  const dates = drafts.map((d) => d.date).sort();
  const from = new Date(Math.min(...drafts.map((d) => d.startAt.getTime())));
  const to = new Date(Math.max(...drafts.map((d) => d.endAt.getTime())));
  // Sessions up to the travel time away count too (their location may be too far to reach in time).
  // Someone who prefers one location a day: every session that day counts, so look a day either side.
  const oneLocation = new Set(
    (await q.query<{ id: string }>(`SELECT id FROM staff WHERE id = ANY($1::uuid[]) AND one_location_per_day`, [staffIds])).rows.map((r) => r.id),
  );
  const reach = (oneLocation.size ? Math.max(travelGap, 24 * 60) : travelGap) * 60_000;

  // One query at a time: q may be a transaction's client.
  const hours = await loadScheduleHours(q, staffIds);
  const off = await q.query<{ staff_id: string; starts_on: string; ends_on: string; hours: { start: string; end: string }[]; status: TimeOffStatus }>(
    `SELECT t.staff_id, to_char(t.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(t.ends_on, 'YYYY-MM-DD') AS ends_on,
            ${timeOffHoursSql('t')} AS hours, t.status
       FROM staff_time_off t
      WHERE t.staff_id = ANY($1::uuid[]) AND t.deleted_at IS NULL AND t.status <> 'declined'
        AND t.starts_on <= $3::date AND t.ends_on >= $2::date`,
    [staffIds, dates[0], dates[dates.length - 1]],
  );
  // Every Clockify entry in the week's span (any task: a therapist in admin hours is busy too), but not
  // one marked as its therapist's time off: its cover isn't a second session for the client.
  const { rows: entries } = await q.query<EntryRow>(
    `SELECT e.id, e.start_at, e.end_at, e.workspace_id, e.clockify_user_id, e.clockify_project_id, e.task_name, NULLIF(e.location, '') AS location, NULLIF(e.room, '') AS room
       FROM clockify_time_entries e
      WHERE e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND NOT ${therapistOffSql('e', rules)}
        AND e.start_at < $3 AND coalesce(e.end_at, e.start_at) > $2${
          ignore.length ? `\n        AND NOT (e.id::text = ANY($4::text[]) OR e.clockify_id = ANY($4::text[]))` : ''
        }`,
    ignore.length ? [ws, new Date(from.getTime() - reach), new Date(to.getTime() + reach), ignore] : [ws, new Date(from.getTime() - reach), new Date(to.getTime() + reach)],
  );
  // "No new clients": pairs (staff, client project) that have had a session, for those staff only.
  const picky = drafts.filter((d) => d.bookingStatus === 'no_new_clients' && d.clockifyUserId);
  const seen = new Map<string, Set<string>>();
  if (picky.length) {
    const pickyStaff = [...new Set(picky.map((d) => d.clockifyUserId!))];
    const pickyProjects = [...new Set(picky.map((d) => d.projectId))];
    const { rows } = await q.query<{ u: string; p: string; w: string; ids: string[] }>(
      `SELECT e.clockify_user_id AS u, e.clockify_project_id AS p, e.workspace_id AS w, array_agg(e.id::text) AS ids
         FROM clockify_time_entries e
        WHERE e.deleted_in_source_at IS NULL AND e.clockify_user_id = ANY($1::text[]) AND e.clockify_project_id = ANY($2::text[])${
          ignore.length ? `\n          AND NOT (e.id::text = ANY($3::text[]) OR e.clockify_id = ANY($3::text[]))` : ''
        }
        GROUP BY e.clockify_user_id, e.clockify_project_id, e.workspace_id`,
      ignore.length ? [pickyStaff, pickyProjects, ignore] : [pickyStaff, pickyProjects],
    );
    for (const r of rows) seen.set(`${r.w}|${r.u}|${r.p}`, new Set(r.ids));
  }
  const locations = drafts.some((d) => d.location && d.room) ? await loadLocations(q) : [];
  const away = byClient(await loadClientTimeOff(q, [...new Set(drafts.map((d) => d.clientId))], dates[0]!, dates[dates.length - 1]!));
  const holds = await loadServiceHolds(q, drafts);
  const offers = await loadOffers(q, staffIds);
  const genderRule = await loadGenderBlocked(q, drafts);
  const closedDays = await loadClosedDays(q, dates[0]!, dates[dates.length - 1]!);
  const windows = byClient(await loadClientAvailability(q, [...new Set(drafts.map((d) => d.clientId))]));

  const dyads = await loadDyads(
    q,
    ws,
    drafts.map((d) => d.clientId),
    entries.flatMap((e) => (e.clockify_project_id ? [e.clockify_project_id] : [])),
  );
  const flags = await loadClientFlags(q, [], drafts.map((d) => d.clientId));
  // Drafts that moved their standing session: the family may want to hear first.
  const { rows: moved } = await q.query<{ id: string }>(
    `SELECT d.id FROM draft_sessions d
       JOIN standing_sessions s ON s.id = d.standing_session_id
      WHERE d.id = ANY($1::uuid[])
        AND (s.staff_id <> d.staff_id OR s.start_time <> d.start_time OR s.minutes <> d.minutes OR s.weekday <> extract(isodow FROM d.on_date))`,
    [drafts.map((d) => d.id)],
  );
  const changed = new Set(moved.map((m) => m.id));
  const grouped = await draftGrouping(q, ws, timeZone, drafts, ignore);
  const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) => aStart < bEnd && bStart < aEnd;
  const entryEnd = (e: EntryRow) => (e.end_at ?? e.start_at).getTime();
  // A long range has thousands of entries: look them up by the (UTC) days they touch, not one by one per session.
  const dayOf = (ms: number) => Math.floor(ms / 86_400_000);
  const entriesByDay = new Map<number, EntryRow[]>();
  for (const x of entries) {
    for (let day = dayOf(x.start_at.getTime()); day <= dayOf(entryEnd(x)); day++) {
      const list = entriesByDay.get(day);
      if (list) list.push(x);
      else entriesByDay.set(day, [x]);
    }
  }
  const entriesOn = (firstDay: number, lastDay: number) => {
    const found = new Set<EntryRow>();
    for (let day = firstDay; day <= lastDay; day++) for (const x of entriesByDay.get(day) ?? []) found.add(x);
    return [...found];
  };
  // Real drafts only: sessions already in Clockify are among the entries.
  const plain = drafts.filter((d) => !d.entryId);
  // A client is keyed by "workspace|project", so a draft and a Clockify session of theirs match.
  const draftSide = (d: DraftToCheck): DyadSide => ({
    client: `${d.workspaceId}|${d.projectId}`,
    dyad: dyads.of(d.clientId),
    assistant: isAssistantService(d.serviceName, rules),
    service: d.serviceName,
    dyadService: dyads.service(d.workspaceId, d.serviceName),
    start: d.startAt.getTime(),
    end: d.endAt.getTime(),
    location: d.location,
  });
  const entrySide = (x: EntryRow): DyadSide => ({
    client: x.clockify_project_id ? `${x.workspace_id}|${x.clockify_project_id}` : null,
    dyad: dyads.ofProject(x.workspace_id, x.clockify_project_id),
    assistant: isAssistantService(x.task_name, rules),
    service: x.task_name,
    dyadService: dyads.service(x.workspace_id, x.task_name),
    start: x.start_at.getTime(),
    end: entryEnd(x),
    location: x.location,
  });

  for (const d of drafts) {
    const warnings: DraftWarning[] = [];
    const s = d.startAt.getTime();
    const e = d.endAt.getTime();
    const schedules = hours.filter((h) => h.staffId === d.staffId);
    const timeOff = off.rows
      .filter((t) => t.staff_id === d.staffId)
      .map((t) => ({ startsOn: t.starts_on, endsOn: t.ends_on, hours: t.hours, status: t.status }));
    const span = { date: d.date, weekday: isoWeekday(d.date), startMin: toMin(d.start), endMin: toMin(d.start) + d.minutes };
    const conflict = availabilityConflict(schedules, timeOff, span, d.location, { startsOn: d.staffStartsOn, lastDay: d.lastDay }, checks);
    if (conflict) warnings.push(conflict);
    else if (checks.hours && !schedules.some((h) => (h.startsOn === null || h.startsOn <= d.date) && (h.endsOn === null || d.date <= h.endsOn))) {
      warnings.push({ kind: 'no_hours' });
    }

    if (d.excluded) warnings.push({ kind: 'client_excluded' });
    if (genderRule.has(`${d.staffId}|${d.clientId}`)) warnings.push({ kind: 'gender_rule' });

    const flag = flags.of(d.clientId);
    const keep = keptInstead(flag, d.staffId, { name: d.serviceName }, rules, d.date);
    if (keep) warnings.push({ kind: 'keep_therapist', names: keep });
    if (flag?.notice && changed.has(d.id)) warnings.push({ kind: 'tell_family' });
    warnings.push(...(grouped.get(d.id) ?? []));

    const clientOff = clientAwayAt(away.get(d.clientId) ?? [], d.date, span.startMin, span.endMin);
    if (clientOff) warnings.push({ kind: 'client_away', reason: clientOff.reason });
    const hold = d.serviceId ? holds.get(`${d.clientId}|${d.serviceId}`) : undefined;
    if (hold?.onHold) warnings.push({ kind: 'service_held', until: hold.until });
    else if (hold?.endedOn && d.date > hold.endedOn) warnings.push({ kind: 'service_ended', endedOn: hold.endedOn });
    const closed = closedAt(closedDays, span, d.location);
    if (closed) warnings.push({ kind: 'clinic_closed', name: closed.name });
    if (settings.checkClientAvailability && clientAvailableAt(windows.get(d.clientId) ?? [], d.date, span.weekday, span.startMin, span.endMin) === false) warnings.push({ kind: 'outside_availability' });

    const wrongSetting = settingMismatch(sessionSetting(d.serviceName, [], rules), d.workSettings);
    if (wrongSetting) warnings.push({ kind: 'wrong_setting', setting: wrongSetting });
    const unoffered = d.serviceId && !isFeeService(d.serviceName, rules) ? notOffered(offers.get(d.staffId), d.serviceId, d.date) : null;
    if (unoffered) warnings.push({ kind: 'service_not_offered', ...unoffered });

    if (d.bookingStatus === 'not_bookable') warnings.push({ kind: 'not_bookable' });
    else if (d.bookingStatus === 'no_new_clients' && !(d.clockifyUserId && [...(seen.get(`${d.workspaceId}|${d.clockifyUserId}|${d.projectId}`) ?? [])].some((id) => id !== d.entryId))) {
      warnings.push({ kind: 'new_client' });
    }

    // Double-booking: the therapist (any other session), the client (with someone else).
    // Sessions already in Clockify are among `entries`; only real drafts are "others".
    const others = plain.filter((o) => o.id !== d.id && overlaps(s, e, o.startAt.getTime(), o.endAt.getTime()));
    const live = entriesOn(dayOf(s), dayOf(e)).filter((x) => x.id !== d.entryId && x.start_at.getTime() < e && entryEnd(x) > s);
    const group = groupAccounts.has(d.staffId);
    const mineDrafts = clashingSessions(group, d.clientId, others.filter((o) => o.staffId === d.staffId), (o) => o.clientId);
    const mineClockify = d.clockifyUserId
      ? clashingSessions(group, d.projectId, live.filter((x) => x.workspace_id === d.workspaceId && x.clockify_user_id === d.clockifyUserId), (x) => x.clockify_project_id)
      : [];
    const pair = pairing(draftSide(d), [...mineDrafts.map(draftSide), ...mineClockify.map(entrySide)]);
    if (pair?.kind === 'dyad') warnings.push({ kind: 'dyad' });
    else if (pair) {
      warnings.push({ kind: 'staff_booked', drafts: mineDrafts.length, clockify: mineClockify.length });
      if (pair.refused.length) warnings.push({ kind: 'dyad_refused', by: pair.refused });
    }
    // Travel: the therapist's nearest session at another location that day leaves too little time.
    const prefersOne = oneLocation.has(d.staffId);
    if ((travelGap > 0 || prefersOne) && d.location) {
      const near = [
        ...plain
          .filter((o) => o.id !== d.id && o.staffId === d.staffId && o.date === d.date)
          .map((o) => ({ start: toMin(o.start), end: toMin(o.start) + o.minutes, location: o.location })),
        ...(d.clockifyUserId
          ? entriesOn(dayOf(s) - 1, dayOf(e) + 1)
              .filter((x) => x.id !== d.entryId && x.end_at && x.workspace_id === d.workspaceId && x.clockify_user_id === d.clockifyUserId)
              .map((x) => ({
                start: span.startMin + Math.round((x.start_at.getTime() - s) / 60_000),
                end: span.startMin + Math.round((x.end_at!.getTime() - s) / 60_000),
                location: x.location,
              }))
          : []),
      ];
      const travel = travelGapConflict(span, d.location, near, travelGap, prefersOne ? { dayStart: 0, dayEnd: 1440 } : null);
      if (travel) warnings.push({ kind: 'travel_gap', ...travel });
    }
    const dAssist = isAssistantService(d.serviceName, rules);
    const clientDrafts = others.filter((o) => o.clientId === d.clientId && o.staffId !== d.staffId && isAssistantService(o.serviceName, rules) === dAssist).length;
    const clientClockify = live.filter(
      (x) =>
        x.workspace_id === d.workspaceId &&
        x.clockify_project_id === d.projectId &&
        x.clockify_user_id !== d.clockifyUserId &&
        isAssistantService(x.task_name, rules) === dAssist,
    ).length;
    if (clientDrafts || clientClockify) warnings.push({ kind: 'client_booked', drafts: clientDrafts, clockify: clientClockify });

    // Room space, as the room picker counts it: overlapping sessions sharing a therapist or client count once.
    if (d.location && d.room) {
      const loc = locations.find((l) => norm(l.clockifyValue) === norm(d.location!));
      const room = loc?.rooms.find((r) => norm(r.clockifyValue) === norm(d.room!));
      if (loc && room) {
        const inRoom = (location: string | null, r: string | null) => !!location && !!r && norm(location) === norm(loc.clockifyValue) && norm(r) === norm(room.clockifyValue);
        const clip = (start: number, end: number, staff: string | null, client: string | null): TimedEntry => ({ start: Math.max(s, start), end: Math.min(e, end), staff, client });
        const here = [
          ...live.filter((x) => x.end_at && inRoom(x.location, x.room)).map((x) => clip(x.start_at.getTime(), entryEnd(x), x.clockify_user_id, x.clockify_project_id)),
          ...others.filter((o) => inRoom(o.location, o.room)).map((o) => clip(o.startAt.getTime(), o.endAt.getTime(), o.clockifyUserId ?? `staff:${o.staffId}`, o.projectId)),
        ];
        const me: TimedEntry = { start: s, end: e, staff: d.clockifyUserId ?? `staff:${d.staffId}`, client: d.projectId };
        if (countConcurrent([...here, me], Infinity).peak > room.capacity) warnings.push({ kind: 'room_full', capacity: room.capacity });
      }
    }
    out.set(d.id, warnings);
  }
  return out;
}
