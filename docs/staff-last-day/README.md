# Staff last day automation and notification settings

## Overview
When a therapist is leaving, entering their **Last day** (staff profile → Edit details) now does the rest:

1. **On save:** booking changes from **Open** to **No new clients**, and a pop-up ("Last day saved") says what changed. Other booking settings (No new clients, Not bookable) are left alone, and so is a booking status changed in the same save. Before saving, the Booking field already says it will change.
2. **The day after the last day:** a nightly job (00:05 clinic time) sets them to **inactive** (and so **Not bookable**), turns their **app account off** (and ends its sessions), and sends owners and admins a **notification** ("… has left"). A last day that is already past when saved acts right away: booking goes to **Not bookable** whatever it was, they go inactive, and the pop-up says so. The Booking field says so before saving.
3. **Once per last day.** If someone turns them back on by hand, they stay on. Saving a different last day starts it again.
4. **Inactive is always Not bookable.** A database trigger (migration 0045) sets `booking_status = 'not_bookable'` whenever a staff member is inactive, whatever made them inactive (this job, the Staff page, an import). In Edit details the Booking field is locked while they are inactive. Set back to active, they stay Not bookable until someone changes it.
5. **Owner accounts are never turned off** by a date, so the clinic can't lose its last owner. The staff record still goes inactive.
6. **Entering a last day takes the right to turn that account off.** When the staff member has a (non-owner) account, a new last day needs `users.manage` and an account the person may change; otherwise nothing is saved. Clearing it, or saving other details, doesn't.
7. **Clients to hand over.** If clients have a recurring session with this therapist, or only them for a service, the form says how many before saving (and how many without a recurring session to check), and the pop-up offers **Switch clients**. See [caseload](../caseload/README.md).

**Notification settings** (Settings page → **Notifications**): switches for which notifications owners and admins get, grouped by module. Today one module, **Therapists**, with one switch, **A therapist's last day has passed** (on by default). Off stops the notification only: the change itself still happens and is audited.

Example: a therapist whose last day was Oct 30 goes inactive at the next nightly run (or the first run after the app starts, since the job also runs once at start-up).

## Data model (`apps/api/migrations/0043_staff_last_day_automation.sql`)
- `0045_inactive_staff_not_bookable.sql`: trigger `staff_inactive_not_bookable` (BEFORE INSERT OR UPDATE OF active, booking_status) and a backfill of staff already inactive.
- `staff.last_day_done date`: the last day already acted on. The job picks staff with `last_day < today` and `last_day IS DISTINCT FROM last_day_done`.
- `notifications`: `kind` adds `staff_left`; `service_id` is now nullable (required for `service_review` only, by a CHECK); new `details jsonb` (`{ lastDay, accountTurnedOff }`, no names).
- `notification_settings (kind PK, enabled, updated_by, updated_at)`: one row per changed setting; no row means on.
- Logic: `apps/api/src/lib/staff-departures.ts` (`processDepartures`), used by the job (`staff-departures` queue in `apps/api/src/jobs/index.ts`) and by the details save. Jobs now start without Clockify settings too (only the sync needs them).
- Shared: `NOTIFICATION_SETTINGS` (modules and their settings), `notificationSettingsSchema`, `notificationSettingsUpdateSchema` (`packages/shared/src/notifications.ts`); `lastDayEffectsSchema` (`packages/shared/src/staff-profile.ts`).

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| PUT | `/api/staff/:id/details` | `staff.edit` | Now also returns `lastDayEffects: { bookingFrom, setInactive, accountTurnedOff, clientsToHandOver } \| null` for the pop-up (`bookingFrom`: the booking status before an automatic change, or null). For an inactive staff member, booking is saved as `not_bookable` whatever is sent. 403 `account_only` / `billing_only` for a new last day when the person may not change the linked account. |
| GET | `/api/notification-settings` | `users.manage` | `{ settings: { staff_left: boolean } }`. |
| PUT | `/api/notification-settings` | `users.manage` | Body `{ settings: { staff_left?: boolean } }`; unknown keys are 400. Returns the settings. |
| POST | `/api/notifications/query` | `clients.read` or `staff.read` | Each notification now has `kind` (`service_review` \| `staff_left`), `service` (null for staff_left) and `left: { lastDay, accountTurnedOff } \| null`. |

## Access & audit
- Workforce data, not PHI; audited anyway.
- `staff.details_updated` adds `autoBookingStatus: 'no_new_clients' | 'not_bookable'` when the last day changed booking.
- `staff.left` `{ lastDay, accountTurnedOff, bookingFrom, notified, via: 'job' | 'save' }` per staff member; `user.deactivated` `{ staffId, sessionsRevoked, via: 'last_day' }` when the account is turned off. The job's events have no actor; a save's have the user who saved.
- `notification_settings.updated` `{ changed, enabled }` (setting names only).
- staff_left notifications are seen by roles with `staff.read` (owners and admins), and are closed with X (they are never "resolved").

## Notes
- Tests: `apps/api/test/staff-departures.test.ts`.
- Add a notification setting: a kind in `NOTIFICATION_SETTING_KINDS` and the table's CHECK (new migration), an entry under its module in `NOTIFICATION_SETTINGS`, a help entry in `apps/web/src/components/settings/help.ts`, and a check with `notificationEnabled()` where the notification is made.
