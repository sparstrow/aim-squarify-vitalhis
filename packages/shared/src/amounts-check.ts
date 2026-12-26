import { z } from 'zod';

/**
 * Amounts check (/amounts-check): what VitalHIS works out for each session next to what Clockify
 * says, week by week. Several matching weeks are what the clinic needs before leaving Clockify.
 */

/** Why the two differ, or why VitalHIS can't tell. */
export const AMOUNT_PROBLEMS = [
  /** The client has no price group. */
  'no_group',
  /** Their price group (or their custom rates) has no price for the service that day. */
  'no_rate',
  /** No service on the session. */
  'no_service',
  /** A cancellation fee whose normal service can't be told, because the possible ones cost different amounts. */
  'fee_unclear',
  /** A late cancellation still on its normal service: Clockify charges it in full. */
  'late_full',
  /** Clockify has no amount for a billable session. */
  'clockify_none',
  /** The hourly prices differ. */
  'rate',
] as const;
export type AmountProblem = (typeof AMOUNT_PROBLEMS)[number];
export const AMOUNT_PROBLEM_LABELS: Record<AmountProblem, string> = {
  no_group: 'No price group',
  no_rate: 'No price for this service',
  no_service: 'No service',
  fee_unclear: 'Fee for which service?',
  late_full: 'Late, charged in full',
  clockify_none: 'No amount in Clockify',
  rate: 'Different price',
};

/** Weeks listed, this one included. */
export const AMOUNT_CHECK_WEEKS = 8;

export const amountWeekSchema = z.object({
  /** Monday and Sunday, clinic days. */
  from: z.string(),
  to: z.string(),
  /** Finished entries compared, billable or not. */
  sessions: z.number().int(),
  clockifyCents: z.number().int(),
  /** Sessions VitalHIS can't price are left out of this. */
  vitalhisCents: z.number().int(),
  differences: z.number().int(),
  /** Changed here and not synced since: compared after the next sync. */
  waiting: z.number().int(),
});
export type AmountWeek = z.infer<typeof amountWeekSchema>;

export const amountsCheckSchema = z.object({
  /** Newest first. */
  weeks: z.array(amountWeekSchema),
  currency: z.string().nullable(),
  /** Finished weeks in a row, newest first, with sessions and no difference. */
  matchingWeeks: z.number().int(),
  /** What a late cancellation is charged, from Settings. */
  latePercent: z.number().int(),
});
export type AmountsCheck = z.infer<typeof amountsCheckSchema>;

export const amountDifferenceSchema = z.object({
  id: z.string(),
  startAt: z.string(),
  durationSeconds: z.number().int(),
  clientName: z.string().nullable(),
  clientId: z.string().nullable(),
  serviceName: z.string().nullable(),
  staffName: z.string().nullable(),
  priceGroup: z.string().nullable(),
  problem: z.enum(AMOUNT_PROBLEMS),
  clockifyCents: z.number().int(),
  clockifyRateCents: z.number().int().nullable(),
  /** Null: VitalHIS has no price for it. */
  vitalhisCents: z.number().int().nullable(),
  vitalhisRateCents: z.number().int().nullable(),
  currency: z.string().nullable(),
});
export type AmountDifference = z.infer<typeof amountDifferenceSchema>;

export const amountWeekDetailSchema = z.object({ week: amountWeekSchema, differences: z.array(amountDifferenceSchema) });
export type AmountWeekDetail = z.infer<typeof amountWeekDetailSchema>;
