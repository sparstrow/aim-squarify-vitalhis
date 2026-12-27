# Notifications and service reviews

> The clinic's things to check. What changed for one person (their sessions, time off, hours) is separate: [my-notifications](../my-notifications/README.md). Both show in the bell and on `/notifications`, where someone with both gets the tabs **For you**, **To check** and **History**.

> **Therapists' services are kept by hand since `0086`:** the sync no longer adds them. A session for a service a therapist doesn't offer opens a `service_not_offered` notification instead, with **Add to their services** and **Ignore, one-off**: see [service-dates](../service-dates/README.md). Below, sessions adding services applies to **clients**; services the sync added to therapists before that still show their symbol and review.

## Overview
Services on a client ("services taken") or staff profile ("services offered") come from two places: a person adds them, or **Clockify sessions** add them. Every Clockify sync adds the services this run's sessions use to the client and the staff member on each session. It never removes a service, and never re-adds one a person removed.

When a session is logged under the wrong service, that service lands on both profiles. Once the session is corrected or deleted in Clockify, no session uses the service any more. The profile then shows it with a warning, and a **notification** asks someone to **Remove** it (it was a mistake) or **Keep** it (they really take or offer it).

**Symbols** on every service badge (Clients and Staff tables, both details panes), with the detail on hover:

| Symbol | Meaning |
|---|---|
| person | Added by a user; no sessions yet (e.g. a new client or therapist set up ahead of time). Never flagged. |
| person with check | Added by a user, and sessions use it. |
| sync arrows | Added from Clockify sessions, and sessions still use it. |
| warning (amber) | Added from Clockify sessions, and no session uses it now: **needs review**. |

**Where to act:**
- **Bell** in the top bar (top right on desktop and mobile): the open count, and the newest open notifications. Each has an **X** to close it for you; it moves to History.
- **Notifications page** (`/notifications`, also in the command palette): **Open** and **History** tabs. Each notification says what's wrong (the service, the client or staff member, when sessions added it, how many sessions use it now) with **Remove service**, **Keep service**, a link to the clients or staff to review, and **X**.
- **Client and staff panes:** a "needs review" box lists those services with Remove and Keep.
- **Filters:** "Service check: Needs review" on Clients and Staff. Deep links `/clients?services=review` and `/staff?services=review` open on them.

**Closing:** a notification closes for everyone when it is resolved: Remove, Keep, a new session using the service again, or the profile going away. **X** closes it only for you; it stays open for others and the service still shows the warning. Both kinds are kept in **History**, with who resolved it and when, or when you closed it.

## Data model (`apps/api/migrations/0012_service_reviews.sql`)
- `client_services` / `staff_services` gain `source` (`user` | `sessions`), `session_count` and `last_session_at`. Rows the report fill added (no `created_by`) became `sessions`. A person adding a service, or **Keep**, makes it `user` (with `created_by`).
- `notifications`: `workspace_id`, `kind` (`service_review`), `subject_type` (`client` | `staff`), `subject_id`, `service_id`, `resolved_at`, `resolution` (`removed` | `kept` | `in_use_again` | `gone`), `resolved_by`, timestamps, `deleted_at`. At most one open per profile and service (partial unique index). Never deleted: it is the history.
- `notification_dismissals`: `(notification_id, user_id, dismissed_at)`: per-user close.
- `clockify/service-usage.ts` recounts usage (sessions matched by Clockify project or user, and task name to service name, trimmed, spaces collapsed, any case) and opens or closes notifications. It runs in the sync transaction, after the report fill, and after every service change.
- **Full history stored:** `pnpm --filter @vitalhis/api clockify:sync --from 2023-01-01` was run on 2026-12-05 so usage counts cover everything: 29,923 sessions back to 2024-12-30 (the start of Clockify history). After it, all 609 client and 207 staff services were in use: no reviews.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/notifications/summary` | `clients.read` or `staff.read` | `{ open }`: open (unresolved, not closed by me) notifications about profiles I can read. Not audited (a count). |
| POST | `/api/notifications/query` | `clients.read` or `staff.read` | Body `{ status: 'open' \| 'closed' }`. Newest 200: `{ id, kind, createdAt, subject: { type, id, name }, service: { id, name }, link: { source, sessions, lastSessionAt, addedAt } \| null, resolved: { at, resolution, by } \| null, dismissedAt }`, plus `truncated`. Audited (`notifications.viewed`: status and count). |
| POST | `/api/notifications/:id/dismiss` | `clients.read` or `staff.read` | Closes it for me. 404 if not visible. Idempotent. Audited (`notification.dismissed`). |
| POST | `/api/clients/:id/services/:serviceId/review` | `clients.edit` | Body `{ action: 'remove' \| 'keep' }`. Returns the client. 404 if the service isn't on the client. |
| POST | `/api/staff/:id/services/:serviceId/review` | `staff.edit` | Same for staff; returns the member. |

Every service now carries `source`, `sessions`, `lastSessionAt`, `needsReview` and `addedBy` in `GET /api/clients/:id`, `POST /api/clients/query` and `GET /api/staff`. Clients filter field `serviceCheck` (`needs_review`) with a facet count.

## Access & audit
- Owners and admins see notifications (the Staff role has neither read permission). Each user only sees notifications about clients if they have `clients.read`, and about staff if they have `staff.read`.
- Notifications tie a client to a service (PHI): every list read is audited with counts only; the summary count is not.
- Remove / Keep audit as `client.updated` or `staff.updated` with `{ changed: ['services'], via: 'review', review, serviceId, added, removed, notificationId }`. Services the sync adds audit per profile with `via: 'sync'`; the sync's `clockify.sync.succeeded` metadata adds `clientServicesAdded`, `reviewsOpened`, `reviewsResolved`. No names in any metadata.

## Notes
- The sync only looks at the sessions it fetched (the lookback window) to **add** services (clients only), but usage is recounted over all stored sessions, so an old correction still flags.
- Remove soft-deletes the service; sessions using it later don't bring it back. Add it by hand to restore it.
- No email or push for these notifications: the bell refreshes every minute and after any change in the app. [Team chat](../chat/README.md) and [personal notifications](../my-notifications/README.md) have phone alerts.
