# Table toolkit & keyboard controls

## Overview
A shared, reusable table toolbar, server-side and client-side filter engine, saved views system, and global keyboard navigation layer built with shadcn/ui and Tailwind CSS tokens (Neutral base + Clockify blue primary, light and dark). It powers **Appointments** (`/appointments`), **Clients** (`/clients`), and **Services** (`/services`), and provides the global shortcut registry, `?` reference dialog, and `Ctrl/⌘+K` command palette across the app.

Toolbar controls (left to right):
1. **Status tabs** with live counts across the filtered set (excluding the active tab); `[` / `]` cycle tabs.
2. **Search** (`/` focuses it), page-specific controls (date range on Appointments), **Filter** (two-step field → multi-select values with counts; `F`), and **Advanced** (right-hand sheet with Match All/Any, conditions, 1-level nested groups, Reset, and debounced "Show N …" count preview; `Shift+F`).
3. Right side: result count, **Keyboard shortcuts** button (`⌘?`; not on Clients and Staff), **Group by** (`G`), **Collapse all / Expand all** (when grouped), **Display** (Compact / Standard / Comfortable row density, column visibility, pointer drag + Up/Down keyboard reordering, left/right column freezing, Reset columns), and **Views** (per-user server-side saved views with Default toggle and delete confirmation; `V`).
4. **Filter chips** underneath the toolbar: simple all-AND `is`, `contains` and `between` filters (one per field) render one removable chip per field; any group, Any match, or negation operator renders one **Advanced filter (N conditions)** chip that reopens the sheet, plus **Clear all**.

## One row

On Appointments, Weekly recurring sessions, Clients and Staff every tool is on one row (`ToolRow`, `apps/web/src/components/data-table/tool-row.tsx`), and the page's name and ⓘ are in the top bar (`useTopBarHelp`). It measures itself and, only when it is too narrow, shortens words in a fixed order (`TIGHT`): the number of results, when it last synced, then the labels of the less used tools, and last the space around the tabs. A tool never disappears, and a button without its label keeps it in its tooltip and for screen readers. If even that isn't enough (a small tablet, or Clients as cards on a small laptop), the row wraps. On a phone it wraps as before.

## Every column sorts and filters
- Each column header is a `SortHeader` (`components/data-table/sort-header.tsx`): the name sorts, and the ⓘ sits beside the button.
- The **Filter** menu lists every field. Text fields ask what they **contain**, date and number fields ask **from** / **to** (`range.ts`), and set values are ticked from a list with counts.
- The same applies on Recurring sessions, Staff, Notes, the audit log and a location's rooms. Notes and the audit log filter and sort on the server; Staff, Services and rooms in the browser. The Roles & access grid is a permission matrix and has neither.
- Searches and filter values always travel in a POST body, never in a URL.

## Data model (`apps/api/migrations/0007_table_views.sql`)
| Table | Purpose |
|---|---|
| `table_views` | Per-user saved views (`id`, `user_id → users`, `table_key` in `'appointments' \| 'clients' \| 'services' \| 'staff' \| 'standing_sessions' \| 'calendar_schedule' \| 'calendar_staff' \| 'calendar_clients'`, `name` 1–60 chars, `is_default`, `config` JSONB, `created_at`, `updated_at`, `deleted_at`). A partial unique index (`table_views_one_default_idx`) enforces at most one default view per `(user_id, table_key)` where `deleted_at IS NULL`. **Treated as PHI** (filter values can contain client names), so saved views live in Postgres only and are soft-deleted. |

