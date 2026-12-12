# Keyboard shortcuts

App-wide keyboard shortcuts, plus the **reference overlay** that documents them —
and the **single-source-of-truth registry** that keeps the two from drifting.

Source: `ui_kits/vitalhis_app/pages/Shortcuts.jsx` (registry + `ShortcutsOverlay`),
mounted once at the app root in `index.html`; header trigger + ⌘K discoverability
in `Navigation.jsx` / `pages/CommandPalette.jsx`. Per-page handlers live in each
page (e.g. `pages/Appointments.jsx`).

## The registry is the source of truth

`window.SHORTCUTS` (top of `Shortcuts.jsx`) is the ONE list of every shortcut in
the app. The reference overlay renders straight from it, so the reference is
always current **as long as the rule below is followed**:

> **Whenever you implement, change, or remove a keyboard shortcut anywhere in the
> app, update `window.SHORTCUTS` in the same turn.** Never hand-maintain a second
> list of shortcuts — render from this one. (Mirrored as a rule in `CLAUDE.md`.)

Shape:

```
window.SHORTCUTS = [
  { scope: 'Global', page: null, items: [
    { keys: ['⌘','K'], alt: ['Ctrl','K'], desc: '…' },
    { keys: ['?'], desc: '…' },
  ]},
  { scope: 'Appointments', page: 'appointments', items: [
    { keys: ['/'], desc: 'Focus the search box' },
    { keys: ['N'], desc: 'New appointment', note: 'Booking permission required' },
    …
  ]},
];
```

- `scope` — the display group heading.
- `page` — the top-level route this group belongs to (`null` = global). The
  overlay highlights the group whose `page` matches the route you're currently on
  ("This page" badge), passed in as `current`.
- `items[].keys` — the chord, each element rendered as a `<kbd>`.
- `items[].alt` — an alternative chord shown after "or" (e.g. `↓` for `J`).
- `items[].note` — a small caveat (e.g. an RBAC requirement).

## The reference overlay (`ShortcutsOverlay`)

A full-screen modal listing every group/shortcut from the registry, grouped, with
`<kbd>` chips. It is the app's "keyboard shortcuts info page".

- **Open:** press `?` anywhere (Shift+/), click the ⌘/command icon button in the
  app header, or search "keyboard shortcuts" in the ⌘K command palette (a synthetic
  Pages entry that dispatches `vh-open-shortcuts` instead of navigating).
- **Close:** `Esc`, the ✕, or click the backdrop.
- Mounted once at the app root (`index.html`, `<ShortcutsOverlay current={screen} />`)
  so it's reachable on every screen and on mobile.
- Self-manages open state; listens for the `vh-open-shortcuts` window event and the
  `?`/`Esc` keys. Respects `prefers-reduced-motion` (fade only).
- **Typing guard:** `?` does not open the overlay while focus is in an
  `INPUT`/`TEXTAREA`/`SELECT` or a `contenteditable` element (so typing a literal
  "?" works).

## Screens & states

- **Overlay closed** (default) — nothing rendered.
- **Overlay open** — grouped reference; the current page's group carries a "This
  page" badge.
- **Header affordance** — a command-icon button (title "Keyboard shortcuts (?)")
  sits in the app header next to global search.

## Appointments page shortcuts (first page wired)

Handlers in `pages/Appointments.jsx`; registered under the `Appointments` scope.

| Key | Action | Notes |
| --- | --- | --- |
| `/` | Focus the search box | all list tabs |
| `N` | New appointment | booking permission (`canManage`) only |
| `J` / `↓` | Move row focus down | desktop lifecycle tables |
| `K` / `↑` | Move row focus up | desktop lifecycle tables |
| `Enter` | Open the focused appointment (detail drawer) | |
| `E` | Edit the focused appointment | booking permission only; routes through the recurrence scope dialog for series |
| `X` | Select / deselect the focused row | booking permission only |

- **Roving focus:** `focusIdx` state highlights one row with a `--ring` outline;
  the focused row is scrolled into view manually (not `scrollIntoView`) within the
  table's own scroll region, accounting for the sticky header.
