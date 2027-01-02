import { availabilityChecks, availabilityConflict, clashingSessions, clientAvailableAt, clientAwayAt, closedAt, countConcurrent, draftNotPublished, goTogether, groupingText, isAssistantService, isOtherLocation, isFeeService, notOffered, pairing, sessionSetting, settingMismatch, travelChecked, travelGapConflict, travelNeeds, travelReach, type WorkSetting, type BookingStatus, type DraftWarning, type TimeOffStatus,
  type TimeOffKind, type TimedEntry, type DyadSide, type GroupingIssue } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { loadScheduleHours, timeOffHoursSql } from '../routes/staff-profile.ts';
import { loadLocations, norm } from '../routes/locations.ts';
import { loadUsualLocations } from './service-locations.ts';
import { awayRule, byClient, cancelledByAway, loadClientTimeOff } from './client-time-off.ts';
import { loadDyads } from './dyad.ts';
import { groupSession, groupedIds, groupingOf, loadGrouping } from './client-grouping.ts';
import { clinicMidnight } from './clinic-time.ts';
import { cancelledSql, loadClinicSettings, loadNameRules } from './clinic-settings.ts';
import { keptInstead, loadClientFlags } from './client-flags.ts';
import { loadClientAvailability } from './client-availability.ts';
import { loadClientsNotReceiving } from './client-left.ts';
import { loadClosedDays } from './holidays.ts';
import { loadServiceHolds, serviceOffAt } from './service-hold.ts';
import { loadOffers } from './staff-offers.ts';
import { onWeekSql } from './repeat.ts';
import { loadGenderBlocked } from './gender-rule.ts';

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
  /** A draft of a recurring session: publishing it saves it as cancelled when the client said in time that they're away. */
  recurring?: true;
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

/** Remembers the answer for the last list asked about: the checks ask about the same one again and again. */
function oncePerList<T>(make: (drafts: readonly DraftToCheck[]) => T) {
  let last: { list: readonly DraftToCheck[]; made: T } | null = null;
  return (list: readonly DraftToCheck[]): T => {
    if (last?.list !== list) last = { list, made: make(list) };
    return last.made;
  };
}
function byClientId<T>(rows: readonly { client: string; session: T }[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const had = out.get(r.client);
    if (had) had.push(r.session);
    else out.set(r.client, [r.session]);
  }
  return out;
}

/**
 * For the Slot Finder: what a session at this time would do to the family's week, by day, against what's
 * booked for the client and their siblings. The same check as a draft session's.
 */
export async function slotGrouping(
  q: DbClient,
  ws: readonly string[],
  timeZone: string,
  s: Pick<DraftToCheck, 'clientId' | 'serviceName' | 'discipline' | 'start' | 'minutes' | 'location'> & { dates: readonly string[] },
): Promise<{ text: string; dates: string[] }[]> {
  const { issues } = await prepareGrouping(q, ws, timeZone, [s.clientId], s.dates[0]!, s.dates.at(-1)!, [], () => false);
  const out = new Map<string, string[]>();
  for (const date of s.dates) {
    const me = { ...s, id: 'slot', date } as unknown as DraftToCheck;
    for (const w of issues(me, [me])) {
      const text = groupingText(w as GroupingIssue);
      out.set(text, [...(out.get(text) ?? []), date]);
    }
  }
  return [...out].map(([text, dates]) => ({ text, dates }));
}

/**
 * Grouping issues of a draft: each client's week is their drafts plus what's in Clockify for them and
 * their siblings, not cancelled. Loaded once for `clientIds` between two days.
 */
