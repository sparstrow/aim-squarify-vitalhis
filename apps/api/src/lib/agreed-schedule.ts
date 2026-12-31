import {
  availabilityChecks,
  availabilityConflict,
  clientAvailableAt,
  clientAwayAt,
  goTogether,
  isAssistantService,
  isFeeService,
  isSupervisionService,
  type NameRules,
  normName,
  isOtherLocation,
  sessionSetting,
  settingMismatch,
  isOnWeek,
  nextRepeat,
  shareWeeks,
  type RepeatWeeks,
  notOffered,
  type OfferedService,
  travelGapConflict,
  travelNeeds,
  travelReach,
  type WorkSetting,
  type AgreedSchedule,
  type ClientServiceStaff,
  type BookingStatus,
  type ClientGoal,
  type StandingSession,
  type StandingWarning,
  clashingSessions,
  pairing,
  type DyadSetting,
  type DyadSide,
  mondayOfWeek,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { DbClient } from '../db/pool.ts';
import { HttpError } from './errors.ts';
import { clinicInstant, clinicToday } from './clinic-time.ts';
import { loadScheduleHours } from '../routes/staff-profile.ts';
import { stoppedSql } from './client-left.ts';
import { awayRule, byClient, cancelledByAway, loadClientTimeOff } from './client-time-off.ts';
import { keptInsteadBetween, loadClientFlags } from './client-flags.ts';
import { standingGrouping } from './client-grouping.ts';
import { loadClientAvailability } from './client-availability.ts';
import { loadAssistantProviders } from './assistant.ts';
import { loadAgreedMissing } from './client-missing.ts';
import { loadServiceLocations, loadUsualLocations } from './service-locations.ts';
import { loadSupervision } from './supervision.ts';
import { loadServiceHolds, serviceOffAhead } from './service-hold.ts';
import { loadOffers, serviceDatesSql } from './staff-offers.ts';
import { loadClinicSettings, loadNameRules, normNameSql, workSettingsSql } from './clinic-settings.ts';
import { excludedSql } from './exclusions.ts';
import { repeatColumns, shareWeeksSql } from './repeat.ts';
import { withOtherWeek } from './goal-weeks.ts';
import { genderBlockedSql, genderBlockedStaff } from './gender-rule.ts';

/**
 * A client's agreed schedule (scheduling assistant steps 2–3): goals per discipline and the standing
 * weekly sessions that book them, each standing session checked on its next date. PHI: callers check
 * `schedule.plan` and audit.
 */

export interface GoalRow {
  id: string;
  client_id: string;
  discipline_id: string | null;
  service_id: string | null;
  name: string;
  services: ClientGoal['services'] | null;
  unit: 'hours' | 'sessions';
  amount: string;
  every_weeks: RepeatWeeks;
  session_minutes: number | null;
  starts_on: string;
  ends_on: string | null;
  note: string | null;
}

/** To sort goals by what they're for. */
export const GOAL_NAME = 'lower(coalesce(d.name, s.name))';

export const GOAL_SELECT = `
  SELECT g.id, g.client_id, g.discipline_id, g.service_id, coalesce(d.name, s.name) AS name, g.unit, g.amount::text AS amount, g.every_weeks, g.session_minutes,
         to_char(g.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(g.ends_on, 'YYYY-MM-DD') AS ends_on, g.note,
         (SELECT json_agg(json_build_object('id', x.id, 'name', x.name) ORDER BY lower(x.name), x.id) FROM services x
           WHERE x.kind = 'client' AND (x.id = g.service_id OR (x.discipline_id = g.discipline_id AND x.workspace_id = (SELECT workspace_id FROM clients WHERE id = g.client_id)))) AS services
    FROM client_goals g
    LEFT JOIN services s ON s.id = g.service_id
    LEFT JOIN disciplines d ON d.id = g.discipline_id`;

/** Services with hours the family agrees to: not supervision, the assistant's own, or fees. */
export const countsTowardsGoal = (name: string, rules: NameRules) => !isSupervisionService(name, rules) && !isAssistantService(name, rules) && !isFeeService(name, rules);

/**
 * The services of a discipline whose sessions count towards its goal: the ones given somewhere (the name says
 * clinic, in-home, online…), so a one-off such as an assessment doesn't. When no name says where, all of them.
 */
function goalServices(services: ClientGoal['services'], rules: NameRules): ClientGoal['services'] {
  const counted = services.filter((s) => countsTowardsGoal(s.name, rules));
  const placed = counted.filter((s) => sessionSetting(s.name, rules) !== null);
  return placed.length ? placed : counted;
}

export const toGoal = (rules: NameRules) => (r: GoalRow): ClientGoal => ({
  id: r.id,
  clientId: r.client_id,
  disciplineId: r.discipline_id,
  serviceId: r.service_id,
  name: r.name,
  services: r.service_id ? (r.services ?? []) : goalServices(r.services ?? [], rules),
  unit: r.unit,
  amount: Number(r.amount),
  everyWeeks: r.every_weeks,
  sessionMinutes: r.session_minutes,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  note: r.note,
});

/** The disciplines the clinic offers client services of, by name, and whether any of those counts towards a goal. */
export async function loadDisciplines(q: DbClient, workspaceId: string, rules: NameRules): Promise<AgreedSchedule['disciplines']> {
  const { rows } = await q.query<{ id: string; name: string; services: ClientGoal['services'] }>(
    `SELECT d.id, d.name, json_agg(json_build_object('id', s.id, 'name', s.name) ORDER BY lower(s.name), s.id) AS services
       FROM disciplines d JOIN services s ON s.discipline_id = d.id AND s.kind = 'client' AND s.active AND s.workspace_id = $1
      WHERE d.deleted_at IS NULL GROUP BY d.id, d.name ORDER BY lower(d.name)`,
    [workspaceId],
  );
  return rows.map((d) => ({ id: d.id, name: d.name, goal: d.services.some((s) => countsTowardsGoal(s.name, rules)), serviceIds: d.services.map((s) => s.id) }));
}

export interface AgreedClient {
  id: string;
  workspace_id: string;
  clockify_project_id: string;
}

/** The client, if it exists in a configured workspace; locked when inside a transaction that asks. */
export async function findClient(q: DbClient, config: Config, id: string, lock = false): Promise<AgreedClient> {
  const { rows } = await q.query<AgreedClient>(
    `SELECT id, workspace_id, clockify_project_id FROM clients
      WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])${lock ? ' FOR UPDATE' : ''}`,
    [id, config.clockify.workspaceIds],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found', 'This client no longer exists. Reload the page.');
  return rows[0];
}

/** Is the service one this client takes (a client service)? */
export async function clientTakes(q: DbClient, clientId: string, serviceId: string): Promise<boolean> {
  const { rowCount } = await q.query(
    `SELECT 1 FROM client_services cs JOIN services s ON s.id = cs.service_id
      WHERE cs.client_id = $1 AND cs.service_id = $2 AND cs.deleted_at IS NULL AND s.kind = 'client'`,
    [clientId, serviceId],
  );
  return !!rowCount;
}

/** YYYY-MM-DD plus n days. */
export function addDaysIso(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The first date on or after `from` that falls on an ISO weekday. */
export function nextWeekday(from: string, weekday: number): string {
  const d = new Date(`${from}T00:00:00Z`);
  const iso = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  return addDaysIso(from, (weekday - iso + 7) % 7);
}

/** How often a row of standing_sessions comes. */
export const repeatsOf = (r: { every_weeks: RepeatWeeks; anchor_week: string | null }) => ({ everyWeeks: r.every_weeks, anchorWeek: r.anchor_week });

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

interface StandingRow {
  id: string;
  client_id: string;
  service_id: string;
  service_name: string;
  discipline_id: string | null;
  dyad_allowed: boolean;
  staff_id: string;
  staff_name: string;
  weekday: number;
  every_weeks: RepeatWeeks;
  anchor_week: string | null;
  start: string;
  minutes: number;
  location: string | null;
  room: string | null;
  starts_on: string;
  ends_on: string | null;
  staff_starts_on: string | null;
  last_day: string | null;
  client_start: string | null;
  booking_status: BookingStatus;
  work_settings: WorkSetting[];
  one_location: boolean;
  excluded: boolean;
  gender_rule: boolean;
  /** The client or this service has stopped. */
  stopped: boolean;
  dyad: DyadSetting | null;
  /** The therapist's other standing sessions at the same weekday and time. */
  therapist_others: { client: string; dyad: DyadSetting | null; service: string; dyadAllowed: boolean; start: number; minutes: number; location: string | null; from: string; to: string | null }[];
  /** Services the client has with someone else at the same weekday and time. */
  client_others: string[];
}

/**
 * These clients' standing sessions (by weekday, time and service), each checked on its next date
 * from today (clinic time): the therapist's hours and location, first and last day, booking status,
 * other standing sessions at the same time, the client's time off, times and usual location, and a
 * missing therapist assistant. One of a client or service that has stopped is only a record: it's in
 * nobody's way. Warnings only.
 */
export async function loadStanding(q: DbClient, config: Config, clients: readonly AgreedClient[]): Promise<StandingSession[]> {
  if (!clients.length) return [];
  const clientIds = clients.map((c) => c.id);
  const today = clinicToday(config.timeZone);
  const rules = await loadNameRules(q);
  const { rows } = await q.query<StandingRow>(
    `SELECT ss.id, ss.client_id, ss.service_id, sv.name AS service_name, sv.discipline_id, sv.dyad_allowed, ss.staff_id, st.name AS staff_name,
            ss.weekday, ${repeatColumns('ss')}, left(ss.start_time::text, 5) AS start, ss.minutes, ss.location, ss.room,
            to_char(ss.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ss.ends_on, 'YYYY-MM-DD') AS ends_on,
            to_char(st.clinic_start_on, 'YYYY-MM-DD') AS staff_starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day,
            st.booking_status, st.one_location_per_day AS one_location, ${workSettingsSql('st.work_settings')} AS work_settings,
            ${excludedSql('ss.staff_id', 'ss.client_id')} AS excluded,
            ${genderBlockedSql('ss.staff_id', 'ss.client_id')} AS gender_rule,
            ${stoppedSql('c', 'ss.service_id', 'greatest($2::date, ss.starts_on)')} AS stopped,
            c.dyad, to_char(c.start_date, 'YYYY-MM-DD') AS client_start,
            (SELECT coalesce(json_agg(json_build_object(
                      'client', o.client_id, 'dyad', oc.dyad, 'service', osv.name, 'dyadAllowed', osv.dyad_allowed,
                      'start', (extract(epoch FROM o.start_time) / 60)::int, 'minutes', o.minutes, 'location', o.location,
                      'from', to_char(o.starts_on, 'YYYY-MM-DD'), 'to', to_char(o.ends_on, 'YYYY-MM-DD'))), '[]')
               FROM standing_sessions o
               JOIN clients oc ON oc.id = o.client_id
               JOIN services osv ON osv.id = o.service_id
              WHERE o.deleted_at IS NULL AND o.id <> ss.id AND o.staff_id = ss.staff_id AND o.weekday = ss.weekday AND ${shareWeeksSql('o', 'ss')}
                AND o.start_time < ss.start_time + make_interval(mins => ss.minutes)
                AND ss.start_time < o.start_time + make_interval(mins => o.minutes)
                AND o.starts_on <= coalesce(ss.ends_on, 'infinity'::date) AND ss.starts_on <= coalesce(o.ends_on, 'infinity'::date)
                AND coalesce(o.ends_on, 'infinity'::date) >= $2::date
                AND NOT ${stoppedSql('oc', 'o.service_id', 'greatest($2::date, o.starts_on, ss.starts_on)')}
                AND NOT ${stoppedSql('c', 'ss.service_id', 'greatest($2::date, o.starts_on, ss.starts_on)')}) AS therapist_others,
            ARRAY(SELECT osv.name FROM standing_sessions o
              JOIN services osv ON osv.id = o.service_id
              WHERE o.deleted_at IS NULL AND o.id <> ss.id AND o.client_id = ss.client_id AND o.staff_id <> ss.staff_id AND o.weekday = ss.weekday AND ${shareWeeksSql('o', 'ss')}
                AND o.start_time < ss.start_time + make_interval(mins => ss.minutes)
                AND ss.start_time < o.start_time + make_interval(mins => o.minutes)
                AND o.starts_on <= coalesce(ss.ends_on, 'infinity'::date) AND ss.starts_on <= coalesce(o.ends_on, 'infinity'::date)
                AND coalesce(o.ends_on, 'infinity'::date) >= $2::date) AS client_others
       FROM standing_sessions ss
       JOIN services sv ON sv.id = ss.service_id
       JOIN staff st ON st.id = ss.staff_id
       JOIN clients c ON c.id = ss.client_id
      WHERE ss.client_id = ANY($1::uuid[]) AND ss.deleted_at IS NULL
      ORDER BY ss.weekday, ss.start_time, lower(sv.name)`,
    [clientIds, today],
  );
  if (!rows.length) return [];

  const staffIds = [...new Set(rows.map((r) => r.staff_id))];
  // One query at a time: q may be a transaction's client.
  const hours = await loadScheduleHours(q, staffIds);
  const offers = await loadOffers(q, staffIds);
  // "No new clients": staff who have had a session with this client (any time).
  const seen = await q.query<{ client_id: string; staff_id: string }>(
    `SELECT c.id AS client_id, st.id AS staff_id FROM clients c
       JOIN staff st ON st.id = ANY($1::uuid[]) AND st.workspace_id = c.workspace_id
      WHERE c.id = ANY($2::uuid[]) AND st.booking_status = 'no_new_clients' AND EXISTS (
        SELECT 1 FROM clockify_time_entries e
         WHERE e.workspace_id = st.workspace_id AND e.clockify_user_id = st.clockify_user_id
           AND e.clockify_project_id = c.clockify_project_id AND e.deleted_in_source_at IS NULL)`,
    [staffIds, clientIds],
  );
  const hadSession = new Set(seen.rows.map((r) => `${r.client_id}|${r.staff_id}`));
  const flags = await loadClientFlags(q, [], clientIds);
  const grouped = await standingGrouping(q, rows, today);
  const away = byClient(await loadClientTimeOff(q, clientIds, today, null));
  const holds = await loadServiceHolds(q, rows.map((r) => ({ clientId: r.client_id, serviceId: r.service_id })));
  const windows = byClient(await loadClientAvailability(q, clientIds));
  const flagged = await q.query<{ client_id: string; service_id: string }>(
    `SELECT cas.client_id, cas.service_id
       FROM client_assistant_services cas
       JOIN client_services cs ON cs.client_id = cas.client_id AND cs.service_id = cas.service_id AND cs.deleted_at IS NULL
       JOIN services sv ON sv.id = cas.service_id
      WHERE cas.client_id = ANY($1::uuid[]) AND cas.deleted_at IS NULL AND sv.kind = 'client'`,
    [clientIds],
  );
  const needsAssistant = new Set(flagged.rows.map((r) => `${r.client_id}|${r.service_id}`));
  const usual = await loadUsualLocations(q, clientIds);
  // Travel: each therapist's other standing sessions, to find ones too close at another location, or the clinic beside in-home.
  const settings = await loadClinicSettings(q);
  const needs = travelNeeds(settings);
  const checks = availabilityChecks(settings);
  const groupAccounts = new Set(settings.groupStaffIds);
  const placed = (travelReach(needs) > 0 || rows.some((r) => r.one_location)) && rows.length
    ? (
        await q.query<{ id: string; staff_id: string; weekday: number; every_weeks: RepeatWeeks; anchor_week: string | null; start: number; minutes: number; location: string | null; service_name: string; starts_on: string; ends_on: string | null }>(
          `SELECT o.id, o.staff_id, o.weekday, ${repeatColumns('o')}, (extract(epoch FROM o.start_time) / 60)::int AS start, o.minutes, NULLIF(o.location, '') AS location, sv.name AS service_name,
                  to_char(o.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(o.ends_on, 'YYYY-MM-DD') AS ends_on
             FROM standing_sessions o
             JOIN clients c ON c.id = o.client_id
             JOIN services sv ON sv.id = o.service_id
            WHERE o.deleted_at IS NULL AND o.staff_id = ANY($1::uuid[])
              AND NOT ${stoppedSql('c', 'o.service_id', 'greatest($2::date, o.starts_on)')}`,
          [[...new Set(rows.map((r) => r.staff_id))], today],
        )
      ).rows
    : [];

  return rows.map((r) => {
    const repeats = repeatsOf(r);
    const first = nextRepeat(repeats, r.weekday, r.starts_on > today ? r.starts_on : today);
    const checkedOn = r.ends_on !== null && first > r.ends_on ? null : first;
    const warnings: StandingWarning[] = [];
    // Clients to avoid (added after it was saved): drafts made from it can't be published.
    if (r.excluded) warnings.push({ kind: 'client_excluded' });
    // Same for a male therapist with a female client.
    if (r.gender_rule) warnings.push({ kind: 'gender_rule' });
    // Starts before the client's start date.
    if (r.client_start && r.starts_on < r.client_start) warnings.push({ kind: 'before_client_start', date: r.client_start });
    if (checkedOn) {
      const schedules = hours.filter((h) => h.staffId === r.staff_id);
      const span = {
        date: checkedOn,
        weekday: r.weekday,
        startMin: toMin(r.start),
        endMin: toMin(r.start) + r.minutes,
      };
      const conflict = availabilityConflict(schedules, [], span, r.location, {
        startsOn: r.staff_starts_on,
        lastDay: r.last_day,
      }, checks);
      if (conflict) warnings.push(conflict);
      else if (checks.hours && !schedules.some((s) => (s.startsOn === null || s.startsOn <= checkedOn) && (s.endsOn === null || checkedOn <= s.endsOn))) {
        warnings.push({ kind: 'no_hours' });
      }
      // New hours that start after the next date: look at the first date under each.
      if (!conflict) {
        for (const h of schedules) {
          if (h.startsOn === null || h.startsOn <= checkedOn) continue;
          const date = nextRepeat(repeats, r.weekday, h.startsOn);
          if ((r.ends_on !== null && date > r.ends_on) || (h.endsOn !== null && date > h.endsOn)) continue;
          const later = availabilityConflict(schedules, [], { ...span, date }, r.location, { startsOn: r.staff_starts_on, lastDay: r.last_day }, checks);
          if (later?.kind === 'outside_hours' || later?.kind === 'wrong_location') {
            warnings.push({ kind: 'hours_change', from: date, problem: later.kind });
            break;
          }
        }
      }
      if (conflict?.kind !== 'not_employed' && r.last_day && (r.ends_on === null || r.ends_on > r.last_day))
        warnings.push({ kind: 'last_day', date: r.last_day });
      const wrongSetting = settingMismatch(sessionSetting(r.service_name, rules), r.work_settings);
      if (wrongSetting) warnings.push({ kind: 'wrong_setting', setting: wrongSetting });
      // Not offered on its next date, or it runs past the last day they offer it.
      const mine = offers.get(r.staff_id);
      const ends = mine?.find((o) => o.serviceId === r.service_id)?.endsOn;
      const unoffered = notOffered(mine, r.service_id, checkedOn) ?? (ends && (r.ends_on === null || r.ends_on > ends) ? { reason: 'ended' as const, date: ends } : null);
      if (unoffered) warnings.push({ kind: 'service_not_offered', ...unoffered });
      if (r.booking_status === 'not_bookable') warnings.push({ kind: 'not_bookable' });
      else if (r.booking_status === 'no_new_clients' && !hadSession.has(`${r.client_id}|${r.staff_id}`)) warnings.push({ kind: 'new_client' });
      const keep = keptInsteadBetween(flags.of(r.client_id), r.staff_id, { id: r.service_id, name: r.service_name }, rules, checkedOn, r.ends_on);
      if (keep) warnings.push({ kind: 'keep_therapist', names: keep });
      const side = (client: string, dyad: DyadSetting | null, service: string, dyadService: boolean, start: number, minutes: number, location: string | null, from: string, to: string | null): DyadSide => ({
        client, dyad, assistant: isAssistantService(service, rules), service, dyadService, start, end: start + minutes, location, from, to,
      });
      const sameTime = clashingSessions(groupAccounts.has(r.staff_id), r.client_id, r.therapist_others, (o) => o.client);
      const pair = pairing(
        side(r.client_id, r.dyad, r.service_name, r.dyad_allowed, toMin(r.start), r.minutes, r.location, r.starts_on, r.ends_on),
        sameTime.map((o) => side(o.client, o.dyad, o.service, o.dyadAllowed, o.start, o.minutes, o.location, o.from, o.to)),
      );
      if (pair?.kind === 'dyad') warnings.push({ kind: 'dyad' });
      else if (pair) {
        warnings.push({ kind: 'therapist_clash', count: sameTime.length });
        if (pair.refused.length) warnings.push({ kind: 'dyad_refused', by: pair.refused });
      }
      warnings.push(...(grouped.get(r.id) ?? []));
      const clash = r.client_others.filter((o) => !goTogether(o, r.service_name, rules)).length;
      if (clash) warnings.push({ kind: 'client_clash', count: clash });
      const travel = travelGapConflict(
        span,
        { location: r.location, setting: sessionSetting(r.service_name, rules) },
        placed.filter((o) => !r.stopped && o.id !== r.id && o.staff_id === r.staff_id && o.weekday === r.weekday && isOnWeek(repeatsOf(o), checkedOn) && o.starts_on <= checkedOn && (o.ends_on === null || o.ends_on >= checkedOn)).map((o) => ({ start: o.start, end: o.start + o.minutes, location: o.location, setting: sessionSetting(o.service_name, rules) })),
        needs,
        r.one_location ? {} : null,
      );
      if (travel) warnings.push({ kind: 'travel_gap', ...travel });
      if (needsAssistant.has(`${r.client_id}|${r.service_id}`) && !isAssistantService(r.service_name, rules)) {
        const covered = rows.some(
          (a) =>
            a.id !== r.id &&
            a.client_id === r.client_id &&
            a.staff_id !== r.staff_id &&
            isAssistantService(a.service_name, rules) &&
            a.weekday === r.weekday &&
            // Every time this one is on.
            (a.every_weeks === 1 || (r.every_weeks === 2 && shareWeeks(repeatsOf(a), repeats))) &&
            toMin(a.start) <= span.startMin &&
            toMin(a.start) + a.minutes >= span.endMin &&
            (r.ends_on === null || a.starts_on <= r.ends_on) &&
            (a.ends_on === null || r.starts_on <= a.ends_on) &&
            (a.ends_on === null || a.ends_on >= today),
        );
        if (!covered) warnings.push({ kind: 'needs_assistant' });
      }
      const home = usual.get(`${r.client_id}|${r.service_id}`);
      if (home && isOtherLocation(r.location, home.value)) warnings.push({ kind: 'other_location', location: home.name });
      const off = clientAwayAt(away.get(r.client_id) ?? [], checkedOn, span.startMin, span.endMin);
      if (off) {
        const marked = cancelledByAway(away.get(r.client_id)!, awayRule(settings), { ...span, startAt: clinicInstant(config.timeZone, checkedOn, span.startMin) });
        warnings.push({ kind: 'client_away', reason: off.reason, ...(marked ? { marked: true } : {}) });
      }
      const serviceOff = serviceOffAhead(holds.get(`${r.client_id}|${r.service_id}`), today, r.ends_on);
      if (serviceOff) warnings.push(serviceOff);
      if (settings.checkClientAvailability && clientAvailableAt(windows.get(r.client_id) ?? [], checkedOn, r.weekday, span.startMin, span.endMin) === false) warnings.push({ kind: 'outside_availability' });
    }
    return {
      id: r.id,
      clientId: r.client_id,
      serviceId: r.service_id,
      serviceName: r.service_name,
      disciplineId: r.discipline_id,
      staffId: r.staff_id,
      staffName: r.staff_name,
      weekday: r.weekday,
      ...repeats,
      start: r.start,
      minutes: r.minutes,
      location: r.location,
      room: r.room,
      startsOn: r.starts_on,
      endsOn: r.ends_on,
      checkedOn,
      warnings,
    };
  });
}

export async function loadSchedule(q: DbClient, config: Config, client: AgreedClient): Promise<AgreedSchedule> {
  // One query at a time: q may be a transaction's client.
  const rules = await loadNameRules(q);
  const services = await q.query<{ id: string; name: string; discipline: string | null; disciplineId: string | null }>(
    `SELECT s.id, s.name, d.name AS discipline, d.id AS "disciplineId" FROM client_services cs JOIN services s ON s.id = cs.service_id
        LEFT JOIN disciplines d ON d.id = s.discipline_id AND d.deleted_at IS NULL
        WHERE cs.client_id = $1 AND cs.deleted_at IS NULL AND s.kind = 'client'
        ORDER BY lower(s.name)`,
    [client.id],
  );
  const assistantServices = await q.query<{ service_id: string }>(
    `SELECT cas.service_id
       FROM client_assistant_services cas
       JOIN client_services cs ON cs.client_id = cas.client_id AND cs.service_id = cas.service_id AND cs.deleted_at IS NULL
       JOIN services sv ON sv.id = cas.service_id
      WHERE cas.client_id = $1 AND cas.deleted_at IS NULL AND sv.kind = 'client'
        AND ${normNameSql('sv.name')} <> $2
      ORDER BY lower(sv.name)`,
    [client.id, normName(rules.assistantService)],
  );
  const assistantServiceIds = assistantServices.rows.map((r) => r.service_id);
  const goals = (await q.query<GoalRow>(`${GOAL_SELECT} WHERE g.client_id = $1 AND g.deleted_at IS NULL ORDER BY ${GOAL_NAME}, g.starts_on DESC`, [client.id])).rows.map(toGoal(rules));
  const serviceLocations = await loadServiceLocations(q, client.id, clinicToday(config.timeZone));
  const standing = await loadStanding(q, config, [client]);
  const staff = await q.query<{
    id: string;
    name: string;
    booking_status: BookingStatus;
    work_settings: WorkSetting[];
    service_ids: string[];
    service_dates: OfferedService[];
  }>(
    `SELECT st.id, st.name, st.booking_status, ${workSettingsSql('st.work_settings')} AS work_settings,
            coalesce((SELECT array_agg(ss.service_id ORDER BY ss.service_id) FROM staff_services ss JOIN services sv ON sv.id = ss.service_id AND sv.kind = 'client'
                       WHERE ss.staff_id = st.id AND ss.deleted_at IS NULL), '{}') AS service_ids,
            ${serviceDatesSql('st.id')} AS service_dates
       FROM staff st WHERE st.workspace_id = $1 AND st.deleted_at IS NULL AND st.active ORDER BY lower(st.name)`,
    [client.workspace_id],
  );
  const timeOff = await loadClientTimeOff(q, [client.id], clinicToday(config.timeZone), null);
  const excluded = await q.query<{ staff_id: string }>(`SELECT staff_id FROM staff_client_exclusions WHERE client_id = $1 AND deleted_at IS NULL`, [client.id]);
  const availability = await loadClientAvailability(q, [client.id]);
  const serviceStaff = await q.query<ClientServiceStaff>(
    `SELECT p.service_id AS "serviceId", p.staff_id AS "staffId", st.name AS "staffName", p.keep, p.note,
            to_char(p.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(p.ends_on, 'YYYY-MM-DD') AS "endsOn"
       FROM client_service_staff p JOIN staff st ON st.id = p.staff_id JOIN services sv ON sv.id = p.service_id
       JOIN client_services cs ON cs.client_id = p.client_id AND cs.service_id = p.service_id AND cs.deleted_at IS NULL
      WHERE p.client_id = $1 AND p.deleted_at IS NULL AND (p.ends_on IS NULL OR p.ends_on >= $2::date)
      ORDER BY lower(sv.name), p.starts_on NULLS FIRST, lower(st.name)`,
    [client.id, clinicToday(config.timeZone)],
  );
  const preferredAssistants = await q.query<{ staffId: string; note: string | null }>(
    `SELECT p.staff_id AS "staffId", p.note FROM client_preferred_assistants p JOIN staff st ON st.id = p.staff_id
      WHERE p.client_id = $1 AND p.deleted_at IS NULL ORDER BY lower(st.name)`,
    [client.id],
  );
  const assistantProviders = await loadAssistantProviders(q, client.workspace_id);
  const flags = (await loadClientFlags(q, [], [client.id])).of(client.id);
  return {
    noticeBeforeChange: flags?.notice ?? false,
    clientStartDate: (await q.query<{ d: string | null }>(`SELECT to_char(start_date, 'YYYY-MM-DD') AS d FROM clients WHERE id = $1`, [client.id])).rows[0]?.d ?? null,
    serviceLocations,
    assistant: {
      serviceIds: assistantServiceIds,
      preferred: preferredAssistants.rows,
      providerStaffIds: assistantProviders.map((p) => p.id),
    },
    clientId: client.id,
    projectId: client.clockify_project_id,
    services: services.rows,
    disciplines: await loadDisciplines(q, client.workspace_id, rules),
    goals: await withOtherWeek(q, config, goals, mondayOfWeek(clinicToday(config.timeZone))),
    supervision: await loadSupervision(q, config.timeZone, client, goals),
    standing,
    staff: staff.rows.map((s) => ({
      id: s.id,
      name: s.name,
      bookingStatus: s.booking_status,
      workSettings: s.work_settings,
      serviceIds: s.service_ids,
      serviceDates: s.service_dates,
    })),
    timeOff: timeOff.map(({ clientId: _c, toldAt: _t, ...t }) => t),
    excludedStaffIds: excluded.rows.map((r) => r.staff_id),
    genderBlockedStaffIds: await genderBlockedStaff(q, client.id),
    availability: availability.map(({ clientId: _c, ...w }) => w),
    serviceStaff: serviceStaff.rows,
    missing: await loadAgreedMissing(q, client.id, clinicToday(config.timeZone)),
  };
}
