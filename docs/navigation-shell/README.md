# Navigation & App Shell

Source: `ui_kits/vitalhis_app/Navigation.jsx`, `MobileShell.jsx`,
`index.html`.

> **Note on duplication**: `NavigationShellPrototype.jsx` at the project root
> is an earlier snapshot of the sidebar/header shell (renamed from
> `Navigation.jsx` to stop colliding with the wired-in
> `ui_kits/vitalhis_app/Navigation.jsx` in the design-system component
> registry). Treat the `ui_kits` copy as the spec.

## Overview

The chrome around every page: a desktop sidebar + header, a phone-native
shell (top bar / bottom tabs / drawer) for the mobile platform tweak, and the
routing scheme that ties nav items to the screens documented elsewhere in
this folder.

## Desktop shell

### Tab strip (`TabStrip.jsx`)

A **browser-style multi-tab workspace** bar spans the full window width **above**
the sidebar + header (desktop only). Each tab holds one open page **route**; the
active tab drives the rendered screen. Select / close (× / middle-click) / new (+),
drag-reorder, a right-click menu (duplicate, close others/right/all), and
Ctrl/⌘-click or middle-click a sidebar item to open it in a **new** tab. Keyboard:
⌘T / ⌘W / Ctrl+Tab / ⌘1–9 (scope **Tabs** in the shortcut registry). Persists
route strings only — **no PHI**. Full spec: [`tabs/`](../tabs/README.md).

### Sidebar (`Sidebar`)

- Collapsible **rail** (56px, icon-only) that expands to a **panel** (220px)
  on hover, or permanently via a **pin** toggle (persisted:
  `vitalhis_sidebar_pinned`).
- Sections (`NAV_SECTIONS`): Dashboard · Scheduling (Calendar, Appointments) ·
  People (Clients, Staff) · Workflows (Forms) · Facilities (Locations) ·
  Business (Services, Rates, Discounts, Invoices — pipeline order).
- Hovering a section item with sub-pages either expands them **inline**
  (if that section is currently active) or shows a **flyout** popover
  anchored to the panel's right edge (with hover-intent delay so moving the
  cursor onto the flyout doesn't collapse the rail). Sections whose screen
  renders its own navigation rail (`SUBNAV[id].ownRail`, currently Settings)
  never expand inline in the sidebar — the page's grouped rail owns
  sub-navigation and the sidebar keeps a single "Settings" item (hover flyout
  still available for quick jumps).
- Footer: Settings, Log out.
- Header avatar (`UserMenu`) is a dropdown: **My account** (per-user
  settings, route `settings.my-profile`), **Organization settings**
  (`settings`), Log out. Signed-in user is presented as Owner.

### Header (`AppHeader`)

Breadcrumb ("VitalHIS › Section [› Sub-page]"), theme toggle (sun/moon),
notifications bell (with an unread dot), user menu (avatar, name, role,
hardcoded to "Alex Morgan · Administrator").

## Mobile shell (`MobileShell.jsx`)

Swapped in when the Tweaks-controlled "Platform" is `mobile` (see
`index.html`'s `platform` state, driven by the tweaks panel's
`tweakchange` event).

- **Top bar**: hamburger (opens the full nav drawer), page title, theme
  toggle, notifications.
- **Bottom tab bar**: 4 primary destinations (Home, Calendar, Clients,
  Invoices) + a 5th "More" tab that opens a bottom sheet.
- **Left drawer** (`MobileDrawer`): the complete `NAV_SECTIONS` list, same as
  desktop, slide-in with a scrim.
- **More sheet** (`MobileMoreSheet`): a 4-column icon-tile grid for every
  non-primary destination (Appointments, Staff, Locations, Forms, Services,
  Rates, Discounts, Settings).
- Closes any open overlay and scrolls content to top whenever the route
  changes.

## Routing / IA (`SUBNAV`, `topOf`, `labelOf`)

Route ids are strings: `"<top>"` for a section's landing page, or
`"<top>.<sub>"` for one of its sub-pages. `topOf(route)` strips to the
top-level id (drives which sidebar item is "active" and which screen
component mounts); `labelOf(route)` resolves a human label for breadcrumbs.

**Tab ⇄ route sync (Appointments pattern), now also on the Business
sections:** Services, Rates, and Discounts each render as ONE screen with a
persistent `SectionTabs` bar under a single `PageHeader`. Their sidebar
sub-pages don't mount separate screens — they jump to the matching tab, and
clicking a tab calls `onNavigate` with the matching route id, so the
breadcrumb, sidebar highlight, and in-page tab always agree.

`SUBNAV` is the single source of truth for the **entire information
architecture**, including sub-pages that are not yet built:

