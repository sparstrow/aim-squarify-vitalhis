import { z } from 'zod';
import { NAME_RULE_WORD_MAX, normName, startsWithAny, wordList } from './name-rules.ts';

/**
 * Cancellation policy (Settings page): what picking a Session Status does to a session's billing.
 * Applied on the server when someone changes a status in this app, never to changes made in
 * Clockify. Names are matched like the name rules: start of the name, ignoring case and punctuation.
 */

export const FREE_COVERS = ['day', 'session'] as const;
export const FEE_RULES_MAX = 40;

const name = z.string().trim().min(1).max(120).refine((s) => normName(s) !== '', 'Use letters or numbers.');

export const statusBillingSchema = z
  .object({
    /** Off: a status changes only the status. */
    enabled: z.boolean(),
    /** Statuses starting with these: not billed, service unchanged. */
    notBilled: wordList,
    /** Statuses starting with these: free if the client has one left this month, otherwise the cancellation fee. */
    lateFee: wordList,
    /** Free late cancellations per client per calendar month. 0: none. */
    freePerMonth: z.number().int().min(0).max(31),
    /** What one free cancellation covers: every late cancellation that day, or one session. */
    freeCovers: z.enum(FREE_COVERS),
    /** The status a free one is saved as while the clinic has no switch for it in Clockify (exact name; must be a choice there). Sessions that have it count as free either way. */
    freeStatus: z.string().trim().min(1).max(NAME_RULE_WORD_MAX),
    /** A client cancels this many hours or more before the session: "enough notice". Fewer: late. Used when a service is paused or ended and its booked sessions are cancelled for the client. */
    noticeHours: z.number().int().min(1).max(168).default(24),
    /** The status saved on those sessions when there is enough notice (exact name; must be a choice in Clockify). */
    clientCancelStatus: z.string().trim().min(1).max(NAME_RULE_WORD_MAX).default('Cancellation - More than 24hr Notice (Non-Billable)'),
    /** The status saved when there isn't. The late-cancellation rules above then decide free or fee. */
    clientLateStatus: z.string().trim().min(1).max(NAME_RULE_WORD_MAX).default('Cancellation - Less than 24hr Notice (Billable)'),
    /** What a late cancellation costs, as a percentage of the normal price, in the amounts VitalHIS works out. Clockify's fee services have their own rates. */
    latePercent: z.number().int().min(0).max(100).default(50),
    /** Which fee service replaces which service (service: start of its name; the longest match wins). */
    fees: z.array(z.object({ service: name, fee: name }).strict()).max(FEE_RULES_MAX),
  })
  .strict();
export type StatusBilling = z.infer<typeof statusBillingSchema>;

/** The clinic's written policy. Off until the owner turns it on (migration 0063 matches). */
export const DEFAULT_STATUS_BILLING: StatusBilling = {
  enabled: false,
  notBilled: ['Cancellation - More than 24hr Notice', 'Free Emergency Cancellation', 'Therapist Cancellation', 'Holiday'],
  lateFee: ['Cancellation - Less than 24hr Notice', 'No Show'],
  freePerMonth: 1,
  freeCovers: 'day',
  freeStatus: 'Free Emergency Cancellation',
  noticeHours: 24,
  clientCancelStatus: 'Cancellation - More than 24hr Notice (Non-Billable)',
  clientLateStatus: 'Cancellation - Less than 24hr Notice (Billable)',
  latePercent: 50,
  fees: [
    { service: 'ABA Direct - Clinic', fee: 'Cancellation Fee - ABA Clinic' },
    { service: 'ABA Direct - In home', fee: 'Cancellation Fee - ABA In home' },
    { service: 'ABA Direct - Online', fee: 'Cancellation Fee - ABA Online' },
    { service: 'ABA Supervision', fee: 'Cancellation Fee - Supervision' },
    { service: 'Occupational Therapy', fee: 'Cancellation Fee - OT' },
    { service: 'Speech Therapy', fee: 'Cancellation Fee - SLP' },
    { service: 'Therapy Assistance', fee: 'Cancellation Fee - Therapy Assistance' },
  ],
};

/** The fee service set for a service, or null. */
export function feeServiceFor(service: string | null, fees: StatusBilling['fees']): string | null {
  const hits = fees.filter((f) => startsWithAny(service, [f.service]));
  return hits.sort((a, b) => normName(b.service).length - normName(a.service).length)[0]?.fee ?? null;
}

/** Is one more late cancellation on `day` free? `usedDays`: the day of each free one the client already has that month (one per session). */
export function freeLeft(usedDays: readonly string[], day: string, rules: StatusBilling): boolean {
  if (rules.freePerMonth === 0) return false;
  if (rules.freeCovers === 'session') return usedDays.length < rules.freePerMonth;
  const days = new Set(usedDays);
  return days.has(day) || days.size < rules.freePerMonth;
}

