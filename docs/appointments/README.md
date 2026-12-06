# Appointments (Clockify sync)

## Overview
Sessions logged in Clockify are pulled from Clockify's **detailed report** API into Postgres and shown on the **Appointments** page (`/appointments`). Clockify stays the system of record: staff keep logging time there, and the app holds a read copy it can search, filter and total.

Mapping: Clockify **project = client**, **task = service**, **user = staff**. **Location** comes from a time-entry custom field (currently named "Location" in Clockify), chosen by id with `CLOCKIFY_LOCATION_FIELD_ID`; **room** likewise from the "Room no." field (`CLOCKIFY_ROOM_FIELD_ID`). Only one workspace (Aim OT) is synced; the separate Mississauga workspace was never used.

Screen: status tabs (**All**, **Billable**, **Non-billable**) with counts across the filtered set, search across client, service and staff (`/`), date range picker (presets on the left — Today, Yesterday, This week, Last week, Past two weeks = last week + this week, This month, Last month, This year, Last year — and a two-month calendar for a custom range, applied with Apply; up to a year), **Filter** dropdown (client, service, staff, location and room when configured, billable — values with live counts; rooms sorted naturally), **Advanced** filter sheet (Match All/Any, operators, 1-level nested groups, duration in minutes, date in clinic time zone, debounced live count preview), **Group by** (Client, Service, Staff, Location, Room, Date, Billable) with collapsible group headers showing whole-set counts and total hours + Collapse/Expand all, **Display** (Compact / Standard / Comfortable density, column visibility, drag and keyboard Up/Down reordering, left/right column freezing, reset), **Views** (server-side per-user saved views with default view auto-load), and a sync indicator with **Sync now**. Active filters appear as removable chips below the toolbar with **Clear all**. Full keyboard navigation is available (`?` opens the shortcuts dialog; see [`docs/table-toolkit/README.md`](../table-toolkit/README.md)).

The page fills the window: the header, filters and pagination stay put and only the table rows scroll (sticky column headers). Pagination bar: "1–100 of N appointments", rows per page (100 / 200 / 500, remembered), page picker, previous / next. Any filter change goes back to page 1.

States: Clockify not connected; waiting for the first sync; loading; no results (with "Clear filters"); load error with retry; last sync failed (tooltip with the reason, data stays visible); no access.

## Viewing and editing a session
Clicking a row (or Enter on it) slides in a details pane beside the table with the session's details: client, service, time, date, staff, location, room, billing and tags. On large screens (≥1024px) the pane sits next to the table and squeezes it; on smaller screens it slides over the page. Esc or **Close** shuts it. Users with `appointments.edit` get **Edit**, which opens the edit form in a sheet over the page; **Save changes** writes to Clockify.

Editable: client (searchable list of Clockify projects), service (that client's tasks), date, start, end and duration (kept in sync: changing the start keeps the duration and moves the end; changing the end, or picking a duration, updates the other; an end at or before the start means the next day), location, room (free text with suggestions from values already in use), tags, billable. Not editable here: staff (Clockify can't move an entry to another user) and notes/description (never shown; kept as is).

How a save works (`PATCH /api/appointments/:id`):
1. The chosen client, service and tags are checked against Clockify's lists (cached for 5 minutes, refreshed once if an id isn't found).
2. The entry is read fresh from Clockify. If it is **locked** (approved or in a locked period) the save is refused. If it **changed in Clockify since our last sync** (times, client, service, billable, tags, notes or any custom field), the save is refused with "Changed in Clockify" and a sync is queued, so nobody overwrites someone else's edit.
3. Clockify replaces the whole entry on update, so the request sends everything: the edited fields, the existing notes, and every existing custom field (e.g. Outstanding Balance) unchanged except location and room. A cleared location/room is sent as blank.
4. Only after Clockify accepts it is our copy updated (names, times, tags, location, room; amount recomputed from the existing rate), in one transaction with the audit event. Its `source_hash` is blanked so the next sync rewrites the row from Clockify's own data, and a sync is queued 20 seconds later.

