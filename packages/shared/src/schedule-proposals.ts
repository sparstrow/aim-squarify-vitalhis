import { z } from 'zod';
import { WORK_SETTINGS } from './staff.ts';
import { GOAL_UNITS } from './schedule.ts';
import { slotProblemSchema } from './slot-finder.ts';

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

/** A weekly schedule is checked over this many weeks from its planning week (time off, last days, bookings). */
export const PROPOSAL_CHECK_WEEKS = 4;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const quarterTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, 'Use a time on the quarter hour.');

export const proposalSessionSchema = z.object({
  id: z.string().uuid(),
  weekday: z.number().int().min(1).max(7),
  start: z.string(),
  end: z.string(),
  serviceId: z.string().uuid(),
  serviceName: z.string(),
  staffId: z.string().uuid().nullable(),
  staffName: z.string().nullable(),
  setting: z.enum(WORK_SETTINGS).nullable(),
  location: z.string().nullable(),
  /** What's in the way for this therapist at this slot (the Slot Finder's reasons). */
  problems: z.array(slotProblemSchema),
  /** About the client at this slot. */
  outsideAvailability: z.boolean(),
  clientAway: z.boolean(),
  /** Another session in this proposal overlaps: the same therapist, or the client. */
  clash: z.object({ staff: z.boolean(), client: z.boolean() }),
  /** Other therapists who fit this slot with nothing in the way. */
  otherFits: z.number().int(),
});
export type ProposalSession = z.infer<typeof proposalSessionSchema>;

export const proposalGoalSchema = z.object({
  serviceId: z.string().uuid(),
  serviceName: z.string(),
  unit: z.enum(GOAL_UNITS),
  amount: z.number(),
  sessionMinutes: z.number().int().nullable(),
  /** Hours or sessions in this schedule, in the goal's unit. */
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
    /** The first Monday the checks run over (for PROPOSAL_CHECK_WEEKS weeks). */
    weekOf: isoDate,
  }),
  sessions: z.array(proposalSessionSchema),
  goals: z.array(proposalGoalSchema),
  /** The client's availability is set (Recommend needs it). */
  hasAvailability: z.boolean(),
});
export type ScheduleProposal = z.infer<typeof scheduleProposalSchema>;

export const clientProposalResponseSchema = z.object({ proposal: scheduleProposalSchema.nullable() });
export type ClientProposalResponse = z.infer<typeof clientProposalResponseSchema>;

export const proposalCreateSchema = z.object({
  /** The Monday to plan against; default: next Monday. */
  weekOf: isoDate.nullable().default(null),
});

export const proposalSessionInputSchema = z
  .object({
    weekday: z.number().int().min(1).max(7),
    start: quarterTime,
    end: z.string().regex(/^(([01]\d|2[0-3]):(00|15|30|45)|24:00)$/, 'Use a time on the quarter hour.'),
    serviceId: z.string().uuid(),
    staffId: z.string().uuid().nullable().default(null),
    location: z
      .string()
      .trim()
      .max(120)
      .nullable()
      .default(null)
      .transform((v) => v || null),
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
export function proposalGoalText(g: Pick<ProposalGoal, 'unit' | 'amount' | 'planned'>): string {
  const n = (x: number) => +x.toFixed(2);
  return g.unit === 'hours' ? `${n(g.planned)} of ${n(g.amount)} h` : `${g.planned} of ${g.amount} ${g.amount === 1 ? 'session' : 'sessions'}`;
}
