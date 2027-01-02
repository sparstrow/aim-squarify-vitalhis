import { z } from 'zod';
import { cancelledStatusNames, isHolidayStatus, isTherapistOff, normName, startsWithAny, THERAPIES, type NameRules } from './name-rules.ts';
import type { StatusBilling } from './status-billing.ts';
import { timeOffSessionSchema } from './time-off-sessions.ts';

/**
 * Cancellations (/cancellations): every session that was cancelled or missed, by kind, and who still
 * has their free emergency cancellation. Read from the sessions' Session Status each time it's opened.
 */

/**
 * - `free`: the client's free emergency cancellation;
 * - `late`: cancelled by the client with too little notice;
 * - `no_show`: a late status that isn't a cancellation: nobody came;
 * - `therapist`: cancelled by the therapist, or during their time off;
 * - `notice`: cancelled by the client with enough notice;
 * - `other`: any other cancelled status the clinic has.
 */
export const CANCELLATION_KINDS = ['free', 'late', 'no_show', 'therapist', 'notice', 'other'] as const;
export type CancellationKind = (typeof CANCELLATION_KINDS)[number];

/**
 * Which kind a session is, or null when it went ahead, or the clinic was closed. Names come from the
 * cancellation rules and the name rules in Settings, never from here.
 */
export function cancellationKind(s: { status: string | null; serviceName: string | null; /** Its free emergency cancellation switch counts. */ free?: boolean }, rules: NameRules, policy: StatusBilling): CancellationKind | null {
  const { status } = s;
  if (s.free) return 'free';
  if (!status || normName(status) === normName(rules.completedStatus)) return startsWithAny(s.serviceName, rules.cancellationServices) ? 'late' : null;
  if (isHolidayStatus(status, rules)) return null;
  if (isTherapistOff(status, rules) || startsWithAny(status, rules.therapistCancelStatuses)) return 'therapist';
  if (startsWithAny(status, [policy.freeStatus])) return 'free';
  const cancelled = startsWithAny(status, cancelledStatusNames(rules));
  if (startsWithAny(status, [policy.clientLateStatus, ...policy.lateFee])) return cancelled ? 'late' : 'no_show';
  if (startsWithAny(status, [policy.clientCancelStatus, ...policy.notBilled])) return 'notice';
  return cancelled ? 'other' : null;
}

/** Months in the charts and in each client's row. */
export const CANCELLATION_MONTHS = 12;

const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
export const cancellationsQuerySchema = z.object({
  /** YYYY-MM; the current month when left out. */
  month: month.optional(),
  therapy: z.enum(THERAPIES).optional(),
});
export const cancellationHistoryQuerySchema = cancellationsQuerySchema.pick({ month: true });

const counts = z.partialRecord(z.enum(CANCELLATION_KINDS), z.number().int());
export type CancellationCounts = z.infer<typeof counts>;

export const cancelledSessionSchema = z.object({
  id: z.string().uuid(),
  startAt: z.string(),
  endAt: z.string().nullable(),
  clientId: z.string().uuid(),
  clientName: z.string(),
  serviceName: z.string().nullable(),
  staffName: z.string().nullable(),
  kind: z.enum(CANCELLATION_KINDS),
  /** Is it billed? Only for people with billing.status. */
  billed: z.boolean().optional(),
  /** What was decided when its therapist cancelled. Left out when nobody is asked any more. */
  timeOff: timeOffSessionSchema.optional(),
});
export type CancelledSession = z.infer<typeof cancelledSessionSchema>;

/** A client with sessions in the month, for the free emergency cancellation list. */
export const freeCancellationClientSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  serviceNames: z.array(z.string()),
  /** Free ones used and left in the month, as the cancellation policy counts them. */
  used: z.number().int(),
  left: z.number().int(),
  /** When each free one was used. */
  usedAt: z.array(z.string()),
  /** Late cancellations and no-shows billed in the month. Only for people with billing.status. */
  billed: z.number().int().optional(),
  /** One per month of `months`: null without sessions, else the free ones used (and billed ones, as above). */
  history: z.array(z.object({ used: z.number().int(), billed: z.number().int().optional() }).nullable()),
});
export type FreeCancellationClient = z.infer<typeof freeCancellationClientSchema>;

const person = z.object({ id: z.string(), name: z.string(), counts });

export const cancellationsSchema = z.object({
  month,
  /** The month it is now, and the last one with something to show. */
  thisMonth: month,
  lastMonth: month,
  /** The twelve months of the charts, oldest first. */
  months: z.array(z.object({ month, counts, billed: z.number().int().optional() })),
  rules: z.object({ freePerMonth: z.number().int(), noticeHours: z.number().int() }),
  /** The month's sessions, newest first. */
  sessions: z.array(cancelledSessionSchema),
  clients: z.array(freeCancellationClientSchema),
  /** Who cancelled, over the twelve months. */
  byClient: z.array(person),
  byTherapist: z.array(person),
});
export type Cancellations = z.infer<typeof cancellationsSchema>;

export const cancellationHistorySchema = z.object({
  clientName: z.string(),
  from: month,
  to: month,
  sessions: z.array(cancelledSessionSchema),
});
export type CancellationHistory = z.infer<typeof cancellationHistorySchema>;
