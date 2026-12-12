# Tabs — browser-style multi-tab workspace

## Overview

A **tab strip** sits at the very top of the **desktop** app shell, above both the
sidebar and the header, spanning the full window width. It turns VitalHIS into a
browser-style multi-tab workspace: each tab holds one open **page route**, and the
active tab drives what the shell renders. Users can keep several pages open at once
(e.g. an Appointments list, a Clients directory, and the Calendar) and switch
between them without losing their place, exactly like browser tabs.

This was added in response to the "new tab on top of navigation" request. It is a
**page/route-level** workspace — a tab's unit is a page (`clients`,
`appointments.past`, `settings.team`, …), not an individual patient/record. See
*Backend-build notes* for the record-level-tab extension and its PHI implications.

**Scope:** desktop only. The mobile shell (`MobileShell.jsx`) is unchanged — phones
keep the bottom-tab + drawer navigation, which is the right pattern at that size.

## Screens & states

The strip (`TabStrip.jsx`) is a 40px-tall bar with:

- **Tabs** — each shows a section icon + title, and a close (×) button that appears
  on hover or when active. The **active** tab is painted in the content surface
  colour (`--bg-surface`) with a border whose bottom edge merges into the page
  below (a 2px surface bridge), so the active tab reads as continuous with its
  content. Inactive tabs are muted text on a transparent chip, tinted with
  `--accent` on hover. Titles truncate with ellipsis; the full title is a
  `title=` tooltip. Tab titles/icons are **terminology-aware** — they read the live
  `SUBNAV`/`labelOf` from `Navigation.jsx`, so renaming "Clients" in Settings
  renames the tab too. A section-root route shows the section title (e.g.
  **Appointments**); a sub-route shows the specific sub-page label (e.g.
  **Recurring**, **Time off**).
- **New-tab (+) button** — trailing the tabs; opens a fresh **Dashboard** tab and
  activates it.
- **Horizontal scroll** — when tabs overflow, the row scrolls horizontally (thin,
  hidden scrollbar); the active tab is auto-scrolled into view when it changes.
- **Drag state** — a tab being dragged lifts (shadow, slight transparency) and the
  others reflow live around it.
- **Right-click context menu** (`TabContextMenu`, portalled, cursor-anchored):
  **Duplicate tab** · **Close tab** · **Close other tabs** (disabled when only one
  tab) · **Close tabs to the right** (disabled on the rightmost tab) · **Close all
  tabs** (destructive styling).

### Empty / lifecycle states

- The workspace always has **at least one tab**. Closing the last remaining tab (via
  ×, ⌘W, or "Close all tabs") reopens a fresh **Dashboard** tab rather than leaving
  an empty shell.
- A safety effect guarantees the active id always points at a live tab (falls back
  to the first tab if the active one is removed by any path).

## Data model

The workspace is a list of lightweight tab objects, held in the App shell
(`index.html`):

| Field | Type | Notes |
| --- | --- | --- |
| `tid`  | string | Stable per-tab id (`mkTid()` — timestamp + sequence). Identity for select/close/reorder; lets two tabs hold the same route independently. |
| `route`| string | The page route the tab shows (`<top>` or `<top>.<sub>`), same route vocabulary the sidebar/`SUBNAV` uses. **No PHI** — a page id only. |

Tab **title** and **icon** are *not* stored — they are derived from `route` at
render (`tabMeta(route)` in `TabStrip.jsx`), so they always reflect current
terminology and never go stale.

## Interactions & business rules

- **Select** — click a tab (a press that doesn't move is treated as a select, so
  drag and click share one gesture).
- **Navigate the active tab** — clicking a sidebar item navigates the **active**
  tab (updates its `route`), the same as before the strip existed. The rendered
  screen = the active tab's route.
- **Open in a new tab** — **Ctrl/⌘-click** or **middle-click** a sidebar item opens
  that route in a **new** tab inserted right after the active one, and activates it.
  `navigate(id, e)` inspects the click event's modifier/button; the sidebar threads
  the event through (`Navigation.jsx`).
- **New (+)** — opens a Dashboard tab.
- **Close** — × button, **middle-click** a tab, ⌘W, or the context menu. When the
  active tab is closed, focus moves to its right neighbour (or left if it was last).
- **Reorder** — drag a tab horizontally; insertion index is computed live from the
  cursor vs. the other tabs' midpoints, so the row reorders under the cursor.
