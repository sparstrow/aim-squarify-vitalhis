import { z } from 'zod';
import { DYAD_SETTINGS } from './dyad.ts';
import { slotCandidateSchema } from './slot-finder.ts';
import { WORK_SETTINGS } from './staff.ts';
import { timeOffSessionSchema } from './time-off-sessions.ts';

/**
 * Sick-day cover: every session a therapist has on one day, each with who else could take it.
 * Candidates are checked with the Slot Finder's rules; when nobody is free, dyads are suggested.
 * Read-only: nothing is booked or moved.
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

/** The session a suggested dyad is built around. */
const dyadWith = { withClientName: z.string(), withStart: z.string(), withEnd: z.string() };

export const coverDyadSchema = z.discriminatedUnion('kind', [
  /** `staffName` takes this session alongside the one they already have. */
  z.object({ kind: z.literal('join'), staffId: z.uuid(), staffName: z.string(), ...dyadWith }),
  /** `helperName` takes `movedClientName` alongside their own, so `staffName` is free for this session. */
  z.object({
    kind: z.literal('free'),
    staffId: z.uuid(),
    staffName: z.string(),
    helperId: z.uuid(),
    helperName: z.string(),
    movedClientName: z.string(),
    /** The moved client's family wants to hear first. */
    movedNotice: z.boolean(),
    movedStart: z.string(),
    movedEnd: z.string(),
    ...dyadWith,
  }),
]);
export type CoverDyad = z.infer<typeof coverDyadSchema>;

/** The same therapy somewhere else for this one date (at the clinic instead of in their home, or the other way round), and who is free for it. */
export const coverOtherWaySchema = z.object({
  serviceId: z.uuid(),
  serviceName: z.string(),
  setting: z.enum(WORK_SETTINGS),
  /** Where they'd have it. Null: not known, or nowhere fixed. */
  location: z.string().nullable(),
  /** One of the services they take already. */
  taken: z.boolean(),
  /** Hourly prices, in cents: of this one and of the session's own service. Only with `billing.read`. */
  price: z.object({ now: z.number().int().nullable(), then: z.number().int().nullable() }).nullable(),
  /** Those free at the same time, best first. */
  candidates: z.array(slotCandidateSchema),
});
export type CoverOtherWay = z.infer<typeof coverOtherWaySchema>;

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
  /** Its room is full then for somebody else: they need another one. */
  roomFull: z.boolean(),
  /** The clinic is closed then (the holiday's name), so there is nothing to cover. */
  closed: z.string().nullable(),
  /** The therapist's recorded time off that day is for other hours. */
  outsideTimeOff: z.boolean(),
  /** Marked as their time off and waiting for a decision (it can be decided from here). */
  undecided: z.boolean(),
  /** Everyone who fits, or has one kind of problem, best first. */
  candidates: z.array(slotCandidateSchema),
  /**
   * Everyone else, with what's in their way, best first. `almost` here means the only thing is that the client
   * keeps their therapist: they could still cover if the family agrees.
   */
  others: z.array(slotCandidateSchema),
  /** Other ways to have it that somebody is free for: ask the family first. */
  otherWays: z.array(coverOtherWaySchema),
  /** The client wants to hear before a change. */
  notice: z.boolean(),
  /** The client keeps their therapist: the only others suggested (maybe none). Null = no such limit. */
  keptOnly: z.array(z.string()).nullable(),
  /** Siblings who also have a session that day. */
  siblingsThen: z.array(z.string()),
  /** Can this client be in a dyad? Null = not set. */
  clientDyad: z.enum(DYAD_SETTINGS).nullable(),
  /** Only when nobody is free: ways a dyad would cover it. */
  dyads: z.array(coverDyadSchema),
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
  /** Their sessions that day somebody else already has, by start. */
  covered: z.array(z.object({ id: z.uuid(), start: z.string(), end: z.string(), clientName: z.string(), serviceName: z.string().nullable(), staffName: z.string() })),
  /** Their sessions that day marked as time off with a decision made, by start. */
  decided: z.array(z.object({ id: z.uuid(), start: z.string(), end: z.string(), clientName: z.string(), serviceName: z.string().nullable(), timeOff: timeOffSessionSchema })),
  /** Sessions already cancelled that day (not listed). */
  cancelled: z.number().int(),
  /** Standing sessions of theirs that day that are neither booked nor in a draft. */
  standingNotBooked: z.number().int(),
});
export type CoverResult = z.infer<typeof coverResultSchema>;
