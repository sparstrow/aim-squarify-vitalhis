import { z } from 'zod';

/**
 * Clients to avoid / therapists to avoid (scheduling plan step 8): a therapist and a client who
 * must never be booked together. One list, edited from either profile. PHI: it links a client.
 */
export const EXCLUSION_REASONS = ['safety', 'comfort', 'family_request', 'other'] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];
export const EXCLUSION_REASON_LABELS: Record<ExclusionReason, string> = {
  safety: 'Safety',
  comfort: 'Comfort',
  family_request: 'Family request',
  other: 'Other',
};

/** What booking, calendars and drafts say: never the reason. */
export const CLIENT_EXCLUDED_TEXT = 'Can’t be booked with this client';

export const exclusionSchema = z.object({
  id: z.string().uuid(),
  staffId: z.string().uuid(),
  staffName: z.string(),
  clientId: z.string().uuid(),
  clientName: z.string(),
  reason: z.enum(EXCLUSION_REASONS),
  createdAt: z.string(),
});
export type Exclusion = z.infer<typeof exclusionSchema>;

/** One profile's list, with who can still be added (same workspace, not already on it). */
export const exclusionListSchema = z.object({
  exclusions: z.array(exclusionSchema),
  options: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
});
export type ExclusionList = z.infer<typeof exclusionListSchema>;

export const exclusionCreateSchema = z
  .object({ staffId: z.string().uuid(), clientId: z.string().uuid(), reason: z.enum(EXCLUSION_REASONS) })
  .strict();
export type ExclusionCreate = z.infer<typeof exclusionCreateSchema>;

export const exclusionUpdateSchema = z.object({ reason: z.enum(EXCLUSION_REASONS) }).strict();
export type ExclusionUpdate = z.infer<typeof exclusionUpdateSchema>;
