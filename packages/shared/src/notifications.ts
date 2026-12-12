import { z } from 'zod';
import { SERVICE_SOURCES } from './clients.ts';

/**
 * Notifications for owners and admins. Today one kind: service_review, a service that Clockify
 * sessions added to a client or staff profile and that no session uses any more. A notification is
 * closed for everyone when it is resolved, and for one person when they dismiss it; closed ones stay
 * as history.
 */
export const NOTIFICATION_STATUSES = ['open', 'closed'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const NOTIFICATION_RESOLUTIONS = ['removed', 'kept', 'in_use_again', 'gone'] as const;
export type NotificationResolution = (typeof NOTIFICATION_RESOLUTIONS)[number];

export const notificationSchema = z.object({
  id: z.string().uuid(),
  kind: z.literal('service_review'),
  createdAt: z.string(),
  subject: z.object({ type: z.enum(['client', 'staff']), id: z.string().uuid(), name: z.string() }),
  service: z.object({ id: z.string().uuid(), name: z.string() }),
  /** The service on the profile as it is now, or null once removed. */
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
