# Build spec: table toolkit (prototype toolbar features), keyboard controls

You are working in the VitalHIS monorepo (pnpm workspaces). **Read `CLAUDE.md` at the repo root first and follow it exactly** (HIPAA rules, permissions, audit, migrations, docs). The old prototype in `prototype/` is the *design reference* for this work.

## Goal
Bring the prototype's table toolbar to our real app's tables, and make the pages look like the prototype's table page. Reference implementation (read it; do not copy its inline-style approach, rebuild with shadcn/Tailwind):
- `prototype/ui_kits/vitalhis_app/pages/Appointments.jsx`: `TAB_ITEMS`, `GroupByButton`, `DisplayButton`, `ApptViewsButton`, the Filter dropdown and Advanced filter sheet, the keyboard handler (`onKey`, ~line 1803), the table header/rows/group header rows (~line 2060–2110), density table `DENSITY`.
- `prototype/ui_kits/vitalhis_app/pages/Shortcuts.jsx`: the shortcut registry + `?` overlay.
- `prototype/ui_kits/vitalhis_app/colors_and_type.css`: look (muted header row, pill tabs with count badges, subtle borders). Our tokens are in `apps/web/src/index.css` (shadcn Neutral + Clockify blue primary, light + dark); use those tokens only, no hard-coded colours, so dark mode just works.

Toolbar, left to right (same as the prototype):
1. **Status tabs** with counts (pill/segmented style, active tab filled, count in a small badge).
2. **Search** box, the existing date range control (appointments only), then **Filter** and **Advanced**.
3. Right side: "N results", **Group by**, **Collapse all / Expand all** (only while grouped), **Display**, **Views**.
4. Active filters show as removable chips under the toolbar with **Clear all** (we already have this pattern in `apps/web/src/pages/services.tsx`).

## Phase 1 (do this now): toolkit + Appointments page + global keyboard

### 1. Shared filter model — `packages/shared/src/table-filter.ts` (export from index)
```ts
op: 'is' | 'is_not' | 'contains' | 'not_contains' | 'is_empty' | 'is_not_empty' | 'gt' | 'lt' | 'between'
condition = { field: string; op; values: string[] }   // values: max 50, each max 200 chars
group     = { match: 'all' | 'any'; conditions: condition[] }   // max 20
filterTree = { match: 'all' | 'any'; items: (condition | group)[] }  // max 20 items, one nesting level only
```
Make it a Zod schema factory `filterTreeSchema(fields)` so each table whitelists its field names; unknown fields are a 400.
The **Filter** dropdown edits the simple case: top-level `match: 'all'` with `is` conditions (one per field, many values). The **Advanced** sheet edits the full tree. Like the prototype: a tree that is flat, all-AND and only `is` shows as quick chips; anything else (a group, Any, a range, a text match) shows one "Advanced filter (N conditions)" chip that reopens the sheet.

### 2. Appointments API (`apps/api/src/routes/appointments.ts`, schemas in `packages/shared/src/appointments.ts`)
Extend `POST /api/appointments/query` (keep all existing params working):
- `tab`: `'all' | 'billable' | 'non_billable'` (default all).
- `filter`: filterTree over fields `client` (project_name), `service` (task_name), `staff` (user_name), `location`, `room`, `billable` (values 'true'/'false'), `duration` (minutes, numeric ops), `date` (yyyy-mm-dd in the clinic time zone `config.timeZone`, numeric-style ops).
- `groupBy`: `'none' | 'client' | 'service' | 'staff' | 'location' | 'room' | 'date' | 'billable'`. When grouping, rows are ordered by the group key first (nulls last), then `start_at DESC, id DESC`, so groups are contiguous across pages.
- `sort`: optional `{ key: 'start' | 'client' | 'service' | 'staff' | 'duration' | 'amount'; dir: 'asc' | 'desc' }` (applies after the group key).
- Response adds `tabCounts: { all, billable, non_billable }` (same filter minus the tab) and, when grouped, `groups: [{ key: string | null, count, totalSeconds }]` for the **whole** filtered set (cap 500).
- Compile the tree to SQL with **only parameterised values** and a whitelist map field → column expression. Case-insensitive text compares. `is_empty` = NULL or ''. Write the compiler as a small pure module (`apps/api/src/lib/filter-sql.ts`) reusable by clients later, with unit-level tests.
- Audit (`appointments.viewed`): add `tab`, `groupBy`, `filterFields` (distinct field **names** only) and `conditionCount`. Never values (they can be client names).
- New `POST /api/appointments/facets` body `{ from, to }` (same range rules) → `{ client, service, staff, location, room: [{ value: string | null, count }] }` for the Filter dropdown value lists. Permission `appointments.read`; audit `appointments.facets_viewed` with `{ from, to }` only (it lists client names, so it is a PHI read).