- **Duplicate / Close others / Close to the right / Close all** — context menu.
- **Keyboard shortcuts** (desktop; registered in `window.SHORTCUTS`, scope **Tabs**):
  - **⌘T / Ctrl+T** — new tab (Dashboard)
  - **⌘W / Ctrl+W** — close active tab
  - **Ctrl+Tab / Ctrl+Shift+Tab** — next / previous tab
  - **⌘1–8 / Ctrl+1–8** — jump to that tab by position; **⌘9 / Ctrl+9** — last tab
  - All are guarded: they no-op while typing in an input/textarea/select or while
    any `[role="dialog"]` (command palette, shortcuts overlay, drawers) is open, so
    they never fire mid-input. ⌘T/⌘W may be intercepted by a real browser — noted in
    the shortcuts reference.

### Render / activation semantics

Only the **active** tab's screen is mounted at a time (the shell renders one
screen — the active route). Switching tabs re-renders the newly-active route rather
than keeping every tab's screen alive in the background. Per-tab view state
(filters, sort, density, saved views, etc.) therefore relies on each screen's own
persistence (most screens persist to `localStorage`/their store), which already
survives route switches. This keeps memory bounded regardless of how many tabs are
open. If true keep-alive per tab is wanted later, wrap each open route in a
display-toggled subtree — see *Backend-build notes*.

## Persistence

- `vitalhis_tabs` — JSON array of `{ tid, route }`, the open tab list + order.
- `vitalhis_active_tab` — the active `tid`.
- `vitalhis_screen` — kept in sync with the active route for backward compatibility
  (the previous single-route key; anything still reading it sees the active tab).

On load the workspace restores from `vitalhis_tabs`; if absent/invalid it seeds a
single tab from the legacy `vitalhis_screen` (or Dashboard). Prototype-only — a real
build would persist the workspace per user, server-side.

## Backend / build notes

- **HIPAA / PHI.** The persisted model is **route strings only** — never a patient
  or record identifier — so `localStorage` carries no PHI (identical exposure to the
  pre-existing `vitalhis_screen` key). **If record-level tabs are added** (a tab that
  opens a specific patient chart / invoice / appointment, like the reference
  screenshot's record tabs), the stored identifier becomes a **PHI locator** and the
  backend/app must: (1) treat opening a record tab as PHI **access** under the
  existing `logAudit` rules; (2) apply **minimum-necessary** scoping (a user only
  gets a record tab for records their role may see); (3) **not** persist the record
  id in plaintext client storage in production — restore tabs from a server-side,
  access-checked workspace instead; and (4) re-check access on restore (a tab saved
  yesterday must not reopen a record the user's role no longer permits).
- **RBAC.** A tab is just a route; **every screen keeps enforcing its own
  role gates** (view-only tables, hidden PHI columns/actions, role-gated settings).
  The strip adds no new access surface — "+" opens the always-permitted Dashboard,
  and Ctrl/⌘-click-in-new-tab only opens routes the sidebar already offers the user.
  Record-level tabs (above) must additionally gate which records can be tab-opened.
- **Keyboard shortcuts** are registered in the single-source-of-truth
  `window.SHORTCUTS` registry (see `keyboard-shortcuts/`). ⌘T/⌘W collide with the
  browser's own new-tab/close-tab in a normal browser tab; they work as intended in
  a standalone/PWA/kiosk context and the reference notes the caveat.
- **Keep-alive option.** If background tabs should retain live DOM/scroll state,
  render all open routes and toggle visibility instead of mounting only the active
  one — at the cost of memory proportional to open-tab count. Not needed for the
  current page-level tabs (screen state is already persisted).

## Source map

- `ui_kits/vitalhis_app/TabStrip.jsx` — the strip, one tab (`WorkspaceTab`), the
  context menu (`TabContextMenu`), drag-reorder, and `tabMeta(route)`.
- `ui_kits/vitalhis_app/index.html` — the App shell owns the tab list + active id,
  all tab operations (open/close/close-others/close-right/close-all/duplicate/move),
  `navigate(id, e)` (modifier-aware), persistence, and the Tabs keyboard shortcuts.
- `ui_kits/vitalhis_app/Navigation.jsx` — sidebar rows thread the click event to
  `onNavigate(id, e)` (+ `onAuxClick` for middle-click) so Ctrl/⌘/middle open a new
  tab.
- `ui_kits/vitalhis_app/pages/Shortcuts.jsx` — the **Tabs** scope in
  `window.SHORTCUTS`.
