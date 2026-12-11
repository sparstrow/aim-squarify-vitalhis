import { z } from 'zod';

/** Clinic-wide switches for features (Settings page). Not PHI. */
export const clinicSettingsSchema = z.object({
  /** "Where they work": the staff profile card and its setting checks in booking, calendars and drafts. */
  whereTheyWork: z.boolean(),
  /**
   * Days of notice time off and new hours need (the clinic's two-week rule). Time-off requests
   * inside it show "Short notice"; therapists' new hours can't start sooner.
   */
  noticeDays: z.number().int().min(0).max(90),
});
export type ClinicSettings = z.infer<typeof clinicSettingsSchema>;

/** Change one or more switches; left out = unchanged. */
export const clinicSettingsUpdateSchema = clinicSettingsSchema.partial().strict();
export type ClinicSettingsUpdate = z.infer<typeof clinicSettingsUpdateSchema>;
