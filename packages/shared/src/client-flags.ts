import { z } from 'zod';

/**
 * Client flags: warnings set per client. Each is a switch on their profile; a new flag is a new
 * switch plus the rule that reads it. Nothing is blocked. "Keep this therapist" is no longer a flag of
 * its own: it is a switch per service on the services table (see `clientServiceStaffInputSchema`).
 */

export const clientFlagsSchema = z.object({
  /** The family hears before a session is moved or given to someone else. */
  noticeBeforeChange: z.boolean(),
  /** Read-only: some service has a therapist who must be kept (set per service, on the services table). */
  keepTherapist: z.boolean(),
  /** Read-only: the therapists kept for any service, with the services they are kept for. */
  keptStaff: z.array(z.object({ id: z.uuid(), name: z.string(), services: z.array(z.string()) })),
});
export type ClientFlags = z.infer<typeof clientFlagsSchema>;

export const clientFlagsUpdateSchema = z.object({ noticeBeforeChange: z.boolean() }).strict();
export type ClientFlagsUpdate = z.input<typeof clientFlagsUpdateSchema>;

export const NOTICE_TEXT = 'Tell the family before changing this';
export const keepTherapistText = (names: readonly string[]) => `Client keeps their therapist: ${names.join(', ')}`;
