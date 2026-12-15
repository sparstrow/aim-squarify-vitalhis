import { z } from 'zod';
import { slotCandidateSchema } from './slot-finder.ts';

/**
 * Sick-day cover: every session a therapist has on one day, each with who else could take it.
 * Candidates are checked with the Slot Finder's rules. Read-only: nothing is booked or moved.
 */

export const coverQuerySchema = z.object({ staffId: z.uuid(), date: z.iso.date() }).strict();
export type CoverQuery = z.infer<typeof coverQuerySchema>;

export const coverStaffSchema = z.object({ staff: z.array(z.object({ id: z.uuid(), name: z.string() })) });
export type CoverStaff = z.infer<typeof coverStaffSchema>;

export const coverTimeOffSchema = z.object({
  status: z.enum(['approved', 'pending']),
  /** Empty = the whole day. */
  hours: z.array(z.object({ start: z.string(), end: z.string() })),
});
export type CoverTimeOff = z.infer<typeof coverTimeOffSchema>;

export const coverSessionSchema = z.object({
  id: z.uuid(),
  /** booked: in Clockify. draft: in an unpublished week's draft. */
  source: z.enum(['booked', 'draft']),
  start: z.string(),
  end: z.string(),
  clientId: z.uuid(),
  clientName: z.string(),
  /** Clockify project id, to open the booking form for this client. */
  projectId: z.string(),
  serviceName: z.string().nullable(),
  /** Null when the session's service isn't one of ours, so nobody can be checked. */
  serviceId: z.uuid().nullable(),
  location: z.string().nullable(),
  /** The client has time off then, so there may be nothing to cover. */
  clientAway: z.boolean(),
  /** The therapist's recorded time off that day is for other hours. */
  outsideTimeOff: z.boolean(),
  /** Everyone who fits, or has one kind of problem, best first. */
  candidates: z.array(slotCandidateSchema),
  /** Others, ruled out. */
  cantCount: z.number().int(),
});
export type CoverSession = z.infer<typeof coverSessionSchema>;

export const coverResultSchema = z.object({
  date: z.string(),
  staffId: z.uuid(),
  staffName: z.string(),
  /** The therapist's own time off recorded for the day. */
  timeOff: z.array(coverTimeOffSchema),
  /** Everyone else with time off that day. */
  alsoOff: z.array(coverTimeOffSchema.extend({ staffId: z.uuid(), name: z.string() })),
  sessions: z.array(coverSessionSchema),
  /** Sessions already cancelled that day (not listed). */
  cancelled: z.number().int(),
  /** Standing sessions of theirs that day that are neither booked nor in a draft. */
  standingNotBooked: z.number().int(),
});
export type CoverResult = z.infer<typeof coverResultSchema>;
