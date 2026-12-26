# Personal notifications

## Overview
Someone whose account is linked to a staff member hears about changes to **their own** sessions, time off and weekly hours, and chooses what and where. Built for therapists; an owner or admin who also sees clients gets the same.

| Kind | When |
|---|---|
| New sessions (`session_booked`) | A session is added to their schedule, or a cancelled one is back on |
| Changed sessions (`session_changed`) | Day, time, location, room, client or service changes; says what it was |
| Cancelled sessions (`session_cancelled`) | Cancelled, deleted, or given to someone else |
| Time off (`time_off`) | A request is approved, declined or put back to waiting; the team adds, changes or removes time off |
| Weekly hours (`hours`) | New hours are approved or declined; the team changes the hours |
| Team chat (`chat`) | Phone alerts only: unread messages always show on Team chat |

**Where:** the bell (therapists had none before) and **Notifications** (`/notifications`, tab **For you** when the person also has the clinic's [things to check](../notifications/README.md)). A session opens its day on the calendar. Unread ones count on the bell until opened or marked as read.

**My notification settings** (`/notifications/settings`; account menu, bell, Notifications page, command palette):
- **Alerts on this device:** the same switch as the bell in [Team chat](../chat/README.md).
- **What you hear about:** *In VitalHIS* and *On my phone* for each kind. Everything starts on.
- **Quiet hours:** phone alerts about sessions, time off and hours wait until they end (9:00 PM to 7:00 AM to start with, clinic time). Team chat isn't held.

**Not told:** one's own changes; past sessions; sessions marked *Therapist time off* (they hear about the time off itself); a note, a label or a billing change; adding, changing or removing time off or hours that are over; drafts.

## Data model (`apps/api/migrations/0101_my_notifications.sql`)
- `user_notification_settings`: one row per person who changed something: `levels` (`{ kind: 'off' | 'app' | 'phone' }`), `quiet`, `quiet_from`, `quiet_to`. No row means the defaults in `packages/shared/src/my-notifications.ts`.
- `user_notifications`: `user_id`, `kind`, `details` (session ids, times, places, services and Clockify project ids; or the time off or hours dates; never a client's name or a note), `phone` (`none` / `waiting` / `done`), `read_at`, `deleted_at`.
- `session_change_queue`: sessions that changed and whose therapist hasn't been told, one row per session and therapist, with the session **as it was before the first change**.

### How session changes are noticed
Sessions change in many places: one edit, bulk and series edits, publishing, Make sessions ahead, cover, time off, and the Clockify sync. All of them end in `clockify_time_entries`, so a trigger there (`note_session_change`) queues the change. A new way of changing sessions needs nothing extra.

Every 15 seconds each server (`startMyNotifications`, `apps/api/src/lib/my-notifications.ts`) looks for therapists with no new change for 60 seconds (or 5 minutes after the first), compares each queued session with what it is now, and writes at most one notification of each kind. So a bulk edit is one notification, and a change that is undone is none. A session Clockify replaced with a new entry counts as the same one. Work is claimed in the database, so several servers don't repeat it.

Time off and hours are noted by their own routes, in the same transaction (`tellStaff`).

## API (`apps/api/src/routes/my-notifications.ts`)
Signed in is all it takes: every query is limited to the caller's own account.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/my-notifications/summary` | `{ unread }`. Not audited. |
| GET | `/api/my-notifications` | Newest 100, up to 50 sessions each with `total`. Client names are looked up when read. |
| POST | `/api/my-notifications/read` | `{ ids? }`; all when left out. |
| GET / PUT | `/api/my-notifications/settings` | `{ levels, quiet, linked }`; PUT takes the parts to change. |

`/api/chats/alerts*` (turning a device on or off) now needs any of `chat.use`, `appointments.read`, `appointments.read_own`, `time_off.request`, so a therapist without Team chat can use it.

## Access & audit
- Session notifications need `appointments.read_own` or `appointments.read`, when they are made and again when they are read.
- A phone alert carries only `{ about: 'sessions' | 'time_off' | 'hours' }`. The words are fixed in `apps/web/public/sw.js`.
- Audit: `my_notifications.viewed` and `my_notifications.read` (counts), `my_notifications.settings_changed` (which kinds). An API key can't mark as read or change settings.

## Notes
- **Could be clinic settings:** the starting choices, the starting quiet hours, and whether therapists may turn a kind off.
- **Technical constants:** 60 s to settle, 5 min at most, a round every 15 s, a phone alert is dropped after 24 h.
- A push service keeps one waiting alert of each kind per device (`topic`), so a phone that was off gets one, not many.
- Notifications are kept; nothing removes old ones yet.
- Not built: email, reminders before a session, notifications for the scheduling team about new requests (the count on Time off shows those).
- Tests: `apps/api/test/my-notifications.test.ts`. Knowledge center: *Hear about changes to your schedule and time off* (`my-notifications`).