/** How many free ones are left after `usedDays`. */
export function freeRemaining(usedDays: readonly string[], rules: StatusBilling): number {
  const used = rules.freeCovers === 'session' ? usedDays.length : new Set(usedDays).size;
  return Math.max(0, rules.freePerMonth - used);
}

export const STATUS_OUTCOMES = [
  /** Nothing but the status changes. */
  'none',
  /** Not billed, under the policy. */
  'not_billed',
  /** Saved as the free status, not billed. */
  'free',
  /** Free status picked by hand, though the client has none left this month. Saved, with a warning. */
  'free_over_limit',
  /** Switched to the fee service and billed. */
  'fee',
  /** A fee is due but there is no matching fee service for this client. Billing left as it was. */
  'no_fee_service',
  /** Late, but the session wasn't billed anyway: stays not billed and uses no free one. */
  'was_not_billed',
  /** Back to a normal status: the service and billing from before the cancellation return. */
  'restored',
] as const;
export type StatusOutcome = (typeof STATUS_OUTCOMES)[number];

export interface BillingState {
  taskId: string | null;
  billable: boolean;
}

export interface StatusDecision extends BillingState {
  /** The status to save: the picked one, or the free one. */
  status: string;
  outcome: StatusOutcome;
  /** What to go back to if the status is changed back; null when there is nothing to undo. */
  before: BillingState | null;
}

/**
 * What picking `picked` does. `before` is the state from before an earlier decision, only when the
 * session still is as that decision left it (someone's later edit wins). `feeTaskId` is this
 * client's fee service for the original service; `isFee`: the original service already is one.
 */
export function decideStatusBilling(
  s: {
    picked: string;
    now: BillingState;
    before: BillingState | null;
    isFee: boolean;
    feeTaskId: string | null;
    /** From `freeLeft`, not counting this session. */
    free: boolean;
  },
  rules: StatusBilling,
  /** A free one is a switch beside the status, so it keeps the picked status. */
  freeSwitch = false,
): StatusDecision {
  const base = s.before ?? s.now;
  const keep = (outcome: StatusOutcome): StatusDecision => ({ ...base, status: s.picked, outcome, before: null });
  const unbilled = (status: string, outcome: StatusOutcome): StatusDecision => ({ taskId: base.taskId, billable: false, status, outcome, before: base });

  // The free status first: it is usually in notBilled too.
  if (normName(s.picked) === normName(rules.freeStatus)) return unbilled(s.picked, s.free ? 'free' : 'free_over_limit');
  if (startsWithAny(s.picked, rules.lateFee)) {
    if (!base.billable) return keep('was_not_billed');
    if (s.free) return unbilled(freeSwitch ? s.picked : rules.freeStatus, 'free');
    if (s.isFee) return keep('fee');
    if (!s.feeTaskId) return keep('no_fee_service');
    return { taskId: s.feeTaskId, billable: true, status: s.picked, outcome: 'fee', before: base };
  }
  if (startsWithAny(s.picked, rules.notBilled)) return unbilled(s.picked, 'not_billed');
  return keep(s.before ? 'restored' : 'none');
}

/** Ask what a status would do, before saving. */
export const statusPreviewSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500), status: z.string().trim().min(1).max(100), /** As on the save: false charges the fee and keeps the client's free one. */ useFree: z.boolean().optional() });
export type StatusPreview = z.input<typeof statusPreviewSchema>;

export const statusPreviewResponseSchema = z.object({
  /** False: the automation is off, nothing but the status changes. */
  enabled: z.boolean(),
  sessions: z.array(
    z.object({
      id: z.string(),
      outcome: z.enum(STATUS_OUTCOMES),
      /** The status that will be saved, as this person sees it. */
      status: z.string(),
      /** The service after saving, when it changes. */
      service: z.string().nullable(),
      /**
       * For the "use the free one" tick box: whether this late cancellation can be free, and the last day this
       * month the client used one (YYYY-MM-DD). Null when there is nothing to choose (not a late one, or not billed anyway).
       */
      free: z.object({ left: z.boolean(), usedOn: z.string().nullable(), /** It uses the free one now. */ on: z.boolean() }).nullable(),
    }),
  ),
});
export type StatusPreviewResponse = z.infer<typeof statusPreviewResponseSchema>;

/** What a save did with a client's free cancellation, for the pop-up after it. */
export const CANCELLATION_OUTCOMES = ['free', 'free_over_limit', 'fee', 'no_fee_service'] as const satisfies readonly StatusOutcome[];
export const cancellationResultSchema = z.object({
  /** The session. */
  id: z.string(),
  outcome: z.enum(CANCELLATION_OUTCOMES),
  /** The session's day (YYYY-MM-DD, clinic time): its month is the one the free ones are counted in. */
  day: z.string(),
  /** Free ones the client still has that month, after this save. */
  freeLeft: z.number().int(),
  /** Free because another one that day already is (one free one covers the day). */
  sameDay: z.boolean(),
});
export type CancellationResult = z.infer<typeof cancellationResultSchema>;
