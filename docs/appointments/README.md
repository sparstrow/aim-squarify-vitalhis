# Appointments (Clockify sync)

## Overview
Sessions logged in Clockify are pulled from Clockify's **detailed report** API into Postgres and shown on the **Appointments** page (`/appointments`). Clockify stays the system of record: staff keep logging time there, and the app holds a read copy it can search, filter and total.

Mapping: Clockify **project = client**, **task = service**, **user = staff**. **Location** comes from a time-entry custom field (currently named "Location" in Clockify), chosen by id with `CLOCKIFY_LOCATION_FIELD_ID`; **room** likewise from the "Room no." field (`CLOCKIFY_ROOM_FIELD_ID`). Only one workspace (Aim OT) is synced; the separate Mississauga workspace was never used.

Screen: a date range picker (presets on the left — Today, Yesterday, This week, Last week, Past two weeks = last week + this week, This month, Last month, This year, Last year — and a two-month calendar for a custom range, applied with Apply; up to a year), location and room filters (All, each value, "Not set"; each shown only when its field is configured; rooms sorted naturally, so Room 2 before Room 10), search across client, service and staff, a totals line for the whole filter (sessions, hours, billable amount), and a newest-first table with a sync indicator and **Sync now**. Columns: date (time beneath), client (service beneath), staff, location, room (muted **Not set** badge when empty), billable / non-billable, tags, duration, amount (— when non-billable). Time and service get their own columns only on 2xl screens; on narrower screens staff, room, tags and billable hide in steps.

The page fills the window: the header, filters and pagination stay put and only the table rows scroll (sticky column headers). Pagination bar: "1–100 of N appointments", rows per page (100 / 200 / 500, remembered), page picker, previous / next. Any filter change goes back to page 1.

States: Clockify not connected; waiting for the first sync; loading; no results (with "Clear filters"); load error with retry; last sync failed (tooltip with the reason, data stays visible); no access.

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
| POST | `/api/appointments/query` | `appointments.read` | Body: `from`, `to` (ISO, max ~1 year), optional `search`, `location` and `room` (a name, case-insensitive, or `null` for not set), `page` (from 1), `pageSize` (100, 200 or 500). POST so search text (possibly a client name) never lands in URLs or access logs. Offset pagination, ordered by `(start_at, id)` newest first; `summary` (count, hours, billable amount) comes with every page and gives the page count. Only configured workspaces are returned. |
| GET | `/api/appointments/filter-options` | `appointments.read` | `{ location, room }`, each `{ enabled, values: [{ name, count }], notSetCount }` over all synced sessions (all time). Names and counts only, no client data, so not audited. `enabled: false` when that field isn't configured. |
| GET | `/api/clockify/sync-status` | `appointments.read` | Per workspace: last run and last success. Runs stuck "running" for 30 min show as interrupted. |
| POST | `/api/clockify/sync` | `clockify.sync` | Queues a sync now (202). 409 `not_configured` if Clockify isn't set up. |

The list returns only what the table shows (including tag names): no descriptions/notes, no rates, no Clockify ids.

## Access & audit
- **Roles:** owner and admin have `appointments.read` and `clockify.sync`. Staff have neither yet; once app users are linked to Clockify users, staff can get a "their own sessions" permission.
- **Audited:** every appointments read (`appointments.viewed`: row count, page, date range, location and room filter kinds (`all` / `not_set` / `one` — never the name), whether a search was used — never the search text), sync requested, sync succeeded (counts), sync failed.
- The Clockify API key is server-only. Error messages from Clockify are never passed through.
- Filters (range, location, room, rows per page) persist in `localStorage` key `vitalhis.appointments.filters`; search text is never stored. A saved location or room that no longer exists (or "Not set" once every session has one) falls back to all.

## Configuration (`apps/api/.env`)
`CLOCKIFY_API_KEY`, `CLOCKIFY_WORKSPACE_IDS` (comma-separated), `CLOCKIFY_SYNC_CRON`, `CLOCKIFY_SYNC_LOOKBACK_DAYS`, `CLOCKIFY_DEFAULT_CURRENCY`, `CLOCKIFY_LOCATION_FIELD_ID`, `CLOCKIFY_ROOM_FIELD_ID`, `CLINIC_TIME_ZONE`, and `CLOCKIFY_API_URL` / `CLOCKIFY_REPORTS_URL` for regional Clockify endpoints.

## Notes / not yet built
- Edits older than the lookback window are only picked up by a manual backfill. A nightly deep sync could be added if that matters.
- Locations and rooms are filled in Clockify; the app is read-only. A value filled on an entry older than the lookback window needs a backfill to show.
- Rooms are free text from Clockify, not linked to a rooms table in our database (none exists yet).
- No per-client or per-staff filters beyond search, no export, no sorting other than newest first.