async function prepareGrouping(q: DbClient, ws: readonly string[], timeZone: string, clientIds: readonly string[], first: string, last: string, ignore: readonly string[], cancelled: (d: DraftToCheck) => boolean) {
  const grouping = await loadGrouping(q, clientIds);
  const siblings = (clientId: string) => grouping.get(clientId)?.siblings.map((x) => x.id) ?? [];
  if (!grouping.size) return { siblings, issues: () => [] };
  const rules = await loadNameRules(q);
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
  const live = byClientId(booked.map((b) => ({ client: b.client_id, session: groupSession(rules, b.day, b.start, b.start + b.minutes, b.location, b.task_name) })));
  const asSession = (d: DraftToCheck) => groupSession(rules, d.date, toMin(d.start), toMin(d.start) + d.minutes, d.location, d.serviceName, d.discipline);
  // Each session of a list keeps one object, so it's never compared with itself.
  const planOf = oncePerList((drafts: readonly DraftToCheck[]) => {
    const own = new Map(drafts.map((d) => [d.id, { client: d.clientId, session: asSession(d) }]));
    return { own, perClient: byClientId(drafts.flatMap((d) => (cancelled(d) ? [] : [own.get(d.id)!]))) };
  });
  const issues = (d: DraftToCheck, drafts: readonly DraftToCheck[]): DraftWarning[] => {
    if (!grouping.has(d.clientId)) return [];
    const { own, perClient } = planOf(drafts);
    return groupingOf(grouping, d.clientId, own.get(d.id)!.session, (client) => [...(live.get(client) ?? []), ...(perClient.get(client) ?? [])]);
  };
  return { siblings, issues };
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
  if (!drafts.length) return new Map();
  const { check } = await prepareDraftChecks(q, ws, timeZone, drafts, { ignoreEntryIds });
  return new Map(drafts.map((d) => [d.id, check(d, drafts)]));
}

/** A therapist who could be given one of the sessions (auto scheduling). */
export type StaffToCheck = Pick<DraftToCheck, 'staffId' | 'clockifyUserId' | 'bookingStatus'>;

/** A client a session could be added for (auto scheduling). */
export type ClientToCheck = Pick<DraftToCheck, 'clientId' | 'projectId' | 'serviceId'>;

export interface DraftChecks {
  /**
   * The warnings of a session, with `drafts` as the week's plan (itself included). Works in memory, so a
   * change can be tried without saving it. `moved`: whether it differs from its recurring session;
   * left out, as saved.
   */
  check: (d: DraftToCheck, drafts: readonly DraftToCheck[], opts?: { moved?: boolean }) => DraftWarning[];
  /** A client's linked siblings: their times may depend on each other. */
  siblings: (clientId: string) => string[];
}

/**
 * Loads what the checks need for these sessions. Auto scheduling also names the therapists (`staff`),
 * the clients it may add a session for, and the days (YYYY-MM-DD) its changes may use.
 */