### 3. Saved views (server-side; filter values can be client names, so **never localStorage**)
- Migration `apps/api/migrations/0007_table_views.sql`: `table_views (id uuid pk default gen_random_uuid(), user_id → users, table_key text check in ('appointments','clients','services'), name text 1–60, is_default bool, config jsonb, created_at, updated_at, deleted_at)`; partial unique index one default per (user_id, table_key) where not deleted; `updated_at` trigger if the other migrations use one (copy their pattern).
- `packages/shared/src/table-views.ts`: `tableViewConfigSchema` = `{ tab?, filter?, groupBy?, sort?, columns?: string[] (visible, in order), pinned?: Record<string,'left'|'right'>, density? }`. **Never search text.**
- Routes `apps/api/src/routes/table-views.ts`: `GET /api/table-views?table=` (own views only), `POST /api/table-views`, `PATCH /api/table-views/:id` (name, config, isDefault), `DELETE /api/table-views/:id` (soft delete). A user only ever sees/edits their own views (404 otherwise). Permission: the table's read permission (`appointments.read`, `clients.read`, `services.read`). Audit `table_view.created|updated|deleted` with `{ table, changed: [...] }` — ids and field names only, never the view name or config. Add the audit actions to `packages/shared/src/audit.ts` and labels to `apps/web/src/lib/audit-labels.ts`.

### 4. Web toolkit — `apps/web/src/components/data-table/` (shadcn components only; add missing ones with `pnpm dlx shadcn@latest add <name>` from `apps/web`, then fix any `from "cn"` imports to `@/lib/utils`)
- `status-tabs.tsx` — tabs with counts; `[` / `]` move between tabs.
- `filter-menu.tsx` — Popover + Command: search fields → pick field → checkbox list of values with counts (with its own search). Field icons like the prototype.
- `advanced-filter-sheet.tsx` — right Sheet "Advanced filter": Match All/Any, condition rows (field / operator / value — value is a multi-select of facet values for enum fields, text input for text ops, number inputs for numeric ops), "+ Add condition", "+ Add group" (group = indented box with its own All/Any), delete buttons, footer Reset + "Show N appointments" (N from a debounced count query with the draft tree) — apply only on that button.
- `group-by-menu.tsx` — button label "Group by" / "Grouped by X"; list with check.
- `display-menu.tsx` — Row density (Compact / Standard / Comfortable, segmented with bar icons), Columns (Select all, checkboxes, drag to reorder **and** move up/down buttons for keyboard users, freeze left/right per column), Reset columns.
- `views-menu.tsx` — Saved views list (name, summary like "2 services · grouped by staff", Default badge, star = set default, trash = delete with confirm), "Save current view" inline input. The default view loads when the page opens. TanStack Query against `/api/table-views`.
- `filter-chips.tsx` — chips + Clear all.
- `use-table-prefs.ts` — density, visible columns/order, pinned, groupBy, collapsed groups per table in localStorage `vitalhis.table.<key>` (these are non-PHI). **Filter trees and search text are never written to localStorage** (session state in memory only).
- Group header rows: chevron to collapse, coloured swatch/initial, key (or "Not set"), count and total hours (like the prototype "Guidance Call 51 33h 15m total").
- Frozen columns: `sticky` with computed left/right offsets from fixed column widths, a subtle edge shadow, `bg-background` so rows don't show through, header stays sticky on top.
- Density: row heights ~40 / 47 / 54px, header 34 / 36 / 38px.

