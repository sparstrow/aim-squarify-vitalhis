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
  /** The app account that sees this staff member's sessions (Staff role: their own only). */
  user: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  /** Services this staff member offers, by name. */
  services: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
});
export type StaffMember = z.infer<typeof staffMemberSchema>;

export const staffListResponseSchema = z.object({ staff: z.array(staffMemberSchema) });
export type StaffListResponse = z.infer<typeof staffListResponseSchema>;

export const staffUpdateSchema = z.object({ active: z.boolean() });
export type StaffUpdate = z.infer<typeof staffUpdateSchema>;

/** Replace the services a staff member offers. */
export const staffServicesUpdateSchema = z.object({ serviceIds: z.array(z.string().uuid()).max(100) });
export type StaffServicesUpdate = z.infer<typeof staffServicesUpdateSchema>;

/** Link a staff member to an app account, or unlink with null. */
export const staffUserLinkSchema = z.object({ userId: z.string().uuid().nullable() });
export type StaffUserLink = z.infer<typeof staffUserLinkSchema>;

/** App accounts that can be linked to staff. */
export const staffLinkableUserSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  email: z.string(),
  role: z.enum(['owner', 'admin', 'staff']),
});
export type StaffLinkableUser = z.infer<typeof staffLinkableUserSchema>;
export const staffLinkableUsersResponseSchema = z.object({ users: z.array(staffLinkableUserSchema) });
export type StaffLinkableUsersResponse = z.infer<typeof staffLinkableUsersResponseSchema>;

export const STAFF_BULK_MAX = 500;
export const staffBulkUpdateSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(STAFF_BULK_MAX),
  active: z.boolean(),
});
export type StaffBulkUpdate = z.infer<typeof staffBulkUpdateSchema>;
export const staffBulkResultSchema = z.object({ updated: z.number().int(), unchanged: z.number().int() });
export type StaffBulkResult = z.infer<typeof staffBulkResultSchema>;
