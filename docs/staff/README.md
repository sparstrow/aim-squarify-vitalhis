# Staff

## Overview
Staff are the people who log sessions in Clockify. Clockify's users API doesn't return **limited members**, so staff are found from the **detailed report** instead: every time entry carries the user's id and current name.

Screen: **Staff** (`/staff`), with **Cards** (default) and **List** views switched from the toolbar (remembered per browser in `localStorage` under `vitalhis.staff.layout`). Both views share the same Active / Inactive / All tabs, search, Filter / Advanced, Group by status, sort, saved Views and Export. **Cards** shows a responsive grid of profile cards (initials avatar, status badge, services offered, recent sessions/hours and next/last session) where one tap opens the full profile (`/staff/:id`); grouped views show collapsible headed sections. **List** shows the [table toolkit](../table-toolkit/README.md) with Display (density, column picking, freezing), keyboard shortcuts, bulk select with **Mark active** / **Mark inactive**, and the side details pane. Name cells carry the status badges (Last day, Starts, No new clients, Not bookable; see [staff-profile](../staff-profile/README.md)), and Filter has **Booking** (Open / No new clients / Not bookable) and **Leaving** (Leaving soon = last day within 30 days, or Last day passed). Columns: name, status, services offered, app account, last and next session, sessions and hours in the last 30 days; each one sorts and filters. The ~80 rows are loaded once and filtered in the browser.

**Details pane (List view):** click a row (or Enter on it) to open a pane beside the table, as on Clients: status, app account, services offered (multi-select with **Reset** / **Save services**), last and next session, hours in the last 30 days, the next 5 upcoming sessions and the 10 most recent (date, time, client, service). Esc or the close button shuts it. Users without `staff.edit` see it read-only.

**Profile:** click a card in Cards view, double-click a row in List view, or press **View profile** in the pane, to open the full staff profile (`/staff/:id`) with Overview, Schedule, Availability, Services, Time off and Access tabs. See [staff-profile](../staff-profile/README.md).