If Clockify refuses or can't be reached, nothing changes here and the panel shows why. Saving with no changes does nothing. Fields not being changed are sent back exactly as Clockify has them (location and room are only written when they change). A session whose client or service has since been archived in Clockify can still be edited; only a *newly* picked client, service or tag must be active.

## Bulk edit
Users with `appointments.edit` get a checkbox column. Tick rows (Shift-click ticks a range; the header box ticks the whole page), then **Edit sessions** opens a right-hand panel. Each field has a switch, and only the fields switched on are changed; everything else on each session stays as it is:
- **Billable:** billable or non-billable.
- **Client & service:** moves every selected session to that client (and service, or none).
- **Location / Room:** sets a value, or clears it when left empty.
- **Tags:** add these tags, remove these tags, or replace all tags with these (none = remove all).

**Update N sessions** sends `POST /api/appointments/bulk-update`. Each session goes through exactly the single-edit path above (fresh read, locked and changed-in-Clockify checks, full write, local update, its own `appointment.updated` audit event marked `bulk: true`), four at a time. One session failing doesn't stop the rest. The panel then shows how many were updated, already set, or not changed, with the reason for each failure; failed sessions stay ticked so they can be retried. Sessions still running in Clockify are skipped. Selection clears when the page or filters change. One sync is queued after the batch.

## Bulk delete
Users with `appointments.delete` get **Delete** next to **Edit sessions** when rows are ticked. A dialog lists every selected session (date, time, duration, client, staff) and **Delete N sessions** stays disabled until "I understand … permanently deleted in Clockify" is ticked, because Clockify has no undo.

`POST /api/appointments/bulk-delete` handles each session on its own, four at a time:
1. The entry is read fresh from Clockify. A **locked** session, or one **changed in Clockify since our last sync**, is not deleted (the same check as editing), so nobody deletes something they haven't seen.
2. It is deleted in Clockify. Only then is our copy marked removed (`deleted_in_source_at`), in one transaction with its `appointment.deleted` audit event. Rows are never hard-deleted here, so the audit trail keeps pointing at them.

The dialog then shows how many were deleted and why any weren't; those stay ticked. Clockify answers 400 (not 404) when asked for an entry that's been deleted; the client maps that to "no longer exists".

## Data model (`apps/api/migrations/0002_clockify_time_entries.sql`, `0003_entry_location.sql`, `0004_entry_room.sql`)
| Table | Purpose |
|---|---|
| `clockify_workspaces` | Synced workspaces; name refreshed from Clockify each sync. |
| `clockify_time_entries` | One row per Clockify entry, unique on `(workspace_id, clockify_id)`. Names, times, duration, billable, rate and amount in cents, currency, tags, the raw entry (`raw`) and its hash (`source_hash`). `location` and `room` are derived from the raw entry (see Sync). `deleted_in_source_at` is set when the entry disappears from Clockify and cleared if it returns. **PHI.** |
| `clockify_sync_runs` | One row per workspace per sync: trigger, window, status, counts, a safe error message. |

pg-boss keeps its queue in its own `pgboss` schema in the same database.

