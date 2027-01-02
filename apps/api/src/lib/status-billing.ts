import { z } from 'zod';
import {
  CANCELLATION_OUTCOMES,
  decideStatusBilling,
  feeServiceFor,
  freeLeft,
  freeRemaining,
  isTherapistOff,
  normName,
  startsWithAny,
  type BillingState,
  type CancellationResult,
  type NameRules,
  type StatusBilling,
  type StatusDecision,
  type StatusOutcome,
} from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { startsWithAnySql } from './clinic-settings.ts';
import { clinicMidnight, clinicToday } from './clinic-time.ts';
import { HttpError } from './errors.ts';
import { pickStatus } from './session-status.ts';

const billingStateSchema = z.object({
  taskId: z.string().nullable(),
  billable: z.boolean(),
});

const statusUndoSchema = z.object({
  before: billingStateSchema,
  after: billingStateSchema,
});
export type StatusUndo = z.infer<typeof statusUndoSchema>;

/**
 * Serialises policy decisions and writes per workspace + client so two concurrent requests cannot
 * both claim the client's last free cancellation. In-process (per API instance).
 */
export class KeyedQueue {
  private readonly tails = new Map<string, Promise<void>>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const tail = prev.then(() => gate);
    this.tails.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}

/** The state from before an earlier policy change, only if the row still matches what that change left. */
export function undoBefore(row: { clockify_task_id: string | null; billable: boolean; status_undo: unknown }): BillingState | null {
  const parsed = statusUndoSchema.safeParse(row.status_undo);
  if (!parsed.success) return null;
  const { before, after } = parsed.data;
  if (after.taskId !== row.clockify_task_id || after.billable !== row.billable) return null;
  return before;
}

/** Clinic-local day (YYYY-MM-DD), month key (YYYY-MM), and [from, to) instant bounds for that month. */
export function clinicMonthOf(timeZone: string, date: Date): { day: string; monthKey: string; from: Date; to: Date } {
  const day = clinicToday(timeZone, date);
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const monthKey = `${pad(year, 4)}-${pad(month)}`;
  return {
    day,
    monthKey,
    from: clinicMidnight(timeZone, `${monthKey}-01`),
    to: clinicMidnight(timeZone, `${pad(nextYear, 4)}-${pad(nextMonth)}-01`),
  };
}

/** SQL text: did this session use a free late cancellation? */
export const usedFreeSql = (e: string, freeStatus: string) =>
  `(${e}.free_cancellation OR ${startsWithAnySql(`${e}.session_status`, [freeStatus])})`;

/** SQL text: is this status one that charges a fee, or is free: a late cancellation or a no-show? */
export const isLateSql = (status: string, policy: StatusBilling) => startsWithAnySql(status, [policy.clientLateStatus, ...policy.lateFee]);

/** Other non-deleted sessions of this client in the same clinic month that already used a free cancellation. */
async function queryUsedFreeSessions(
  db: DbClient,
  params: { workspaceId: string; projectId: string; excludeId: string; from: Date; to: Date; freeStatus: string; timeZone: string },
): Promise<{ id: string; day: string }[]> {
  const { rows } = await db.query<{ id: string; start_at: Date }>(
    `SELECT e.id, e.start_at
       FROM clockify_time_entries e
      WHERE e.workspace_id = $1
        AND e.clockify_project_id = $2
        AND e.id <> $3
        AND e.deleted_in_source_at IS NULL
        AND e.start_at >= $4
        AND e.start_at < $5
        AND ${usedFreeSql('e', params.freeStatus)}`,
    [params.workspaceId, params.projectId, params.excludeId, params.from, params.to],
  );
  return rows.map((r) => ({ id: r.id, day: clinicToday(params.timeZone, r.start_at) }));
}

export interface StatusPolicyRow {
  id: string;
  workspace_id: string;
  clockify_project_id: string;
  clockify_task_id: string | null;
  task_name: string | null;
  billable: boolean;
  status_undo: unknown;
  session_status: string | null;
  free_cancellation: boolean;
}

/** A session already simulated earlier in the same preview batch. */
export interface SimulatedSession {
  workspaceId: string;
  projectId: string;
  monthKey: string;
  day: string;
  isFree: boolean;
}

