# Excel export

## Overview
An **Export** button on the **Clients** (`/clients`) and **Staff** (`/staff`) pages downloads the table as an Excel (`.xlsx`) file. Only those two tables support export.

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
| POST | `/api/staff/export` | `staff.read` + `data.export` | Body (`staffExportSchema`): `{ scope, columns, ids }`. Since the Staff table is filtered in the browser, every scope sends `ids` in on-screen order. Returns `staff-YYYY-MM-DD.xlsx`. |

## Access & audit
- **Permission:** `data.export` (**Export to Excel**) in `packages/shared/src/rbac.ts`. Granted to **Owner** and **Admin** by default; other roles can be given it on **Roles & access**.
- **Server enforcement:** both export routes require `data.export` in addition to `clients.read` or `staff.read`. `priceGroup` requires `billing.read`.
- **Audited:**
  - `clients.exported`: records row count, `scope`, and exported column names (`columns`), never client names.
  - `staff.exported`: records row count, `scope`, and exported column names (`columns`), never staff names.

## Notes
- Only the **Clients** and **Staff** tables can be exported.
- Exports are capped at `10,000` rows (`EXPORT_MAX_ROWS`).
