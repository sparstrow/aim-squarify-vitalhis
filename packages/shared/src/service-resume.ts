import { z } from 'zod';
import { BULK_EDIT_MAX } from './limits.ts';
import { draftWarningSchema } from './schedule.ts';

/** Bringing a client's sessions back when a paused service is resumed (docs/service-hold). */

/** One recurring session (or a cancelled one) that Resume can bring back. */
export const resumeSessionSchema = z.object({
  /** `standing:<recurring session>:<date>` or `entry:<cancelled session>`. */
  key: z.string(),
  /** make: created again. restore: it's still in Clockify as cancelled, and gets its usual status back. */
  how: z.enum(['make', 'restore']),
  /** Set for `restore`. */
  entryId: z.uuid().nullable(),
  /** Set for `make`. */
  standingSessionId: z.uuid().nullable(),
  date: z.iso.date(),
  startAt: z.string(),
  endAt: z.string(),
  staffId: z.uuid(),
  staffName: z.string(),
  location: z.string().nullable(),
  /** `make` in a week that isn't published yet: it goes in that week's draft. */
  toDraft: z.boolean(),
  /** pause: missing because of the pause. unsure: cancelled or removed during it, maybe for another reason. */
  because: z.enum(['pause', 'unsure']),
  /** What to check about it now, without the pause itself. */
  warnings: z.array(draftWarningSchema),
  /** It can't be booked as it is (the clinic's own rules). */
  blocked: z.boolean(),
});
export type ResumeSession = z.infer<typeof resumeSessionSchema>;
/** POST …/pauses/:pauseId/resume-preview: what is missing from the first day back to the last week made. */
export const resumePreviewSchema = z.object({
  sessions: z.array(resumeSessionSchema),
  /** The last day of the last week that has a schedule; null = no week from then on. Later weeks get theirs as usual. */
  through: z.iso.date().nullable(),
  /** What this person may do, and the status a cancelled one gets back (null: not set up in Clockify). */
  canMake: z.boolean(),
  canRestore: z.boolean(),
  restoreStatus: z.string().nullable(),
});
export type ResumePreview = z.infer<typeof resumePreviewSchema>;
/** POST …/pauses/:pauseId/sessions, once it's resumed: the `make` ones to create. */
export const resumeSessionsSchema = z.object({ sessions: z.array(z.object({ standingSessionId: z.uuid(), date: z.iso.date() }).strict()).min(1).max(BULK_EDIT_MAX) });
export const resumeSessionsResultSchema = z.object({ created: z.number().int(), drafted: z.number().int(), failed: z.number().int() });
export type ResumeSessionsResult = z.infer<typeof resumeSessionsResultSchema>;
