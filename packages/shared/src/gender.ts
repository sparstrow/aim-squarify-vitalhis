import { z } from 'zod';

/**
 * The gender rule: a male therapist isn't booked with a female client (clinic setting `genderRule`).
 * Gender is set by hand on the profiles; null = not set, and then nothing is checked. A client's
 * gender is PHI.
 */
export const GENDERS = ['female', 'male'] as const;
export type Gender = (typeof GENDERS)[number];
export const GENDER_LABELS: Record<Gender, string> = { female: 'Female', male: 'Male' };
export const GENDER_NOT_SET = 'Not set';

/** What booking, calendars, drafts and lists say. */
export const GENDER_RULE_TEXT = 'Male therapist with a female client';

/** The client filter's values: a gender, or not filled in yet. */
export const GENDER_FILTER_VALUES = [...GENDERS, 'not_set'] as const;

/** PUT /api/staff/:id/gender and /api/clients/:id/gender. */
export const genderUpdateSchema = z.object({ gender: z.enum(GENDERS).nullable() }).strict();
export type GenderUpdate = z.infer<typeof genderUpdateSchema>;

/** Sessions ahead that break (or would break) the rule. Counts only. */
export const genderImpactSchema = z.object({
  /** Booked in Clockify, not cancelled, not started yet. */
  booked: z.number().int(),
  /** Of those, the ones that start within the clinic's notice hours. */
  bookedLate: z.number().int(),
  /** Draft sessions not published yet. */
  drafts: z.number().int(),
  standing: z.number().int(),
  /** Program sessions not booked yet. */
  programs: z.number().int(),
});
export type GenderImpact = z.infer<typeof genderImpactSchema>;
export const genderImpactTotal = (i: GenderImpact) => i.booked + i.drafts + i.standing + i.programs;

/**
 * POST /api/gender-rule/preview: what a change would flag, before it's saved. setting: turning the
 * rule on; staff: setting them to male; clients: setting them to female (other changes flag nothing).
 */
export const genderPreviewRequestSchema = z.discriminatedUnion('change', [
  z.object({ change: z.literal('setting') }).strict(),
  z.object({ change: z.literal('staff'), id: z.string().uuid() }).strict(),
  z.object({ change: z.literal('clients'), ids: z.array(z.string().uuid()).min(1).max(500) }).strict(),
]);
export type GenderPreviewRequest = z.infer<typeof genderPreviewRequestSchema>;

/** Pairs listed in the preview; the counts cover all of them. */
export const GENDER_PAIRS_MAX = 50;
export const genderPreviewSchema = genderImpactSchema.extend({
  /** Off: the counts are 0 for a profile change. */
  ruleOn: z.boolean(),
  noticeHours: z.number().int(),
  /** Who it's about, most booked sessions first. Null for someone who may not see both lists. */
  pairs: z
    .array(
      z.object({
        staffId: z.string().uuid(),
        staffName: z.string(),
        clientId: z.string().uuid(),
        clientName: z.string(),
        booked: z.number().int(),
        /** Draft, standing and program sessions. */
        planned: z.number().int(),
      }),
    )
    .nullable(),
  /** The booked ones this user may delete, soonest first and capped; `booked` is the full count. Empty without delete access. */
  bookedIds: z.array(z.string().uuid()),
  /** Active people with no gender filled in: the rule can't check them. */
  notSet: z.object({ staff: z.number().int(), clients: z.number().int() }),
});
export type GenderPreview = z.infer<typeof genderPreviewSchema>;

/** PUT …/gender: what is saved, and the sessions ahead that are flagged now (counted again on save). */
export const genderSavedSchema = z.object({ gender: z.enum(GENDERS).nullable(), flagged: genderImpactSchema });
export type GenderSaved = z.infer<typeof genderSavedSchema>;

/** POST /api/gender-rule/for-client: therapists the rule keeps this client from (Clockify project id, as the booking form has). */
export const genderForClientRequestSchema = z.object({ projectId: z.string().trim().min(1).max(64) }).strict();
export const genderForClientSchema = z.object({ blockedStaffIds: z.array(z.string().uuid()) });
export type GenderForClient = z.infer<typeof genderForClientSchema>;
