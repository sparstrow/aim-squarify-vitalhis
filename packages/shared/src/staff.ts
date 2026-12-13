import { z } from 'zod';
import { linkedServiceSchema } from './clients.ts';
import { ROLES } from './rbac.ts';

/**
 * Staff = the people on Clockify time entries, found from the detailed report (limited members
 * aren't in Clockify's users API). Keyed on the Clockify user id; the name follows Clockify.
 * Active is ours: set on the Staff page or by importing Clockify's member list.
 */
export const STAFF_TABS = ['active', 'inactive', 'all'] as const;
export type StaffTab = (typeof STAFF_TABS)[number];

/**
 * Can they be booked? open; no_new_clients = keeps their current clients only; not_bookable =
 * doesn't take sessions (supervisors, managers). Left out of the booking form's therapist picker.
 */
export const BOOKING_STATUSES = ['open', 'no_new_clients', 'not_bookable'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = { open: 'Open', no_new_clients: 'No new clients', not_bookable: 'Not bookable' };
export const STATUS_NOTE_MAX = 200;

/**
 * Where they work (scheduling plan step 5): the settings a therapist works in. None set = not
 * checked. A session's setting comes from its service name and tags (`sessionSetting`).
 */
export const WORK_SETTINGS = ['clinic', 'in_home', 'online', 'community', 'school'] as const;
export type WorkSetting = (typeof WORK_SETTINGS)[number];
export const WORK_SETTING_LABELS: Record<WorkSetting, string> = { clinic: 'Clinic', in_home: 'In-home', online: 'Online', community: 'Community', school: 'School' };

/**
 * The setting of a session: a Community or School tag first, then the service name ("ABA Direct -
 * In home", "Speech Therapy - Clinic", "ABA Direct - Online"). Cancellation fees and services
 * that name no setting give null (nothing to check).
 */
export function sessionSetting(serviceName: string | null | undefined, tagNames: readonly string[] = []): WorkSetting | null {
  const tags = tagNames.map((t) => t.trim().toLowerCase());
  if (tags.includes('community')) return 'community';
  if (tags.includes('school')) return 'school';
  const name = serviceName?.trim().toLowerCase() ?? '';
  if (!name || name.startsWith('cancellation')) return null;
  if (/\bin[\s-]?home\b/.test(name)) return 'in_home';
  if (/\bonline\b/.test(name)) return 'online';
  if (/\bclinic\b/.test(name)) return 'clinic';
  return null;
}

/** The session's setting when they have settings set and it isn't one of them, else null. */
export function settingMismatch(setting: WorkSetting | null, works: readonly WorkSetting[] | null | undefined): WorkSetting | null {
  return setting && works?.length && !works.includes(setting) ? setting : null;
}

/** Replace the settings someone works in (kept in WORK_SETTINGS order, no repeats). */
export const staffWorkSettingsUpdateSchema = z.object({
  workSettings: z
    .array(z.enum(WORK_SETTINGS))
    .max(WORK_SETTINGS.length)
    .transform((v) => WORK_SETTINGS.filter((s) => v.includes(s))),
});
export type StaffWorkSettingsUpdate = z.input<typeof staffWorkSettingsUpdateSchema>;

/** Window for the "recent work" columns. */
export const STAFF_RECENT_DAYS = 30;

export const staffMemberSchema = z.object({
  id: z.string().uuid(),
  clockifyUserId: z.string(),
  /** The name Clockify shows (follows Clockify). */
  name: z.string(),
  /** Their full name, set on the profile; null when not set. */
  fullName: z.string().nullable(),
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
  services: z.array(linkedServiceSchema),
  /** Profile header details (staff-profile.ts): job title, clinic start date, career start. */
  jobTitle: z.string().nullable(),
  /** YYYY-MM-DD. */
  clinicStartOn: z.string().nullable(),
  /** Month is null when only the year is known. */
  careerStart: z.object({ year: z.number().int(), month: z.number().int().nullable() }).nullable(),
  /** Last day with clients (YYYY-MM-DD); after it calendars show them as left. clinicStartOn is the first. */
  lastDay: z.string().nullable(),
  bookingStatus: z.enum(BOOKING_STATUSES),
  /** Short note for the team ("Leaving, hand over by Dec 17"). Never health details. */
  statusNote: z.string().nullable(),
  /** Weekly hours goal (scheduling assistant step 4); either may be null. */
  minWeekHours: z.number().nullable(),
  maxWeekHours: z.number().nullable(),
  /** Settings they work in (Clinic, In-home…); empty = not set. */
  workSettings: z.array(z.enum(WORK_SETTINGS)),
  /** Dates of their availability schedules (hours themselves are on the profile): for the "hours end" badge. */
  hoursSchedules: z.array(z.object({ startsOn: z.string().nullable(), endsOn: z.string().nullable() })),
});
export type StaffMember = z.infer<typeof staffMemberSchema>;

export const staffListResponseSchema = z.object({ staff: z.array(staffMemberSchema) });
export type StaffListResponse = z.infer<typeof staffListResponseSchema>;

export const staffUpdateSchema = z.object({ active: z.boolean() });
export type StaffUpdate = z.infer<typeof staffUpdateSchema>;

/** A staff member's sessions for the details pane. Names clients, so reading it is audited. */
export const staffSessionSchema = z.object({
  id: z.string().uuid(),
  startAt: z.string(),
  endAt: z.string().nullable(),
  durationSeconds: z.number().int().nullable(),
  clientName: z.string().nullable(),
  serviceName: z.string().nullable(),
});
export type StaffSession = z.infer<typeof staffSessionSchema>;
export const STAFF_PANE_RECENT = 10;
export const STAFF_PANE_UPCOMING = 5;
export const staffSessionsResponseSchema = z.object({
  /** Newest first, up to STAFF_PANE_RECENT. */
  recent: z.array(staffSessionSchema),
  /** Soonest first, up to STAFF_PANE_UPCOMING. */
  upcoming: z.array(staffSessionSchema),
});
export type StaffSessionsResponse = z.infer<typeof staffSessionsResponseSchema>;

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
  role: z.enum(ROLES),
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