export interface StatusPolicyDeps {
  db: DbClient;
  timeZone: string;
  rules: StatusBilling;
  nameRules: NameRules;
  tasks: (ws: string, projectId: string, fresh?: boolean) => Promise<{ id: string; name: string }[]>;
  statusOptions: (ws: string, fresh?: boolean) => Promise<{ values: string[]; defaultValue: string | null }>;
  /** Already-simulated sessions in the same preview request (overrides DB state for those ids). */
  simulated?: ReadonlyMap<string, SimulatedSession>;
  /** Preview for someone who may not see billable: answer as if every session were, so the answer can't tell them. */
  assumeBillable?: boolean;
  /** False: charge the fee and keep the client's free one. */
  useFree?: boolean;
  /** The clinic has a free emergency cancellation switch in Clockify: a free one keeps its status and turns that on. */
  freeSwitch: boolean;
}

export interface ResolvedStatusDecision extends StatusDecision {
  /** The new service name when taskId changes, otherwise null. */
  serviceName: string | null;
  /** Value to write to status_undo in the same UPDATE. */
  statusUndo: StatusUndo | null;
  /** Clinic day and month of startAt (used to track simulated free ones in preview). */
  day: string;
  monthKey: string;
  /** Whether the session counts as a free cancellation after this decision. */
  countsAsFree: boolean;
  /** For the tick box: null when there is no free one to choose. */
  freeChoice: { left: boolean; usedOn: string | null } | null;
  /** Free ones left that month after this decision. */
  freeLeft: number;
  /** Another session that day already used the free one. */
  sameDay: boolean;
}

/**
 * Resolves the cancellation policy for one session whose status is changing to `picked`.
 * Used identically by PATCH, bulk-update, and status-preview.
 */
