import { z } from 'zod';

/**
 * Client flags: warnings set per client. Each is a switch on their profile; a new flag is a new
 * switch plus the rule that reads it. Nothing is blocked.
 */

export const CLIENT_KEPT_MAX = 10;

export const clientFlagsSchema = z.object({
  /** The family hears before a session is moved or given to someone else. */
  noticeBeforeChange: z.boolean(),
  /** Only `keptStaff` should see them: nobody else covers. */
  keepTherapist: z.boolean(),
  keptStaff: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export type ClientFlags = z.infer<typeof clientFlagsSchema>;

export const clientFlagsUpdateSchema = z
  .object({
    noticeBeforeChange: z.boolean(),
    keepTherapist: z.boolean(),
    keptStaffIds: z.array(z.uuid()).max(CLIENT_KEPT_MAX),
  })
  .strict()
  .refine((f) => !f.keepTherapist || f.keptStaffIds.length > 0, { message: 'Pick the therapist to keep.', path: ['keptStaffIds'] });
export type ClientFlagsUpdate = z.input<typeof clientFlagsUpdateSchema>;

/** Therapists who can be picked to keep. */
export const keptStaffOptionsSchema = z.object({ staff: z.array(z.object({ id: z.uuid(), name: z.string() })) });
export type KeptStaffOptions = z.infer<typeof keptStaffOptionsSchema>;

export const NOTICE_TEXT = 'Tell the family before changing this';
export const keepTherapistText = (names: readonly string[]) => `Client keeps their therapist: ${names.join(', ')}`;
