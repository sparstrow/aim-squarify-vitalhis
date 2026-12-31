import { z } from 'zod';
import { WORK_SETTINGS } from './staff.ts';
import { GOAL_UNITS } from './schedule.ts';
import { repeatWeeksSchema } from './repeat.ts';
import { pickSessionSchema, slotProblemSchema, WEEKLY_FITS } from './slot-finder.ts';

/**
 * Schedule Proposals (scheduling plan step 11): a weekly schedule for a new client. 11b: recommend
 * and adjust it. Proposing, replies and versions come in 11c; accepting in 11d.
 */

export const PROPOSAL_STATUSES = ['drafting', 'proposed', 'changes_requested', 'accepted', 'declined', 'withdrawn'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = {
  drafting: 'Drafting',
  proposed: 'Proposed',
  changes_requested: 'Changes requested',
  accepted: 'Accepted',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const quarterTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, 'Use a time on the quarter hour.');

export const proposalSessionSchema = z.object({
  id: z.string().uuid(),
  weekday: z.number().int().min(1).max(7),
  /** Every 2 weeks: from its first day on or after the start. */
  everyWeeks: repeatWeeksSchema,
  start: z.string(),
  end: z.string(),
  serviceId: z.string().uuid(),
  serviceName: z.string(),
  staffId: z.string().uuid().nullable(),
  staffName: z.string().nullable(),
  setting: z.enum(WORK_SETTINGS).nullable(),
  /** Where the client has the service (the one place it's set), as sessions carry it. Null: no fixed location, or none yet. */
  location: z.string().nullable(),
  /** The service has no location yet: it's picked on Goals and Services. */
  needsLocation: z.boolean(),
  /** What's in the way for this therapist at this slot (the Slot Finder's reasons). */
  problems: z.array(slotProblemSchema),
  /** Could the therapist take it every week (as in the therapist picker)? Null: no therapist, or something lasting is in the way. */
  weekly: z.enum(WEEKLY_FITS).nullable(),
  /** The sessions the therapist has then, in the weeks checked and booked after them. */
  inTheWay: z.array(pickSessionSchema),
  /** weekly `sort`: the single days to sort out. */
  sortDays: z.array(isoDate),
  /** About the client at this slot. */
  outsideAvailability: z.boolean(),
  clientAway: z.boolean(),
  /** Another session in this proposal overlaps: the same therapist, or the client. */
  clash: z.object({ staff: z.boolean(), client: z.boolean() }),
  /** The therapist's other session at this time makes a dyad with this client. */
  dyad: z.boolean(),
  /** Other therapists who fit this slot with nothing in the way. */
  otherFits: z.number().int(),
  /** Ticked from the family's reply: they can't do this one. */
  cantDo: z.boolean(),
});
export type ProposalSession = z.infer<typeof proposalSessionSchema>;

export const proposalGoalSchema = z.object({
  goalId: z.string().uuid(),
  /** The discipline, or the service that has none. */
  name: z.string(),
  /** The services the client takes that count towards it. */
  services: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  unit: z.enum(GOAL_UNITS),
  amount: z.number(),
  /** The amount is for this many weeks. */
  everyWeeks: repeatWeeksSchema,
  sessionMinutes: z.number().int().nullable(),
  /** Hours or sessions in this schedule, in the goal's unit, for its number of weeks. */
  planned: z.number(),
  met: z.boolean(),
  /** Why Recommend schedule couldn't place it all, when it couldn't. */
  note: z.string().nullable(),
});
export type ProposalGoal = z.infer<typeof proposalGoalSchema>;

export const scheduleProposalSchema = z.object({
  id: z.string().uuid(),
  clientId: z.string().uuid(),
  status: z.enum(PROPOSAL_STATUSES),
  version: z.object({
    id: z.string().uuid(),
    number: z.number().int(),
    status: z.enum(PROPOSAL_STATUSES),
    /** The first Monday the checks run over (for the setting `proposalCheckWeeks`). */
    weekOf: isoDate,
    /** The family's reply to this version, once recorded (team only). */
    replyNote: z.string().nullable(),
  }),
  sessions: z.array(proposalSessionSchema),
  goals: z.array(proposalGoalSchema),
  /** The client's availability is set (Recommend needs it). */
  hasAvailability: z.boolean(),
  /** While proposed: the last day its slots are held for the therapists. */
  holdUntil: isoDate.nullable(),
  /** No version was ever marked as proposed: it can be deleted instead of withdrawn. */
  canDelete: z.boolean(),
  /** Earlier versions, newest first, read-only, each with the family's reply. */
  history: z.array(
    z.object({
      number: z.number().int(),
      status: z.enum(PROPOSAL_STATUSES),
      proposedAt: z.string().nullable(),
      replyAt: z.string().nullable(),
      /** What the family asked for (team only). */
      replyNote: z.string().nullable(),
      sessions: z.array(
        z.object({ weekday: z.number().int(), everyWeeks: repeatWeeksSchema, start: z.string(), end: z.string(), serviceName: z.string(), staffName: z.string().nullable(), cantDo: z.boolean() }),
      ),
    }),
  ),
});
export type ScheduleProposal = z.infer<typeof scheduleProposalSchema>;

export const clientProposalResponseSchema = z.object({
  proposal: scheduleProposalSchema.nullable(),
  /** With no open proposal (reading only): how the last one ended. */
  last: z
    .object({ id: z.string().uuid(), canDelete: z.boolean(), status: z.enum(PROPOSAL_STATUSES), version: z.number().int(), startDate: isoDate.nullable(), at: z.string() })
    .nullable()
    .optional(),
});
export type ClientProposalResponse = z.infer<typeof clientProposalResponseSchema>;

/** Accepting a proposed schedule: the first day its standing sessions apply. */
export const proposalAcceptSchema = z.object({ startDate: isoDate });
export type ProposalAccept = z.infer<typeof proposalAcceptSchema>;
/** After accepting: the standing sessions made. */
export const proposalAcceptedSchema = z.object({ standingSessions: z.number().int(), startDate: isoDate });
export type ProposalAccepted = z.infer<typeof proposalAcceptedSchema>;

export const PROPOSAL_REPLY_NOTE_MAX = 1000;
/** Recording the family's reply. Accepting is its own step (start date, standing sessions). */
export const proposalReplySchema = z.object({
  reply: z.enum(['changes_requested', 'declined']),
  note: z
    .string()
    .trim()
    .max(PROPOSAL_REPLY_NOTE_MAX)
    .nullable()
    .default(null)
    .transform((v) => v || null),
  /** Sessions they can't do. */
  cantDo: z.array(z.string().uuid()).max(100).default([]),
});
export type ProposalReply = z.input<typeof proposalReplySchema>;

/** Status on the proposals page: a client still waiting for a schedule has none yet. */
export const PROPOSAL_LIST_STATUSES = ['needs_schedule', ...PROPOSAL_STATUSES] as const;
export type ProposalListStatus = (typeof PROPOSAL_LIST_STATUSES)[number];
export const PROPOSAL_LIST_STATUS_LABELS: Record<ProposalListStatus, string> = { needs_schedule: 'Needs a schedule', ...PROPOSAL_STATUS_LABELS };

export const proposalListItemSchema = z.object({
  clientId: z.string().uuid(),
  clientName: z.string(),
  status: z.enum(PROPOSAL_LIST_STATUSES),
  proposalId: z.string().uuid().nullable(),
  version: z.number().int().nullable(),
  sessions: z.number().int(),
  holdUntil: isoDate.nullable(),
  /** When the proposal last changed (or null). */
  updatedAt: z.string().nullable(),
});
export type ProposalListItem = z.infer<typeof proposalListItemSchema>;
export const proposalListSchema = z.object({ items: z.array(proposalListItemSchema) });
export type ProposalList = z.infer<typeof proposalListSchema>;

export const proposalCreateSchema = z.object({
  /** The Monday to plan against; default: next Monday. */
  weekOf: isoDate.nullable().default(null),
});

/** POST /api/proposals/:id/sessions/:sessionId/check: the session as it would be at another day and time. Saves nothing. */
export const proposalSpotSchema = z
  .object({
    weekday: z.number().int().min(1).max(7),
    start: quarterTime,
    end: z.string().regex(/^(([01]\d|2[0-3]):(00|15|30|45)|24:00)$/, 'Use a time on the quarter hour.'),
  })
  .refine((v) => v.start < v.end, { message: 'The end must be after the start.', path: ['end'] });
export type ProposalSpot = z.infer<typeof proposalSpotSchema>;
/** POST /api/proposals/:id/propose. */
export const proposalProposeSchema = z.object({
  /** They've seen which of its therapists' times are on hold for another client. */
  anyway: z.boolean().default(false),
});
/** One of its sessions at a time its therapist is held for another client's proposed schedule. */
export interface ProposalHeld {
  sessionId: string;
  clientId: string;
  clientName: string;
  start: string;
  end: string;
  /** The last day of that hold. */
  holdUntil: string;
}
/** POST /api/proposals/:id/propose-check. */
export interface ProposalProposeCheck {
  held: ProposalHeld[];
}

export interface ProposalSpotCheck {
  session: ProposalSession;
}

export const proposalSessionInputSchema = z
  .object({
    weekday: z.number().int().min(1).max(7),
    everyWeeks: repeatWeeksSchema.default(1),
    start: quarterTime,
    end: z.string().regex(/^(([01]\d|2[0-3]):(00|15|30|45)|24:00)$/, 'Use a time on the quarter hour.'),
    serviceId: z.string().uuid(),
    staffId: z.string().uuid().nullable().default(null),
  })
  .refine((v) => v.start < v.end, { message: 'The end must be after the start.', path: ['end'] });
export type ProposalSessionInput = z.input<typeof proposalSessionInputSchema>;

/** The Monday on or after a date (ISO). */
export function nextMonday(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const wd = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (wd === 1 ? 0 : 8 - wd));
  return d.toISOString().slice(0, 10);
}

/** "6 of 6 h", "1 of 2 sessions". */
export function proposalGoalText(g: Pick<ProposalGoal, 'unit' | 'amount' | 'planned' | 'everyWeeks'>): string {
  const often = g.everyWeeks === 2 ? ' every 2 weeks' : '';
  const n = (x: number) => +x.toFixed(2);
  return g.unit === 'hours' ? `${n(g.planned)} of ${n(g.amount)} h${often}` : `${n(g.planned)} of ${g.amount} ${g.amount === 1 ? 'session' : 'sessions'}${often}`;
}
