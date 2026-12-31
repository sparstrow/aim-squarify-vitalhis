import { z } from 'zod';
import type { ClientGoal } from './schedule.ts';

/**
 * Supervision is counted by the month: how many hours a client should get follows from the weekly hours
 * agreed for the discipline (a clinic setting), and what they got is the supervision hours recorded in
 * Clockify. It isn't booked, isn't part of the weekly goal and gives no warning. Which services are
 * supervision is a name rule (`supervisionServices`).
 */

/** Does the band include its own number? "under 3 h" doesn't, "up to 6 h" does. */
export const SUPERVISION_LIMITS = ['under', 'up_to'] as const;
export type SupervisionLimit = (typeof SUPERVISION_LIMITS)[number];
export const SUPERVISION_LIMIT_LABELS: Record<SupervisionLimit, string> = { under: 'Under', up_to: 'Up to' };
export const SUPERVISION_BANDS_MAX = 12;

const quarters = (max: number) => z.number().min(0).max(max).multipleOf(0.25, 'Use quarter hours');

export const supervisionHoursSchema = z
  .object({
    /** From the fewest weekly hours up: the first one that fits counts. */
    bands: z.array(z.object({ limit: z.enum(SUPERVISION_LIMITS), weekHours: quarters(80).positive(), monthHours: quarters(200) }).strict()).max(SUPERVISION_BANDS_MAX),
    /** Hours a month for more weekly hours than every band. */
    above: quarters(200),
  })
  .strict()
  .refine((r) => r.bands.every((b, i) => i === 0 || b.weekHours > r.bands[i - 1]!.weekHours), { message: 'Each row needs more weekly hours than the one above it', path: ['bands'] });
export type SupervisionHours = z.infer<typeof supervisionHoursSchema>;

/** Migration 0108 matches. */
export const DEFAULT_SUPERVISION_HOURS: SupervisionHours = {
  bands: [
    { limit: 'under', weekHours: 3, monthHours: 2 },
    { limit: 'up_to', weekHours: 6, monthHours: 3 },
    { limit: 'up_to', weekHours: 9, monthHours: 4 },
    { limit: 'under', weekHours: 15, monthHours: 6 },
  ],
  above: 8,
};

/** Hours of supervision a month for this many agreed hours a week. */
export const supervisionNeeded = (rule: SupervisionHours, weekHours: number): number =>
  rule.bands.find((b) => (b.limit === 'under' ? weekHours < b.weekHours : weekHours <= b.weekHours))?.monthHours ?? rule.above;

/** A goal in hours a week; null when it's in sessions of no agreed length. */
export const goalWeekHours = (g: Pick<ClientGoal, 'unit' | 'amount' | 'sessionMinutes' | 'everyWeeks'>): number | null =>
  g.unit === 'hours' ? g.amount / g.everyWeeks : g.sessionMinutes === null ? null : (g.amount * g.sessionMinutes) / 60 / g.everyWeeks;

/** One discipline's supervision in the current month, on a client's agreed schedule. */
export const clientSupervisionSchema = z.object({
  disciplineId: z.string().uuid(),
  /** YYYY-MM, clinic time. */
  month: z.string(),
  /** Hours needed this month. Null: no goal now, or one in sessions of no agreed length. */
  needed: z.number().nullable(),
  /** Hours recorded so far this month. */
  done: z.number(),
});
export type ClientSupervision = z.infer<typeof clientSupervisionSchema>;
