import { z } from 'zod';
import { SERVICE_SOURCES, servicePauseSchema } from './clients.ts';

/**
 * Notifications for owners and admins:
 * - service_review: a service that Clockify sessions added to a client or staff profile and that no
 *   session uses any more;
 * - staff_left: a therapist's last day passed, so they were set to inactive (and their account
 *   turned off). Settings can turn this one off (see NOTIFICATION_SETTINGS);
 * - service_resume: a client's paused service is due back in a week; confirm with the family, then
 *   Resume it (or move the date);
 * - client_left: a client's last day passed, so their status was set to stopped service. Can be
 *   turned off in Settings too;
 * - service_not_offered: a session was booked with a therapist for a service that isn't on their list
 *   (or is outside its dates). Add it to their services, or Ignore it as a one-off.
 * A notification is
 * closed for everyone when it is resolved, and for one person when they dismiss it; closed ones stay
 * as history.
 */
export const STAFF_LEFT_ACCOUNT = ['turned_off', 'kept', 'none'] as const;
export type StaffLeftAccount = (typeof STAFF_LEFT_ACCOUNT)[number];

export const NOTIFICATION_STATUSES = ['open', 'closed'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const NOTIFICATION_RESOLUTIONS = ['removed', 'kept', 'in_use_again', 'gone', 'resumed', 'rescheduled', 'added', 'ignored', 'not_used'] as const;
export type NotificationResolution = (typeof NOTIFICATION_RESOLUTIONS)[number];

export const notificationSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['service_review', 'staff_left', 'client_left', 'service_resume', 'service_not_offered']),
  createdAt: z.string(),
  subject: z.object({ type: z.enum(['client', 'staff']), id: z.string().uuid(), name: z.string() }),
  /** The kinds about a service. */
  service: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  /** staff_left and client_left: the last day, and (staff) their app account: turned off, kept (an owner, or already off), or none. */
  left: z.object({ lastDay: z.string(), account: z.enum(STAFF_LEFT_ACCOUNT) }).nullable(),
  /** service_resume: the day the held service is expected back. */
  resumeOn: z.string().nullable(),
  /** service_resume: the pause it's about, while it's open. */
  pause: servicePauseSchema.nullable(),
  /** service_not_offered: how many sessions, and the first and last day of them. */
  notOffered: z.object({ sessions: z.number().int(), firstOn: z.string(), lastOn: z.string() }).nullable(),
  /** service_review: the service on the profile as it is now, or null once removed. */
  link: z
    .object({
      source: z.enum(SERVICE_SOURCES),
      sessions: z.number().int(),
      lastSessionAt: z.string().nullable(),
      addedAt: z.string(),
    })
    .nullable(),
  resolved: z.object({ at: z.string(), resolution: z.enum(NOTIFICATION_RESOLUTIONS), by: z.string().nullable() }).nullable(),
  /** When the signed-in user dismissed it, or null. */
  dismissedAt: z.string().nullable(),
});
export type Notification = z.infer<typeof notificationSchema>;

export const NOTIFICATIONS_PAGE_MAX = 200;
export const notificationsQuerySchema = z.object({ status: z.enum(NOTIFICATION_STATUSES) });
export const notificationsResponseSchema = z.object({
  notifications: z.array(notificationSchema),
  /** True when more than NOTIFICATIONS_PAGE_MAX matched (the newest are returned). */
  truncated: z.boolean(),
});
export type NotificationsResponse = z.infer<typeof notificationsResponseSchema>;

export const notificationsSummarySchema = z.object({ open: z.number().int() });
export type NotificationsSummary = z.infer<typeof notificationsSummarySchema>;

// ─── Notification settings: which notifications the clinic gets, grouped by module ───

export const NOTIFICATION_SETTING_KINDS = ['staff_left', 'client_left'] as const;
export type NotificationSettingKind = (typeof NOTIFICATION_SETTING_KINDS)[number];

/** Settings, grouped by the module they belong to. New modules and notifications are added here. */
export const NOTIFICATION_SETTINGS: { module: string; settings: { kind: NotificationSettingKind; label: string; description: string }[] }[] = [
  {
    module: 'Clients',
    settings: [
      {
        kind: 'client_left',
        label: 'A client’s last day has passed',
        description: 'The day after their last day, their status is set to Stopped service. Notify owners and admins when that happens.',
      },
    ],
  },
  {
    module: 'Therapists',
    settings: [
      {
        kind: 'staff_left',
        label: 'A therapist’s last day has passed',
        description: 'The day after their last day, they’re set to inactive and their app account is turned off. Notify owners and admins when that happens.',
      },
    ],
  },
];

export const notificationSettingsSchema = z.object({ settings: z.record(z.enum(NOTIFICATION_SETTING_KINDS), z.boolean()) });
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;
/** Change one or more settings. */
export const notificationSettingsUpdateSchema = z.object({ settings: z.partialRecord(z.enum(NOTIFICATION_SETTING_KINDS), z.boolean()) });
export type NotificationSettingsUpdate = z.infer<typeof notificationSettingsUpdateSchema>;