- **Reset:** focus clears on tab / page / page-size / search change.
- **Guards:** all shortcuts are inert while any drawer/dialog/menu is open
  (`detailEv`/`editEv`/`apptDraft`/`exportOpen`/`ctxMenu`/`scopeDialog`/`filtersOpen`),
  while typing in a field, and when a modifier (⌘/Ctrl/Alt) is held. Row-nav keys
  are desktop-only and skip the Recurring tab.
- **RBAC:** `N`/`E`/`X` respect the same `canManage` role gate as their on-screen
  buttons (see appointments RBAC) — a read-only role's keypresses are no-ops.
- **Discoverability:** a small "⌘ ?" button in the toolbar's right cluster opens
  the reference; the reference itself lists these under "Appointments".

## Interactions & business rules

- Global shortcuts (`⌘K`, `?`, `Esc`) work on every screen; `⌘K` is owned by
  `CommandPalette.jsx`, `?`/overlay by `Shortcuts.jsx`, and `Esc` by whichever
  dialog/drawer is topmost.
- **Tabs scope** (`scope: 'Tabs'`, `page: null`) — the desktop tab workspace
  (see [`tabs/`](../tabs/README.md)). Handlers live in `index.html` (not a page):
  ⌘T/Ctrl+T new tab, ⌘W/Ctrl+W close active tab, Ctrl+Tab / Ctrl+Shift+Tab
  next/prev, ⌘1–8/Ctrl+1–8 jump-to-position (9 = last). Guarded against typing and
  any open `[role="dialog"]`. ⌘T/⌘W may be captured by a real browser — the registry
  entry notes the caveat.
- Page-scoped shortcuts only fire on their page and must guard against firing
  while typing or while a modal is open.

## Persistence

None — shortcuts are static behavior; the overlay holds only transient open state.
No PHI, no audit implications (opening the reference is not a data access).

## Backend / build notes

- Purely a frontend concern; no backend work. If shortcuts ever become
  user-customizable, the custom key map would be a per-user UI preference (stored
  server-side alongside other view prefs) — not built.
- **Accessibility follow-ups:** row focus is a roving visual highlight, not yet a
  true `roving-tabindex`/`aria-activedescendant` grid; a full ARIA grid pattern
  (real `tabindex` management, `role="row"/"gridcell"`, screen-reader announcement
  of the focused row) is a follow-up for production.

## Keeping this current

Every new shortcut = a `window.SHORTCUTS` entry (this file's rule + `CLAUDE.md`).
When a new page adds shortcuts, add a new `scope`/`page` group; when a shortcut
changes or is removed, edit/remove its registry entry in the same turn. Update the
Appointments table above (or add a per-page section) when that page's set changes.


## Added 2026-07-24 — Appointments duplicate & delete

Two entries added to the `Appointments` scope in `window.SHORTCUTS`
(`pages/Shortcuts.jsx`), matching the new row actions:

| Keys | Action | Guard |
| --- | --- | --- |
| `D` | Duplicate the focused appointment | booking permission (`canManage`); ignored while typing or a dialog/drawer is open |
| `Delete` / `Backspace` | Delete the selected rows, else the focused row — opens the confirm dialog | Administrator / Owner / Practice manager only (`apptCanDelete`); audit-logged on confirm |

Both handlers sit in the existing Appointments key effect, so they inherit its
typing guard and its "any modal open ⇒ don't fire" check, and `delTarget` was added
to that check so the confirm dialog swallows further key presses.


## Added 2026-08-03 — Client form (⌘S / Esc)

New `Client form` scope (`page: 'clients'`) in `window.SHORTCUTS`, covering the
full-page client create/edit screen (`pages/ClientForm.jsx`):

| Key | Action | Notes |
|---|---|---|
| `⌘S` / `Ctrl+S` | Save the client record | Blocked when required fields are missing — the form scrolls to the first section with an error |
| `Esc` | Leave the form | Prompts to discard when there are unsaved changes |

The handler lives in `ClientFormPage` and only exists while that page is
mounted. It bails out when the discard-confirm dialog is up or when any
`[role="dialog"]` is present, so drawers, dialogs and the shortcuts overlay keep
ownership of `Esc`. `⌘S` deliberately preempts the browser's Save-page dialog.
