import { z } from 'zod';
import type { Permission } from './rbac.ts';
import { TIME_OFF_KINDS, TIME_OFF_STATUSES } from './staff-profile.ts';

/**
 * Personal notifications: each person hears about changes to their own sessions, time off and weekly
 * hours (the staff members their account is linked to), and chooses what reaches them and where.
 * Separate from `notifications.ts`, which are the clinic's things to check.
 */
export const MY_NOTIFICATION_KINDS = ['session_booked', 'session_changed', 'session_cancelled', 'time_off', 'hours'] as const;
export type MyNotificationKind = (typeof MY_NOTIFICATION_KINDS)[number];

/** Team chat has its own unread count, so only its phone alerts are a choice. */
export const MY_NOTIFICATION_SETTING_KINDS = [...MY_NOTIFICATION_KINDS, 'chat'] as const;
export type MyNotificationSettingKind = (typeof MY_NOTIFICATION_SETTING_KINDS)[number];

/** off: nothing. app: the bell and Notifications. phone: that, and an alert on devices with alerts on. */
export const NOTIFICATION_LEVELS = ['off', 'app', 'phone'] as const;
export type NotificationLevel = (typeof NOTIFICATION_LEVELS)[number];

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const levels = z.strictObject(
  Object.fromEntries(MY_NOTIFICATION_KINDS.map((k) => [k, z.enum(NOTIFICATION_LEVELS)])) as Record<MyNotificationKind, z.ZodEnum<{ off: 'off'; app: 'app'; phone: 'phone' }>>,
).extend({ chat: z.enum(['app', 'phone']) });

export const myNotificationSettingsSchema = z.strictObject({
  levels,
  /** Phone alerts wait until quiet hours end (clinic time). Team chat isn't held. `from` after `to` runs past midnight. */
  quiet: z.strictObject({ on: z.boolean(), from: time, to: time }),
});
export type MyNotificationSettings = z.infer<typeof myNotificationSettingsSchema>;
/** Everything on until someone turns it off. */
export const DEFAULT_MY_NOTIFICATIONS: MyNotificationSettings = {
  levels: { session_booked: 'phone', session_changed: 'phone', session_cancelled: 'phone', time_off: 'phone', hours: 'phone', chat: 'phone' },
  quiet: { on: true, from: '21:00', to: '07:00' },
};
export const myNotificationSettingsUpdateSchema = z.strictObject({
  levels: levels.partial().optional(),
  quiet: myNotificationSettingsSchema.shape.quiet.refine((q) => !q.on || q.from !== q.to, { message: 'Quiet hours need a different start and end.' }).optional(),
});
export type MyNotificationSettingsUpdate = z.infer<typeof myNotificationSettingsUpdateSchema>;
export const myNotificationSettingsResponseSchema = myNotificationSettingsSchema.extend({
  /** Linked to a staff member: without that there are no sessions, time off or hours to hear about. */
  linked: z.boolean(),
});
export type MyNotificationSettingsResponse = z.infer<typeof myNotificationSettingsResponseSchema>;

export const MY_NOTIFICATION_GROUPS: { title: string; settings: { kind: MyNotificationSettingKind; label: string; description: string }[] }[] = [
  {
    title: 'My sessions',
    settings: [
      { kind: 'session_booked', label: 'New sessions', description: 'A session is added to your schedule.' },
      { kind: 'session_changed', label: 'Changed sessions', description: 'The day, time, place, room, client or service of your session changes.' },
      { kind: 'session_cancelled', label: 'Cancelled sessions', description: 'Your session is cancelled, deleted or given to someone else.' },
    ],
  },
  {
    title: 'My time off and hours',
    settings: [
      { kind: 'time_off', label: 'Time off', description: 'Your request is approved or declined, or the team adds or changes your time off.' },
      { kind: 'hours', label: 'Weekly hours', description: 'Your new hours are approved or declined, or the team changes your hours.' },
    ],
  },
  { title: 'Team chat', settings: [{ kind: 'chat', label: 'New messages', description: 'New messages always show on Team chat. This is only for alerts on your phone.' }] },
];

const place = z.object({ start: z.string(), end: z.string().nullable(), client: z.string().nullable(), service: z.string().nullable(), location: z.string().nullable(), room: z.string().nullable() });
export const mySessionNoticeSchema = place.extend({
  id: z.uuid(),
  /** removed: deleted, or given to someone else. */
  change: z.enum(['booked', 'changed', 'cancelled', 'removed']),
  /** What it was, for a changed session. */
  was: place.nullable(),
});
export type MySessionNotice = z.infer<typeof mySessionNoticeSchema>;

export const MY_TIME_OFF_ACTIONS = ['approved', 'declined', 'reopened', 'added', 'changed', 'removed'] as const;
export type MyTimeOffAction = (typeof MY_TIME_OFF_ACTIONS)[number];
export const myTimeOffNoticeSchema = z.object({ action: z.enum(MY_TIME_OFF_ACTIONS), kind: z.enum(TIME_OFF_KINDS), startsOn: z.string(), endsOn: z.string(), status: z.enum(TIME_OFF_STATUSES) });
export type MyTimeOffNotice = z.infer<typeof myTimeOffNoticeSchema>;
export const myHoursNoticeSchema = z.object({ action: z.enum(['approved', 'declined', 'changed']), startsOn: z.string().nullable(), endsOn: z.string().nullable() });
export type MyHoursNotice = z.infer<typeof myHoursNoticeSchema>;

export const myNotificationSchema = z.object({
  id: z.uuid(),
  kind: z.enum(MY_NOTIFICATION_KINDS),
  createdAt: z.string(),
  readAt: z.string().nullable(),
  /** Soonest first, up to MY_NOTIFICATION_SESSIONS_MAX; `total` counts them all. */
  sessions: z.array(mySessionNoticeSchema),
  total: z.number().int(),
  timeOff: myTimeOffNoticeSchema.nullable(),
  hours: myHoursNoticeSchema.nullable(),
});
export type MyNotification = z.infer<typeof myNotificationSchema>;
export const MY_NOTIFICATIONS_MAX = 100;
export const MY_NOTIFICATION_SESSIONS_MAX = 50;
export const myNotificationsResponseSchema = z.object({ notifications: z.array(myNotificationSchema), truncated: z.boolean() });
export type MyNotificationsResponse = z.infer<typeof myNotificationsResponseSchema>;
export const myNotificationsSummarySchema = z.object({ unread: z.number().int() });
export type MyNotificationsSummary = z.infer<typeof myNotificationsSummarySchema>;
/** Mark these as read, or all of them when left out. */
export const myNotificationsReadSchema = z.strictObject({ ids: z.array(z.uuid()).min(1).max(MY_NOTIFICATIONS_MAX).optional() });

/** What a phone alert is about. The words are fixed in apps/web/public/sw.js: never a name, a time or a place. */
export const PHONE_ALERT_ABOUT = { session_booked: 'sessions', session_changed: 'sessions', session_cancelled: 'sessions', time_off: 'time_off', hours: 'hours' } as const satisfies Record<MyNotificationKind, string>;

/** Who can turn on phone alerts: anyone with something to be alerted about. */
export const PHONE_ALERT_PERMISSIONS = ['chat.use', 'appointments.read', 'appointments.read_own', 'time_off.request'] as const satisfies readonly Permission[];
