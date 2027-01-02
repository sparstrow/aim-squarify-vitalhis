import { z } from 'zod';
import { TIME_OFF_KINDS, type TimeOffKind } from './staff-profile.ts';

/**
 * A session during its therapist's time off stays on the calendar with the Session Status
 * "Therapist time off" (name rule `therapistOffStatus`), and shows what was decided for it. So does one its
 * therapist cancelled (`therapistCancelStatuses`), unless it stood in for another session: then that one asks.
 *
 * - `undecided`: marked, nothing decided yet (or the cover fell through on the clinic's side);
 * - `covered`: another therapist has it, at the same or another time (`by`);
 * - `moved`: it's with their own therapist at another time (`by`);
 * - `declined`: the family doesn't want cover;
 * - `clinic_cancelled`: the clinic cancelled it (nobody free, a closed room…);
 * - `cancelled`: it was covered or moved, and the family cancelled that session.
 */
/**
 * Sick leave is the therapist cancelling: its sessions get their cancellation status (the first of
 * `therapistCancelStatuses` in Clockify) instead of the time off one. Every other type of leave is time off.
 */
export const cancelsSessions = (kind: TimeOffKind | undefined) => kind === 'sick';

export const TIME_OFF_STATES = ['undecided', 'covered', 'moved', 'declined', 'clinic_cancelled', 'cancelled'] as const;
export type TimeOffState = (typeof TIME_OFF_STATES)[number];

export const timeOffSessionSchema = z.object({
  state: z.enum(TIME_OFF_STATES),
  /** Who is away (our staff id), when known: to look for cover. */
  staffId: z.string().uuid().nullable(),
  /** The session in its place (covered, moved, cancelled). */
  by: z.object({ id: z.string().uuid(), staffName: z.string(), startAt: z.string(), endAt: z.string(), sameTime: z.boolean() }).optional(),
  /** Undecided again: the session in its place was cancelled by its therapist, or deleted. */
  fellThrough: z.boolean().optional(),
  /** Its therapist cancelled this one (name rule `therapistCancelStatuses`), rather than being marked as on time off. */
  therapistCancelled: z.literal(true).optional(),
});
export type TimeOffSession = z.infer<typeof timeOffSessionSchema>;

/**
 * On the session booked in its place: whose and when the original was. `now`: this one fell through (its
 * therapist cancelled), and how the original stands since.
 */
export const insteadOfSchema = z.object({ id: z.string().uuid(), kind: z.enum(['cover', 'move']), staffName: z.string(), startAt: z.string(), sameTime: z.boolean(), now: timeOffSessionSchema.optional() });
export type InsteadOf = z.infer<typeof insteadOfSchema>;

/** What a session shows about its therapist's time off; left out when there's nothing to say. */
export const timeOffFields = { timeOff: timeOffSessionSchema.optional(), insteadOf: insteadOfSchema.optional() };
export type TimeOffInfo = z.infer<z.ZodObject<typeof timeOffFields>>;

const when = {
  start: z.iso.datetime({ offset: true }),
  location: z.string().trim().min(1).max(200).nullable(),
  room: z.string().trim().min(1).max(200).nullable(),
};
/** POST /api/appointments/:id/time-off: what was decided. The new session is as long as this one. */
export const timeOffDecisionInputSchema = z.discriminatedUnion('action', [
  /** `serviceId`: the family has it somewhere else that day (at the clinic instead of at home, or the other way round). */
  z.object({ action: z.literal('cover'), staffId: z.string().uuid(), serviceId: z.string().uuid().optional(), ...when }).strict(),
  z.object({ action: z.literal('move'), ...when }).strict(),
  z.object({ action: z.literal('declined') }).strict(),
  z.object({ action: z.literal('clinic_cancelled') }).strict(),
  /** Take the decision back. */
  z.object({ action: z.literal('undecided') }).strict(),
]);
export type TimeOffDecisionInput = z.input<typeof timeOffDecisionInputSchema>;

export const TIME_OFF_SESSIONS_MAX = 500;

/**
 * POST /api/time-off-sessions/preview: what time off does to a therapist's sessions, before saving it.
 * `to`: the time off as it will be once approved, or null when it's removed, declined or waiting again.
 * `timeOffId`: the entry being changed, if it exists already.
 */
export const timeOffSessionsQuerySchema = z
  .object({
    staffId: z.string().uuid(),
    timeOffId: z.string().uuid().optional(),
    to: z
      .object({ kind: z.enum(TIME_OFF_KINDS), startsOn: z.iso.date(), endsOn: z.iso.date(), hours: z.array(z.object({ start: z.string().regex(/^\d\d:\d\d$/), end: z.string().regex(/^\d\d:\d\d$/) })).max(24) })
      .refine((t) => t.endsOn >= t.startsOn, { message: 'The last day is before the first day', path: ['endsOn'] })
      .nullable(),
  })
  .strict();
export type TimeOffSessionsQuery = z.input<typeof timeOffSessionsQuerySchema>;

export const timeOffPlanSessionSchema = z.object({
  id: z.string().uuid(),
  startAt: z.string(),
  endAt: z.string(),
  clientName: z.string().nullable(),
  serviceName: z.string().nullable(),
  timeOff: timeOffSessionSchema.optional(),
});
export type TimeOffPlanSession = z.infer<typeof timeOffPlanSessionSchema>;

export const timeOffSessionsPlanSchema = z.object({
  /** The status they get. Null: nothing to mark, or it isn't set up in Clockify, so nothing can be marked. */
  status: z.string().nullable(),
  /** Booked during the time off and not marked yet (listed even when there is no status to mark them with). */
  mark: z.array(timeOffPlanSessionSchema),
  /** Marked, but no approved time off would cover them any more. */
  restore: z.array(timeOffPlanSessionSchema),
  /** Sessions in unpublished drafts then: marked when the week is published (or only warned about, with the setting off). */
  drafts: z.number().int(),
});
export type TimeOffSessionsPlan = z.infer<typeof timeOffSessionsPlanSchema>;

/** POST /api/time-off-sessions/apply: after the time off is saved. Each session is checked again. */
export const timeOffSessionsApplySchema = z
  .object({ staffId: z.string().uuid(), mark: z.array(z.string().uuid()).max(TIME_OFF_SESSIONS_MAX), restore: z.array(z.string().uuid()).max(TIME_OFF_SESSIONS_MAX) })
  .strict()
  .refine((b) => b.mark.length + b.restore.length > 0, { message: 'Pick at least one session' });
export type TimeOffSessionsApply = z.input<typeof timeOffSessionsApplySchema>;
export interface TimeOffSessionsResult {
  marked: number;
  restored: number;
  failed: number;
  errors: { code: string; message: string; count: number }[];
}
