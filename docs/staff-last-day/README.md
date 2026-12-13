# Staff last day automation and notification settings

## Overview
When a therapist is leaving, entering their **Last day** (staff profile → Edit details) now does the rest:

1. **On save:** booking changes from **Open** to **No new clients**, and a pop-up ("Last day saved") says what changed. Other booking settings (No new clients, Not bookable) are left alone, and so is a booking status changed in the same save. Before saving, the Booking field already says it will change.
2. **The day after the last day:** a nightly job (00:05 clinic time) sets them to **inactive**, turns their **app account off** (and ends its sessions), and sends owners and admins a **notification** ("… has left"). A last day that is already past when saved acts right away, and the pop-up says so.
3. **Once per last day.** If someone turns them back on by hand, they stay on. Saving a different last day starts it again.
4. **Owner accounts are never turned off** by a date, so the clinic can't lose its last owner. The staff record still goes inactive.

**Notification settings** (Settings page → **Notifications**): switches for which notifications owners and admins get, grouped by module. Today one module, **Therapists**, with one switch, **A therapist's last day has passed** (on by default). Off stops the notification only: the change itself still happens and is audited.

Example: a therapist whose last day was Oct 30 goes inactive at the next nightly run (or the first run after the app starts, since the job also runs once at start-up).

## Data model (`apps/api/migrations/0043_staff_last_day_automation.sql`)
- `staff.last_day_done date`: the last day already acted on. The job picks staff with `last_day < today` and `last_day IS DISTINCT FROM last_day_done`.
- `notifications`: `kind` adds `staff_left`; `service_id` is now nullable (required for `service_review` only, by a CHECK); new `details jsonb` (`{ lastDay, accountTurnedOff }`, no names).
- `notification_settings (kind PK, enabled, updated_by, updated_at)`: one row per changed setting; no row means on.
- Logic: `apps/api/src/lib/staff-departures.ts` (`processDepartures`), used by the job (`staff-departures` queue in `apps/api/src/jobs/index.ts`) and by the details save. Jobs now start without Clockify settings too (only the sync needs them).
- Shared: `NOTIFICATION_SETTINGS` (modules and their settings), `notificationSettingsSchema`, `notificationSettingsUpdateSchema` (`packages/shared/src/notifications.ts`); `lastDayEffectsSchema` (`packages/shared/src/staff-profile.ts`).

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| PUT | `/api/staff/:id/details` | `staff.edit` | Now also returns `lastDayEffects: { bookingStatusChanged, setInactive, accountTurnedOff } \| null` for the pop-up. |
| GET | `/api/notification-settings` | `users.manage` | `{ settings: { staff_left: boolean } }`. |
| PUT | `/api/notification-settings` | `users.manage` | Body `{ settings: { staff_left?: boolean } }`; unknown keys are 400. Returns the settings. |
| POST | `/api/notifications/query` | `clients.read` or `staff.read` | Each notification now has `kind` (`service_review` \| `staff_left`), `service` (null for staff_left) and `left: { lastDay, accountTurnedOff } \| null`. |

## Access & audit
- Workforce data, not PHI; audited anyway.
- `staff.details_updated` adds `autoBookingStatus: 'no_new_clients'` when the last day changed booking.
- `staff.left` `{ lastDay, accountTurnedOff, notified, via: 'job' | 'save' }` per staff member; `user.deactivated` `{ staffId, sessionsRevoked, via: 'last_day' }` when the account is turned off. The job's events have no actor; a save's have the user who saved.
- `notification_settings.updated` `{ changed, enabled }` (setting names only).
- staff_left notifications are seen by roles with `staff.read` (owners and admins), and are closed with X (they are never "resolved").

## Notes
- Tests: `apps/api/test/staff-departures.test.ts`.
- Add a notification setting: a kind in `NOTIFICATION_SETTING_KINDS` and the table's CHECK (new migration), an entry under its module in `NOTIFICATION_SETTINGS`, a help entry in `apps/web/src/components/settings/help.ts`, and a check with `notificationEnabled()` where the notification is made.