| Section | Sub-pages | Built? |
| --- | --- | --- |
| Dashboard | Overview, Activity, Reports | Overview only |
| Calendar | Schedule, Floor view, Agenda, Availability | Schedule/Floor/Agenda yes, Availability no |
| Appointments | Upcoming, Requests, Past, Cancelled | **No — placeholder** |
| Clients | All clients, Segments, Intake forms, Waitlist | Yes, all 4 |
| Staff | Directory, Roles & access, Schedules, Time off | Yes, all 4 |
| Locations | All locations, Floors, Rooms | Yes, all 3 |
| Services | Catalog, Categories, Packages | Yes, all 3 |
| Rates | Price list, Rate cards, Tax rules | **Yes, all 3** |
| Discounts | Line discounts, Invoice discounts, Coupons, Referrals | **Yes, all 4** |
| Forms | Form library, Templates, Submissions | Yes, all 3 |
| Settings | Grouped two-pane rail — 20 categories in 8 groups (SettingsCatalog.jsx) | General + Team yes, other 18 **placeholder scaffolds** |

Unbuilt routes render `PlaceholderScreen` (`pages/Placeholder.jsx`) — a
centered "This screen is not yet included in the UI kit" message.

## Per-page settings quick-link

Every top-level page header carries a gear **settings shortcut** that deep-links
into the Settings shell at that page's matching category, so users can jump from
a feature straight to its configuration without hunting through the Settings rail.

- Implemented once in `shared.jsx`: `PageHeader` accepts `settingsCat` (a
  `SettingsCatalog` id) + `onNavigate`, and renders `PageSettingsButton` — a ghost
  gear button that calls `onNavigate(settingsRouteFromCat(settingsCat))`. Pages
  receive `onNavigate` threaded from `index.html`'s `navigate`.
- Mappings: Calendar (+ Floor/Staff/Client views) → `settings.calendar`;
  Appointments → `settings.appointments`; Clients / Segments / Waitlist →
  `settings.clients`, Intake → `settings.intake`; Staff → `settings.team`,
  Roles & access → `settings.roles`, Schedules → `settings.availability`,
  Time off → `settings.team`; Invoices → `settings.invoicing`; Forms →
  `settings.forms`; Discounts → `settings.discounts`.
- **Locations** renders its own `Ribbon` (not `PageHeader`), so the shortcut is a
  gear `IconBtn` in the ribbon actions → `settings.locations`.
- **Dashboard, Services, Rates** have no shortcut — Dashboard is an overview with
  no single settings home, and Services/Rates have no dedicated `SettingsCatalog`
  category yet.
- This is **navigation only** — it changes no access scope. The destination
  Settings category still enforces its own `minRole` gating (lock badge for
  under-privileged roles), so the shortcut is HIPAA-safe (no PHI, no bypass of
  RBAC). If a Services/Rates settings category is added later, wire its page the
  same way (`settingsCat="…"` on the `PageHeader`).

## Shared header/button layout robustness

The shared `Button` and `PageHeader` primitives (`shared.jsx`) are hardened so
long labels and dense header action rows never wrap or clip:

- `Button` sets `white-space: nowrap` + `flex-shrink: 0`, so a button label
  (e.g. "New Appointment", "Add Staff") stays on one line and the button keeps
  its intrinsic width even when the header's action group is tight.
- `PageHeader` gives the title/subtitle column `min-width: 0`, adds a 16px gap
  between the title block and the action group, and marks the action group
  `flex-shrink: 0` — the title/subtitle can ellipsize/reflow on their own while
  the action buttons stay intact.
- Dashboard's "Today's Schedule" row keeps the room label (`Room 4`, `Suite A`)
  on one line (`white-space: nowrap; flex-shrink: 0`); the card header count
  ("5 appointments") is likewise `nowrap`/`flex-shrink: 0`.
- Services category/package cards give the title `line-height: 1.3` so a
  two-word name that wraps reads cleanly above its meta line.

Backend/handoff note: purely presentational (CSS) — no data model, access, or
audit implications.

## Card convention: hover-reveal Edit/Delete (DS default)

Every entity card — a summary tile representing one editable/deletable record
in a grid (Staff directory cards, Access role cards, Service categories/
packages, Discounts/Coupons/Referrals cards, Client segments, Rate cards) —
follows one shared pattern, sourced from the original `StaffCard`
(`ui_kits/vitalhis_app/pages/Staff.jsx`):

- The card is a hover-tracked container (`useHover`) with the whole body
  clickable (`onOpen`) to drill into the record's detail/edit view.
- An **Edit** (`edit-2`) and **Delete** (`trash-2`) `IconBtn` pair sits in the
  card's top-right corner, revealed only on hover (`{hov && …}`), next to any
  status badge. Their wrapping `<span>` stops click propagation
  (`onClick={(e) => e.stopPropagation()}`) so pressing them never also fires
  `onOpen`.
- Hover also lifts the card (`translateY(-2px)`) and raises its shadow
  (`--shadow-sm` → `--shadow-md`) so the affordance reads as interactive.
- `onEdit`/`onDelete` reuse the screen's existing modal/confirm-delete state
  (`setModal({ kind, editing })` / `setDel({ kind, item })`) — no new dialogs.

