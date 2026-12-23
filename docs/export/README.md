# Excel export

## Overview
An **Export** button on every table downloads it as an Excel (`.xlsx`) file: **Clients**, **Staff**, **Appointments**, **Services**, **Locations** (the rooms table of a location or unit), **Notes**, **Audit log** and **Roles & access**.

- **Visibility:** shown only to accounts with the **Export to Excel** permission (`data.export`).
- **Dialog:** clicking **Export** opens a dialog to pick which rows to include:
  - **Selected rows:** the rows currently ticked (disabled when nothing is ticked).
  - **This page:** Clients only, since the Staff table isn't paged.
  - **All rows in this view:** every row matching the current tab, search, filters, grouping and sort.
- **Columns:** writes the currently visible columns in their on-screen order.
  - **Clients:** adds **Archived in Clockify** right after **Client** when any exported client is archived. **Price group** is included only when the account has billing access (`billing.read`).
  - **Staff:** adds **Full name** right after **Name**.
- **PHI warning & download:** the dialog warns that the file holds protected health information (PHI) and that the download is recorded in the audit log. Clicking **Export N rows** (disabled when there are 0 rows) downloads `clients-YYYY-MM-DD.xlsx` or `staff-YYYY-MM-DD.xlsx`.
- **Server-built:** the `.xlsx` workbook is generated on the server with `write-excel-file` (`write-excel-file/node`, 4.x) from server data.

### The other tables
| Table | Rows you can pick | What the file holds |
|---|---|---|
| Appointments | Selected rows, This page, All rows in this view | Visible columns in on-screen order. **Amount** only with billing access; **Status** omits "(Billable)" / "(Non-Billable)" without `billing.status`. |
| Recurring sessions | Selected rows, This page, All rows in this view | Visible columns: client, day, times, service, therapist, location, room, dates and checks. |
| Services | Selected rows, All rows in this view | Visible columns, including price group rates with billing access. |
| Location rooms | The rooms on screen | The rooms table for the week on screen. |
| Notes | Every note matching the filters (the screen stops at 200) | Record, type, appointment time (appointment notes only), note, author, date, status and, for invalid notes, who marked them and why. |
| Audit log | Events loaded on screen, or all matching the filters in the chosen order, up to 10,000 | When, user, event, result, record, IP address. |
| Roles & access | Everything saved (unsaved ticks are left out) | Two sheets: permissions, and create/read/update/delete. |

The PHI warning is left out of the dialog for Services, Location rooms, Audit log and Roles & access, which name no clients.

## Data model (`apps/api/migrations/0047_data_export.sql`)
- No new tables.
- Migration `0047_data_export.sql` seeds `('owner', 'data.export')` and `('admin', 'data.export')` in `role_permissions` (`ON CONFLICT DO NOTHING`).
- Shared contract (`packages/shared/src/export.ts`):
  - `EXPORT_SCOPES`: `'selected' | 'page' | 'all'`, capped at `EXPORT_MAX_ROWS` (`10_000`).
  - `CLIENT_EXPORT_COLUMNS`: `name`, `careStatus`, `priceGroup`, `services`, `lastSession`, `nextSession`.
  - `STAFF_EXPORT_COLUMNS`: `name`, `status`, `services`, `account`, `lastSession`, `nextSession`, `sessions`, `hours`.
  - `clientsExportSchema` and `staffExportSchema` validate scope, unique ordered `columns`, and `ids` (or `query` for Clients `scope: 'all'`).

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/api/clients/export` | `clients.read` + `data.export` | Body (`clientsExportSchema`): `{ scope: 'selected' \| 'page', columns, ids }` or `{ scope: 'all', columns, query }` (`clientsQuerySchema`, `page` and `pageSize` ignored). POST body keeps search/filter text out of URLs. Without `billing.read`, asking for the price group column or filtering by price is refused (403). Returns `clients-YYYY-MM-DD.xlsx`. |
| POST | `/api/appointments/export` | an appointments read permission + `data.export` | `appointmentsExportSchema`: ids, or the table's query for `all`. Own-sessions accounts get only their sessions; `amount` needs `billing.read`. |
| POST | `/api/services/export` | `services.read` + `data.export` | `servicesExportSchema`: ids and columns; `rate:<priceGroupId>` needs `billing.read`. |
| POST | `/api/locations/export` | `locations.read` + `data.export` | `roomsExportSchema`: location, unit or null, Monday of the week. |
| POST | `/api/notes/export` | a notes read permission + `data.export` | `notesExportSchema`: the page's filters. Only record types the account can read. |
| POST | `/api/audit-events/export` | `audit.read` + `data.export` | `auditExportSchema`: loaded event ids, or `scope: 'all'` with the page's optional `query`, up to 10,000. |
| POST | `/api/roles/export` | `users.manage` + `data.export` | No body. |
| POST | `/api/staff/export` | `staff.read` + `data.export` | Body (`staffExportSchema`): `{ scope, columns, ids }`. Since the Staff table is filtered in the browser, every scope sends `ids` in on-screen order. Returns `staff-YYYY-MM-DD.xlsx`. |

## Access & audit
- **Permission:** `data.export` (**Export to Excel**) in `packages/shared/src/rbac.ts`. Granted to **Owner** and **Admin** by default; other roles can be given it on **Roles & access**.
- **Server enforcement:** every export route requires `data.export` in addition to the table's own read permission, and returns only what that account can see on screen.
- **Audited:**
  - `clients.exported`: records row count, `scope`, and exported column names (`columns`), never client names.
  - `staff.exported`: records row count, `scope`, and exported column names (`columns`), never staff names.
  - `appointments.exported`, `services.exported`, `rooms.exported`, `notes.exported`, `audit.exported`, `roles.exported`: the same, ids and counts only; never names, note text, search text or filter values.

## Notes
- Exports are capped at `10,000` rows (`EXPORT_MAX_ROWS`).
