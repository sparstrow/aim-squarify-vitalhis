import { createHash } from 'node:crypto';
import {
  goalProgress,
  goalsInWeek,
  isAssistantService,
  isWarningNote,
  notOffered,
  RECOMMEND_STRATEGIES,
  sessionSetting,
  serviceKey,
  type BookingStatus,
  type ClientGoal,
  type DraftPerson,
  type DraftPlace,
  type DraftWarning,
  type DraftWeek,
  type GoalGap,
  type Recommendation,
  type RecommendedChange,
  type RecommendNote,
  type RecommendOption,
  type RecommendStrategy,
  type Unsolved,
  type UnsolvedReason,
  type WorkSetting,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { DbClient } from '../db/pool.ts';
import { addDaysIso, GOAL_SELECT, toGoal, type GoalRow } from './agreed-schedule.ts';
import { loadClientAvailability } from './client-availability.ts';
import { staffRowOnSql } from './client-flags.ts';
import { cancelledSql, loadClinicSettings, workSettingsSql } from './clinic-settings.ts';
import { clinicInstant, clinicToday } from './clinic-time.ts';
import { prepareDraftChecks, type DraftToCheck } from './draft-checks.ts';
import { draftToCheckRow, loadDraftRows, type DraftSessionRow } from './draft-rows.ts';
import { fromMin, sessionLengths, windowsOn } from './schedule-proposals.ts';
import { isoWeekday, toMin } from './slot-finder.ts';
import { loadOffers } from './staff-offers.ts';
import { loadLocations, norm } from '../routes/locations.ts';

/**
 * Auto scheduling (docs/auto-scheduling-plan.md): recommended changes to a week's draft. It looks only at
 * draft sessions with a problem and at clients short of their weekly goal, and leaves the rest alone.
 *
 * Every change is tried in memory with the draft's own checks (`prepareDraftChecks`), so it can't
 * disagree with them: a change is taken only when it removes a warning and adds none, to that session
 * or any other. Fixed rules, no AI: the same draft always gives the same options. Reads only.
 */

/** Times are tried on the half hour from the start of when the client can come, as Recommend schedule does. */
const STEP = 30;
/** A leftover of a goal shorter than this isn't worth a session. */
const SHORTEST = 30;

/** Warnings it doesn't act on: a reminder, or something a person decides. */
const LEFT_TO_PEOPLE = new Set(['tell_family', 'coverage_again', 'time_off_undecided', 'not_time_off']);
/** The time itself works; only its place among the family's other sessions doesn't. */
const GROUPING = new Set(['sibling_apart', 'not_stacked', 'split_days']);
/** May be fine as it is: only the family's other sessions are in the way, or two therapists at once on purpose (supervision). */
const MAYBE_FINE = new Set([...GROUPING, 'client_booked']);
/** The session can't happen at all: it's left out rather than moved. */
const CANT_HAPPEN = new Set(['client_away', 'service_held', 'service_ended']);

interface Staff {
  id: string;
  name: string;
  workspace_id: string;
  clockify_user_id: string;
  booking_status: BookingStatus;
  work_settings: WorkSetting[];
  starts_on: string | null;
  last_day: string | null;
  min_week_hours: number | null;
  max_week_hours: number | null;
}
interface Client {
  id: string;
  name: string;
  workspace_id: string;
  project_id: string;
}
/** A draft session as the engine moves it around. */
interface Session extends DraftToCheck {
  clientName: string;
  staffName: string;
}
interface Span {
  date: string;
  from: number;
  to: number;
}
interface Time {
  date: string;
  from: number;
  location: string | null;
  room: string | null;
}
const overlap = (a: Span, b: Span) => a.date === b.date && a.from < b.to && b.from < a.to;
const spanOf = (s: Pick<DraftToCheck, 'date' | 'start' | 'minutes'>): Span => ({ date: s.date, from: toMin(s.start), to: toMin(s.start) + s.minutes });
const placeOf = (s: Session): DraftPlace => ({ staffId: s.staffId, staffName: s.staffName, date: s.date, start: s.start, minutes: s.minutes, location: s.location, room: s.room });

const acted = (w: readonly DraftWarning[]) => w.filter((x) => !isWarningNote(x) && !LEFT_TO_PEOPLE.has(x.kind));
/** Has it a problem to solve? */
const isProblem = (w: readonly DraftWarning[]) => acted(w).length > 0;
/** How much of each kind, so a second double booking counts as worse. */
function tally(w: readonly DraftWarning[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const x of w) {
    if (x.kind === 'no_hours' || x.kind === 'tell_family') continue;
    out.set(x.kind, 'drafts' in x && 'clockify' in x ? x.drafts + x.clockify : 1);
  }
  return out;
}
/** Would `after` bring anything `before` didn't have? A new dyad counts: families agree to those first. */
const worse = (before: readonly DraftWarning[], after: readonly DraftWarning[]) => {
  const had = tally(before);
  return [...tally(after)].some(([kind, n]) => n > (had.get(kind) ?? 0));
};

interface World {
  sessions: Session[];
  rows: Map<string, DraftSessionRow>;
  staff: Staff[];
  clients: Map<string, Client>;
  goals: ClientGoal[];
  goalTolerance: number;
  check: (s: Session, all: readonly Session[], moved?: boolean) => DraftWarning[];
  /** Sessions whose warnings can change when this one does. */
  siblings: (clientId: string) => string[];
  offers: Awaited<ReturnType<typeof loadOffers>>;
  excluded: Set<string>;
  /** `staff|client`: their preferred therapists per service, `staff|client|service`. */
  preferred: Set<string>;
  /** `staff|client`: has had a session with them. */
  seen: Set<string>;
  windows: Map<string, Awaited<ReturnType<typeof loadClientAvailability>>>;
  /** What a therapist is promised to that the draft doesn't show: recurring sessions not drafted yet, and times held for a proposal. */
  promised: (Span & { staffId: string; clientId: string })[];
  /** Sessions of the clients' week that aren't drafts: in Clockify, or recurring and not drafted yet. */
  other: (Span & { clientId: string; service: string; location: string | null })[];
  /** Slots somebody took off this week: never suggested again. */
  dropped: Set<string>;
  /** Clients away on a day of this week: a shorter week is expected. */
  awayThisWeek: Set<string>;
  serviceLocation: Map<string, string>;
  /** Minutes in Clockify this week, by therapist. */
  booked: Map<string, number>;
  groupAccounts: Set<string>;
  locations: Awaited<ReturnType<typeof loadLocations>>;
  now: Date;
  instant: (date: string, minutes: number) => Date;
  setting: (service: string) => WorkSetting | null;
  assistant: (service: string) => boolean;
  dates: string[];
  person?: DraftPerson;
}

async function loadWorld(q: DbClient, config: Config, week: { id: string; weekStart: string }, person: DraftPerson | undefined, now: Date): Promise<World> {
  const ws = config.clockify.workspaceIds;
  const tz = config.timeZone;
  const { weekStart } = week;
  const weekEnd = addDaysIso(weekStart, 6);
  const settings = await loadClinicSettings(q);
  const rules = settings.nameRules;
  // Published ones are in Clockify, and count from there.
  const rows = (await loadDraftRows(q, tz, week.id)).filter((r) => r.clockify_entry_id === null);
  const { rows: staff } = await q.query<Staff>(
    `SELECT st.id, st.name, st.workspace_id, st.clockify_user_id, st.booking_status, ${workSettingsSql('st.work_settings')} AS work_settings,
            to_char(st.clinic_start_on, 'YYYY-MM-DD') AS starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day,
            st.min_week_hours::float8 AS min_week_hours, st.max_week_hours::float8 AS max_week_hours
       FROM staff st WHERE st.active AND st.deleted_at IS NULL AND st.workspace_id = ANY($1::text[]) ORDER BY lower(st.name), st.id`,
    [ws],
  );
  // Goals of clients who are receiving service all week, for services that aren't paused or ended.
  const goals =
    person?.kind === 'staff'
      ? []
      : (
          await q.query<GoalRow>(
            `${GOAL_SELECT}
               JOIN clients c ON c.id = g.client_id AND c.deleted_at IS NULL AND NOT c.archived AND c.workspace_id = ANY($3::text[])
               JOIN client_services cs ON cs.client_id = g.client_id AND cs.service_id = g.service_id AND cs.deleted_at IS NULL AND NOT cs.on_hold AND (cs.ended_on IS NULL OR cs.ended_on >= $2::date)
              WHERE g.deleted_at IS NULL AND g.starts_on <= $2::date AND (g.ends_on IS NULL OR g.ends_on >= $1::date)
                AND c.care_status NOT IN ('on_hold', 'discharged') AND (c.start_date IS NULL OR c.start_date <= $1::date) AND (c.last_day IS NULL OR c.last_day >= $2::date)
                AND ($4::uuid IS NULL OR g.client_id = $4)
              ORDER BY lower(c.name), lower(s.name), g.id`,
            [weekStart, weekEnd, ws, person?.id ?? null],
          )
        ).rows.map(toGoal);
  const clientIds = [...new Set([...rows.map((r) => r.client_id), ...goals.map((g) => g.clientId)])];
  const { rows: clients } = await q.query<Client>(`SELECT id, name, workspace_id, clockify_project_id AS project_id FROM clients WHERE id = ANY($1::uuid[])`, [clientIds]);
  const staffIds = [...new Set([...staff.map((s) => s.id), ...rows.map((r) => r.staff_id)])];
  const byId = new Map(clients.map((c) => [c.id, c]));

  const { rows: excluded } = await q.query<{ k: string }>(`SELECT staff_id || '|' || client_id AS k FROM staff_client_exclusions WHERE deleted_at IS NULL AND client_id = ANY($1::uuid[])`, [clientIds]);
  const { rows: preferred } = await q.query<{ k: string }>(
    `SELECT p.staff_id || '|' || p.client_id || '|' || p.service_id AS k FROM client_service_staff p WHERE p.deleted_at IS NULL AND p.client_id = ANY($1::uuid[]) AND ${staffRowOnSql('p', '$2::date')}`,
    [clientIds, weekStart],
  );
  const { rows: assistants } = await q.query<{ k: string }>(`SELECT staff_id || '|' || client_id AS k FROM client_preferred_assistants WHERE deleted_at IS NULL AND client_id = ANY($1::uuid[])`, [clientIds]);
  const { rows: seen } = await q.query<{ k: string }>(
    `SELECT DISTINCT st.id || '|' || c.id AS k
       FROM clockify_time_entries e
       JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.id = ANY($1::uuid[])
       JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
      WHERE e.deleted_in_source_at IS NULL`,
    [clientIds],
  );
  const day = `to_char(e.start_at AT TIME ZONE $2, 'YYYY-MM-DD')`;
  const from = `(extract(hour FROM e.start_at AT TIME ZONE $2) * 60 + extract(minute FROM e.start_at AT TIME ZONE $2))::int`;
  const { rows: entries } = await q.query<{ staff_id: string | null; client_id: string | null; service: string | null; location: string | null; date: string; from: number; minutes: number; cancelled: boolean }>(
    `SELECT st.id AS staff_id, c.id AS client_id, e.task_name AS service, NULLIF(e.location, '') AS location, ${day} AS date, ${from} AS from,
            (extract(epoch FROM e.end_at - e.start_at) / 60)::int AS minutes, ${cancelledSql('e', rules)} AS cancelled
       FROM clockify_time_entries e
       LEFT JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
       LEFT JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
      WHERE e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL AND e.start_at >= $3 AND e.start_at < $4`,
    [ws, tz, clinicInstant(tz, weekStart, 0), clinicInstant(tz, addDaysIso(weekEnd, 1), 0)],
  );
  // Recurring sessions this week has no row for: somebody hasn't drafted them yet (a draft for one person).
  const { rows: undrafted } = await q.query<{ staff_id: string; client_id: string; service: string; location: string | null; date: string; from: number; minutes: number }>(
    `SELECT ss.staff_id, ss.client_id, sv.name AS service, ss.location, to_char(x.d, 'YYYY-MM-DD') AS date, (extract(epoch FROM ss.start_time) / 60)::int AS from, ss.minutes
       FROM standing_sessions ss
       CROSS JOIN LATERAL (SELECT $1::date + (ss.weekday - 1) AS d) x
       JOIN clients c ON c.id = ss.client_id AND c.deleted_at IS NULL AND c.care_status NOT IN ('on_hold', 'discharged')
        AND (c.start_date IS NULL OR c.start_date <= x.d) AND (c.last_day IS NULL OR c.last_day >= x.d)
       JOIN services sv ON sv.id = ss.service_id
      WHERE ss.deleted_at IS NULL AND ss.starts_on <= x.d AND (ss.ends_on IS NULL OR ss.ends_on >= x.d) AND c.workspace_id = ANY($2::text[])
        AND NOT EXISTS (SELECT 1 FROM draft_sessions d WHERE d.standing_session_id = ss.id AND d.on_date BETWEEN $1::date AND $1::date + 6)`,
    [weekStart, ws],
  );
  const { rows: held } = await q.query<{ staff_id: string; client_id: string; weekday: number; from: number; to: number }>(
    `SELECT ps.staff_id, p.client_id, ps.weekday, (extract(epoch FROM ps.start_time) / 60)::int AS from, (extract(epoch FROM ps.end_time) / 60)::int AS to
       FROM schedule_proposal_sessions ps
       JOIN schedule_proposal_versions v ON v.id = ps.version_id AND v.status = 'proposed'
       JOIN schedule_proposals p ON p.id = v.proposal_id AND p.status = 'proposed' AND p.deleted_at IS NULL AND p.hold_until >= $1::date
      WHERE ps.deleted_at IS NULL`,
    [clinicToday(tz, now)],
  );
  // Taken off by a person: a session that went away with an undone recommendation, or with a draft thrown away, isn't.
  const { rows: dropped } = await q.query<{ k: string }>(
    `SELECT d.client_id || '|' || to_char(d.on_date, 'YYYY-MM-DD') || '|' || left(d.start_time::text, 5) AS k FROM draft_sessions d
      WHERE d.deleted_at IS NOT NULL AND d.on_date BETWEEN $1::date AND $2::date AND d.client_id = ANY($3::uuid[]) AND d.week_id = $4
        AND NOT EXISTS (SELECT 1 FROM schedule_recommendations r, jsonb_array_elements(r.changes) c
                         WHERE r.week_id = $4 AND r.undone_at IS NOT NULL AND c->>'kind' = 'add' AND c->>'id' = d.id::text)`,
    [weekStart, weekEnd, clientIds, week.id],
  );
  const { rows: away } = await q.query<{ id: string }>(
    `SELECT DISTINCT client_id AS id FROM client_time_off WHERE deleted_at IS NULL AND starts_on <= $2::date AND ends_on >= $1::date AND client_id = ANY($3::uuid[])`,
    [weekStart, weekEnd, clientIds],
  );
  const { rows: places } = await q.query<{ k: string; location: string }>(
    `SELECT cs.client_id || '|' || cs.service_id AS k, l.clockify_value AS location
       FROM client_services cs JOIN clients c ON c.id = cs.client_id AND c.per_service_locations JOIN locations l ON l.id = cs.location_id AND l.deleted_at IS NULL
      WHERE cs.deleted_at IS NULL AND cs.client_id = ANY($1::uuid[])`,
    [clientIds],
  );
  const windows = new Map<string, Awaited<ReturnType<typeof loadClientAvailability>>>();
  for (const w of await loadClientAvailability(q, clientIds)) windows.set(w.clientId, [...(windows.get(w.clientId) ?? []), w]);

  const sessions: Session[] = rows.map((r) => ({ ...draftToCheckRow(r), clientName: r.client_name, staffName: r.staff_name }));
  const checks = await prepareDraftChecks(q, ws, tz, sessions, {
    staff: staff.map((s) => ({ staffId: s.id, clockifyUserId: s.clockify_user_id, bookingStatus: s.booking_status })),
    clients: goals.flatMap((g) => (byId.has(g.clientId) ? [{ clientId: g.clientId, projectId: byId.get(g.clientId)!.project_id, serviceId: g.serviceId }] : [])),
    days: { from: weekStart, to: weekEnd },
  });
  const booked = new Map<string, number>();
  for (const e of entries) if (e.staff_id && !e.cancelled) booked.set(e.staff_id, (booked.get(e.staff_id) ?? 0) + e.minutes);
  const instants = new Map<string, Date>();
  return {
    sessions,
    rows: new Map(rows.map((r) => [r.id, r])),
    staff,
    clients: byId,
    goals: [...goalsInWeek(goals, weekStart, weekEnd).values()],
    goalTolerance: settings.goalToleranceMinutes,
    check: (s, all, moved) => checks.check(s, all, moved === undefined ? {} : { moved }),
    siblings: checks.siblings,
    offers: await loadOffers(q, staffIds),
    excluded: new Set(excluded.map((x) => x.k)),
    preferred: new Set([...preferred.map((x) => x.k), ...assistants.map((x) => `${x.k}|assistant`)]),
    seen: new Set(seen.map((x) => x.k)),
    windows,
    promised: [
      ...undrafted.map((u) => ({ staffId: u.staff_id, clientId: u.client_id, date: u.date, from: u.from, to: u.from + u.minutes })),
      ...held.map((h) => ({ staffId: h.staff_id, clientId: h.client_id, date: addDaysIso(weekStart, h.weekday - 1), from: h.from, to: h.to })),
    ],
    other: [
      ...entries.flatMap((e) => (e.client_id && e.service && !e.cancelled ? [{ clientId: e.client_id, service: e.service, location: e.location, date: e.date, from: e.from, to: e.from + e.minutes }] : [])),
      ...undrafted.map((u) => ({ clientId: u.client_id, service: u.service, location: u.location, date: u.date, from: u.from, to: u.from + u.minutes })),
    ],
    dropped: new Set([...dropped.map((d) => d.k), ...entries.flatMap((e) => (e.client_id && e.cancelled ? [`${e.client_id}|${e.date}|${fromMin(e.from)}`] : []))]),
    awayThisWeek: new Set(away.map((a) => a.id)),
    serviceLocation: new Map(places.map((p) => [p.k, p.location])),
    booked,
    groupAccounts: new Set(settings.groupStaffIds),
    locations: await loadLocations(q),
    now,
    instant: (date, minutes) => {
      const key = `${date}|${minutes}`;
      const had = instants.get(key) ?? clinicInstant(tz, date, minutes);
      instants.set(key, had);
      return had;
    },
    setting: (service) => sessionSetting(service, [], rules),
    assistant: (service) => isAssistantService(service, rules),
    dates: Array.from({ length: 7 }, (_, i) => addDaysIso(weekStart, i)),
    person,
  };
}

/** One way of planning the week: the draft as it would become, change by change. */
class Plan {
  sessions: Session[];
  changes = new Map<string, RecommendedChange>();
  unsolved: Unsolved[] = [];
  private known = new Map<string, DraftWarning[]>();
  private added = 0;

  constructor(
    private readonly w: World,
    private readonly strategy: RecommendStrategy,
  ) {
    this.sessions = [...w.sessions];
  }

  warnings(s: Session): DraftWarning[] {
    let had = this.known.get(s.id);
    if (!had) this.known.set(s.id, (had = this.w.check(s, this.sessions, this.changes.has(s.id) ? true : undefined)));
    return had;
  }
  problems(): Session[] {
    return this.scope().filter((s) => isProblem(this.warnings(s)));
  }
  private scope() {
    const { person } = this.w;
    return this.sessions.filter((s) => this.w.rows.has(s.id) && (!person || (person.kind === 'client' ? s.clientId : this.w.rows.get(s.id)!.staff_id) === person.id));
  }

  private minutes(staffId: string, except?: string) {
    return (this.w.booked.get(staffId) ?? 0) + this.sessions.reduce((n, s) => n + (s.staffId === staffId && s.id !== except ? s.minutes : 0), 0);
  }

  /** How well a therapist is known to the client: 0 best. */
  private stranger(staffId: string, s: Pick<Session, 'clientId' | 'serviceId' | 'serviceName' | 'id'>): number {
    const { w } = this;
    if (w.preferred.has(`${staffId}|${s.clientId}|${w.assistant(s.serviceName) ? 'assistant' : s.serviceId}`)) return 0;
    if (this.sessions.some((o) => o.id !== s.id && o.clientId === s.clientId && o.staffId === staffId)) return 1;
    return w.seen.has(`${staffId}|${s.clientId}`) ? 2 : 6;
  }

  /** What the cost needs to know of a therapist for a session: the same for every time tried. */
  private fit(st: Staff, s: Session): { stranger: number; hours: number; under: boolean; load: number } {
    const hours = (this.minutes(st.id, s.id) + s.minutes) / 60;
    return { stranger: this.stranger(st.id, s), hours, under: st.min_week_hours !== null && hours <= st.min_week_hours, load: hours / (st.max_week_hours ?? 40) };
  }

  /** Lower is better. `was`: null for a session to add. */
  private cost({ stranger, under, load }: ReturnType<Plan['fit']>, staffId: string, at: { date: string; from: number }, was: Session | null): number {
    const sameStaff = was?.staffId === staffId;
    const days = was ? Math.abs(Date.parse(at.date) - Date.parse(was.date)) / 86_400_000 : 0;
    const shift = was ? Math.abs(at.from - toMin(was.start)) / 60 : 0;
    const moved = days > 0 || shift > 0;
    const time = days + shift * 0.5;
    if (this.strategy === 'familiar') return (sameStaff ? 0 : stranger === 6 ? 60 : 1 + stranger) + (moved ? 12 + (days ? 6 : 0) + time : 0) + load * 0.5;
    if (this.strategy === 'even_hours') return (sameStaff ? 4 : 0) + load * 15 - (under ? 10 : 0) + (moved ? 25 + (days ? 10 : 0) + time : 0) + stranger * 0.3;
    return (sameStaff ? 0 : 10 + stranger) + (moved ? 20 + (days ? 10 : 0) + time : 0) + load * 0.5;
  }

  /** Could this therapist take the client's service that day, before looking at the time? */
  private canTake(st: Staff, s: Pick<Session, 'clientId' | 'serviceId' | 'workspaceId'>, date: string): boolean {
    const offers = this.w.offers.get(st.id)?.filter((o) => o.serviceId === s.serviceId) ?? [];
    return st.workspace_id === s.workspaceId && !this.w.groupAccounts.has(st.id) && st.booking_status !== 'not_bookable' && !this.w.excluded.has(`${st.id}|${s.clientId}`) && offers.length > 0 && !notOffered(offers, s.serviceId!, date);
  }

  private at(s: Session, st: Staff | null, date: string, from: number, location: string | null, room: string | null): Session {
    const startAt = this.w.instant(date, from);
    return {
      ...s,
      ...(st
        ? { staffId: st.id, staffName: st.name, clockifyUserId: st.clockify_user_id, staffStartsOn: st.starts_on, lastDay: st.last_day, bookingStatus: st.booking_status, workSettings: st.work_settings, excluded: false }
        : {}),
      date,
      start: fromMin(from),
      startAt,
      endAt: new Date(startAt.getTime() + s.minutes * 60_000),
      location,
      room,
    };
  }

  /** Can the warnings of `o` depend on `s`? The same therapist or room that day, or the same family. */
  private touches(o: Session, s: Session): boolean {
    return (o.date === s.date && (o.staffId === s.staffId || (!!s.room && o.room === s.room))) || o.clientId === s.clientId || this.w.siblings(s.clientId).includes(o.clientId);
  }
  /** After a change: look again at every session it can have touched. */
  private forget(...changed: (Session | null)[]) {
    for (const s of changed) {
      if (!s) continue;
      this.known.delete(s.id);
      for (const o of this.sessions) if (this.touches(o, s)) this.known.delete(o.id);
    }
  }

  /** The warnings of `next` in place of `was`, or null when it would make anything worse. */
  private tryOut(next: Session, was: Session | null): DraftWarning[] | null {
    const { w } = this;
    if (next.startAt <= w.now) return null;
    const newStaff = next.staffId !== was?.staffId;
    const span = spanOf(next);
    if (w.promised.some((p) => p.staffId === next.staffId && p.clientId !== next.clientId && overlap(p, span))) return null;
    const before = was ? this.warnings(was) : [];
    const all = [...this.sessions.filter((s) => s.id !== next.id), next];
    const after = w.check(next, all, was ? true : false);
    if (worse(before, after)) return null;
    // Without weekly hours nobody knows whether they work then.
    if (newStaff && after.some((x) => x.kind === 'no_hours')) return null;
    // Solving part of it is enough; the session is listed with what's left.
    if (was ? acted(after).length >= acted(before).length : isProblem(after)) return null;
    for (const o of this.sessions) {
      if (o.id === next.id) continue;
      if (this.touches(o, next) && worse(this.warnings(o), w.check(o, all, this.changes.has(o.id) ? true : undefined))) return null;
    }
    return after;
  }

  /** The rooms to try: the one it has, then others there that suit the service, then none. */
  private rooms(s: Session): (string | null)[] {
    if (!s.room || !s.location) return [s.room];
    const loc = this.w.locations.find((l) => norm(l.clockifyValue) === norm(s.location!));
    const discipline = this.w.rows.get(s.id)?.discipline_id ?? null;
    const others = loc?.rooms.filter((r) => norm(r.clockifyValue) !== norm(s.room!) && (!r.disciplineIds.length || (!!discipline && r.disciplineIds.includes(discipline)))) ?? [];
    return [s.room, ...others.map((r) => r.clockifyValue), null];
  }

  private keep(next: Session, was: Session | null, why: DraftWarning[], goal: GoalGap | null) {
    this.sessions = [...this.sessions.filter((s) => s.id !== next.id), next];
    this.forget(next, was);
    const row = this.w.rows.get(next.id);
    const first = this.changes.get(next.id);
    const newStaff = was?.staffId !== next.staffId;
    const st = this.w.staff.find((x) => x.id === next.staffId);
    const stranger = this.stranger(next.staffId, next);
    const notes: RecommendNote[] = [
      ...(newStaff ? [stranger === 0 ? ('preferred' as const) : stranger === 6 ? ('new_to_client' as const) : ('sees_client' as const)] : []),
      ...(newStaff && st?.min_week_hours != null && this.minutes(next.staffId) / 60 <= st.min_week_hours ? (['under_hours'] as const) : []),
      ...(was && this.w.check(next, this.sessions, true).some((x) => x.kind === 'tell_family') ? (['tell_family'] as const) : []),
    ];
    this.changes.set(next.id, {
      kind: was ? 'change' : 'add',
      sessionId: was ? next.id : null,
      clientId: next.clientId,
      clientName: next.clientName,
      serviceId: next.serviceId!,
      serviceName: next.serviceName,
      why: first?.why ?? why,
      goal,
      before: row ? placeOf({ ...next, staffId: row.staff_id, staffName: row.staff_name, date: row.date, start: row.start, minutes: row.minutes, location: row.location, room: row.room }) : null,
      after: placeOf(next),
      notes,
    });
  }

  private remove(s: Session, why: DraftWarning[]) {
    this.sessions = this.sessions.filter((x) => x.id !== s.id);
    this.forget(s);
    this.changes.set(s.id, { kind: 'remove', sessionId: s.id, clientId: s.clientId, clientName: s.clientName, serviceId: s.serviceId!, serviceName: s.serviceName, why, goal: null, before: placeOf(s), after: null, notes: [] });
  }

  /** The places a session could go, best first. `extra`: what a time costs by itself. */
  private *places(s: Session, was: Session | null, times: readonly Time[], extra: (t: Time) => number = () => 0): Generator<Session> {
    const out: { st: Staff; t: Time; cost: number }[] = [];
    for (const st of this.w.staff) {
      const same = st.id === was?.staffId;
      const fit = this.fit(st, s);
      if (!same && st.max_week_hours !== null && fit.hours > st.max_week_hours) continue;
      // Whether they can take it depends on the day at most: asked once per day.
      const onDay = new Map<string, boolean>();
      for (const t of times) {
        if (same && t.date === was.date && t.from === toMin(was.start)) continue;
        if (!same) {
          let can = onDay.get(t.date);
          if (can === undefined) onDay.set(t.date, (can = this.canTake(st, s, t.date)));
          if (!can) continue;
        }
        out.push({ st, t, cost: this.cost(fit, st.id, t, was) + extra(t) });
      }
    }
    // Staff are in name order and the sort is stable, so equal costs always come out the same way.
    out.sort((a, b) => a.cost - b.cost || a.t.date.localeCompare(b.t.date) || a.t.from - b.t.from);
    for (const { st, t } of out) {
      const next = this.at(s, st, t.date, t.from, t.location, t.room);
      // The therapist it has may be on the avoid list too: the check has to see that.
      if (st.id === was?.staffId) next.excluded = was.excluded;
      yield next;
    }
  }

  /** Every half hour the client can come, for the session's setting. Empty when that isn't known. */
  private clientTimes(s: Pick<Session, 'clientId' | 'serviceName' | 'minutes' | 'location' | 'room'>): Time[] {
    const windows = this.w.windows.get(s.clientId) ?? [];
    const setting = this.w.setting(s.serviceName);
    const out = new Map<string, Time>();
    for (const date of this.w.dates)
      for (const win of windowsOn(windows, date, isoWeekday(date))) {
        if (win.setting && setting && win.setting !== setting) continue;
        if (win.location && s.location && norm(win.location) !== norm(s.location)) continue;
        const end = win.end === '24:00' ? 1440 : toMin(win.end);
        for (let from = toMin(win.start); from + s.minutes <= end; from += STEP) {
          if (this.w.dropped.has(`${s.clientId}|${date}|${fromMin(from)}`)) continue;
          out.set(`${date}|${from}`, { date, from, location: s.location ?? win.location, room: s.location ? s.room : null });
        }
      }
    return [...out.values()];
  }

  private solve(s: Session): UnsolvedReason | null {
    const { w } = this;
    const why = acted(this.warnings(s));
    if (w.groupAccounts.has(s.staffId)) return 'group_account';
    if (s.startAt <= w.now) return 'past';
    if (why.some((x) => CANT_HAPPEN.has(x.kind))) {
      this.remove(s, why);
      return null;
    }
    if (why.every((x) => MAYBE_FINE.has(x.kind))) return this.asItIs(why);
    if (why.every((x) => MAYBE_FINE.has(x.kind) || (x.kind === 'time_off' && x.status !== 'approved'))) return 'time_off_pending';

    // Another room, when that is all that's wrong.
    if (why.every((x) => x.kind === 'room_full')) {
      for (const room of this.rooms(s).slice(1)) {
        const next = { ...s, room };
        if (!this.tryOut(next, s)) continue;
        this.keep(next, s, why, null);
        return null;
      }
    }
    const from = toMin(s.start);
    const here = { date: s.date, from, location: s.location, room: s.room };
    // Two therapists at once (an assistant, supervision): the time stays, or one would lose the other.
    const paired = [...this.sessions.filter((o) => o.id !== s.id && o.clientId === s.clientId).map(spanOf), ...w.other.filter((o) => o.clientId === s.clientId)].some((o) => overlap(o, spanOf(s)));
    const times = paired || w.assistant(s.serviceName) ? [] : this.clientTimes(s).filter((t) => t.date !== s.date || t.from !== from);
    // Fully solved first; then whatever leaves the least.
    let part: { next: Session; left: number } | null = null;
    for (const place of this.places(s, s, [here, ...times])) {
      for (const room of this.rooms(place)) {
        const next = { ...place, room };
        const after = this.tryOut(next, s);
        if (!after) continue;
        const left = acted(after).length;
        if (left === 0) {
          this.keep(next, s, why, null);
          return null;
        }
        if (!part || left < part.left) part = { next, left };
        break;
      }
    }
    if (part) {
      const rest = acted(this.warningsOf(part.next));
      if (rest.every((x) => MAYBE_FINE.has(x.kind))) {
        this.keep(part.next, s, why, null);
        return this.asItIs(rest);
      }
    }
    if (this.warnings(s).some((x) => x.kind === 'keep_therapist') || this.onlyThem(s)) return 'only_them';
    return times.length || paired ? 'nobody_free' : 'no_client_times';
  }
  private asItIs(why: readonly DraftWarning[]): UnsolvedReason {
    return why.some((x) => x.kind === 'client_booked') ? 'two_at_once' : 'grouping';
  }
  private warningsOf(next: Session) {
    return this.w.check(next, [...this.sessions.filter((s) => s.id !== next.id), next], true);
  }
  /** Is somebody else refused because the client may only see certain therapists? */
  private onlyThem(s: Session): boolean {
    const st = this.w.staff.find((x) => x.id !== s.staffId && this.canTake(x, s, s.date) && this.w.check(this.at(s, x, s.date, toMin(s.start), s.location, s.room), this.sessions).some((k) => k.kind === 'keep_therapist'));
    return !!st;
  }

  private goalMinutes(g: ClientGoal): number[] {
    const key = serviceKey(g.serviceName);
    return [
      ...this.sessions.filter((s) => s.clientId === g.clientId && serviceKey(s.serviceName) === key).map((s) => s.minutes),
      ...this.w.other.filter((o) => o.clientId === g.clientId && serviceKey(o.service) === key).map((o) => o.to - o.from),
    ];
  }
  /** Goals this week falls short of. A client away some days has a shorter week on purpose. */
  gaps(): { goal: ClientGoal; gap: GoalGap; missing: number[] }[] {
    return this.w.goals.flatMap((goal) => {
      const p = goalProgress(goal, this.goalMinutes(goal), this.w.goalTolerance);
      if (p.status !== 'short' || this.w.awayThisWeek.has(goal.clientId) || !this.w.clients.has(goal.clientId)) return [];
      const missing = sessionLengths({ ...goal, amount: goal.amount - p.booked }).filter((m) => m >= SHORTEST);
      return missing.length ? [{ goal, gap: { unit: goal.unit, booked: +p.booked.toFixed(2), target: goal.amount }, missing }] : [];
    });
  }

  private fill({ goal, gap, missing }: ReturnType<Plan['gaps']>[number]) {
    const { w } = this;
    const c = w.clients.get(goal.clientId)!;
    const usual = [
      ...this.sessions.filter((s) => s.clientId === c.id && s.serviceId === goal.serviceId).map((s) => ({ ...spanOf(s), location: s.location })),
      ...w.other.filter((o) => o.clientId === c.id && serviceKey(o.service) === serviceKey(goal.serviceName)),
    ];
    const location = w.serviceLocation.get(`${c.id}|${goal.serviceId}`) ?? usual.find((u) => u.location)?.location ?? null;
    let left = missing.length;
    for (const minutes of missing) {
      const blank: Session = {
        id: `add-${++this.added}`, clientId: c.id, clientName: c.name, serviceId: goal.serviceId, serviceName: goal.serviceName, projectId: c.project_id, workspaceId: c.workspace_id,
        staffId: '', staffName: '', clockifyUserId: null, staffStartsOn: null, lastDay: null, bookingStatus: 'open', discipline: null, workSettings: [], excluded: false,
        date: w.dates[0]!, start: '00:00', minutes, startAt: w.now, endAt: w.now, location, room: null,
      };
      const mine = [...this.sessions.filter((s) => s.clientId === c.id).map(spanOf), ...w.other.filter((o) => o.clientId === c.id)];
      // A day without this service first, then their usual start time.
      const days = new Set([...usual.map((u) => u.date), ...[...this.changes.values()].flatMap((x) => (x.kind === 'add' && x.clientId === c.id && x.serviceId === goal.serviceId ? [x.after!.date] : []))]);
      const rank = (t: { date: string; from: number }) => (days.has(t.date) ? 40 : 0) + (usual.length && !usual.some((u) => u.from === t.from) ? 3 : 0);
      const times = this.clientTimes(blank).filter((t) => !mine.some((m) => overlap(m, { date: t.date, from: t.from, to: t.from + minutes })));
      let found: Session | null = null;
      for (const next of this.places(blank, null, times, rank))
        if (this.tryOut(next, null)) {
          found = next;
          break;
        }
      if (!found) break;
      this.keep(found, null, [], gap);
      left--;
    }
    if (left > 0) this.unsolved.push({ sessionId: null, clientId: c.id, clientName: c.name, serviceName: goal.serviceName, why: [], goal: gap, place: null, reason: w.windows.get(c.id)?.length ? 'nobody_free' : 'no_client_times' });
  }

  run(): RecommendOption & { problems: number } {
    const start = this.problems();
    const reasons = new Map<string, UnsolvedReason>();
    // The hardest first: those the fewest therapists could take. Twice, as one change can make room for another.
    const choices = new Map(start.map((s) => [s.id, this.w.staff.filter((st) => this.canTake(st, s, s.date)).length]));
    for (let round = 0; round < 2; round++) {
      const todo = this.problems().sort((a, b) => (choices.get(a.id) ?? 0) - (choices.get(b.id) ?? 0) || a.startAt.getTime() - b.startAt.getTime() || a.id.localeCompare(b.id));
      let changed = false;
      for (const { id } of todo) {
        const s = this.sessions.find((x) => x.id === id);
        // Solved by an earlier change, such as the other half of a double booking.
        if (!s || !isProblem(this.warnings(s))) continue;
        const reason = this.solve(s);
        if (reason) reasons.set(id, reason);
        else changed = true;
      }
      if (!changed) break;
    }
    const gapsBefore = new Plan(this.w, this.strategy).gaps().length;
    for (const g of this.gaps()) this.fill(g);
    const left = this.problems();
    this.unsolved.unshift(
      ...left.map((s) => ({ sessionId: s.id, clientId: s.clientId, clientName: s.clientName, serviceName: s.serviceName, why: acted(this.warnings(s)), goal: null, place: placeOf(s), reason: reasons.get(s.id) ?? ('nobody_free' as const) })),
    );
    const changes = [...this.changes.values()].sort(
      (a, b) => a.clientName.localeCompare(b.clientName) || (a.before ?? a.after)!.date.localeCompare((b.before ?? b.after)!.date) || (a.before ?? a.after)!.start.localeCompare((b.before ?? b.after)!.start),
    );
    const problems = start.length + gapsBefore;
    return {
      strategy: this.strategy,
      signature: signatureOf(changes),
      problems,
      solved: Math.max(0, problems - left.length - this.unsolved.filter((u) => u.goal).length),
      families: new Set(changes.map((c) => c.clientId)).size,
      changes,
      unsolved: this.unsolved,
    };
  }
}

const signatureOf = (changes: readonly RecommendedChange[]) =>
  createHash('sha256')
    .update(JSON.stringify(changes.map((c) => [c.kind, c.sessionId, c.clientId, c.serviceId, c.before && Object.values(c.before), c.after && Object.values(c.after)])))
    .digest('hex');

export interface RecommendInput {
  week: { id: string; weekStart: string };
  person?: DraftPerson;
  now?: Date;
}

/** Up to three options for the draft. Nothing is saved. */
export async function recommendWeek(q: DbClient, config: Config, { week, person, now = new Date() }: RecommendInput): Promise<Recommendation> {
  const world = await loadWorld(q, config, week, person, now);
  const all: ReturnType<Plan['run']>[] = [];
  for (const s of RECOMMEND_STRATEGIES) {
    all.push(new Plan(world, s).run());
    // A big week takes a moment to work out: let other requests through in between.
    await new Promise((done) => setImmediate(done));
  }
  const options: RecommendOption[] = [];
  for (const { problems: _, ...o } of all) if (o.changes.length && !options.some((x) => x.signature === o.signature)) options.push(o);
  return { weekStart: week.weekStart, problems: all[0]!.problems, options, unsolved: options.length ? [] : all[0]!.unsolved };
}

/** One option worked out again, to apply it. */
export async function recommendOne(q: DbClient, config: Config, strategy: RecommendStrategy, { week, person, now = new Date() }: RecommendInput): Promise<RecommendOption> {
  return new Plan(await loadWorld(q, config, week, person, now), strategy).run();
}

/** For the draft bar: the newest recommendation that can still be undone, if any. */
export async function undoable(q: DbClient, weekId: string): Promise<DraftWeek['undo']> {
  const { rows } = await q.query<{ id: string; strategy: RecommendStrategy; changes: number; client_id: string | null; staff_id: string | null }>(
    `SELECT r.id, r.strategy, jsonb_array_length(r.changes) AS changes, r.client_id, r.staff_id FROM schedule_recommendations r
      WHERE r.week_id = $1 AND r.undone_at IS NULL AND r.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.changes) c JOIN draft_sessions d ON d.id = (c->>'id')::uuid AND d.clockify_entry_id IS NULL)
      ORDER BY r.created_at DESC LIMIT 1`,
    [weekId],
  );
  const r = rows[0];
  if (!r) return null;
  const { client_id, staff_id, ...undo } = r;
  return { ...undo, person: client_id ? { kind: 'client', id: client_id } : staff_id ? { kind: 'staff', id: staff_id } : null };
}