### Shared filter tree (`packages/shared/src/table-filter.ts`)
- Operators: `is`, `is_not`, `contains`, `not_contains`, `is_empty`, `is_not_empty`, `gt`, `lt`, `between`.
- `condition`: `{ field, op, values }` (`values`: max 50 items, each max 200 chars).
- `group`: `{ match: 'all' | 'any', conditions }` (max 20 conditions).
- `filterTree`: `{ match: 'all' | 'any', items: (condition | group)[] }` (max 20 items, one nesting level only).
- `filterTreeSchema(fields)` restricts field names per table; unknown fields return `400`.
- `apps/api/src/lib/filter-sql.ts` compiles a validated tree to parameterised Postgres SQL using a strict server-side column whitelist (case-insensitive text comparisons, `is_empty` matches `NULL` or `''`, `LIKE` wildcards escaped, all values bound as `$N`, plus `kind: 'custom'` predicate builders for relational `EXISTS`/`NOT EXISTS` filters such as client services).
- `packages/shared/src/evaluate-filter.ts` evaluates the same filter tree in the browser for small in-memory tables (Services, Staff, rooms) and the [calendars](../calendar/README.md#filter), mirroring the SQL compiler's semantics.

### Client-side preferences (`vitalhis.table.<key>`)
`use-table-prefs.ts` persists only non-PHI display state in `localStorage`: `density`, visible `columns` order, `pinned` columns, `groupBy`, and `seen` (column keys already offered, so a column added to a table later shows up once for users with saved prefs instead of staying hidden). A column marked `optional` is offered under **Display** but not shown until someone ticks it. **Filter trees, search text and collapsed groups are never written to `localStorage`**: collapsed groups stay in memory because, grouped by client, their keys are client names.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/table-views?table=` | Table read (`appointments.read`, `clients.read`, `services.read`, `staff.read`; `schedule.plan` for recurring sessions; `appointments.read` or `appointments.read_own` for the calendars) | Lists the signed-in user's non-deleted views for `table`, default first. |
| POST | `/api/table-views` | Table read | Body: `{ table, name, isDefault?, config }`. `config` strictly rejects unknown keys (never search text). Setting `isDefault: true` clears any previous default for that `(user, table)` in the same transaction. |
| PATCH | `/api/table-views/:id` | Table read | Body: `{ name?, isDefault?, config? }`. Own views only (`404` otherwise). |
| DELETE | `/api/table-views/:id` | Table read | Soft-deletes the view (`deleted_at = now()`, `is_default = false`). Own views only (`404` otherwise). |
| POST | `/api/appointments/query` | `appointments.read` | Extended with `tab`, `filter`, `groupBy`, `sort`; returns `tabCounts` and (when grouped) whole-set `groups` (capped at 500). |
| POST | `/api/appointments/facets` | `appointments.read` | Body: `{ from, to }`. Returns `{ client, service, staff, location, room, startTime, endTime }` value buckets with counts for the Filter dropdown; `client` and `staff` also list people with no session in the dates, with 0. |
| POST | `/api/clients/query` | `clients.read` | Extended with `tab`, `filter`, `groupBy` (`priceGroup`, `rateMatch`, `archived`), `sort` (every column); returns `tabCounts` and whole-set `groups` (capped at 500). Legacy `status`/`service`/`priceGroup` params remain supported. |
| POST | `/api/clients/facets` | `clients.read` | Optional body `{ tab? }`. Returns `{ service, priceGroup, rateMatch, priceCheck }` options (ids + labels + client counts; no client names) for the Filter dropdown. |

## Access & audit
- **Ownership & permissions:** every `/api/table-views` route requires the target table's read permission and scopes all queries by `user_id = req.auth.user.id` (another user's view id returns `404`).
- **Audited:**
  - `table_view.created`, `table_view.updated`, `table_view.deleted` — metadata holds `{ table, changed }` (field names only; never view names or config/filter values).
  - `table_views.viewed` — listing your saved views is a PHI read (a view's filter can hold client names); metadata `{ table, count }`.
  - `appointments.viewed` — includes `tab`, `groupBy`, `filterFields` (distinct field names only), and `conditionCount` (never values).
  - `appointments.facets_viewed` — audited with `{ from, to }` only (lists client names, so it is a PHI read).
  - `clients.viewed` — includes `tab`, `groupBy`, `filterFields` (distinct field names only), and `conditionCount` (never values).
  - `clients.facets_viewed` — audited with `{ services, priceGroups }` counts only (no names).

## Keyboard shortcuts (`apps/web/src/lib/shortcuts.ts`)
Single-key shortcuts are automatically ignored while typing in an input/textarea/select/contenteditable element or while any dialog, sheet, popover, or menu is open.

### Global
| Shortcut | Action |
|---|---|
| `⌘ K` / `Ctrl K` | Open command palette (permitted pages, theme toggle, shortcuts, sign out) |
| `?` | Open keyboard shortcuts reference dialog |
| `Shift D` | Toggle light / dark theme |
| `Esc` | Close open dialog, sheet, menu, or panel |

### Tables
| Shortcut | Action |
|---|---|
| `/` | Focus the search box |
| `J` / `↓` | Move focus to the next row (scrolled into view) |
| `K` / `↑` | Move focus to the previous row (scrolled into view) |
| `Enter` | Open the focused row (Appointments & Clients) |
| `X` | Select or deselect the focused row (Appointments & Services, with edit permission) |
| `Shift X` | Select or deselect all rows on the current page (Appointments & Services, with edit permission) |
| `Esc` | Clear row selection and focus |
| `E` | Edit focused appointment (`appointments.edit` required) |
| `Delete` | Delete selected rows (`appointments.delete` required, opens confirmation) |
| `F` | Open Filter menu |
| `Shift F` | Open Advanced filter sheet |
| `G` | Open Group by menu |
| `V` | Open Views menu |
| `[` / `]` | Switch to previous / next status tab |
| `Alt ←` / `Alt →` | Go to previous / next page (Appointments & Clients) |

## Notes
- While new results load after changing the grouping, the previous rows show ungrouped (`isPlaceholderData`), so one key is never split into several groups.
- Services runs the toolkit client-side over `GET /api/services/catalog` with saved views persisted on the server (`table_key = 'services'`).
- The build spec is [SPEC.md](SPEC.md). Both Phase 1 (Appointments + toolkit + global keyboard) and Phase 2 (Clients + Services) are built.