## Sync
- **Schedule:** every 15 minutes (`CLOCKIFY_SYNC_CRON`, clinic time zone `CLINIC_TIME_ZONE`), via pg-boss. The queue allows one queued and one running sync, so extra requests collapse. An advisory lock per workspace also stops the CLI and the schedule from overlapping.
- **Window:** each run re-reads the last 60 days to tomorrow (`CLOCKIFY_SYNC_LOOKBACK_DAYS`). Requests go in 26-day chunks, each padded by 2 days on both sides (30 days per request), in pages of 1,000. 429 and 5xx responses are retried with backoff.
- **Clockify quirks handled** (found against real data):
  - The report API snaps a range to whole calendar days in the workspace time zone, so it returns more or less than the exact instants asked for. The 2-day padding guarantees the window is fully covered before anything is judged removed.
  - Some plans refuse report ranges longer than about a month ("subscription plan doesn't support the selected date range" — Mississauga's plan). Requests stay at 30 days, and a refused range is split in half and retried.
  - Clockify returns the same entry with object keys and array items (e.g. `customFields`) in a different order between calls. Change detection hashes a canonical form (sorted keys and items), so unchanged entries aren't rewritten.
- **Changes:** upserted by Clockify id. Rows whose raw entry hasn't changed aren't rewritten. Entries in the window that Clockify no longer returns are marked removed, never hard-deleted. Malformed entries are skipped (and counted on the run) but never marked removed.
- **Location and room:** after each sync, every row in the workspace gets `location` and `room` re-derived from `raw.customFields` for `CLOCKIFY_LOCATION_FIELD_ID` / `CLOCKIFY_ROOM_FIELD_ID`: trimmed, inner whitespace collapsed, empty → `NULL` ("Not set"). Because it runs over all rows, changing the field id or filling in a location in Clockify (within the lookback window) is reflected on the next sync. Renaming the field in Clockify changes nothing — it's matched by id. Values are grouped case-insensitively; the most used spelling is shown.
- **Failure:** a failed run changes no data; the run records a fixed, PHI-free message (bad key, workspace not found, rate limit, Clockify down, unexpected).
- **Backfill / manual:** `pnpm clockify:sync --from 2025-01-01` (optionally `--to`). `pnpm clockify:sync --list` shows the workspaces the key can see; `--fields` lists the configured workspaces' custom fields and their ids.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/api/appointments/query` | `appointments.read` or `appointments.read_own` | Body: `from`, `to` (ISO, max ~1 year), optional `search`, `location` and `room` (legacy; still supported), `tab` (`all \| billable \| non_billable`), `filter` (validated filter tree over `client`, `service`, `staff`, `location`, `room`, `billable`, `duration`, `date`), `groupBy` (`none \| client \| service \| staff \| location \| room \| date \| billable`), `sort` (`start \| client \| service \| staff \| duration \| amount`, `asc \| desc`), `page` (from 1), `pageSize` (100, 200 or 500). POST so search text and filter values (possibly client names) never land in URLs or access logs. Returns `summary`, `tabCounts` (same filter minus tab), and `groups` (when grouped, whole-set totals capped at 500). Only configured workspaces are returned. |
| POST | `/api/appointments/facets` | `appointments.read` or `appointments.read_own` | Body: `{ from, to }` (same range rules). Returns `{ client, service, staff, location, room }`, each `[{ value: string \| null, count }]` for the Filter dropdown. Lists client names, so audited (`appointments.facets_viewed`). |
| GET | `/api/appointments/filter-options` | `appointments.read` or `appointments.read_own` | `{ location, room }`, each `{ enabled, values: [{ name, count }], notSetCount }` over all synced sessions (all time). Names and counts only, no client data, so not audited. `enabled: false` when that field isn't configured. |
| GET | `/api/clockify/sync-status` | `appointments.read` or `appointments.read_own` | Per workspace: last run and last success. Runs stuck "running" for 30 min show as interrupted. |
| GET | `/api/appointments/:id` | `appointments.read` | One session for the details pane and edit form, with the Clockify ids the form needs (project, task, tags) and `locked`. Audited (`appointment.viewed`). |
| GET | `/api/appointments/edit-options?workspaceId=` | `appointments.edit` | `{ clients, tags }` from Clockify (active only). Client names are PHI: audited (`appointments.edit_options.viewed`, counts only). |
| GET | `/api/appointments/edit-options/services?workspaceId=&clientId=` | `appointments.edit` | `{ services }`: the client's active tasks. |
| PATCH | `/api/appointments/:id` | `appointments.edit` | Body: the full editable state `{ projectId, taskId, start, end, billable, tagIds, location, room }` (≤ 24 h). Writes to Clockify, then our copy; returns the updated session. 409 `changed_in_clockify` / `locked`, 400 `bad_choice`, 404, 502 `clockify_failed`. |
| POST | `/api/appointments/bulk-update` | `appointments.edit` | Body: `{ ids: uuid[] (1–500), changes }`; `changes` has any of `billable`, `client: { projectId, taskId }`, `location` / `room` (`null` clears), `tags: { mode: add \| remove \| replace, tagIds }`. New choices are checked once up front (400 `bad_choice`). Returns `{ updated, unchanged, failed, results: [{ id, status, code?, message? }] }` in request order; per-session codes: `locked`, `changed_in_clockify`, `not_found`, `running`, `clockify_failed`. |
| POST | `/api/appointments/bulk-delete` | `appointments.delete` | Body: `{ ids: uuid[] (1–500) }`. Returns `{ deleted, failed, results: [{ id, status: deleted \| failed, code?, message? }] }` in request order; codes `locked`, `changed_in_clockify`, `not_found`, `clockify_failed`. |
| POST | `/api/clockify/sync` | `clockify.sync` | Queues a sync now (202). 409 `not_configured` if Clockify isn't set up. |

The list returns only what the table shows (including tag names): no descriptions/notes, no rates, no Clockify ids.

## Access & audit
- **Own sessions only:** the Staff role has `appointments.read_own` instead of `appointments.read`. Its query, facets, filter options and single-session reads are limited to entries whose Clockify user is a staff member linked to the account ([staff](../staff/README.md)); another session's id reads as 404. Amounts are left out (`amountCents: null`, `billableAmountCents: 0`) and the response carries `own: { linkedStaff }` (0 = not linked yet). Audit metadata adds `scope: 'own' | 'all'`.
- **Roles:** owner and admin have `appointments.read`, `appointments.edit`, `appointments.delete` and `clockify.sync`. Staff have `appointments.read_own` only (below).
- **Audited:** every appointments read (`appointments.viewed`: row count, page, date range, location and room filter kinds, whether a search was used, `tab`, `groupBy`, distinct `filterFields` names only, and `conditionCount` — never search text or filter values), facet reads (`appointments.facets_viewed`: `from` and `to` only), sync requested, sync succeeded (counts), sync failed; opening one session (`appointment.viewed`); loading the edit lists (`appointments.edit_options.viewed`); every save attempt (`appointment.updated`, success or failure with a reason, and the names of the fields changed — never their values); each bulk edit also gets one `appointments.bulk_updated` event (counts requested / updated / unchanged / failed and the field names); every delete attempt (`appointment.deleted`, success or failure with a reason) plus one `appointments.bulk_deleted` per batch (counts only).
- The Clockify API key is server-only. Error messages from Clockify are never passed through.
- Date range preset and page size persist in `localStorage` key `vitalhis.appointments.filters`; non-PHI table display preferences (density, visible columns/order, frozen columns, group by, collapsed groups) persist in `vitalhis.table.appointments`. Search text and filter trees are never stored in `localStorage` (saved views are stored server-side in `table_views`).

## Configuration (`apps/api/.env`)
`CLOCKIFY_API_KEY`, `CLOCKIFY_WORKSPACE_IDS` (comma-separated), `CLOCKIFY_SYNC_CRON`, `CLOCKIFY_SYNC_LOOKBACK_DAYS`, `CLOCKIFY_DEFAULT_CURRENCY`, `CLOCKIFY_LOCATION_FIELD_ID`, `CLOCKIFY_ROOM_FIELD_ID`, `CLINIC_TIME_ZONE`, and `CLOCKIFY_API_URL` / `CLOCKIFY_REPORTS_URL` for regional Clockify endpoints.

## Notes / not yet built
- Edits older than the lookback window are only picked up by a manual backfill. A nightly deep sync could be added if that matters.
- Locations and rooms can be filled in here (saved to Clockify) or in Clockify. A value filled on an entry older than the lookback window needs a backfill to show.
- Rooms are free text from Clockify, not linked to a rooms table in our database (none exists yet).
- No CSV export yet.