### 5. Appointments page (`apps/web/src/pages/appointments.tsx`)
Rebuild its toolbar and table with the toolkit, keeping every existing behaviour: sync indicator, date range presets, location/room (move them into Filter as fields; keep their persisted values working), pagination with page size, bulk select / bulk edit / bulk delete, details pane / edit sheet, empty / loading / error / no-access states, only-the-rows-scroll layout. Tabs: All / Billable / Non-billable with counts. Footer like the prototype: "1–100 of 1,234 appointments" + pagination. Header like the prototype: title + muted subtitle.

### 6. Keyboard (global) — single registry `apps/web/src/lib/shortcuts.ts`
Every shortcut must be listed in the registry; the `?` dialog renders from it, grouped by scope, highlighting the current page's scope (copy the prototype's idea). Ignore single-key shortcuts while typing in inputs or while a dialog/sheet/menu is open.
- Global: `Ctrl/⌘+K` command palette (shadcn `CommandDialog`: go to each page the user can access, toggle theme, open shortcuts, sign out); `?` shortcuts dialog; `Shift+D` toggle light/dark (uses `useTheme` from `apps/web/src/lib/theme.tsx`); `Ctrl/⌘+B` sidebar (exists, list it); `Esc` closes.
- Tables: `/` focus search; `J`/`↓` and `K`/`↑` move a visible focus ring between rows (keep it scrolled into view in the rows scroller); `Enter` open the focused row; `X` toggle selection of the focused row; `Shift+X` select all on page; `Esc` clear selection / focus; `E` edit focused (appointments, with permission); `Delete` delete selected (with permission, existing confirm dialog); `F` open Filter; `Shift+F` open Advanced; `G` Group by; `V` Views; `[` `]` previous/next tab; `Alt+←` / `Alt+→` previous/next page.
- Add a small keyboard button in the toolbar (the prototype's "⌘?") that opens the shortcuts dialog.
- Rows: `role` / `aria-selected` / focus styles that are visible in light and dark.

### 7. Tests, docs, checks
- API integration tests (`apps/api/test`, real Postgres, see `helpers.ts` and existing `*.test.ts` for style): filter compiler (each op, groups, Any, unknown field 400, SQL injection attempt in values is harmless), tabCounts, groups totals across pages, facets + audit, table views CRUD + ownership isolation + one default + audit metadata has no names/config.
- Update `packages/shared` RBAC only if needed (it shouldn't be).
- Docs: `docs/table-toolkit/README.md` (Overview / Data model / API / Access & audit / Notes, incl. the full shortcut list) and an entry in `docs/README.md`; update `docs/appointments/README.md`.
- Must pass from the repo root: `pnpm typecheck`, `pnpm test`, `pnpm build`. Postgres is running on :15432. Do not start dev servers. Do not commit. Do not touch `prototype/`, `.env` files or Clockify.

## Phase 2 (do this now): Clients and Services pages
Phase 1 is built and committed. **Reuse it; don't fork it.** Study what exists first: `apps/web/src/components/data-table/*` (toolkit), `apps/web/src/pages/appointments.tsx` (the reference page using it), `apps/api/src/lib/filter-sql.ts`, `apps/api/src/routes/table-views.ts`, `apps/web/src/lib/shortcuts.ts`, `docs/table-toolkit/README.md`. Lessons from Phase 1 review that you must respect:
- Never group placeholder rows (TanStack `isPlaceholderData`) — show them flat while new results load.
- Collapsed group keys, filter trees and search text never go to localStorage (group keys can be client names).
- Sortable header buttons need `uppercase` like plain headers.

### Clients page (`apps/web/src/pages/clients.tsx`, `POST /api/clients/query`)
Server-side, like Appointments. Keep every existing behaviour (client pane `components/client-panel.tsx`, price group cell + mismatch tooltip, `/clients?priceGroup=` deep links from the Services page — map them into the filter tree on load, pagination, states, only-rows-scroll layout).
- **Tabs:** Active / Archived / All with counts (`tabCounts` from the server; same filter minus the tab). Replaces the `status` select.
- **Filter fields** (whitelisted, `filterTreeSchema`): `name` (text), `service` (values = service ids, plus '' for "no services": compile with `EXISTS`/`NOT EXISTS` over `client_services` where `deleted_at IS NULL`), `priceGroup` (values = price group ids, '' = not assigned), `rateMatch` (template|custom|ambiguous|none), `priceCheck` (single value `needs_review` = no group, or a group their Clockify rates don't match — same SQL as today's `review`), `lastSession` / `nextSession` (date in `config.timeZone`, numeric-style ops, is_empty). Extend `filter-sql.ts` with a field kind that lets a field supply its own SQL builder for these EXISTS cases, still binding every value as a parameter; add unit tests for it.
- Keep the old `service`/`priceGroup` body params working (other code/tests use them) but the page should send only the filter tree.
- **Group by:** offer `priceGroup`, `rateMatch` and `archived`. Whole-set group totals (`groups: [{ key, count }]`) like Appointments; group label for priceGroup = group name ("Not assigned" for null).
- **Sort:** name, last session, next session.
- **Facets:** `POST /api/clients/facets` → services and price groups with client counts (no client names; still `clients.read`, audit `clients.facets_viewed` with counts only). Value labels come from names, but filter values are ids.
- Audit `clients.viewed` gains `tab`, `groupBy`, `filterFields`, `conditionCount` — never values.
- Display / Views / keyboard exactly like Appointments (table key `clients`). Keyboard: `Enter` opens the focused client's pane; `E` not needed.

### Services page (`apps/web/src/pages/services.tsx`)
Client-side (the catalogue is small and already loaded whole by `GET /api/services/catalog`; no API change needed). Replace its column-header-menu filters and chips with the toolkit, but keep: price group cards + assign-suggestions banner + mismatch alert at the top, inline Type select, bulk select + Edit services dialog, rates per template, sessions-last-week column with its date range under the header, clients-taking column, only-rows-scroll layout, all states.
- **Tabs:** All / Client services / Internal / Inactive with counts. All, Client services and Internal show active services only; Inactive shows `active=false`. Default tab: **All** (this replaces today's default \"Status: Active\" chip).
- **Filter fields:** name (text), type (client|internal), status (active|inactive), each template rate (number, dollars), sessions last week (number), clients taking (number). Evaluate the filter tree in the browser with a small pure helper `apps/web/src/components/data-table/evaluate-filter.ts` (same semantics as the SQL compiler: case-insensitive text, '' = empty, numeric ops) with a unit test if the web package has a test runner; otherwise keep it trivially simple.
- **Group by:** type, status, offer `type` and `status` only, with counts.
- Saved views table key `services`. Display (density/columns/freeze) and keyboard like Appointments; `X` select, `Enter` does nothing special (no pane) — skip it there.
- Remove `components/column-header-menu.tsx` if nothing uses it any more; otherwise leave it.

### Also
- Shortcuts registry: keep one "Tables" scope (shared) and only add per-page entries where behaviour differs.
- Tests: clients filter tree (each field incl. service EXISTS and '' cases, priceCheck, dates), tabCounts, groups totals, facets audit has no names, old params still work. Update `apps/api/test/clients.test.ts` / `auth.test.ts` only as needed.
- Docs: update `docs/table-toolkit/README.md` (now covers all three tables), `docs/clients/README.md`, `docs/services/README.md`; `docs/README.md` status column.
- Must pass from the repo root: `pnpm typecheck`, `pnpm test`, `pnpm build`. Postgres is running on :15432. Do not start dev servers. Do not commit. Do not touch `prototype/`, `.env` files or Clockify.
