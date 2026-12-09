import { z } from 'zod';

/**
 * Scheduling assistant, step 2: each client's agreed schedule (weekly goal per service), as settled
 * with the family when they start. Stored here only, never in Clockify. PHI (ties a client to
 * services and amounts), so every read and write is audited and needs `schedule.plan`.
 *
 * A goal is an amount per week in hours or in sessions, plus (optionally) the agreed session length:
 * "6 h a week in 2 h sessions" or "2 sessions a week of 45 min". Goals have dates so a renewal can
 * change one without losing the old; one client's goals for a service never overlap in dates.
 */

export const GOAL_UNITS = ['hours', 'sessions'] as const;
export type GoalUnit = (typeof GOAL_UNITS)[number];
export const GOAL_NOTE_MAX = 200;
/** Session lengths offered in the form (minutes). */
export const GOAL_SESSION_LENGTHS = [30, 45, 60, 90, 120, 150, 180, 240] as const;

const isoDate = z.iso.date();

export const clientGoalSchema = z.object({
  id: z.string().uuid(),
  clientId: z.string().uuid(),
  serviceId: z.string().uuid(),
  serviceName: z.string(),
  unit: z.enum(GOAL_UNITS),
  /** Hours (in quarter hours) or sessions a week. */
  amount: z.number(),
  /** Agreed length of each session; null = flexible. */
  sessionMinutes: z.number().int().nullable(),
  /** Inclusive dates; endsOn null = ongoing. */
  startsOn: isoDate,
  endsOn: isoDate.nullable(),
  note: z.string().nullable(),
});
export type ClientGoal = z.infer<typeof clientGoalSchema>;

export const clientGoalInputSchema = z
  .object({
    serviceId: z.string().uuid(),
    unit: z.enum(GOAL_UNITS),
    amount: z.number().positive(),
    sessionMinutes: z.number().int().min(5).max(720).nullable(),
    startsOn: isoDate,
    endsOn: isoDate.nullable(),
    note: z
      .string()
      .trim()
      .max(GOAL_NOTE_MAX)
      .nullable()
      .transform((v) => (v ? v : null)),
  })
  .refine((g) => (g.unit === 'hours' ? g.amount <= 80 && Number.isInteger(g.amount * 4) : g.amount <= 40 && Number.isInteger(g.amount)), {
    message: 'Hours go in quarter hours up to 80; sessions are whole numbers up to 40',
    path: ['amount'],
  })
  .refine((g) => !g.endsOn || g.endsOn >= g.startsOn, { message: 'The end date is before the start date', path: ['endsOn'] });
export type ClientGoalInput = z.input<typeof clientGoalInputSchema>;

/** GET /api/clients/:id/agreed-schedule. */
export const agreedScheduleSchema = z.object({
  clientId: z.string().uuid(),
  /** Services the client takes (client services only): the ones a goal can be for. */
  services: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  /** Every goal, current and past, by service then start date (newest first). */
  goals: z.array(clientGoalSchema),
});
export type AgreedSchedule = z.infer<typeof agreedScheduleSchema>;

/** POST /api/schedule/goals/week: the goals in effect in one week (Monday), for every client. */
export const weekGoalsQuerySchema = z.object({ weekStart: isoDate });
export type WeekGoalsQuery = z.infer<typeof weekGoalsQuerySchema>;
export const weekGoalsResponseSchema = z.object({ goals: z.array(clientGoalSchema) });
export type WeekGoalsResponse = z.infer<typeof weekGoalsResponseSchema>;

// ─── Progress against a goal ───

/** Sessions within this many minutes of the target count as on target (Clockify times drift a little). */
export const GOAL_TOLERANCE_MINUTES = 5;

export type GoalStatus = 'met' | 'short' | 'over';

export interface GoalProgress {
  status: GoalStatus;
  /** Booked so far in the goal's unit (hours or sessions). */
  booked: number;
  target: number;
  sessions: number;
  minutes: number;
  /** A session length was agreed and at least one session differs from it. */
  lengthDiffers: boolean;
}

/** Progress of one goal from the week's sessions of that client and service (minutes each). */
export function goalProgress(goal: Pick<ClientGoal, 'unit' | 'amount' | 'sessionMinutes'>, sessionMinutes: readonly number[]): GoalProgress {
  const minutes = sessionMinutes.reduce((a, b) => a + b, 0);
  const sessions = sessionMinutes.length;
  let status: GoalStatus;
  if (goal.unit === 'hours') {
    const diff = minutes - goal.amount * 60;
    status = Math.abs(diff) <= GOAL_TOLERANCE_MINUTES ? 'met' : diff < 0 ? 'short' : 'over';
  } else {
    status = sessions === goal.amount ? 'met' : sessions < goal.amount ? 'short' : 'over';
  }
  const lengthDiffers = goal.sessionMinutes !== null && sessionMinutes.some((m) => Math.abs(m - goal.sessionMinutes!) > GOAL_TOLERANCE_MINUTES);
  return { status, booked: goal.unit === 'hours' ? minutes / 60 : sessions, target: goal.amount, sessions, minutes, lengthDiffers };
}

/** "45 min", "2 h", "1.5 h". */
export function minutesText(m: number): string {
  return m < 60 ? `${m} min` : `${+(m / 60).toFixed(2)} h`;
}

/** "6 h a week · 2 h sessions" or "2 sessions a week · 45 min". */
export function goalText(goal: Pick<ClientGoal, 'unit' | 'amount' | 'sessionMinutes'>): string {
  const amount = goal.unit === 'hours' ? `${+goal.amount.toFixed(2)} h a week` : `${goal.amount} ${goal.amount === 1 ? 'session' : 'sessions'} a week`;
  if (goal.sessionMinutes === null) return amount;
  if (goal.unit === 'hours') {
    const per = (goal.amount * 60) / goal.sessionMinutes;
    const count = Number.isInteger(per) ? ` (${per} a week)` : '';
    return `${amount} · ${minutesText(goal.sessionMinutes)} sessions${count}`;
  }
  return `${amount} · ${minutesText(goal.sessionMinutes)} each`;
}

/** Same service name: whitespace collapsed, case ignored (sessions carry the Clockify task name). */
export const serviceKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The goal in effect for each client and service in a week (from..to inclusive, YYYY-MM-DD): if a goal
 * changes mid-week, the one that started last wins. Keyed `${clientId}:${serviceKey(serviceName)}`.
 */
export function goalsInWeek(goals: readonly ClientGoal[], from: string, to: string): Map<string, ClientGoal> {
  const out = new Map<string, ClientGoal>();
  for (const g of goals) {
    if (g.startsOn > to || (g.endsOn !== null && g.endsOn < from)) continue;
    const key = `${g.clientId}:${serviceKey(g.serviceName)}`;
    const had = out.get(key);
    if (!had || g.startsOn > had.startsOn) out.set(key, g);
  }
  return out;
}
