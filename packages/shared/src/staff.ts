import { z } from 'zod';

/**
 * Staff = the people on Clockify time entries, found from the detailed report (limited members
 * aren't in Clockify's users API). Keyed on the Clockify user id; the name follows Clockify.
 * Active is ours: set on the Staff page or by importing Clockify's member list.
 */
export const STAFF_TABS = ['active', 'inactive', 'all'] as const;
export type StaffTab = (typeof STAFF_TABS)[number];

/** Window for the "recent work" columns. */
export const STAFF_RECENT_DAYS = 30;

export const staffMemberSchema = z.object({
  id: z.string().uuid(),
  clockifyUserId: z.string(),
  name: z.string(),
  active: z.boolean(),
  /** First and latest session start synced (null if none are stored). */
  firstSessionAt: z.string().nullable(),
  lastSessionAt: z.string().nullable(),
  /** Sessions and logged hours in the last STAFF_RECENT_DAYS days. */
  recentSessions: z.number().int(),
  recentSeconds: z.number().int(),
  /** Next session ahead (logged ahead in Clockify), or null. */
  nextSessionAt: z.string().nullable(),
});
export type StaffMember = z.infer<typeof staffMemberSchema>;

export const staffListResponseSchema = z.object({ staff: z.array(staffMemberSchema) });
export type StaffListResponse = z.infer<typeof staffListResponseSchema>;

export const staffUpdateSchema = z.object({ active: z.boolean() });
export type StaffUpdate = z.infer<typeof staffUpdateSchema>;

export const STAFF_BULK_MAX = 500;
export const staffBulkUpdateSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(STAFF_BULK_MAX),
  active: z.boolean(),
});
export type StaffBulkUpdate = z.infer<typeof staffBulkUpdateSchema>;
export const staffBulkResultSchema = z.object({ updated: z.number().int(), unchanged: z.number().int() });
export type StaffBulkResult = z.infer<typeof staffBulkResultSchema>;
