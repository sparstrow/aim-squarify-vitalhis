import {
  clientAvailableAt,
  clientAwayAt,
  fitsSiblingTrip,
  groupingIssues,
  goTogether,
  isSupervisionService,
  sessionSetting,
  type ClientAvailability,
  type ClientGoal,
  type GroupSession,
  type ProposalGoal,
  type ProposalSession,
  type ProposalStatus,
  type ScheduleProposal,
  type WorkSetting,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { loadClinicSettings } from './clinic-settings.ts';
import type { DbClient } from '../db/pool.ts';
import { HttpError } from './errors.ts';
import { clinicToday } from './clinic-time.ts';
import { GOAL_SELECT, addDaysIso, toGoal, type AgreedClient, type GoalRow } from './agreed-schedule.ts';
import { loadClientTimeOff } from './client-time-off.ts';
import { loadClientAvailability } from './client-availability.ts';
import { evaluateSlot, toMin, type SlotEvaluation } from './slot-finder.ts';
import { groupSession, loadGrouping } from './client-grouping.ts';

/**
 * Schedule Proposals (scheduling plan step 11b): load a client's open proposal with every session
 * checked like the Slot Finder would, and recommend a weekly schedule from the goals, the client's
 * availability and the Slot Finder. Reads only; the routes write and audit.
 */

export const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** The planning date and the same weekday in the following weeks (`weeks` in all: the setting `proposalCheckWeeks`). */
const checkDates = (date: string, weeks: number) => Array.from({ length: weeks }, (_, i) => addDaysIso(date, 7 * i));
const overlaps = (a: { weekday: number; s: number; e: number }, b: { weekday: number; s: number; e: number }) => a.weekday === b.weekday && a.s < b.e && b.s < a.e;

interface ProposalRow {
  id: string;
  client_id: string;
  status: ProposalStatus;
  version_id: string;
  number: number;
  version_status: ProposalStatus;
  week_of: string;
  notes: { serviceId: string; note: string }[];
  hold_until: string | null;
  reply_note: string | null;
}

interface SessionRow {
  id: string;
  weekday: number;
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
      ORDER BY lower(s.name)`,
    [clientId, weekOf, addDaysIso(weekOf, 6)],
  );
  return rows.map(toGoal);
}

/** Windows in effect on that date, for that weekday. */
export const windowsOn = (windows: readonly ClientAvailability[], date: string, weekday: number) =>
  windows.filter((w) => w.weekday === weekday && (w.startsOn === null || w.startsOn <= date) && (w.endsOn === null || date <= w.endsOn));

export async function loadProposalView(q: DbClient, config: Config, client: AgreedClient, p: ProposalRow): Promise<ScheduleProposal> {
  const { nameRules: rules, proposalCheckWeeks: weeks } = await loadClinicSettings(q);
  const { rows } = await q.query<SessionRow>(
    `SELECT ps.id, ps.weekday, to_char(ps.start_time, 'HH24:MI') AS start,
            CASE WHEN ps.end_time = '24:00' THEN '24:00' ELSE to_char(ps.end_time, 'HH24:MI') END AS end,
            ps.service_id, s.name AS service_name, ps.staff_id, st.name AS staff_name, ps.setting, ps.location, ps.cant_do
       FROM schedule_proposal_sessions ps
       JOIN services s ON s.id = ps.service_id
       LEFT JOIN staff st ON st.id = ps.staff_id
      WHERE ps.version_id = $1 AND ps.deleted_at IS NULL
      ORDER BY ps.weekday, ps.start_time, lower(s.name)`,
    [p.version_id],
  );
  const windows = await loadClientAvailability(q, [client.id]);
  const away = await loadClientTimeOff(q, [client.id], p.week_of, addDaysIso(p.week_of, 7 * weeks - 1));
  const spans = rows.map((r) => ({ weekday: r.weekday, s: toMin(r.start), e: toMin(r.end) }));

  const sessions: ProposalSession[] = [];
  for (const [i, r] of rows.entries()) {
    const date = addDaysIso(p.week_of, r.weekday - 1);
    // One query batch at a time (the pool is shared).
    const ev = await evaluateSlot(q, config, { dates: checkDates(date, weeks), start: r.start, end: r.end, serviceId: r.service_id, location: r.location, client });
    const mine = r.staff_id ? ev.candidates.find((c) => c.staffId === r.staff_id) : undefined;
    const dyad = !!r.staff_id && ev.pairs.has(r.staff_id);
    sessions.push({
      id: r.id,
      weekday: r.weekday,
      start: r.start,
      end: r.end,
      serviceId: r.service_id,
      serviceName: r.service_name,
      staffId: r.staff_id,
      staffName: r.staff_name,
      setting: r.setting,
      location: r.location,
      problems: mine?.problems.filter((x) => !(dyad && x.kind === 'booked')) ?? [],
      outsideAvailability: clientAvailableAt(windows, date, r.weekday, spans[i]!.s, spans[i]!.e) === false,
      clientAway: checkDates(date, weeks).some((d) => !!clientAwayAt(away, d, spans[i]!.s, spans[i]!.e)),
      clash: {
        staff: !!r.staff_id && rows.some((o, j) => j !== i && o.staff_id === r.staff_id && overlaps(spans[i]!, spans[j]!)),
        client: rows.some((o, j) => j !== i && !goTogether(o.service_name, r.service_name, rules) && overlaps(spans[i]!, spans[j]!)),
      },
      dyad,
      otherFits: ev.candidates.filter((c) => c.group === 'fits' && c.staffId !== r.staff_id).length,
      cantDo: r.cant_do,
    });
  }

  const goals = await loadWeekGoals(q, client.id, p.week_of);
  const { rows: versions } = await q.query<{ id: string; number: number; status: ProposalStatus; proposed_at: Date | null; reply_at: Date | null; reply_note: string | null }>(
    `SELECT id, number, status, proposed_at, reply_at, reply_note FROM schedule_proposal_versions WHERE proposal_id = $1 AND number < $2 ORDER BY number DESC`,
    [p.id, p.number],
  );
  const { rows: old } = await q.query<{ version_id: string; weekday: number; start: string; end: string; service_name: string; staff_name: string | null; cant_do: boolean }>(
    `SELECT ps.version_id, ps.weekday, to_char(ps.start_time, 'HH24:MI') AS start, to_char(ps.end_time, 'HH24:MI') AS end, s.name AS service_name, st.name AS staff_name, ps.cant_do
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
    goals: goals.map((g) => goalSummary(g, rows, p.notes)),
    hasAvailability: windows.length > 0,
    holdUntil: p.status === 'proposed' ? p.hold_until : null,
    history: versions.map((v) => ({
      number: v.number,
      status: v.status,
      proposedAt: v.proposed_at?.toISOString() ?? null,
      replyAt: v.reply_at?.toISOString() ?? null,
      replyNote: v.reply_note,
      sessions: old
        .filter((o) => o.version_id === v.id)
        .map((o) => ({ weekday: o.weekday, start: o.start, end: o.end, serviceName: o.service_name, staffName: o.staff_name, cantDo: o.cant_do })),
    })),
  };
}