export async function decideSessionStatusBilling(
  row: StatusPolicyRow,
  picked: string,
  startAt: Date,
  deps: StatusPolicyDeps,
): Promise<ResolvedStatusDecision> {
  const ws = row.workspace_id;
  const projectId = row.clockify_project_id;
  const seen = (s: BillingState): BillingState => (deps.assumeBillable ? { ...s, billable: true } : s);
  const now = seen({ taskId: row.clockify_task_id, billable: row.billable });
  // A free one marked in Clockify, or with the old status, has no earlier state here: it would have been billed.
  const wasFree = row.free_cancellation || startsWithAny(row.session_status, [deps.rules.freeStatus]);
  const undo = undoBefore(row) ?? (deps.freeSwitch && wasFree ? { taskId: row.clockify_task_id, billable: true } : null);
  const before = undo && seen(undo);
  const base = before ?? now;
  const { day, monthKey, from, to } = clinicMonthOf(deps.timeZone, startAt);

  let activeTasks: { id: string; name: string }[] | null = null;
  let refetchedTasks = false;
  const getTasks = async (fresh = false) => {
    if (fresh) {
      if (refetchedTasks) return activeTasks!;
      refetchedTasks = true;
      activeTasks = await deps.tasks(ws, projectId, true);
      return activeTasks;
    }
    if (activeTasks === null) activeTasks = await deps.tasks(ws, projectId, false);
    return activeTasks;
  };

  // Original service name: from active tasks (refetching once if restoring), falling back to row.task_name when current.
  let origTask: { id: string; name: string } | undefined;
  if (base.taskId) {
    origTask = (await getTasks(false)).find((t) => t.id === base.taskId);
    if (!origTask && base.taskId !== row.clockify_task_id) {
      origTask = (await getTasks(true)).find((t) => t.id === base.taskId);
    }
  }
  const origName = origTask?.name ?? (base.taskId === row.clockify_task_id ? row.task_name : null);
  const isFee = startsWithAny(origName, deps.nameRules.cancellationServices);

  const off = isTherapistOff(picked, deps.nameRules);
  const isPickedFree = normName(picked) === normName(deps.rules.freeStatus);
  const isPickedLate = !isPickedFree && startsWithAny(picked, deps.rules.lateFee);
  let left = false;
  const usedDays: string[] = [];
  if ((isPickedFree || (isPickedLate && base.billable)) && deps.rules.freePerMonth > 0) {
    const dbUsed = await queryUsedFreeSessions(deps.db, {
      workspaceId: ws,
      projectId,
      excludeId: row.id,
      from,
      to,
      freeStatus: deps.rules.freeStatus,
      timeZone: deps.timeZone,
    });
    for (const u of dbUsed) {
      if (!deps.simulated?.has(u.id)) usedDays.push(u.day);
    }
    if (deps.simulated) {
      for (const [simId, sim] of deps.simulated) {
        if (simId !== row.id && sim.workspaceId === ws && sim.projectId === projectId && sim.monthKey === monthKey && sim.isFree) {
          usedDays.push(sim.day);
        }
      }
    }
    left = freeLeft(usedDays, day, deps.rules);
  }
  const freeChoice = isPickedLate && base.billable && deps.rules.freePerMonth > 0 ? { left, usedOn: [...usedDays].sort().at(-1) ?? null } : null;
  const free = left && (isPickedFree || deps.useFree !== false);

  let feeTask: { id: string; name: string } | null = null;
  if (isPickedLate && base.billable && !free && !isFee) {
    const wantFee = feeServiceFor(origName, deps.rules.fees);
    if (wantFee) {
      const wantNorm = normName(wantFee);
      feeTask = (await getTasks(false)).find((t) => normName(t.name) === wantNorm) ?? null;
      if (!feeTask) {
        feeTask = (await getTasks(true)).find((t) => normName(t.name) === wantNorm) ?? null;
      }
    }
  }

  const decision = decideStatusBilling(
    {
      picked,
      now,
      before,
      isFee,
      feeTaskId: feeTask?.id ?? null,
      free,
    },
    off ? { ...deps.rules, notBilled: [...deps.rules.notBilled, picked] } : deps.rules,
    deps.freeSwitch,
  );

  // If the policy switches to the free cancellation status, verify it is a real choice in Clockify.
  let finalStatus = decision.status;
  if (finalStatus !== picked) {
    const resolved =
      pickStatus((await deps.statusOptions(ws, false)).values, finalStatus, true) ??
      pickStatus((await deps.statusOptions(ws, true)).values, finalStatus, true);
    if (!resolved) {
      throw new HttpError(409, 'free_status_missing', 'The free cancellation status isn’t a choice in Clockify. Check Settings → Cancellations.');
    }
    finalStatus = resolved;
  }

  // If the service changes to another task, it must be active for the client in Clockify.
  let serviceName: string | null = null;
  if (decision.taskId !== row.clockify_task_id && decision.taskId !== null) {
    let targetTask = (await getTasks(false)).find((t) => t.id === decision.taskId);
    if (!targetTask) {
      targetTask = (await getTasks(true)).find((t) => t.id === decision.taskId);
    }
    if (!targetTask) {
      throw new HttpError(409, 'service_gone', 'The session’s original service isn’t active in Clockify any more. Pick the service yourself.');
    }
    serviceName = targetTask.name;
  }

  const statusUndo: StatusUndo | null = decision.before
    ? { before: decision.before, after: { taskId: decision.taskId, billable: decision.billable } }
    : null;
  const countsAsFree = decision.outcome === 'free' || startsWithAny(finalStatus, [deps.rules.freeStatus]);

  return {
    ...decision,
    status: finalStatus,
    serviceName,
    statusUndo,
    day,
    monthKey,
    countsAsFree,
    freeChoice,
    freeLeft: freeRemaining(countsAsFree ? [...usedDays, day] : usedDays, deps.rules),
    sameDay: countsAsFree && deps.rules.freeCovers === 'day' && usedDays.includes(day),
  };
}

/** What the pop-up after a save says about this decision; null when it wasn't a late or free cancellation. */
export function cancellationResult(id: string, d: ResolvedStatusDecision): CancellationResult | null {
  const outcome = CANCELLATION_OUTCOMES.find((o) => o === d.outcome);
  return outcome ? { id, outcome, day: d.day, freeLeft: d.freeLeft, sameDay: d.sameDay } : null;
}

/** Outcomes that reveal billing status are returned as 'none' to people without billing.status. */
export function visiblePreviewOutcome(outcome: StatusOutcome, canSeeBillable: boolean): StatusOutcome {
  return !canSeeBillable && (outcome === 'not_billed' || outcome === 'was_not_billed') ? 'none' : outcome;
}