export async function prepareDraftChecks(
  q: DbClient,
  ws: readonly string[],
  timeZone: string,
  drafts: readonly DraftToCheck[],
  opts: { ignoreEntryIds?: readonly string[]; staff?: readonly StaffToCheck[]; clients?: readonly ClientToCheck[]; days?: { from: string; to: string } } = {},
): Promise<DraftChecks> {
  const { ignoreEntryIds, days } = opts;
  const people: readonly StaffToCheck[] = [...drafts, ...(opts.staff ?? [])];
  const clients: readonly ClientToCheck[] = [...drafts, ...(opts.clients ?? [])];
  const clientIds = [...new Set(clients.map((c) => c.clientId))];
  const ignore = ignoreEntryIds?.length ? [...new Set(ignoreEntryIds.filter(Boolean))] : [];
  const rules = await loadNameRules(q);
  const settings = await loadClinicSettings(q);
  const travel = travelNeeds(settings);
  const travelGap = travelReach(travel);
  const checks = availabilityChecks(settings);
  const groupAccounts = new Set(settings.groupStaffIds);
  const staffIds = [...new Set(people.map((d) => d.staffId))];
  const dates = [...drafts.map((d) => d.date), ...(days ? [days.from, days.to] : [])].sort();
  const from = new Date(Math.min(...drafts.map((d) => d.startAt.getTime()), ...(days ? [clinicMidnight(timeZone, days.from).getTime()] : [])));
  const to = new Date(Math.max(...drafts.map((d) => d.endAt.getTime()), ...(days ? [clinicMidnight(timeZone, days.to).getTime() + 86_400_000] : [])));
  // Sessions up to the travel time away count too (their location may be too far to reach in time).
  // Someone who prefers one location a day: every session that day counts, so look a day either side.
  const oneLocation = new Set(
    (await q.query<{ id: string }>(`SELECT id FROM staff WHERE id = ANY($1::uuid[]) AND one_location_per_day`, [staffIds])).rows.map((r) => r.id),
  );
  const reach = (oneLocation.size ? Math.max(travelGap, 24 * 60) : travelGap) * 60_000;

  // One query at a time: q may be a transaction's client.
  const hours = await loadScheduleHours(q, staffIds);
  const off = await q.query<{ staff_id: string; starts_on: string; ends_on: string; hours: { start: string; end: string }[]; status: TimeOffStatus; kind: TimeOffKind }>(
    `SELECT t.staff_id, to_char(t.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(t.ends_on, 'YYYY-MM-DD') AS ends_on,
            ${timeOffHoursSql('t')} AS hours, t.status, t.kind
       FROM staff_time_off t
      WHERE t.staff_id = ANY($1::uuid[]) AND t.deleted_at IS NULL AND t.status <> 'declined'
        AND t.starts_on <= $3::date AND t.ends_on >= $2::date`,
    [staffIds, dates[0], dates[dates.length - 1]],
  );
  // Every Clockify entry in the week's span (any task: a therapist in admin hours is busy too), but not
  // a cancelled one, or one marked as its therapist's time off: nobody is busy then.
  const { rows: entries } = await q.query<EntryRow>(
    `SELECT e.id, e.start_at, e.end_at, e.workspace_id, e.clockify_user_id, e.clockify_project_id, e.task_name, NULLIF(e.location, '') AS location, NULLIF(e.room, '') AS room
       FROM clockify_time_entries e
      WHERE e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND NOT ${cancelledSql('e', rules)}
        AND e.start_at < $3 AND coalesce(e.end_at, e.start_at) > $2${
          ignore.length ? `\n        AND NOT (e.id::text = ANY($4::text[]) OR e.clockify_id = ANY($4::text[]))` : ''
        }`,
    ignore.length ? [ws, new Date(from.getTime() - reach), new Date(to.getTime() + reach), ignore] : [ws, new Date(from.getTime() - reach), new Date(to.getTime() + reach)],
  );
  // "No new clients": pairs (staff, client project) that have had a session, for those staff only.
  const picky = people.filter((d) => d.bookingStatus === 'no_new_clients' && d.clockifyUserId);
  const seen = new Map<string, Set<string>>();
  if (picky.length) {
    const pickyStaff = [...new Set(picky.map((d) => d.clockifyUserId!))];
    const pickyProjects = [...new Set((opts.staff ? clients : drafts.filter((d) => d.bookingStatus === 'no_new_clients')).map((d) => d.projectId))];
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
  const locations = days || drafts.some((d) => d.location && d.room) ? await loadLocations(q) : [];
  const away = byClient(await loadClientTimeOff(q, clientIds, dates[0]!, dates[dates.length - 1]!));
  const rule = awayRule(settings);
  /** The time off that cancels a recurring session, so nobody is busy with it. */
  const awayFor = (d: DraftToCheck) => {
    const off = d.recurring && away.get(d.clientId);
    return off ? cancelledByAway(off, rule, { date: d.date, startMin: toMin(d.start), endMin: toMin(d.start) + d.minutes, startAt: d.startAt }) : undefined;
  };
  const closedDays = await loadClosedDays(q, dates[0]!, dates[dates.length - 1]!);
  /** The holiday a recurring session goes on the schedule as. */
  const holidayFor = (d: DraftToCheck) =>
    d.recurring && !d.entryId ? closedAt(closedDays, { date: d.date, startMin: toMin(d.start), endMin: toMin(d.start) + d.minutes }, d.location) : undefined;
  /** On the schedule, but nobody comes. */
  const wontHappen = (d: DraftToCheck) => !!holidayFor(d) || !!awayFor(d);
  const holds = await loadServiceHolds(q, clients);
  const usual = await loadUsualLocations(q, clientIds);
  const notReceiving = await loadClientsNotReceiving(q, clientIds);
  const now = new Date();
  const offers = await loadOffers(q, staffIds);
  // It answers for any of these therapists with any of these clients.
  const genderRule = await loadGenderBlocked(q, clientIds.length ? [...clientIds.map((clientId) => ({ staffId: staffIds[0]!, clientId })), ...staffIds.map((staffId) => ({ staffId, clientId: clientIds[0]! }))] : []);
  const windows = byClient(await loadClientAvailability(q, clientIds));

  const dyads = await loadDyads(
    q,
    ws,
    clientIds,
    entries.flatMap((e) => (e.clockify_project_id ? [e.clockify_project_id] : [])),
  );
  const flags = await loadClientFlags(q, [], clientIds);
  // Drafts that moved their standing session: the family may want to hear first.
  const { rows: movedRows } = await q.query<{ id: string }>(
    `SELECT d.id FROM draft_sessions d
       JOIN standing_sessions s ON s.id = d.standing_session_id
      WHERE d.id = ANY($1::uuid[])
        AND (s.staff_id <> d.staff_id OR s.start_time <> d.start_time OR s.minutes <> d.minutes OR s.weekday <> extract(isodow FROM d.on_date))`,
    [drafts.map((d) => d.id)],
  );
  const changed = new Set(movedRows.map((m) => m.id));
  // Its recurring session is every 2 weeks, and the week it was made for is one it's off. A session moved by hand to another week keeps the week it was made for.
  const { rows: offRows } = await q.query<{ id: string }>(
    `SELECT coalesce(e.id, d.id) AS id FROM draft_sessions d
       JOIN standing_sessions s ON s.id = d.standing_session_id AND s.deleted_at IS NULL AND s.every_weeks = 2
       LEFT JOIN clockify_time_entries e ON e.clockify_id = d.clockify_entry_id AND e.workspace_id = ANY($3::text[])
      WHERE d.deleted_at IS NULL AND (d.id = ANY($1::uuid[]) OR e.id = ANY($2::uuid[])) AND NOT ${onWeekSql('s', 'd.on_date')}`,
    [drafts.map((d) => d.id), drafts.flatMap((d) => (d.entryId ? [d.entryId] : [])), ws],
  );
  const offWeek = new Set(offRows.map((r) => r.id));
  const { siblings, issues: groupingWarnings } = await prepareGrouping(q, ws, timeZone, clientIds, dates[0]!, dates[dates.length - 1]!, [...ignore, ...drafts.flatMap((d) => (d.entryId ? [d.entryId] : []))], wontHappen);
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
  // Real drafts only, and ones that happen: sessions already in Clockify are among the entries.
  const plainOf = oncePerList((list) => list.filter((d) => !d.entryId && !wontHappen(d)));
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

  // By therapist: auto scheduling asks thousands of times.
  const hoursOf = new Map(staffIds.map((id) => [id, hours.filter((x) => x.staffId === id)]));
  const offOf = new Map(staffIds.map((id) => [id, off.rows.filter((x) => x.staff_id === id)]));

  const check: DraftChecks['check'] = (d, drafts, { moved = changed.has(d.id) } = {}) => {
    const warnings: DraftWarning[] = [];
    const s = d.startAt.getTime();
    const e = d.endAt.getTime();
    const schedules = hoursOf.get(d.staffId) ?? [];
    const timeOff = (offOf.get(d.staffId) ?? []).map((t) => ({ startsOn: t.starts_on, endsOn: t.ends_on, hours: t.hours, status: t.status, kind: t.kind }));
    const span = { date: d.date, weekday: isoWeekday(d.date), startMin: toMin(d.start), endMin: toMin(d.start) + d.minutes };
    const conflict = availabilityConflict(schedules, timeOff, span, d.location, { startsOn: d.staffStartsOn, lastDay: d.lastDay }, checks);
    if (conflict) warnings.push(conflict);
    else if (checks.hours && !schedules.some((h) => (h.startsOn === null || h.startsOn <= d.date) && (h.endsOn === null || d.date <= h.endsOn))) {
      warnings.push({ kind: 'no_hours' });
    }

    if (d.excluded) warnings.push({ kind: 'client_excluded' });
    if (genderRule.has(`${d.staffId}|${d.clientId}`)) warnings.push({ kind: 'gender_rule' });
    // On hold, or stopped without a last day: sessions they already had are fine, so only drafts and what's ahead.
    const status = notReceiving.get(d.clientId);
    const ahead = !d.entryId || d.startAt > now;
    if (status?.lastDay ? d.date > status.lastDay : status?.stopped && ahead) warnings.push({ kind: 'client_left', lastDay: status!.lastDay });
    else if (status?.onHold && ahead) warnings.push({ kind: 'client_on_hold' });
    // It doesn't happen: only what would stop it from being published still matters.
    const stops = warnings.filter((w) => draftNotPublished([w]));
    const holiday = holidayFor(d);
    if (holiday) return [...stops, { kind: 'clinic_closed', name: holiday.name, marked: true }];
    const cancels = awayFor(d);
    if (cancels) return [...stops, { kind: 'client_away', reason: cancels.reason, marked: true }];

    const flag = flags.of(d.clientId);
    const keep = keptInstead(flag, d.staffId, { name: d.serviceName }, rules, d.date);
    if (keep) warnings.push({ kind: 'keep_therapist', names: keep });
    if (flag?.notice && moved) warnings.push({ kind: 'tell_family' });
    if (offWeek.has(d.id) && ahead) warnings.push({ kind: 'off_week' });
    warnings.push(...groupingWarnings(d, drafts));

    const clientOff = clientAwayAt(away.get(d.clientId) ?? [], d.date, span.startMin, span.endMin);
    if (clientOff) warnings.push({ kind: 'client_away', reason: clientOff.reason });
    const serviceOff = d.serviceId ? serviceOffAt(holds.get(`${d.clientId}|${d.serviceId}`), d.date) : null;
    if (serviceOff) warnings.push(serviceOff);
    const closed = closedAt(closedDays, span, d.location);
    if (closed) warnings.push({ kind: 'clinic_closed', name: closed.name });
    if (settings.checkClientAvailability && clientAvailableAt(windows.get(d.clientId) ?? [], d.date, span.weekday, span.startMin, span.endMin) === false) warnings.push({ kind: 'outside_availability' });

    const home = d.serviceId ? usual.get(`${d.clientId}|${d.serviceId}`) : undefined;
    if (home && isOtherLocation(d.location, home.value)) warnings.push({ kind: 'other_location', location: home.name });

    const wrongSetting = settingMismatch(sessionSetting(d.serviceName, rules), d.workSettings);
    if (wrongSetting) warnings.push({ kind: 'wrong_setting', setting: wrongSetting });
    const unoffered = d.serviceId && !isFeeService(d.serviceName, rules) ? notOffered(offers.get(d.staffId), d.serviceId, d.date) : null;
    if (unoffered) warnings.push({ kind: 'service_not_offered', ...unoffered });

    if (d.bookingStatus === 'not_bookable') warnings.push({ kind: 'not_bookable' });
    else if (d.bookingStatus === 'no_new_clients' && !(d.clockifyUserId && [...(seen.get(`${d.workspaceId}|${d.clockifyUserId}|${d.projectId}`) ?? [])].some((id) => id !== d.entryId))) {
      warnings.push({ kind: 'new_client' });
    }

    // Double-booking: the therapist (any other session), the client (with someone else).
    // Sessions already in Clockify are among `entries`; only real drafts are "others".
    const plain = plainOf(drafts);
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
    // Travel: the therapist's nearest session at another location (or the clinic beside in-home) that day leaves too little time.
    const prefersOne = oneLocation.has(d.staffId);
    const place = { location: d.location, setting: sessionSetting(d.serviceName, rules) };
    if ((travelGap > 0 || prefersOne) && travelChecked(place)) {
      const near = [
        ...plain
          .filter((o) => o.id !== d.id && o.staffId === d.staffId && o.date === d.date)
          .map((o) => ({ start: toMin(o.start), end: toMin(o.start) + o.minutes, location: o.location, setting: sessionSetting(o.serviceName, rules) })),
        ...(d.clockifyUserId
          ? entriesOn(dayOf(s) - 1, dayOf(e) + 1)
              .filter((x) => x.id !== d.entryId && x.end_at && x.workspace_id === d.workspaceId && x.clockify_user_id === d.clockifyUserId)
              .map((x) => ({
                start: span.startMin + Math.round((x.start_at.getTime() - s) / 60_000),
                end: span.startMin + Math.round((x.end_at!.getTime() - s) / 60_000),
                location: x.location,
                setting: sessionSetting(x.task_name, rules),
              }))
          : []),
      ];
      const tight = travelGapConflict(span, place, near, travel, prefersOne ? { dayStart: 0, dayEnd: 1440 } : null);
      if (tight) warnings.push({ kind: 'travel_gap', ...tight });
    }
    // Not a therapist assistant or supervision beside a session: that's how those work.
    const clientDrafts = others.filter((o) => o.clientId === d.clientId && o.staffId !== d.staffId && !goTogether(o.serviceName, d.serviceName, rules)).length;
    const clientClockify = live.filter(
      (x) =>
        x.workspace_id === d.workspaceId &&
        x.clockify_project_id === d.projectId &&
        x.clockify_user_id !== d.clockifyUserId &&
        !goTogether(x.task_name, d.serviceName, rules),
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
    return warnings;
  };
  return { check, siblings };
}
