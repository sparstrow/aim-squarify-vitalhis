import { z } from 'zod';
import { draftPersonSchema, draftWarningSchema, weekStartSchema } from './schedule.ts';

/**
 * Auto scheduling: recommended changes to a week's draft (docs/auto-scheduling-plan.md). Up to three
 * options, each a list of changes with the reason; one is applied, and can be undone in one click.
 */

/** In the order they're offered. */
export const RECOMMEND_STRATEGIES = ['fewest_changes', 'familiar', 'even_hours'] as const;
export type RecommendStrategy = (typeof RECOMMEND_STRATEGIES)[number];
export const RECOMMEND_STRATEGY_LABELS: Record<RecommendStrategy, string> = {
  fewest_changes: 'Fewest changes',
  familiar: 'Familiar therapists',
  even_hours: 'Even hours',
};
export const RECOMMEND_STRATEGY_TEXT: Record<RecommendStrategy, string> = {
  fewest_changes: 'Keeps the day and time whenever another therapist can take it.',
  familiar: 'Prefers therapists the family knows, even if the time changes.',
  even_hours: 'Gives sessions to therapists who are under their weekly hours.',
};

/** Where a session is: what a change replaces, and what with. */
export const draftPlaceSchema = z.object({
  staffId: z.string().uuid(),
  staffName: z.string(),
  date: z.string(),
  start: z.string(),
  minutes: z.number().int(),
  location: z.string().nullable(),
  room: z.string().nullable(),
});
export type DraftPlace = z.infer<typeof draftPlaceSchema>;

/** A weekly goal the draft falls short of: "4 of 6 h". */
const goalGapSchema = z.object({ unit: z.enum(['hours', 'sessions']), booked: z.number(), target: z.number() });
export type GoalGap = z.infer<typeof goalGapSchema>;

/** Good to know about the therapist, or the change. `recurring`: as agreed in the client's recurring session. */
export const RECOMMEND_NOTES = ['recurring', 'preferred', 'sees_client', 'new_to_client', 'under_hours', 'tell_family'] as const;
export type RecommendNote = (typeof RECOMMEND_NOTES)[number];

const about = {
  clientId: z.string().uuid(),
  clientName: z.string(),
  serviceName: z.string(),
  /** The warnings it had. */
  why: z.array(draftWarningSchema),
  goal: goalGapSchema.nullable(),
};
export const recommendedChangeSchema = z.object({
  kind: z.enum(['change', 'add', 'remove']),
  /** The draft session; null for one to add. */
  sessionId: z.string().uuid().nullable(),
  ...about,
  serviceId: z.string().uuid(),
  /** A recurring session added because the week didn't have it. */
  standingSessionId: z.string().uuid().nullable(),
  before: draftPlaceSchema.nullable(),
  after: draftPlaceSchema.nullable(),
  notes: z.array(z.enum(RECOMMEND_NOTES)),
});
export type RecommendedChange = z.infer<typeof recommendedChangeSchema>;

/** Why something was left as it is. */
export const UNSOLVED_REASONS = [
  /** No therapist who fits is free at that time, and when the client can come isn't known, so no other time was tried. */
  'no_client_times',
  /** Nobody who fits is free at any time the client can come. */
  'nobody_free',
  /** Only certain therapists may see this client for it, and none is free. */
  'only_them',
  /** The time off isn't approved yet. */
  'time_off_pending',
  /** Only siblings or therapy days don't fit: a time that works isn't changed for that. */
  'grouping',
  /** The client has two therapists at once, and neither is an assistant or supervision. */
  'two_at_once',
  /** It isn't where the client usually has the service: a person decides whether to move it or change the service's location. */
  'other_location',
  /** It's as agreed in its recurring session: what is in its way has to move. */
  'recurring_first',
  /** The client is away, but said so too late to cancel it for them without asking. */
  'late_notice',
  /** Supervision (or a therapist assistant), and the client has no session that week to join. */
  'nothing_to_join',
  /** Booked under a group program account. */
  'group_account',
  /** It has already started. */
  'past',
] as const;
export type UnsolvedReason = (typeof UNSOLVED_REASONS)[number];
export const unsolvedSchema = z.object({
  sessionId: z.string().uuid().nullable(),
  ...about,
  place: draftPlaceSchema.nullable(),
  reason: z.enum(UNSOLVED_REASONS),
  /** Their therapist is away: what the family could be asked instead, at the same time, and who is free for it. */
  offers: z.array(z.object({ serviceName: z.string(), location: z.string().nullable(), staff: z.array(z.string()) })).optional(),
});
export type Unsolved = z.infer<typeof unsolvedSchema>;

export const recommendOptionSchema = z.object({
  strategy: z.enum(RECOMMEND_STRATEGIES),
  /** What it would do, as a hash: applying it checks that nothing changed since. */
  signature: z.string(),
  /** Of `problems`. */
  solved: z.number().int(),
  /** Clients whose session changes, is added or removed. */
  families: z.number().int(),
  changes: z.array(recommendedChangeSchema),
  unsolved: z.array(unsolvedSchema),
});
export type RecommendOption = z.infer<typeof recommendOptionSchema>;

export const recommendationSchema = z.object({
  weekStart: z.string(),
  /** Sessions with a problem, and goals the draft falls short of. */
  problems: z.number().int(),
  /** Only the ones that really differ. Empty: nothing to change. */
  options: z.array(recommendOptionSchema),
  /** What no option can solve, when there are none. */
  unsolved: z.array(unsolvedSchema),
});
export type Recommendation = z.infer<typeof recommendationSchema>;

export const recommendRequestSchema = z.object({ person: draftPersonSchema.optional() }).strict();
export const recommendApplySchema = z
  .object({ person: draftPersonSchema.optional(), strategy: z.enum(RECOMMEND_STRATEGIES), signature: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict();
export const recommendUndoParamsSchema = z.object({ weekStart: weekStartSchema, id: z.string().uuid() });
