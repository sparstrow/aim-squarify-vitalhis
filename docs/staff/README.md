# Staff

## Overview
Staff are the people who log sessions in Clockify. Clockify's users API doesn't return **limited members**, so staff are found from the **detailed report** instead: every time entry carries the user's id and current name.

Screen: **Staff** (`/staff`), on the shared [table toolkit](../table-toolkit/README.md): Active / Inactive / All tabs, search, Filter / Advanced, Group by status, Display, saved Views, keyboard shortcuts, and bulk select with **Mark active** / **Mark inactive**. Columns: name, status, app account, last and next session, sessions and hours in the last 30 days. The ~80 rows are loaded once and filtered in the browser.

## Where staff come from
- **Every Clockify sync** (scheduled, manual, CLI) upserts staff from the entries it fetched, inside the same transaction as the sessions. New staff start **active**.
- **Renames:** a staff member is keyed on their **Clockify user id**, which never changes. Clockify reports carry the user's *current* name on every entry, so after a rename the next sync that fetches any of their entries updates the name. A name is only replaced by one read from a newer-or-equal session (`name_seen_at`), so a backfill of old history never overwrites a newer name. Someone renamed in Clockify who hasn't logged a session in the sync window keeps their old name until they do (or until `staff:discover` is run over a range that includes their sessions).
- **Older history:** `pnpm --filter @vitalhis/api staff:discover --from 2023-01-01 [--to …]` reads the detailed report over the range (same 26-day chunks as the sync) and adds anyone not seen yet. It does **not** store those sessions; only the sync does. Run once on 2026-12-05 from 2023-01-01: 34,552 entries read, 81 staff.
- **Active list:** Clockify can export its members as CSV (`Name,Status`). `pnpm --filter @vitalhis/api staff:import-active <csv> [--dry-run]` makes every name listed with status `active` active and everyone else inactive. Names must match Clockify exactly (e.g. `Lauren ( OTA/SBT)`); listed names with no staff are reported. Applied on 2026-12-05: 43 active, 38 inactive, 0 unmatched.
- **On the page:** users with `staff.edit` mark staff active or inactive, one at a time or in bulk. The sync never changes `active`.

## Linking staff to app accounts
The **App account** column links a staff member to someone who signs in to VitalHIS. An account with the **Staff** role then sees, on Appointments, only the sessions of the staff it is linked to, with no amounts or billable totals. It can't edit, see Clients, Services or Staff. Owners and admins see everything whether linked or not.
- Pick the account in the row's dropdown (`staff.edit`); **Not linked** removes it. It takes effect on the account's next request.
- One account can be linked to several staff (e.g. someone with two Clockify accounts); a staff member has at most one account.
- A Staff account with nothing linked sees "Your account isn't linked to Clockify yet" on Appointments.
- Accounts are still created with `pnpm --filter @vitalhis/api user:create` (role `staff`).

## Data model (`apps/api/migrations/0009_staff.sql`)
- `staff`: `workspace_id`, `clockify_user_id` (unique together), `name`, `name_seen_at`, `active` (default true), `created_at` / `updated_at` / `deleted_at`. The migration fills it from the sessions already synced and allows `table_views.table_key = 'staff'`.
- `staff.user_id` → `users` (`0010_staff_user_link.sql`), nullable; partial index for the scoping lookup.
- Last / next session and the 30-day counts are computed from `clockify_time_entries` on read (index on `clockify_user_id, start_at`).

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/staff` | `staff.read` | `{ staff: [{ id, clockifyUserId, name, active, firstSessionAt, lastSessionAt, nextSessionAt, recentSessions, recentSeconds, user: { id, name } \| null }] }`, sorted by name. |
| GET | `/api/staff/linkable-users` | `staff.edit` | `{ users: [{ id, name, email, role }] }`: active app accounts, for the picker. |
| PUT | `/api/staff/:id/user` | `staff.edit` | Body `{ userId \| null }`. Links or unlinks. 404 if the staff member or account is gone or turned off. No-op (no audit) when unchanged. Returns the member. |
| PATCH | `/api/staff/:id` | `staff.edit` | Body `{ active }`. Returns the member. No-op (no audit) when unchanged. |
| POST | `/api/staff/bulk-update` | `staff.edit` | Body `{ ids (1–500), active }`. One transaction; a missing id (404) changes nothing. Returns `{ updated, unchanged }`. |

## Access & audit
- `staff.read` / `staff.edit`: owner and admin. The staff role has neither; it has `appointments.read_own` (see [appointments](../appointments/README.md)).
- Staff names and session counts are workforce data with no client named, so reading the list isn't audited.
- Audited: `staff.updated` per change (`{ changed: ['active'], active, via? }`, `via` = `bulk` or `import`; links: `{ changed: ['user'], userId, previousUserId }`), `staff.bulk_updated` (`{ requested, updated, active }`), `staff.discovered` (`{ fetched, seen, added, renamed }`), `staff.status_imported` (`{ listed, activated, deactivated, unmatched }`). The sync's `clockify.sync.succeeded` metadata now includes `staff`, `staffAdded`, `staffRenamed`. No names in any audit metadata.

## Notes
- New people appear as active on their first synced session; mark former staff inactive here or re-import Clockify's member list.
- Shared accounts (e.g. "Aim Admin", "Aim Pediatric Therapy") are staff rows like any other; they're inactive after the import.
