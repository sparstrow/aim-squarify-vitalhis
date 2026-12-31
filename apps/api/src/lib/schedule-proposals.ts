import {
  clientAvailableAt,
  clientAwayAt,
  fitsSiblingTrip,
  groupingIssues,
  goTogether,
  isAssistantService,
  type NameRules,
  closedAt,
  SLOT_FINDER_MAX_WEEKS,
  sessionSetting,
  weeklyFit,
  type ClientAvailability,
  type ClientGoal,
  type GroupSession,
  type ProposalGoal,
  type RepeatWeeks,
  type ProposalSession,
  type ProposalHeld,
  type ProposalSpot,
  type ProposalStatus,
  type ScheduleProposal,
  type SlotProblem,
  type WorkSetting,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { loadClinicSettings, loadNameRules } from './clinic-settings.ts';
import type { DbClient } from '../db/pool.ts';
import { HttpError } from './errors.ts';
import { clinicToday } from './clinic-time.ts';
import { GOAL_NAME, GOAL_SELECT, addDaysIso, toGoal, type AgreedClient, type GoalRow } from './agreed-schedule.ts';
import { loadClientTimeOff } from './client-time-off.ts';
import { loadClientAvailability } from './client-availability.ts';
import { evaluateSlot, isoWeekday, toMin, type Booking, type SlotEvaluation } from './slot-finder.ts';
import { loadClosedDays } from './holidays.ts';
import { daysToSort, loadWeeklySources, weeklySessions, weeksAfter, type WeeklySources } from './weekly-picks.ts';
import { groupSession, loadGrouping } from './client-grouping.ts';
import { usualLocationsByService } from './service-locations.ts';

/**
 * Schedule Proposals (scheduling plan step 11b): load a client's open proposal with every session
 * checked like the Slot Finder would, and recommend a weekly schedule from the goals, the client's
 * availability and the Slot Finder. Reads only; the routes write and audit.
 */

export const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** The planning date and the same weekday in the following weeks it's on (`weeks` in all: the setting `proposalCheckWeeks`). */
const checkDates = (date: string, weeks: number, every: RepeatWeeks = 1) => Array.from({ length: Math.ceil(weeks / every) }, (_, i) => addDaysIso(date, 7 * every * i));
/** The first such weekday from a date on. */
const firstOn = (from: string, weekday: number) => addDaysIso(from, (weekday - isoWeekday(from) + 7) % 7);
/** Checked like the therapist picker: drafts count, and a recurring session somebody else has that day doesn't. */
const AS_PICKER = { drafts: true, followSwaps: true } as const;
const overlaps = (a: { weekday: number; s: number; e: number }, b: { weekday: number; s: number; e: number }) => a.weekday === b.weekday && a.s < b.e && b.s < a.e;

interface ProposalRow {
  id: string;
  client_id: string;
  status: ProposalStatus;
  version_id: string;
  number: number;
  version_status: ProposalStatus;
  week_of: string;
  notes: GoalNote[];
  hold_until: string | null;
  reply_note: string | null;
}

interface SessionRow {
  id: string;
  weekday: number;
  every_weeks: RepeatWeeks;
  start: string;
  end: string;
  service_id: string;
  service_name: string;
  staff_id: string | null;
  staff_name: string | null;
  setting: WorkSetting | null;
  location: string | null;
  cant_do: boolean;
}

/** The client's open proposal (drafting, proposed or changes requested), latest version. */
export async function findOpenProposal(q: DbClient, clientId: string, lock = false): Promise<ProposalRow | null> {
  const { rows } = await q.query<ProposalRow>(
    `SELECT p.id, p.client_id, p.status, v.id AS version_id, v.number, v.status AS version_status,
            to_char(v.week_of, 'YYYY-MM-DD') AS week_of, v.notes, to_char(p.hold_until, 'YYYY-MM-DD') AS hold_until, v.reply_note
       FROM schedule_proposals p
       JOIN LATERAL (SELECT * FROM schedule_proposal_versions WHERE proposal_id = p.id ORDER BY number DESC LIMIT 1) v ON true
      WHERE p.client_id = $1 AND p.deleted_at IS NULL AND p.status IN ('drafting', 'proposed', 'changes_requested')${lock ? ' FOR UPDATE OF p' : ''}`,
    [clientId],
  );
  return rows[0] ?? null;
}

/** A proposal by id, with its client, for the routes that act on one. */
export async function findProposal(q: DbClient, config: Config, id: string, lock = false): Promise<{ proposal: ProposalRow; client: AgreedClient }> {
  const { rows } = await q.query<{ client_id: string; workspace_id: string; clockify_project_id: string }>(
    `SELECT p.client_id, c.workspace_id, c.clockify_project_id FROM schedule_proposals p JOIN clients c ON c.id = p.client_id
      WHERE p.id = $1 AND p.deleted_at IS NULL AND c.deleted_at IS NULL AND c.workspace_id = ANY($2::text[])`,
    [id, config.clockify.workspaceIds],
  );
  const c = rows[0];
  const proposal = c ? await findOpenProposal(q, c.client_id, lock) : null;
  if (!c || !proposal || proposal.id !== id) throw new HttpError(404, 'not_found', 'This proposal no longer exists. Reload the page.');
  return { proposal, client: { id: c.client_id, workspace_id: c.workspace_id, clockify_project_id: c.clockify_project_id } };
}

/** Goals in effect at some point in the week of `weekOf`. */
export async function loadWeekGoals(q: DbClient, clientId: string, weekOf: string): Promise<ClientGoal[]> {
  const { rows } = await q.query<GoalRow>(
    `${GOAL_SELECT} WHERE g.client_id = $1 AND g.deleted_at IS NULL AND g.starts_on <= $3::date AND (g.ends_on IS NULL OR g.ends_on >= $2::date)
      ORDER BY ${GOAL_NAME}`,
    [clientId, weekOf, addDaysIso(weekOf, 6)],
  );
  return rows.map(toGoal(await loadNameRules(q)));
}

/** Services of the goal the client takes that week, with how many recurring sessions each has: the ones they have most first. */
async function goalServices(q: DbClient, clientId: string, goal: ClientGoal, weekOf: string): Promise<{ id: string; name: string; sessions: number }[]> {
  const { rows } = await q.query<{ id: string; name: string; sessions: number }>(
    `SELECT s.id, s.name,
            (SELECT count(*)::int FROM standing_sessions ss WHERE ss.client_id = cs.client_id AND ss.service_id = cs.service_id AND ss.deleted_at IS NULL
                AND ss.starts_on <= $4::date AND (ss.ends_on IS NULL OR ss.ends_on >= $3::date)) AS sessions
       FROM client_services cs JOIN services s ON s.id = cs.service_id
      WHERE cs.client_id = $1 AND cs.service_id = ANY($2::uuid[]) AND cs.deleted_at IS NULL AND (cs.ended_on IS NULL OR cs.ended_on >= $3::date)
      ORDER BY sessions DESC, lower(s.name)`,
    [clientId, goal.services.map((s) => s.id), weekOf, addDaysIso(weekOf, 6)],
  );
  return rows;
}

/** Windows in effect on that date, for that weekday. */
export const windowsOn = (windows: readonly ClientAvailability[], date: string, weekday: number) =>
  windows.filter((w) => w.weekday === weekday && (w.startsOn === null || w.startsOn <= date) && (w.endsOn === null || date <= w.endsOn));

/**
 * Whether a therapist can have a slot every week: free, or once single days are sorted out. Days that
 * are over, or closed, don't matter. `bookings`: what they have then, on every day looked at.
 */
function everyWeek(problems: readonly SlotProblem[], bookings: readonly Booking[], dates: readonly string[], counts: (date: string) => boolean, sources: WeeklySources) {
  const left = problems.flatMap((x) => {
    const on = x.dates.filter(counts);
    return x.dates.length && !on.length ? [] : [{ ...x, dates: on }];
  });
  const sessions = weeklySessions(bookings.filter((b) => counts(b.source.date)), sources);
  const weekly = weeklyFit(left, sessions, dates.filter(counts).length);
  return { weekly, sessions, sortDays: weekly === 'sort' ? daysToSort(left, sessions) : [] };
}

/**
 * Where each session is: where the client has its service, the same as every booking form. With no answer yet,
 * what the session was saved with. An assistant's session is where the one it goes with is.
 */
async function withPlaces(q: DbClient, client: AgreedClient, rows: readonly SessionRow[], rules: NameRules): Promise<(SessionRow & { needsLocation: boolean })[]> {
  const { byService } = await usualLocationsByService(q, client.workspace_id, client.clockify_project_id);
  const own = rows.map((r) => {
    const usual = byService.get(r.service_name.trim().toLowerCase());
    return usual === undefined ? { ...r, needsLocation: !isAssistantService(r.service_name, rules) } : { ...r, location: usual?.value ?? null, needsLocation: false };
  });
  const at = (r: SessionRow) => ({ weekday: r.weekday, s: toMin(r.start), e: toMin(r.end) });
  return own.map((r) => {
    if (!isAssistantService(r.service_name, rules)) return r;
    const main = own.find((o) => !isAssistantService(o.service_name, rules) && overlaps(at(o), at(r)));
    return main ? { ...r, location: main.location } : r;
  });
}

/** One session of a proposal checked at another day and time, next to the others as they are. Null: it isn't in there any more. */
export async function checkSpot(q: DbClient, config: Config, client: AgreedClient, p: ProposalRow, sessionId: string, spot: ProposalSpot): Promise<ProposalSession | null> {
  const { sessions } = await loadSessions(q, config, client, p, p.week_of, { id: sessionId, spot });
  return sessions[0] ?? null;
}

/** The sessions with everything in their way. `moved`: only that one, as if it were at that spot. */
async function loadSessions(q: DbClient, config: Config, client: AgreedClient, p: ProposalRow, from: string, moved?: { id: string; spot: ProposalSpot }) {
  const { nameRules: rules, proposalCheckWeeks: weeks } = await loadClinicSettings(q);
  const { rows: saved } = await q.query<SessionRow>(
    `SELECT ps.id, ps.weekday, ps.every_weeks, to_char(ps.start_time, 'HH24:MI') AS start,
            CASE WHEN ps.end_time = '24:00' THEN '24:00' ELSE to_char(ps.end_time, 'HH24:MI') END AS end,
            ps.service_id, s.name AS service_name, ps.staff_id, st.name AS staff_name, ps.setting, ps.location, ps.cant_do
       FROM schedule_proposal_sessions ps
       JOIN services s ON s.id = ps.service_id
       LEFT JOIN staff st ON st.id = ps.staff_id
      WHERE ps.version_id = $1 AND ps.deleted_at IS NULL
      ORDER BY ps.weekday, ps.start_time, lower(s.name)`,
    [p.version_id],
  );
  const rows = await withPlaces(q, client, saved.map((r) => (r.id === moved?.id ? { ...r, ...moved.spot, cant_do: false } : r)), rules);
  const windows = await loadClientAvailability(q, [client.id]);
  const away = await loadClientTimeOff(q, [client.id], p.week_of, addDaysIso(from, 7 * weeks + 6));
  const today = clinicToday(config.timeZone);
  const holidays = rows.length ? await loadClosedDays(q, from, addDaysIso(from, 7 * SLOT_FINDER_MAX_WEEKS + 6)) : [];
  const spans = rows.map((r) => ({ weekday: r.weekday, s: toMin(r.start), e: toMin(r.end) }));

  const sessions: ProposalSession[] = [];
  for (const [i, r] of rows.entries()) {
    if (moved && r.id !== moved.id) continue;
    const date = firstOn(from, r.weekday);
    const dates = checkDates(date, weeks, r.every_weeks);
    // One query batch at a time (the pool is shared).
    const ev = await evaluateSlot(q, config, { dates, start: r.start, end: r.end, serviceId: r.service_id, location: r.location, client, ...AS_PICKER });
    const mine = r.staff_id ? ev.candidates.find((c) => c.staffId === r.staff_id) : undefined;
    const dyad = !!r.staff_id && ev.pairs.has(r.staff_id);
    const problems = mine?.problems.filter((x) => !(dyad && x.kind === 'booked')) ?? [];
    let fit: ReturnType<typeof everyWeek> = { weekly: null, sessions: [], sortDays: [] };
    if (mine) {
      const after = weeksAfter(dates, null, r.every_weeks);
      const later = after.length ? (await evaluateSlot(q, config, { dates: after, start: r.start, end: r.end, serviceId: r.service_id, location: r.location, client, ...AS_PICKER })).clashes : null;
      // Sharing their session with the other client is no problem to sort out.
      const partner = dyad ? ev.pairs.get(mine.staffId)!.clientId : null;
      const bookings = [...(ev.clashes.get(mine.staffId) ?? []), ...(later?.get(mine.staffId) ?? [])].filter((b) => !partner || b.clientId !== partner);
      const counts = (d: string) => d >= today && !closedAt(holidays, { date: d, startMin: spans[i]!.s, endMin: spans[i]!.e }, r.location);
      fit = everyWeek(problems, bookings, dates, counts, await loadWeeklySources(q, config.timeZone, bookings));
    }
    sessions.push({
      id: r.id,
      weekday: r.weekday,
      everyWeeks: r.every_weeks,
      start: r.start,
      end: r.end,
      serviceId: r.service_id,
      serviceName: r.service_name,
      staffId: r.staff_id,
      staffName: r.staff_name,
      setting: r.setting,
      location: r.location,
      needsLocation: r.needsLocation,
      problems,
      weekly: fit.weekly,
      inTheWay: fit.sessions,
      sortDays: fit.sortDays,
      outsideAvailability: clientAvailableAt(windows, date, r.weekday, spans[i]!.s, spans[i]!.e) === false,
      clientAway: dates.some((d) => !!clientAwayAt(away, d, spans[i]!.s, spans[i]!.e)),
      clash: {
        staff: !!r.staff_id && rows.some((o, j) => j !== i && o.staff_id === r.staff_id && overlaps(spans[i]!, spans[j]!)),
        client: rows.some((o, j) => j !== i && !goTogether(o.service_name, r.service_name, rules) && overlaps(spans[i]!, spans[j]!)),
      },
      dyad,
      otherFits: ev.candidates.filter((c) => c.group === 'fits' && c.staffId !== r.staff_id).length,
      cantDo: r.cant_do,
    });
  }

  return { rows, sessions, windows };
}

/** `from`: the day it starts (accepting it); otherwise the planning week. */
export async function loadProposalView(q: DbClient, config: Config, client: AgreedClient, p: ProposalRow, from = p.week_of): Promise<ScheduleProposal> {
  const { rows, sessions, windows } = await loadSessions(q, config, client, p, from);
  const goals = await loadWeekGoals(q, client.id, p.week_of);
  const summaries: ProposalGoal[] = [];
  for (const g of goals) summaries.push(goalSummary(g, await goalServices(q, client.id, g, p.week_of), rows, p.notes));
  const { rows: versions } = await q.query<{ id: string; number: number; status: ProposalStatus; proposed_at: Date | null; reply_at: Date | null; reply_note: string | null }>(
    `SELECT id, number, status, proposed_at, reply_at, reply_note FROM schedule_proposal_versions WHERE proposal_id = $1 AND number < $2 ORDER BY number DESC`,
    [p.id, p.number],
  );
  const { rows: old } = await q.query<{ version_id: string; weekday: number; every_weeks: RepeatWeeks; start: string; end: string; service_name: string; staff_name: string | null; cant_do: boolean }>(
    `SELECT ps.version_id, ps.weekday, ps.every_weeks, to_char(ps.start_time, 'HH24:MI') AS start, to_char(ps.end_time, 'HH24:MI') AS end, s.name AS service_name, st.name AS staff_name, ps.cant_do
       FROM schedule_proposal_sessions ps JOIN services s ON s.id = ps.service_id LEFT JOIN staff st ON st.id = ps.staff_id
      WHERE ps.version_id = ANY($1::uuid[]) AND ps.deleted_at IS NULL ORDER BY ps.weekday, ps.start_time`,
    [versions.map((v) => v.id)],
  );
  return {
    id: p.id,
    clientId: client.id,
    status: p.status,
    version: { id: p.version_id, number: p.number, status: p.version_status, weekOf: p.week_of, replyNote: p.reply_note },
    sessions,
    goals: summaries,
    hasAvailability: windows.length > 0,
    holdUntil: p.status === 'proposed' ? p.hold_until : null,
    canDelete: p.version_status === 'drafting' && !versions.some((v) => v.proposed_at),
    history: versions.map((v) => ({
      number: v.number,
      status: v.status,
      proposedAt: v.proposed_at?.toISOString() ?? null,
      replyAt: v.reply_at?.toISOString() ?? null,
      replyNote: v.reply_note,
      sessions: old
        .filter((o) => o.version_id === v.id)
        .map((o) => ({ weekday: o.weekday, everyWeeks: o.every_weeks, start: o.start, end: o.end, serviceName: o.service_name, staffName: o.staff_name, cantDo: o.cant_do })),
    })),
  };
}

function goalSummary(g: ClientGoal, taken: readonly { id: string; name: string }[], rows: readonly { service_id: string; every_weeks: RepeatWeeks; start: string; end: string }[], notes: ProposalRow['notes']): ProposalGoal {
  const mine = rows.filter((r) => g.services.some((s) => s.id === r.service_id));
  // For the goal's number of weeks: one every 2 weeks is half of one a week.
  const planned = mine.reduce((n, r) => n + ((g.unit === 'hours' ? (toMin(r.end) - toMin(r.start)) / 60 : 1) * g.everyWeeks) / r.every_weeks, 0);
  const met = planned >= g.amount - 1e-9;
  return {
    goalId: g.id,
    name: g.name,
    services: taken.map(({ id, name }) => ({ id, name })),
    unit: g.unit,
    amount: g.amount,
    everyWeeks: g.everyWeeks,
    sessionMinutes: g.sessionMinutes,
    planned: Math.round(planned * 100) / 100,
    met,
    note: met ? null : (notes.find((n) => n.goalId === g.id)?.note ?? null),
  };
}

// ─── Recommend ───

/** Why a goal couldn't all be placed. */
export interface GoalNote {
  goalId: string;
  note: string;
}

export interface RecommendedSession {
  weekday: number;
  everyWeeks: RepeatWeeks;
  start: string;
  end: string;
  serviceId: string;
  staffId: string;
  setting: WorkSetting | null;
  location: string | null;
}

/** The session lengths a goal splits into: its session length, or a sensible default when flexible. */
export function sessionLengths(g: Pick<ClientGoal, 'unit' | 'amount' | 'sessionMinutes'>): number[] {
  if (g.unit === 'sessions') return Array.from({ length: Math.round(g.amount) }, () => g.sessionMinutes ?? 60);
  const total = Math.round(g.amount * 60);
  const len = g.sessionMinutes ?? Math.min(total, 120);
  const full = Math.floor(total / len);
  const rest = total - full * len;
  return [...Array.from({ length: full }, () => len), ...(rest >= 15 ? [rest] : [])];
}

/** Pick `n` of the sorted weekdays, spread across the week. */
function spread(days: number[], n: number): number[] {
  if (days.length <= n) return days;
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(days[Math.round((i * (days.length - 1)) / Math.max(1, n - 1))]!);
  return [...new Set(out)];
}

/** The sessions of a goal by how often they come: of a goal that is for 2 weeks, two of the same length are one a week. */
export function byRepeat(g: Pick<ClientGoal, 'unit' | 'amount' | 'sessionMinutes' | 'everyWeeks'>): { every: RepeatWeeks; lengths: number[] }[] {
  const lengths = sessionLengths(g);
  if (g.everyWeeks === 1) return [{ every: 1, lengths }];
  const weekly: number[] = [];
  const twoWeeks: number[] = [];
  for (let i = 0; i < lengths.length; i++) {
    if (lengths[i] === lengths[i + 1]) weekly.push(lengths[i++]!);
    else twoWeeks.push(lengths[i]!);
  }
  return [{ every: 1 as const, lengths: weekly }, { every: 2 as const, lengths: twoWeeks }].filter((x) => x.lengths.length);
}

/**
 * A recommended week: each goal split into sessions by its shape and over the services the client takes
 * for it (as their recurring sessions are now, otherwise the first one, and another when it doesn't fit),
 * placed inside the client's windows, each slot checked with the Slot Finder. Prefers one therapist per service and as few as
 * possible overall, then preferred therapists and the Slot Finder's order; the same time each day,
 * days spread across the week. When nobody is free every week for what's left of a goal, someone with
 * one single day in the way (a one-off session, a day off): the day is for a person to sort out.
 */
export async function recommend(
  q: DbClient,
  config: Config,
  client: AgreedClient,
  weekOf: string,
): Promise<{ sessions: RecommendedSession[]; notes: GoalNote[] }> {
  const goals = await loadWeekGoals(q, client.id, weekOf);
  const { nameRules: rules, proposalCheckWeeks: weeks } = await loadClinicSettings(q);
  const windows = await loadClientAvailability(q, [client.id]);
  const placed: RecommendedSession[] = [];
  const notes: GoalNote[] = [];
  const span = (s: Pick<RecommendedSession, 'weekday' | 'start' | 'end'>) => ({ weekday: s.weekday, s: toMin(s.start), e: toMin(s.end) });
  // Siblings and therapy days: what a candidate time would be warned about, against what's placed so far.
  const grouping = (await loadGrouping(q, [client.id])).get(client.id);
  const siblings: { name: string; sessions: GroupSession[] }[] = [];
  if (grouping?.together && grouping.siblings.length) {
    const { rows } = await q.query<{ client_id: string; weekday: number; start: number; minutes: number; location: string | null; service: string }>(
      `SELECT ss.client_id, ss.weekday, (extract(epoch FROM ss.start_time) / 60)::int AS start, ss.minutes, ss.location, sv.name AS service
         FROM standing_sessions ss JOIN services sv ON sv.id = ss.service_id
        WHERE ss.client_id = ANY($1::uuid[]) AND ss.deleted_at IS NULL AND ss.starts_on <= $3::date AND (ss.ends_on IS NULL OR ss.ends_on >= $2::date)`,
      [grouping.siblings.map((s) => s.id), weekOf, addDaysIso(weekOf, 6)],
    );
    for (const s of grouping.siblings)
      siblings.push({ name: s.name, sessions: rows.filter((r) => r.client_id === s.id).map((r) => groupSession(rules, String(r.weekday), r.start, r.start + r.minutes, r.location, r.service)) });
  }
  const { byService } = await usualLocationsByService(q, client.workspace_id, client.clockify_project_id);
  const names = new Map(goals.flatMap((g) => g.services.map((s) => [s.id, s.name] as const)));
  const asGroup = (serviceId: string, weekday: number, s: number, e: number, location: string | null) => groupSession(rules, String(weekday), s, e, location, names.get(serviceId) ?? null);
  const cache = new Map<string, SlotEvaluation>();
  const today = clinicToday(config.timeZone);
  const holidays = await loadClosedDays(q, weekOf, addDaysIso(weekOf, 7 * SLOT_FINDER_MAX_WEEKS + 6));
  // What everyone has in a window of the client's, as far ahead as sessions can be booked.
  const has = new Map<string, { clashes: Map<string, Booking[]>; sources: WeeklySources }>();
  const inWindow = async (date: string, start: string, end: string, every: RepeatWeeks) => {
    const key = `${date}|${start}|${end}|${every}`;
    let w = has.get(key);
    if (!w) {
      const dates = checkDates(date, weeks, every);
      const { clashes } = await evaluateSlot(q, config, { dates: [...dates, ...weeksAfter(dates, null, every)], start, end, serviceId: null, location: null, client, ...AS_PICKER });
      w = { clashes, sources: await loadWeeklySources(q, config.timeZone, [...clashes.values()].flat()) };
      has.set(key, w);
    }
    return w;
  };

  /**
   * Place sessions of these lengths, each on a day not in `takenDays`, with who is free every week or
   * who has one single day to sort out. Returns the ones left, and whether there was any time to try.
   */
  const place = async (service: { id: string; name: string }, lengths: number[], takenDays: Set<number>, who: 'free' | 'oneDay', every: RepeatWeeks): Promise<{ left: number[]; times: boolean }> => {
    const setting = sessionSetting(service.name, [], rules);
    const len = lengths[0]!;
    // Where they have the service; with no answer yet, where the client can come then.
    const usual = byService.get(service.name.trim().toLowerCase());

    // Every slot inside the windows (on the half hour), with who fits it.
    type Slot = { weekday: number; s: number; e: number; location: string | null; fits: string[] };
    const slots: Slot[] = [];
    for (let weekday = 1; weekday <= 7; weekday++) {
      const date = addDaysIso(weekOf, weekday - 1);
      for (const w of windowsOn(windows, date, weekday)) {
        if (w.setting && setting && w.setting !== setting) continue;
        const place = usual === undefined ? w.location : (usual?.value ?? null);
        const ws = toMin(w.start);
        const we = w.end === '24:00' ? 24 * 60 : toMin(w.end);
        if (ws + len > we) continue;
        const dates = checkDates(date, weeks, every);
        const { clashes, sources } = await inWindow(date, w.start, w.end, every);
        for (let s = ws; s + len <= we; s += 30) {
          const key = `${date}|${s}|${len}|${every}|${place ?? ''}`;
          let ev = cache.get(`${service.id}|${key}`);
          if (!ev) {
            ev = await evaluateSlot(q, config, { dates, start: fromMin(s), end: fromMin(s + len), serviceId: service.id, location: place, client, ...AS_PICKER });
            cache.set(`${service.id}|${key}`, ev);
          }
          const counts = (d: string) => d >= today && !closedAt(holidays, { date: d, startMin: s, endMin: s + len }, place);
          const fits = ev.candidates.filter((c) => {
            const { weekly, sortDays } = everyWeek(c.problems, (clashes.get(c.staffId) ?? []).filter((b) => b.from < s + len && s < b.to), dates, counts, sources);
            return who === 'free' ? weekly === 'free' : weekly === 'sort' && sortDays.length === 1;
          });
          slots.push({ weekday, s, e: s + len, location: place, fits: fits.map((c) => c.staffId) });
        }
      }
    }
    if (!slots.length) return { left: lengths, times: false };

    // The therapist fits, and the client has nothing else placed then (except an assistant alongside a session).
    const together = (p: RecommendedSession) => goTogether(names.get(p.serviceId), service.name, rules);
    const free = (slot: Slot, staffId: string) => slot.fits.includes(staffId) && !placed.some((p) => (p.staffId === staffId || !together(p)) && overlaps(span(p), slot));

    // Therapist order: already on this client's schedule, then the Slot Finder's order (preferred first).
    const rank = new Map<string, number>();
    for (const slot of slots) slot.fits.forEach((id, i) => rank.set(id, Math.min(rank.get(id) ?? Infinity, i)));
    const used = new Set(placed.map((p) => p.staffId));
    const therapists = [...rank.keys()].sort((a, b) => Number(used.has(b)) - Number(used.has(a)) || rank.get(a)! - rank.get(b)!);

    // How well a time suits their grouping: therapy days and siblings (2), therapy days only (1), neither (0).
    const suits = (slot: Slot) => {
      const me = asGroup(service.id, slot.weekday, slot.s, slot.e, slot.location);
      const sessions = [...placed.map((p) => asGroup(p.serviceId, p.weekday, toMin(p.start), toMin(p.end), p.location)), me];
      if (groupingIssues(me, { sessionDays: grouping?.sessionDays ?? null, sessions }, []).length) return 0;
      return siblings.every((s) => fitsSiblingTrip(me, sessions, s.sessions)) ? 2 : 1;
    };

    // For one therapist: the most sessions on separate days, at one start time if possible.
    const planFor = (staffId: string, need: number) => {
      const mine = slots.filter((slot) => !takenDays.has(slot.weekday) && free(slot, staffId));
      const chosen: Slot[] = [];
      const pick = (from: Slot[]) => {
        const byStart = new Map<number, Slot[]>();
        for (const slot of from) byStart.set(slot.s, [...(byStart.get(slot.s) ?? []), slot]);
        const starts = [...byStart.entries()].sort((a, b) => new Set(b[1].map((x) => x.weekday)).size - new Set(a[1].map((x) => x.weekday)).size || a[0] - b[0]);
        for (const [, group] of starts) {
          if (chosen.length >= need) break;
          const days = [...new Set(group.map((x) => x.weekday))].filter((d) => !chosen.some((c) => c.weekday === d)).sort((a, b) => a - b);
          for (const d of spread(days, need - chosen.length)) chosen.push(group.find((x) => x.weekday === d)!);
        }
      };
      // Times that suit their therapy days and siblings first, then therapy days, then any.
      const scores = new Map(grouping ? mine.map((slot) => [slot, suits(slot)]) : []);
      const score = (slot: Slot) => scores.get(slot) ?? 2;
      for (const least of [2, 1, 0]) pick(mine.filter((slot) => score(slot) >= least));
      return { slots: chosen, good: chosen.reduce((n, c) => n + score(c), 0) };
    };

    let remaining = lengths.length;
    while (remaining > 0) {
      let best: { staffId: string; slots: Slot[]; good: number } | null = null;
      for (const staffId of therapists) {
        const plan = planFor(staffId, remaining);
        if (!best || plan.slots.length > best.slots.length || (plan.slots.length === best.slots.length && plan.good > best.good)) best = { staffId, ...plan };
        if (plan.slots.length >= remaining && plan.good >= remaining * 2) break;
      }
      if (!best || !best.slots.length) break;
      for (const slot of best.slots) {
        const i = lengths.length - remaining;
        const thisLen = lengths[i]!;
        const session: RecommendedSession = {
          weekday: slot.weekday,
          everyWeeks: every,
          start: fromMin(slot.s),
          end: fromMin(slot.s + thisLen),
          serviceId: service.id,
          staffId: best.staffId,
          setting,
          location: slot.location,
        };
        placed.push(session);
        takenDays.add(slot.weekday);
        remaining--;
      }
    }
    return { left: lengths.slice(lengths.length - remaining), times: true };
  };

  // Bigger goals first: they have fewer ways to fit.
  const order = [...goals].sort((a, b) => sessionLengths(b).reduce((n, x) => n + x, 0) - sessionLengths(a).reduce((n, x) => n + x, 0));
  const short: { g: ClientGoal; every: RepeatWeeks; total: number; left: number[]; services: { id: string; name: string }[]; takenDays: Set<number> }[] = [];
  for (const { g, every, lengths, takenDays } of order.flatMap((g) => {
    const takenDays = new Set<number>();
    return byRepeat(g).map((x) => ({ g, ...x, takenDays }));
  })) {
    if (!lengths.length) continue;
    const services = await goalServices(q, client.id, g, weekOf);
    if (!services.length) {
      notes.push({ goalId: g.id, note: 'They don’t take a service of it. Add one on the Goals and Services tab.' });
      continue;
    }
    // As their recurring sessions are split now, the rest to the first service. What doesn't fit is tried with the others.
    const waiting = [...lengths];
    const share = services.map((s) => ({ s, lengths: waiting.splice(0, s.sessions) }));
    share[0]!.lengths.push(...waiting.splice(0));
    let left: number[] = [];
    let times = false;
    for (const x of share) {
      if (!x.lengths.length) continue;
      const r = await place(x.s, x.lengths, takenDays, 'free', every);
      left.push(...r.left);
      times ||= r.times;
    }
    for (const s of services.length > 1 ? services : []) {
      if (!left.length) break;
      const r = await place(s, left, takenDays, 'free', every);
      left = r.left;
      times ||= r.times;
    }
    if (!times) notes.push({ goalId: g.id, note: windows.length ? 'None of the times they can come is for this setting, or long enough.' : 'Add when they can come first.' });
    else if (left.length) short.push({ g, every, total: lengths.length, left, services, takenDays });
  }
  // Only once everyone who is free every week has been tried, for every goal.
  for (const { g, every, total, services, takenDays, ...x } of short) {
    let left = x.left;
    for (const s of services) {
      if (!left.length) break;
      ({ left } = await place(s, left, takenDays, 'oneDay', every));
    }
    if (left.length)
      notes.push({
        goalId: g.id,
        note: left.length < total
          ? `Placed ${total - left.length} of ${total}: no therapist is free for the rest in the times they can come.`
          : 'No therapist who offers this service is free in the times they can come.',
      });
  }
  placed.sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
  return { sessions: placed, notes };
}

/**
 * For the booking form: is the therapist's time held for another client's proposed schedule? A
 * proposal holds its slots weekly until its hold ends. The client's own proposal doesn't count.
 */
export async function staffHeldAtSpans(
  q: DbClient,
  config: Config,
  staffId: string,
  projectId: string | null | undefined,
  spans: readonly { weekday: number; startMin: number; endMin: number }[],
): Promise<boolean[]> {
  if (!spans.length) return [];
  // An account that holds group program clients can take another one then.
  if ((await loadClinicSettings(q)).groupStaffIds.includes(staffId)) return spans.map(() => false);
  const { rows } = await q.query<{ weekday: number; start: string; end: string }>(
    `SELECT ps.weekday, to_char(ps.start_time, 'HH24:MI') AS start, to_char(ps.end_time, 'HH24:MI') AS end
       FROM schedule_proposal_sessions ps
       JOIN schedule_proposal_versions v ON v.id = ps.version_id AND v.status = 'proposed'
       JOIN schedule_proposals p ON p.id = v.proposal_id AND p.status = 'proposed' AND p.deleted_at IS NULL AND p.hold_until >= $2::date
       JOIN clients c ON c.id = p.client_id
      WHERE ps.deleted_at IS NULL AND ps.staff_id = $1 AND ($3::text IS NULL OR c.clockify_project_id <> $3)`,
    [staffId, clinicToday(config.timeZone), projectId ?? null],
  );
  return spans.map((s) => rows.some((r) => r.weekday === s.weekday && toMin(r.start) < s.endMin && s.startMin < toMin(r.end)));
}

/** Before proposing: this version's sessions at a time their therapist is held for another client's proposed schedule. */
export async function heldForOthers(q: DbClient, config: Config, p: ProposalRow): Promise<ProposalHeld[]> {
  // An account that holds group program clients can take another one then.
  const { groupStaffIds } = await loadClinicSettings(q);
  const { rows } = await q.query<ProposalHeld>(
    `SELECT mine.id AS "sessionId", c.id AS "clientId", c.name AS "clientName", to_char(ps.start_time, 'HH24:MI') AS start,
            CASE WHEN ps.end_time = '24:00' THEN '24:00' ELSE to_char(ps.end_time, 'HH24:MI') END AS end, to_char(p.hold_until, 'YYYY-MM-DD') AS "holdUntil"
       FROM schedule_proposal_sessions mine
       JOIN schedule_proposal_sessions ps ON ps.staff_id = mine.staff_id AND ps.weekday = mine.weekday AND ps.start_time < mine.end_time AND mine.start_time < ps.end_time AND ps.deleted_at IS NULL
       JOIN schedule_proposal_versions v ON v.id = ps.version_id AND v.status = 'proposed'
       JOIN schedule_proposals p ON p.id = v.proposal_id AND p.status = 'proposed' AND p.deleted_at IS NULL AND p.hold_until >= $2::date
       JOIN clients c ON c.id = p.client_id
      WHERE mine.version_id = $1 AND mine.deleted_at IS NULL AND p.client_id <> $3 AND NOT mine.staff_id = ANY($4::uuid[])
      ORDER BY mine.weekday, mine.start_time, p.hold_until, lower(c.name)`,
    [p.version_id, clinicToday(config.timeZone), p.client_id, groupStaffIds],
  );
  return rows;
}