This is the DS default for any new card grid; don't hand-roll a plain
non-interactive `<button>` card. **Rate cards** (`RateCardsView` → `RateCard`
in `Rates.jsx`) were the one gap — they rendered as a plain button with no
edit/delete affordance — and now follow this convention (see `docs/rates`).
Navigational drill-down tiles that aren't a record summary (`TileCard` in
Locations — branches/buildings/floors) are a different pattern and intentionally
excluded; those entities currently have no delete path at all, which is a
separate gap to raise with the user before building (deleting a branch/floor
has cascading data implications: rooms, staff access, schedules).

## App-level state (`index.html`)

- `tabs` / `activeTid` — the desktop tab workspace (list of `{ tid, route }` +
  active id), persisted to `vitalhis_tabs` / `vitalhis_active_tab`. The **active
  tab's route is the current `screen`** (mirrored to `vitalhis_screen` for
  backward-compat). `navigate(id, e)` updates the active tab, or opens a new tab
  when the click event has Ctrl/⌘/middle-button. See [`tabs/`](../tabs/README.md).
- `theme` — `light`/`dark`, persisted to `vitalhis_theme`. Applied as
  `data-theme` on the app shell wrapper div (dark tokens in `colors_and_type.css`
  are scoped to `[data-theme="dark"]`), **and mirrored onto `<html>`** in a
  `useEffect` in `index.html`. The mirror exists because portalled UI (Select
  dropdowns, comboboxes, drawers rendered via `ReactDOM.createPortal` into
  `document.body`) sits outside the shell wrapper in the DOM tree — without an
  ancestor also carrying `data-theme="dark"`, that portalled content fell back
  to light-mode token values regardless of the app's actual theme. Any new
  full-page shell should keep both the wrapper attribute and this `<html>` mirror.
- `platform` — `desktop`/`mobile`, driven by the Tweaks panel (not itself
  persisted independently — comes from `VH_TWEAK_DEFAULTS`/tweak state).
- `SCREEN_MAP` maps a top-level id to its screen component; a handful of
  routes (`locations`, `clients`, `forms`, `staff`, `services`, `settings`,
  `calendar.floor`) are special-cased in `renderScreen()`
  because they consume a `route` sub-page prop or are a distinct component
  entirely.
- `ErrorBoundary` wraps the rendered screen, keyed by route, with a "Back to
  Dashboard" recovery action.

## Backend / build notes

- The IA in `SUBNAV` is effectively the product roadmap for this shell —
  Appointments (lifecycle views) is fully scoped by nav placement but has no
  screen yet. **Rates and Discounts are now fully built** (see `docs/rates`,
  `docs/discounts`) — Discounts' sub-pages were recomposed from
  Active/Coupons/Expired to the four discount mechanisms (Line / Invoice /
  Coupons / Referrals). Settings is now a built two-pane shell
  (grouped category rail from `SettingsCatalog.jsx`) whose General + Team
  panels are real and whose other 18 categories are placeholder scaffolds; its
  sidebar sub-items come from `SETTINGS_NAV_ITEMS` — the **four Settings areas**
  (My Account / Organization / Configuration / Terminology), each routing to its
  area's first category and highlighted for any category in that area via
  `subItemActive()` — and breadcrumb labels fall back to `SETTINGS_LABELS` (see
  `settings/README.md`).
- User identity in the header/mobile shell ("Alex Morgan · Administrator") is
  hardcoded — needs to come from the authenticated session once real auth
  lands (see `auth-onboarding/README.md`).

## Global search — ⌘K (Jul 2026 — record-numbering Phase 6; pages added Jul 2026)

- `pages/CommandPalette.jsx`: header "Search pages & records…" pill + ⌘K/Ctrl+K
  opens a command menu (Geist command-menu behavior; shadcn/VitalHIS visual
  tokens) that searches **every page** (all nav destinations incl. sub-pages,
  read from `window.SUBNAV`) and **every entity's `displayNo` and name**
  (clients MRN, staff, appointments, invoices, services, packages, locations,
  rooms, waitlist, intake submissions, time off, referrals, forms). Empty
  query shows a default set — the app's top-level pages — so the menu is
  useful before typing. Ranking: record-number prefix > number substring >
  title prefix > title substring > subtitle; matching pages (max 5) list
  before records (max 12). Monospace numbers; arrow-key + Enter navigation;
  Esc closes. Motion uses the shared tokens + respects prefers-reduced-motion.
- Picking a page result navigates to that route (no audit event — no PHI).
- Picking a result navigates to the owning screen; client/staff results
  deep-link into the profile via `window.__recordJump` + a
  `vh-record-jump` CustomEvent consumed by ClientsScreen/StaffScreen.
- **HIPAA**: opening a PHI-bearing result (client, appointment, invoice,
  waitlist, submission, referral) logs a `viewed` audit event
  (`window.logAudit`). Production: server-side indexed lookup, auth-gated,
  RBAC + branch-scope filtered; results limited to minimum-necessary fields.
  The page index must likewise be RBAC-filtered server/shell-side — search
  must never list a page the current role cannot open (`cpPageIndex` note).
- Desktop shell only (mobile shell unchanged).