function goalSummary(g: ClientGoal, rows: readonly { service_id: string; start: string; end: string }[], notes: ProposalRow['notes']): ProposalGoal {
  const mine = rows.filter((r) => r.service_id === g.serviceId);
  const planned = g.unit === 'hours' ? mine.reduce((n, r) => n + (toMin(r.end) - toMin(r.start)) / 60, 0) : mine.length;
  const met = planned >= g.amount - 1e-9;
  return {
    serviceId: g.serviceId,
    serviceName: g.serviceName,
    unit: g.unit,
    amount: g.amount,
    sessionMinutes: g.sessionMinutes,
    planned: Math.round(planned * 100) / 100,
    met,
    note: met ? null : (notes.find((n) => n.serviceId === g.serviceId)?.note ?? null),
  };
}

// ─── Recommend ───

export interface RecommendedSession {
  weekday: number;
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

/**
 * A recommended week: each goal split into sessions by its shape, placed inside the client's
 * windows, each slot checked with the Slot Finder. Prefers one therapist per service and as few as
 * possible overall, then preferred therapists and the Slot Finder's order; the same time each day,
 * days spread across the week.
 */
export async function recommend(
  q: DbClient,
  config: Config,
  client: AgreedClient,
  weekOf: string,
): Promise<{ sessions: RecommendedSession[]; notes: { serviceId: string; note: string }[] }> {
  const goals = await loadWeekGoals(q, client.id, weekOf);
  const { nameRules: rules, proposalCheckWeeks: weeks } = await loadClinicSettings(q);
  const windows = await loadClientAvailability(q, [client.id]);
  const placed: RecommendedSession[] = [];
  const notes: { serviceId: string; note: string }[] = [];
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
  const names = new Map(goals.map((g) => [g.serviceId, g.serviceName]));
  const asGroup = (serviceId: string, weekday: number, s: number, e: number, location: string | null) => groupSession(rules, String(weekday), s, e, location, names.get(serviceId) ?? null);
  const cache = new Map<string, SlotEvaluation>();

  // Bigger goals first: they have fewer ways to fit.
  const order = [...goals].sort((a, b) => sessionLengths(b).reduce((n, x) => n + x, 0) - sessionLengths(a).reduce((n, x) => n + x, 0));
  for (const g of order) {
    const lengths = sessionLengths(g);
    if (!lengths.length) continue;
    const setting = sessionSetting(g.serviceName, [], rules);
    const len = lengths[0]!;

    // Every slot inside the windows (on the half hour), with who fits it.
    type Slot = { weekday: number; s: number; e: number; location: string | null; fits: string[] };
    const slots: Slot[] = [];
    for (let weekday = 1; weekday <= 7; weekday++) {
      const date = addDaysIso(weekOf, weekday - 1);
      for (const w of windowsOn(windows, date, weekday)) {
        if (w.setting && setting && w.setting !== setting) continue;
        const ws = toMin(w.start);
        const we = w.end === '24:00' ? 24 * 60 : toMin(w.end);
        for (let s = ws; s + len <= we; s += 30) {
          const key = `${date}|${s}|${len}|${w.location ?? ''}`;
          let ev = cache.get(`${g.serviceId}|${key}`);
          if (!ev) {
            ev = await evaluateSlot(q, config, { dates: checkDates(date, weeks), start: fromMin(s), end: fromMin(s + len), serviceId: g.serviceId, location: w.location, client });
            cache.set(`${g.serviceId}|${key}`, ev);
          }
          slots.push({ weekday, s, e: s + len, location: w.location, fits: ev.candidates.filter((c) => c.group === 'fits').map((c) => c.staffId) });
        }
      }
    }
    if (!slots.length) {
      notes.push({ serviceId: g.serviceId, note: windows.length ? 'None of the times they can come is for this setting, or long enough.' : 'Add when they can come first.' });
      continue;
    }

    // Supervision goes inside a session it can watch, when one is placed already.
    const together = (p: RecommendedSession) => goTogether(names.get(p.serviceId), g.serviceName, rules);
    if (isSupervisionService(g.serviceName, rules)) {
      const inside = slots.filter((slot) => placed.some((p) => together(p) && p.weekday === slot.weekday && toMin(p.start) <= slot.s && slot.e <= toMin(p.end)));
      if (inside.length) slots.splice(0, slots.length, ...inside);
    }

    // The therapist fits, and the client has nothing else placed then (except an assistant or supervision alongside a session).
    const free = (slot: Slot, staffId: string) => slot.fits.includes(staffId) && !placed.some((p) => (p.staffId === staffId || !together(p)) && overlaps(span(p), slot));

    // Therapist order: already on this client's schedule, then the Slot Finder's order (preferred first).
    const rank = new Map<string, number>();
    for (const slot of slots) slot.fits.forEach((id, i) => rank.set(id, Math.min(rank.get(id) ?? Infinity, i)));
    const used = new Set(placed.map((p) => p.staffId));
    const therapists = [...rank.keys()].sort((a, b) => Number(used.has(b)) - Number(used.has(a)) || rank.get(a)! - rank.get(b)!);

    // How well a time suits their grouping: therapy days and siblings (2), therapy days only (1), neither (0).
    const suits = (slot: Slot) => {
      const me = asGroup(g.serviceId, slot.weekday, slot.s, slot.e, slot.location);
      const sessions = [...placed.map((p) => asGroup(p.serviceId, p.weekday, toMin(p.start), toMin(p.end), p.location)), me];
      if (groupingIssues(me, { sessionDays: grouping?.sessionDays ?? null, sessions }, []).length) return 0;
      return siblings.every((s) => fitsSiblingTrip(me, sessions, s.sessions)) ? 2 : 1;
    };

    // For one therapist: the most sessions on separate days, at one start time if possible.
    const planFor = (staffId: string, need: number, takenDays: Set<number>) => {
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
    const takenDays = new Set<number>();
    const pickedForGoal: RecommendedSession[] = [];
    while (remaining > 0) {
      let best: { staffId: string; slots: Slot[]; good: number } | null = null;
      for (const staffId of therapists) {
        const plan = planFor(staffId, remaining, takenDays);
        if (!best || plan.slots.length > best.slots.length || (plan.slots.length === best.slots.length && plan.good > best.good)) best = { staffId, ...plan };
        if (plan.slots.length >= remaining && plan.good >= remaining * 2) break;
      }
      if (!best || !best.slots.length) break;
      for (const slot of best.slots) {
        const i = lengths.length - remaining;
        const thisLen = lengths[i]!;
        const session: RecommendedSession = {
          weekday: slot.weekday,
          start: fromMin(slot.s),
          end: fromMin(slot.s + thisLen),
          serviceId: g.serviceId,
          staffId: best.staffId,
          setting,
          location: slot.location,
        };
        placed.push(session);
        pickedForGoal.push(session);
        takenDays.add(slot.weekday);
        remaining--;
      }
    }
    if (remaining > 0) {
      notes.push({
        serviceId: g.serviceId,
        note: pickedForGoal.length
          ? `Placed ${lengths.length - remaining} of ${lengths.length}: no therapist is free for the rest in the times they can come.`
          : 'No therapist who offers this service is free in the times they can come.',
      });
    }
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