## Missing information
What scheduling needs to know about a therapist and nobody has filled in, in one list like the one for [clients](../clients/README.md#missing-information): `STAFF_MISSING` and `staffMissing()` in `packages/shared/src/staff-missing.ts`. It's worked out from the staff record, so the page, the profile and the export use the same function.

| Item | Missing when |
|---|---|
| Services offered | none |
| Availability | no approved hours in effect today or starting later |
| Weekly hours goal | neither a least nor a most |
| Where they work | no settings picked (only while the clinic setting is on) |
| Gender | not set |

- Nothing counts as missing for people who are inactive, Not bookable or past their last day.
- **Staff page:** columns **Missing info** (sorts by how many), **Availability** (weekdays of the hours in effect, or the next ones) and **Weekly hours goal**; Booking, Gender, Where they work, Job title, Joined the clinic and Last day under Display. Each has a filter except Job title. Cards show a "N missing" badge. All are in the Excel export.
- **Profile, Overview tab:** the **Missing information** card; clicking an item opens the tab or pop-up where it's filled in (`apps/web/src/components/missing-info.tsx`).
- Which things count is clinic policy, kept in code for now; it could become a setting.

## Where staff come from
- **Every Clockify sync** (scheduled, manual, CLI) upserts staff from the entries it fetched, inside the same transaction as the sessions. New staff start **active**.
- **Renames:** a staff member is keyed on their **Clockify user id**, which never changes. Clockify reports carry the user's *current* name on every entry, so after a rename the next sync that fetches any of their entries updates the name. A name is only replaced by one read from a newer-or-equal session (`name_seen_at`), so a backfill of old history never overwrites a newer name. Someone renamed in Clockify who hasn't logged a session in the sync window keeps their old name until they do (or until `staff:discover` is run over a range that includes their sessions).
- **Older history:** `pnpm --filter @vitalhis/api staff:discover --from 2023-01-01 [--to …]` reads the detailed report over the range (same 26-day chunks as the sync) and adds anyone not seen yet. It does **not** store those sessions; only the sync does. Run once on 2026-12-05 from 2023-01-01: 34,552 entries read, 81 staff.
- **Active list:** Clockify can export its members as CSV (`Name,Status`). `pnpm --filter @vitalhis/api staff:import-active <csv> [--dry-run]` makes every name listed with status `active` active and everyone else inactive. Names must match Clockify exactly (e.g. `Lauren ( OTA/SBT)`); listed names with no staff are reported. Applied on 2026-12-05: 43 active, 38 inactive, 0 unmatched.
- **On the page:** users with `staff.edit` mark staff active or inactive, one at a time or in bulk. The sync never changes `active`.

## Services offered
The **Services offered** column lists the client services a staff member gives. With `staff.edit`, click the cell to tick services in a searchable list; the change saves when the list closes. Only active client services can be added; internal time (admin, IT) isn't a service. Removing one keeps a soft-deleted row, so a later fill doesn't add it back.
- **Filled from the report:** `pnpm --filter @vitalhis/api services:fill --from 2023-01-01 [--to …] [--dry-run]` reads the detailed report over the range and adds every service each staff member logged, and every service each client was logged under (clients' **services taken**, see [clients](../clients/README.md)). It only adds. Task names are matched to services case-insensitively; fees (`Cancellation Fee …`, `Late Pick-up`) and internal time are skipped, and task names with no live service (renamed or deleted in Clockify) are counted, not added. Run on 2026-12-05 from 2023-01-01: 29,861 entries, 207 services added across 79 staff and 609 across 282 clients, 3 unmatched task names.
- Every Clockify sync also adds the services its sessions use (never removes). Each service shows where it came from, and services added by sessions that no session uses any more are flagged for review: see [notifications](../notifications/README.md).

## Linking staff to app accounts
The **App account** column links a staff member to someone who signs in to VitalHIS. An account with the **Staff** role then sees, on Appointments, only the sessions of the staff it is linked to, with no amounts or billable totals. It can't edit, see Clients, Services or Staff. Owners and admins see everything whether linked or not.
- Pick the account in the row's dropdown (`staff.edit` and `users.manage`); **Not linked** removes it. Accounts the person may not change (Owner, or a role with dollar values they don't see) are greyed out and refused by the server. It takes effect on the account's next request.
- One account can be linked to several staff (e.g. someone with two Clockify accounts); a staff member has at most one account.
- A Staff account with nothing linked sees "Your account isn't linked to Clockify yet" on Appointments.
- Accounts are still created with `pnpm --filter @vitalhis/api user:create` (role `staff`).

## Data model (`apps/api/migrations/0009_staff.sql`)
- `staff`: `workspace_id`, `clockify_user_id` (unique together), `name`, `name_seen_at`, `active` (default true), `created_at` / `updated_at` / `deleted_at`. The migration fills it from the sessions already synced and allows `table_views.table_key = 'staff'`.
- `staff.user_id` → `users` (`0010_staff_user_link.sql`), nullable; partial index for the scoping lookup.
- `staff_services` (`0011_staff_services.sql`): `staff_id`, `service_id` (primary key together), `created_by`, timestamps, `deleted_at` — same shape as `client_services`.
- Last / next session and the 30-day counts are computed from `clockify_time_entries` on read (index on `clockify_user_id, start_at`).

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/staff` | `staff.read` | `{ staff: [{ id, clockifyUserId, name, active, firstSessionAt, lastSessionAt, nextSessionAt, recentSessions, recentSeconds, user: { id, name } \| null, services: [{ id, name }], hoursSchedules: [{ startsOn, endsOn, days }], … }] }`, sorted by name. `days` are the ISO weekdays with approved hours. |
| GET | `/api/staff/:id/sessions` | `staff.read` | `{ recent (10, newest first), upcoming (5, soonest first) }`, each `{ id, startAt, endAt, durationSeconds, clientName, serviceName }`. Names clients, so audited (`staff.sessions_viewed`: counts only). 404 if the staff member is gone. |
| PUT | `/api/staff/:id/services` | `staff.edit` | Body `{ serviceIds }` (≤ 100), replaces the set. New picks must be active client services; one already there may stay. 400 `bad_choice` otherwise. No-op (no audit) when unchanged. Returns the member. |
| GET | `/api/staff/linkable-users` | `staff.edit` + `users.manage` | `{ users: [{ id, name, email, role }] }`: active app accounts, for the picker. |
| PUT | `/api/staff/:id/user` | `staff.edit` + `users.manage` | Body `{ userId \| null }`. Links or unlinks. 403 `owner_only` / `billing_only` when the current or new account isn't one the person may change (`canManageAccount`). 404 if the staff member or account is gone or turned off. No-op (no audit) when unchanged. Returns the member. |
| PATCH | `/api/staff/:id` | `staff.edit` | Body `{ active }`. Returns the member. No-op (no audit) when unchanged. |
| POST | `/api/staff/bulk-update` | `staff.edit` | Body `{ ids (1–500), active }`. One transaction; a missing id (404) changes nothing. Returns `{ updated, unchanged }`. |

## Access & audit
- `staff.read` / `staff.edit`: owner and admin. The staff role has neither; it has `appointments.read_own` (see [appointments](../appointments/README.md)).
- Staff names and session counts are workforce data with no client named, so reading the list isn't audited.
- Audited: `staff.sessions_viewed` (`{ recent, upcoming }` counts) when the pane loads sessions; `staff.updated` per change (`{ changed: ['active'], active, via? }`, `via` = `bulk` or `import`; links: `{ changed: ['user'], userId, previousUserId }`; services: `{ changed: ['services'], added, removed, via? }`, `via` = `report` from the fill), `services.filled_from_report` (`{ via, entries, matched, fees, unmatchedNames, clientsUpdated, clientServicesAdded, staffUpdated, staffServicesAdded }`), `staff.bulk_updated` (`{ requested, updated, active }`), `staff.discovered` (`{ fetched, seen, added, renamed }`), `staff.status_imported` (`{ listed, activated, deactivated, unmatched }`). The sync's `clockify.sync.succeeded` metadata now includes `staff`, `staffAdded`, `staffRenamed`. No names in any audit metadata.

## Notes
- New people appear as active on their first synced session; mark former staff inactive here or re-import Clockify's member list.
- Shared accounts (e.g. "Aim Admin", "Aim Pediatric Therapy") are staff rows like any other; they're inactive after the import.
