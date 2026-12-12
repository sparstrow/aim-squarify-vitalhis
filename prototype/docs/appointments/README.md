# Appointments

> **Terminology (2026-08-02):** the word "Appointment" itself is now a
> renameable term (Settings → Terminology → Labels & terms), alongside
> Client/Provider/Service — e.g. a mental-health preset shows "Session"
> throughout this screen instead. See `docs/settings/README.md` for the full
> term map and what's wired where; internal keys/routes are unaffected.

Two parts: the **New / Edit / Detail drawers** (booking form, used everywhere
an appointment is created or opened) and the **Appointments list page**
(`ui_kits/vitalhis_app/pages/Appointments.jsx`) — the lifecycle table view
reachable from the single Appointments nav item, with All / Upcoming /
Requests / Past / Cancelled as an in-page Tabs switch (not separate
routes/sidebar sub-items — see "Change: sub-nav → in-page tabs" below).

Source: `ui_kits/vitalhis_app/pages/AppointmentForm.jsx` (drawers) and
`ui_kits/vitalhis_app/pages/Appointments.jsx` (list page) · drawers also
referenced from `pages/Calendar.jsx` and `pages/CalendarFloor.jsx`.

> **Note on duplication**: `pages/AppointmentDrawer.jsx` at the project root is
> an **earlier, simpler prototype** of this same drawer (no edit mode, no
> location-scoped room list, no recurrence section). The one actually wired
> into the app is `ui_kits/vitalhis_app/pages/AppointmentForm.jsx`. Treat that
> file as the spec; the root-level one is kept for history/comparison only.
> Same pattern for the list page: `pages/AppointmentsList.jsx` at the project
> root is an earlier snapshot of this screen, renamed from `Appointments.jsx`
> to `AppointmentsList.jsx` to stop colliding with the wired-in
> `ui_kits/vitalhis_app/pages/Appointments.jsx` in the design-system component
> registry. Treat the `ui_kits` copy as the spec.

**Requests** is now built: it's the existing `pending` status, shown as its
own tab with Approve (→ `confirmed`) / Decline (→ `cancelled`) row and bulk
actions. This resolves the earlier open question (client-submitted booking
request vs. waitlist entry vs. pending status) by choosing the simplest
reading — a "request" is just a not-yet-confirmed appointment already in the
calendar. See "Data model" and "Change: sub-nav → in-page tabs" below.

## Overview — drawers

A right-side slide-in drawer used for both creating and editing a single
appointment, plus a companion read-only detail drawer.

## Screens & states

### New / Edit drawer (`AppointmentDrawer` component in `AppointmentForm.jsx`)

Same component handles both modes (`editEvent` prop present ⇒ edit mode).

Fields, top to bottom:

1. **Live preview card** — mirrors client name, service badge, time range
   (flags red if it overflows closing time), room, provider — updates as you type.
2. **Client** — searchable combobox (`ClientCombo`) over `CLIENTS`; typing a
   name with no match offers "Add new client "…"".
3. **Appointment type** — chip selector: Consultation, Physiotherapy
   (`treatment`), Follow-up, Assessment, Group Therapy. Selecting a type
   auto-fills **Service** unless the user has already hand-edited it.
4. **Service** (free text) / **Provider** (select from `STAFF`, required).
5. **Date** — native date input + "Today"/"Tomorrow" quick-pick chips.
6. **Start time** (15-min increments, bounded by the booking branch's real
   operating hours for the selected date — see "Operating hours & holidays"
   below, not a fixed 7:00–21:00 window) / **Duration** (15/30/45/60/90/120
   min) — shows computed end time, or a warning if the appointment would end
   after that day's real closing time.
7. **Room** — options are **filtered to rooms the selected provider has
   location access to** (see `locations/README.md` and `staff/README.md` for
   the access-grant model); auto-resets to the first accessible room when the
   provider changes, and is empty (placeholder "Select provider first") until
   a provider is chosen. If the provider has no accessible rooms at the
   branch, the field shows an empty state instead of blocking submission.
8. **Status** — Confirmed / Pending / Cancelled; no value pre-selected on a new draft.
9. **Conflict banner** — live-computed: any other non-cancelled event on the
   same day whose time overlaps AND shares either the same provider or the
   same room. Lists up to 3 conflicts with who/what/when.
10. **Notes** — free text.
11. **Recurring appointment** toggle (creation only) — expands a full
    recurrence configuration panel (see below). Submitting a recurring draft
    materializes the whole series (see "Recurrence" below), not just the one
    date shown in the drawer.
12. **Notify client** toggle — "Email & SMS confirmation on booking".
13. **Block provider calendar** toggle — "Reserve the slot in the provider's schedule".

Footer: Cancel / Create Appointment (or "Save Changes" in edit mode) —
disabled until a client is selected, a provider is chosen, a start time is
selected, the time doesn't overflow closing, **and the selected date isn't a
closed day/holiday for the booking branch**. The helper text next to the
buttons names whichever of those is still missing.

**Nothing is pre-selected on a brand-new draft** — Client, Provider, Start
time, Room, and Status all open empty (Select-style placeholder text), and no
provider/room combination is guessed. Only `editEvent` (edit mode) or an
explicit `prefill` from the caller (e.g. clicking a specific calendar slot,
which supplies a real day/time) fill anything in. This replaced an earlier
default that auto-picked the first staff member as Provider — which in turn
pre-selected a Room and could show a scheduling conflict for a booking the
user hadn't configured yet.

#### Recurrence panel (`RecurringSection`)

- **Frequency**: Daily / Weekly / Biweekly / Monthly / Yearly / Custom.
- **Custom**: repeat-every-N-weeks interval.
- **Weekly/Biweekly/Custom**: day-of-week toggle row.
- **Monthly**: "day N of each month" vs. "the Nth `<weekday>` of each month".
- **Ends**: Never / On date / After N occurrences.
- **Keep same appointment time** toggle.
- Read-only timezone line (`Intl.DateTimeFormat().resolvedOptions().timeZone`).
- A live plain-English summary line ("Repeats every 2 weeks on Monday and
  Wednesday until…").
- **This configuration now materializes a real series on create** — submitting
  with Recurring on calls `expandRecurrence(master, recur)` (`RecurrenceKit.jsx`)
  to generate every concrete occurrence up front (see "Recurrence" below),
  instead of creating only the single chosen date.

### Detail drawer (`AppointmentDetailDrawer`)

Read-only. Hero card (title, service badge, time+duration), then rows for
Date, Provider (avatar+name), Room, Status (dot + label), and Notes if
present. Footer: Close / Edit (opens the Edit drawer with this event).

**Presentation modes (`docked` prop).** The same component renders in two ways:

- **Docked split-view (default on the Appointments list page, roomy desktop).**
  Passed `docked`, the panel renders **inline as its own card beside the table**
  (no scrim, no fixed positioning). Opening it shrinks the list card (which keeps
  its column min-widths and simply gains an internal horizontal scroll) rather
  than covering it, so the list stays fully visible and clickable — clicking
  another row, or arrowing with **J / K / ↑ / ↓**, updates the docked panel live
  without a close/re-open cycle. Enters/exits by animating its width (`appt-dock-in`
  / `appt-dock-out`, tokened easings, `prefers-reduced-motion` respected).
- **Overlay drawer (fallback).** Without `docked` it is the original fixed
  right-side drawer with a scrim. The list page uses this on **narrow viewports
  (< 1180px)**, on **mobile**, and on the **Recurring tab** (occurrence details);
  Calendar / CalendarClient / CalendarStaff continue to use overlay everywhere.
  The **Edit** flow (`AppointmentDrawer`) always overlays, regardless of mode —
  editing wants the scrim's focus + full width.

The page picks the mode via `dockDetail = detailEv && !isMobile && innerWidth ≥
1180 && tab !== 'recurring'`; a resize listener (`dockNarrow`) flips docked↔overlay
live as the window crosses 1180px while a detail is open. No PHI/RBAC behavior
changes with the mode — Notes visibility, the Edit button gate, and audit-on-view
are identical in docked and overlay (see "Interactions & business rules").

**Selected-row highlight.** While a detail panel is open (docked or overlay),
the row whose appointment it shows is highlighted in the list — `--row-selected`
background plus a 3px `--primary` inset bar on its leading edge (sticky/pinned edge
cells inherit the same tint so the highlight is continuous). Purely a visual
affordance keyed off `detailEv.id`; no data, PHI, or RBAC implication.
`--row-selected` is a dedicated **opaque** token (`colors_and_type.css`, both
themes) — the previously used `--primary-subtle` is translucent in dark mode, which
made the selected row's sticky/pinned cells transparent so horizontally
scrolled-under cell content showed through them (looked like the docked panel was
overlapping the table). Any table row fill painted onto sticky cells must be
opaque.

## Data model

An appointment/event object as passed between Calendar and these drawers:

```
{
  id, type, special,
  title (= client name), service, staff (provider name), room,
  start (Date), end (Date), allDay,
  status: 'confirmed' | 'pending' | 'cancelled',
  notes,
  _new (transient flag used only to trigger a grow-in animation)
}
```

Room options come from `LOCATION_TREE` filtered by
`locAccessHas(providerGrants, {branchId, floorId, roomId})`. Booking now
resolves the branch dynamically via `window.getCurrentBranchId()` (defined in
`data.jsx`) instead of a hardcoded branch id — it reads a `localStorage`-
persisted "current branch" (falling back to the first branch in
`LOCATION_TREE`), meant to be seeded from the logged-in staff member's home
branch, or their active selection once a location switcher exists. Calendar,
CalendarClient and CalendarStaff all read the same global for their hours/
closed-day logic, so switching the current branch updates every scheduling
view consistently. The provider dropdown is also filtered to staff with
location access to the current branch (`providersForBranch`), so a provider
who doesn't work at this branch can't be selected — matching the existing
room-access filtering.

## Operating hours & holidays

The drawer resolves the booking branch's real hours for whichever date is
selected (`apptDayInfo` → `locIsOpen`, from `LocationKit.jsx` — see
`locations/README.md` for the underlying Branch/Building hours+holidays data
model) and uses it in three places, replacing the old fixed 7:00–21:00
constants (`APPT_START_H`/`APPT_END_H`, still present as a fallback for before
the branch has resolved):

- **Start time options**: the time picker's range is that day's real
  open–close window, not a flat constant — picking a different date reshapes
  the list.
- **Closing-time warning**: "Ends after closing" now compares against that
  day's real close time, not a hardcoded 21:00.
- **Closed-day banner**: if the selected date is a holiday or a weekday the
  branch's weekly hours mark closed, a red banner explains why (holiday name,
  or "<branch> is closed on <weekday>s") and **blocks submission** —
  `canCreate` requires `dayInfo.open` alongside the existing client/provider/
  time checks.

## Recurrence

Recurring appointments are **materialized**, not virtual: creating one expands
the full series into concrete occurrence events at booking time
(`expandRecurrence` in `pages/RecurrenceKit.jsx`, shared by every screen that
creates appointments — Appointments list, Calendar, Staff view, Client view).

- **Engine** (`recurrenceDates`): supports Daily / Weekly / Biweekly / Monthly
  (day-of-month or Nth-weekday) / Yearly / Custom (every-N-weeks + days), the
  same rule set the `RecurringSection` form captures. Generation is capped by
  whichever is sooner: the rule's own end condition (on date / after N
  occurrences) or a hard 12-month safety horizon (`RECUR_HORIZON_MONTHS`) —
  so a "Never" end can't generate an unbounded series. The originally-booked
  date is always kept as occurrence 0 even if it falls outside the selected
  days-of-week (an edge case in the demo form, not a real conflict).
- **Data model**: every occurrence carries `seriesId` (shared across the
  series), `seriesIndex` (0 = the originally-booked slot), a copy of the
  `recurrence` rule, and `seriesException` (true once an occurrence has been
  edited "this event only" and no longer follows the series). Occurrence ids
  are `<masterId>-r<index>` (index 0 keeps the master's own id).
- **Editing or cancelling one occurrence** (Edit, or Approve/Decline/Cancel/
  Restore from the row "⋯" menu or bulk bar) opens a **scope-picker dialog**
  (`RecurrenceScopeDialog`) whenever the target belongs to a series — the same
  This event / This and following events / All events 3-way choice Google
  Calendar and Outlook use:
  - **This event** — only that occurrence changes; it's flagged
    `seriesException: true` and shows a "Modified" tag + a note in its detail
    drawer/edit drawer that it no longer follows the series.
  - **This and following events** — the target occurrence and every later one
    in the series (by `seriesIndex`) split off into a **new** `seriesId`
    carrying the edited fields (and, for a field edit, the new time-of-day —
    each occurrence keeps its own date).
  - **All events** — every occurrence in the series gets the same treatment,
    keeping the original `seriesId`.
  - Status-only changes (cancel/restore/approve/decline) use the same scoping
    (`applySeriesStatus`) without touching dates. **Bulk** actions (the
    multi-select action bar) apply only to the explicitly checked rows — no
    scope dialog, since the selection itself is already an explicit occurrence
    list.
  - Both scope functions live in `pages/RecurrenceKit.jsx` and operate on
    whatever in-memory event array the calling screen holds — they don't
    reach across screens (see the existing "separate in-memory copy" caveat
    in `calendar/README.md`).
- **Indicator**: a small repeat icon marks any occurrence that belongs to a
  series — on the Appointments table's Client cell, the Calendar/Staff/Client
  view chips and popover, and the month/agenda views; the detail and edit
  drawers add a "Recurrence" row with a plain-English summary
  (`buildRecurSummary`) and the "Modified" tag when applicable. Floor view is
  out of scope — its sessions are procedurally generated per room/day
  independent of the appointments dataset (see `calendar/README.md`), not real
  recurring bookings.

## Cancel / decline confirmation (2026-07-25)

Every path that sets an appointment's status to `cancelled` — row "⋯" Cancel/
Decline, right-click context menu, the bulk-selection bar, and the Recurring
tab's series-level Cancel series / bulk Cancel series — now opens
`CancelConfirmDialog` before committing, instead of changing status
immediately. A recurring row still resolves its This event/This and following/
All events scope first (`RecurrenceScopeDialog`), then shows the cancel
confirm. Approve/Restore are unchanged (no confirm — reversible, non-
destructive).

- The dialog states what will happen ("moved to the Cancelled list… can be
  undone with Restore") and has a **"Notify client(s) by email"** checkbox,
  default **on**. Buttons: **Keep** (dismiss, no change) / **Cancel
  appointment(s)** or **Decline** (danger, commits).
- On confirm, the status change is applied (single row, the selected bulk set,
  or every occurrence in the series/each selected series) and a single
  `window.logAudit` entry is written per action including a **Client notified:
  Yes/No** diff row, so the notify decision is part of the audit trail.
- `ApptDeleteDialog`'s "Cancel instead" affordance now also routes through this
  confirm dialog rather than cancelling immediately.
- Client-side prototype only — see Backend-build notes below for what a real
  implementation needs.

**Backend-build notes:** the notify checkbox has no real side-effect yet — a
backend needs to actually dispatch an email/SMS cancellation notice when
checked, and record delivery status. The confirm step itself is advisory
client-side UX; a real cancel/decline endpoint should be the single source of
truth (this prototype only mutates local component state, per the existing
"Backend / build notes" section below).

## Interactions & business rules

- **Type → Service auto-fill**, overridable once the user edits Service directly.
- **Room list recomputes on provider change**, scoped to that provider's
  `locationAccess` grants (all / custom branch+floor+room combination).
- **Conflict detection**: same-day time overlap AND (same provider OR same
  room), excluding cancelled appointments and (in edit mode) the appointment
  being edited itself.
- Submission is blocked while: no client, no provider, or the appointment
  would run past closing time (21:00).

## Role-based access (RBAC) — Jul 2026

The list page and the shared appointment drawers now gate actions and PHI by the
signed-in role (`window.AUDIT_CURRENT_USER.role`). **All checks are advisory,
client-side only** — a real backend MUST enforce them server-side against the
session and scope PHI minimum-necessary; the client gate is defense-in-depth /
UX, not security.

- **Manage actions** (`MANAGE_ALLOWED_ROLES` in `Appointments.jsx` =
  Administrator / Owner / Practice manager / Front desk / Practitioner) — create
  (New Appointment), Edit, Approve, Decline, Cancel, Restore, and all bulk
  equivalents. A role **not** in the set gets a **view-only table**: no New
  Appointment button, no row "⋯" menu, no mobile approve/decline buttons, no row
  or header selection checkboxes (so no bulk bar), and the right-click context
  menu shows only **Open details** + **Copy appointment no.** The shared
  `AppointmentDetailDrawer` (reused by Calendar too) hides its **Edit** button
  for the same non-manage roles.
- **Notes column is clinical PHI** (`NOTES_ALLOWED_ROLES` = Administrator /
  Owner / Practice manager / Practitioner — **excludes Front desk**). For a role
  without a clinical need-to-know it is removed **entirely**, minimum-necessary:
  dropped from the column universe (the Display picker never offers it), stripped
  from any persisted/saved-view column selection, omitted from the **CSV export**
  column set, removed as an **Advanced filter** facet, and excluded from
  **free-text search matching** (so a note's contents can't be inferred by
  searching). The `AppointmentDetailDrawer` also hides its Notes block for those
  roles.
- Default demo user is Administrator, so the prototype shows full access unless
  `window.AUDIT_CURRENT_USER` is set to a narrower role.

**Backend-build notes (RBAC):** the role lists above are hardcoded client
constants — a backend must (1) enforce manage-action permission on the actual
create/edit/status endpoints (not just hide UI), (2) enforce Notes (and any
future PHI column) visibility server-side and never send restricted PHI to the
client at all, (3) apply minimum-necessary row scoping (which patients/providers
a role may see) to the list query itself, and (4) audit PHI view/edit under the
existing `logAudit` rules. The Calendar/CalendarStaff/CalendarClient screens
reuse the same drawers but do **not** yet gate their own inline
create/edit/approve entry points by role — that's a follow-up so every entry
point into a manage action is consistently gated (frontend + backend).

## Motion & touch (Jul 2026)

- Replaced the one hardcoded `transition: 'opacity 120ms ease'` on the sort-header
  arrow with the shared motion tokens (`--dur-fast` / `--ease-standard`), so the
  list page matches the CLAUDE.md motion rule and its sibling components.
- Mobile request-row **Approve/Decline** buttons are now 44px (was 28px) to meet
  the ≥44px touch-target minimum; desktop dense-table icon buttons stay 28px
  (mouse targets, not touch).

## Persistence

None of its own — the drawer only calls `onCreate`/`onSave`/`onClose` props;
the caller (`CalendarScreen`) holds the actual in-memory event list (see
`calendar/README.md`).

### Row density (list table)

The list table (every tab except Recurring) has a **Row density** control inside
the toolbar **Display** menu (`DisplayButton`, alongside column visibility +
freeze) offering **Compact / Standard /
Comfortable**. This changes *row height only* — 40 / 47 / 54px rows and 34 / 36
/ 38px headers — to let front-desk staff trade legibility for how many rows fit
on screen; it does **not** change page size (how much data loads). Default is
`comfortable` (the original row height). The choice is view-state, not PHI, so
it needs no access control or audit trail. Rows animate height on change via
the shared motion tokens (`--dur-fast` / `--ease-standard`).

**Persistence:** the density choice persists to `localStorage` under
`vitalhis_appt_density` (this browser only) — a real implementation should store
it per user as a UI preference (server-side, alongside the saved-view/column
settings) so it follows the user across devices.

## Overview — list page

`AppointmentsScreen` (single route: `appointments` — no sub-routes) renders
the same underlying appointment dataset as Calendar (`CAL_EVENTS`, minus
all-day/non-clinical markers) as a table instead of a time grid. One page
component holds all five lifecycle views as internal `tab` state, switched via
a `Tabs` bar (All / Upcoming / Requests / Past / Cancelled, each with a live
count) rendered directly under the page header — see "Change: sub-nav →
in-page tabs" below for why this replaced the old sidebar sub-items.

- **All**: every event regardless of status or date, descending (most recent first).
- **Upcoming**: `status === 'confirmed' && start >= CAL_NOW`, ascending by date.
- **Requests**: `status === 'pending'`, regardless of date, ascending by date.
- **Past**: `status === 'confirmed' && start < CAL_NOW`, descending (most recent first).
- **Cancelled**: `status === 'cancelled'` regardless of date, descending.

Upcoming/Requests/Past/Cancelled are mutually exclusive and cover every
status × date combination — a pending booking always lives in Requests until
it's approved or declined, never duplicated into Upcoming. **All** is a
union view on top of the same data, purely for browsing/searching across
every status at once — it introduces no new state.

Table columns (desktop grid): row checkbox, Client (avatar + name, always
shown), Appointment No. (`displayNo`, monospace `APT-…` record number, sortable,
em-dash if absent), Date, Time, Duration (computed from `end - start`, e.g. "30 min"),
Type (colored chip, same palette as Calendar), Service, Provider (avatar +
name), Room, Status (`Badge`), Notes (truncated, em-dash if empty), row
action — every column except Client can be hidden via the **Columns** picker
(see below), covering every field on the appointment record. Mobile collapses to a
card list (no row selection or column picker). Clicking anywhere on a row
except the checkbox/action opens the same read-only
`AppointmentDetailDrawer` used by Calendar, whose Edit button opens
`AppointmentDrawer` in edit mode — both drawers are reused as-is, not
reimplemented.

The desktop table body scrolls independently via a viewport-fill layout: on
non-recurring lifecycle tabs the screen root becomes a full-height flex column
(`height:100%` inside the app's `<main>`, which is itself a bounded flex child),
and the table card is the single `flex:1; min-height:0; overflow:auto` region.
PageHeader, tabs, toolbar, bulk bar and pagination take their natural height;
the table consumes whatever's left, so long result sets scroll inside the table
(sticky header) rather than growing the page — no magic-number height. Both axes
scroll (vertical for rows, horizontal for wide/reduced column sets). The
recurring tab and mobile keep natural flow and let `<main>` scroll the page.

**Vertical-space compaction (chrome above the table).** To show more rows per
screen, two header bands were collapsed: (1) the **lifecycle tabs now share the
toolbar row** rather than sitting on their own line — tabs render on the left of
the same flex row, query controls next, display/view controls pinned right (the
row wraps on narrow viewports). The **Recurring** tab, which has no toolbar,
keeps its tabs on a standalone row. (2) The PageHeader **subtitle is inlined
after the title** (`Upcoming Appointments — Mississauga Clinic · …` as
muted inline text) instead of a second stacked line, so `PageHeader` renders no
`subtitle` line here. Together this reclaims ~one row of vertical space above the
table. Purely a layout/legibility change — no PHI, data, or RBAC impact.

**Toolbar**: free-text search (title/service/staff/room/notes), the shared DS
`DateRangePicker` (trigger button with prev/next paging that shifts the
applied range by its own span, opening a popover with quick presets — Today,
Yesterday, This/Last week, Past two weeks, This/Last month, This/Last year —
beside a real two-month calendar grid; click a day to start a custom range
and a second to complete it, Clear/Apply to confirm — never a raw date
input), the shared DS **`QuickFilter`** — an inline filter-chip builder
(Linear/Notion style) on the lifecycle tabs: a **“+ Filter”** command palette
adds a facet, which drops in as an editable chip `[field] [operator] [value(s)] ✕`.
Each chip's **operator** (is / is any of / is not) and **value set** are
editable in place via popovers; the chips live inline in the toolbar (no
separate applied-chip row anymore). Facets: Appointment type, Practitioner,
Client, Service, Room, Status, Duration — one per filterable table column, with
live counts scoped to the current tab + search, palette-grouped as enum facets
then Duration. The **Recurring** tab keeps the shared DS `FilterDrawer`
(facets: Appointment type, Practitioner, Client, Service, Room, Status,
Duration — one facet per filterable table column, with live counts scoped to
the current tab + search), a **Display** menu (row density + column
visibility/order + column freeze, all folded into one popover — see below), and
a **Views** picker. The toolbar is split into two clusters: **query** controls
(search, date range, quick filter) on the left, **display/view** controls (a live
result count, Display, Views) pinned right. Only the active **date range** shows
as its own removable chip under the toolbar (the facet filters are the inline
chips themselves; QuickFilter carries its own **Clear**). Recurring-tab facet
sections in the drawer start collapsed by default (DS-wide
`FilterDrawer` behavior, see `docs/calendar/README.md`); pass `defaultOpen: true`
on a section definition to have it open automatically.

### Advanced filter (nested boolean group builder)

Next to the QuickFilter chips, an **Advanced** button (shared DS component
`components/AdvancedFilter.jsx`, `window.VitalHISDesignSystem_865c6e`) opens a
right-side **group builder** drawer — deliberately a *different, more powerful*
tool than the quick chips, not a restyle of them. The model is a root group
with a **Match All / Any** toggle over a list of **rules**, where each rule is
either a typed condition `[field] [operator] [value]` **or a nested group** with
its own All/Any. That lets a user express boolean structure the flat quick chips
structurally cannot — e.g. `(Type is Physiotherapy AND Provider is Chen) OR
(Status is Pending AND Date is before Friday)`. A vertical AND/OR connector rail
left of each rule keeps the structure legible; nested groups render as tinted
cards; nesting is capped at `AF_MAX_DEPTH` (2) so it can't become unreadable.

Operators are derived per field kind — **enum** (is / is any of / is not),
**text** (contains / doesn't contain / is / is not), **date** (is on / before /
after / between, via the DS `DatePicker`), **number** (= / ≠ / > / < / between).
Fields: the seven filterable columns as enum, plus **Date** (date),
**Duration (min)** (number, with range operators), and **Notes** (text). All
field/operator/value controls are DS-styled custom dropdowns rendered
`position:fixed` (anchored to their trigger, flipped to stay on-screen) so they
escape the scrolling drawer's clip. The apply button shows a live
"Show N appointments" preview scoped to the current tab + search + date range.

**Still one filter state for the trivial case (Option B).** The quick chips and
the builder share a single source of truth so the two never fight:

- Opening Advanced **seeds the builder from the current quick chips**
  (`AdvancedFilterModel.fromQuick` — enum facets become a flat group of
  `is`/`is not` conditions).
- On Apply the model is pruned (`prune` drops incomplete leaves + empty groups).
  If the result is **simple** (`isSimple`: flat — no nested groups — match:'all',
  one enum is/is-not condition per field) it **collapses back into editable quick
  chips** (`toQuick`) and Advanced clears.
- Anything using a **nested group**, **Any (OR)**, a **range**, or a
  **text/date operator** can't be drawn as independent facet chips, so it
  **stays advanced**: the quick chips step aside and the toolbar shows a single
  **"N conditions · match all/any"** summary chip (with its own ✕ to clear) that
  reopens the builder.

So `advActive = AdvancedFilterModel.count(advanced) > 0` (count = total leaf
conditions across the tree) — when true the row filter uses
`AdvancedFilterModel.matches(ev, advanced, advancedFields, APPT_FIELD_VALUE)`
(recursive group evaluation) and the quick `filters`/`filterOps` are held empty;
when false the existing `matchesFacets` path runs unchanged. Search and date
range are always ANDed on top. Advanced is a lifecycle-tab control only (like
QuickFilter); the **Recurring** tab keeps its `FilterDrawer`.

**Caveat:** Duration is a *number* field in the builder (range operators) but an
*enum* facet in QuickFilter, so an active Duration quick-chip isn't carried into
a builder session opened from it (every other facet round-trips). The live
preview count makes the effective filter visible before Apply.

**HIPAA:** same rules as QuickFilter — filtering by Client/Provider narrows which
patient records are visible, so those option lists must be role-scoped
(minimum-necessary) where the host builds `advancedFields`, and applying a filter
is PHI access under the existing audit rules. The **Notes** text condition
searches PHI, but adds no new exposure — the toolbar search box already matches
`ev.notes` — and it follows the same role gating as the Notes column once RBAC
column gating (see Planned) lands. The model is view-state, captured in saved
views and persisted the same way as the facet filters.

### Quick filter operator (`filterOps`) & data model addition

The QuickFilter's per-facet operator lives in a new `filterOps` state:
`{ <facetKey>: 'is' | 'is not' }` (a missing key means `is`; `is` vs. `is any
of` is purely display, driven by how many values that facet holds). It rides
alongside the existing `filters` object: `matchesFacets(ev, f, ops)` now negates
a facet's membership test when its operator is `is not`. `filterOps` is captured
in **saved views** (added to the saved-view object next to `filters`), persisted
the same way, and cleared by QuickFilter's Clear. It is view-state, not PHI — no
access control or audit trail of its own. The reusable control is a new DS
component, **`components/QuickFilter.jsx`** (`window.VitalHISDesignSystem_865c6e`),
consuming the same `FilterSectionDef[]` shape as `FilterDrawer`, so a page can
drive both from one filter state.

**Per-option swatch (checklist/chip visual parity with the table):** `FilterOption`
now carries an optional `swatch` (`components/FilterDrawer.d.ts`, shared with
`QuickFilter`) so a facet's value checklist — and the chip's collapsed value
label — shows the same visual the field already uses in the table, instead of
falling back to plain text: `{ kind: 'status', status }` for Status (same dot
color as `StatusBadge`), `{ kind: 'avatar' }` for Practitioner/Client (initials,
deterministic palette color — same as the table's person avatars), `{ kind:
'dot', color }` for Appointment type (the same `colorFor(...).border` color as
the calendar/table type chip). Room and Service have no swatch — neither is
badge-styled elsewhere in the table, so plain text stays correct there. The
Recurring tab's `FilterDrawer` sections carry the same treatment (Series status
as a 3-color dot: active/modified/cancelled). This is display-only — no new
data, no HIPAA/RBAC implication beyond what already applies to these facets.

**HIPAA:** filtering by Client or Provider narrows which patient records are
visible. Selectable Client/Provider values must be scoped to what the signed-in
role may see (minimum-necessary), and the resulting query treated as PHI access
under the same audit rules as opening the list (see role-aware architecture in
CLAUDE.md). QuickFilter renders whatever `sections` the host supplies, so the
role scoping happens where those option lists are built.

**Columns picker** (`ColumnsButton`): a popover checklist of every table
column except Client (pinned — always shown, since it's the row's identity
and click target). Each row toggles that column's visibility independently;
a "Select all" row at the top of the list (checked/unchecked/indeterminate to
reflect the current selection) toggles the whole togglable set in one click,
in place of separate Select all/Deselect all buttons. Grid
template and minimum table width (`TABLE_COLS`/`TABLE_MIN_W` in
`Appointments.jsx`) are computed from the current visible-column set, so
hiding columns actually reclaims horizontal space rather than leaving blank
grid tracks.

On the lifecycle tabs (Upcoming/Requests/Past/Cancelled; `orderable` prop
defaults `true`), checked columns also carry a drag handle (six-dot grip,
pointer-capture based drag — press and hold to pick up, drag up/down, release
to drop) that reorders `columns` itself: the `columns` state doubles as both
the visibility set *and* the display order for non-locked columns —
`visibleColumnDefs` builds the table's column list as `[locked columns in
their fixed position, ...columns.map(key => lookup in ALL_COLUMNS)]`, so
dragging a row in the popover immediately reorders that column in the live
table (grid template + header + every row cell all key off the same
`visibleColumnDefs` output). Hidden (unchecked) columns render below the
draggable ones, in their fixed `ALL_COLUMNS` order, with no grip — they have
no position to drag until checked back on (re-checking appends them to the
end of `columns`, i.e. the right edge of the table). Recurring tab's
`ColumnsButton` passes `orderable={false}`: that table's five optional
columns (Appointment No./Pattern/Next/Provider/Status) are still rendered as fixed
conditional cells rather than a generic ordered map, so drag reordering has
no table to act on there yet.

**Display menu** (`DisplayButton`): row density, column visibility + drag-order,
and column freeze are folded into **one** toolbar control (replacing the
separate Columns and Density buttons) — a popover with a Row-density segmented
control on top and the column checklist below.

**Column freeze / pin** (in the Display menu): every visible column carries two
small freeze buttons (⇤ / ⇥) that pin it to the **left** or **right** edge.
Frozen-left columns render first, frozen-right last, and stay put (CSS
`position: sticky` with cumulative offsets that account for the 16px row gutter
+ 10px column gaps) while the middle columns scroll horizontally — the standard
"freeze pane" behaviour for wide tables. The **row checkbox is always frozen
left** and the **row-actions (⋯) column always frozen right**, so selection and
per-row actions never scroll out of reach; a subtle 1px divider marks each
frozen boundary. Client is frozen left by default (its flexible `minmax`
width collapses to a fixed 200px once pinned). Pin state is a per-user view
preference (persisted, captured in saved views) — pure presentation, no PHI, so
no access control or audit trail. Freeze applies to the desktop lifecycle
tables only; the mobile card list and the Recurring series table are unaffected.

**Column resize** (drag the header edge): each column header has a grab handle
on its right edge — drag to set an explicit pixel width (min 64px), double-click
to reset that one column, or **Reset column sizes** in the Display menu to clear
all overrides. Resizing the Client column drops its flexible `minmax(…,1fr)` for
the fixed width. Widths persist per user (`vitalhis_appt_colwidths`) and are
captured in saved views alongside pin state. The 9px hit zone shows a visible
grab bar (`--primary`) on hover and stays lit for the duration of the drag
(`.col-resize-handle` / `.is-resizing` in `colors_and_type.css`) so the affordance
isn't blind — previously the handle was hit-testable but invisible.

**Column-header right-click menu** (`HeaderContextMenu`): right-clicking any
data-column header (desktop lifecycle + recurring headers) opens a cursor-anchored
context menu — a fast per-column path to the same view controls already reachable
via the header click / Display menu, so power users don't have to hunt for them.
Items, all of which act on that one column and are **per-user view preferences
(no PHI, no RBAC/audit gate)**:
- **Sort ascending / Sort descending** — set a single active sort on the column
  (active direction highlighted); **Clear sort** appears when the column is
  currently sorted. Same `sorts` state the header-click cycle drives, so the
  arrow indicators stay in sync.
- **Pin to left / Pin to right** — toggle `pinned[key]` (relabels to **Unpin
  from …** when active); identical to the Display menu's ⇤ / ⇥ freeze buttons.
- **Hide column** — removes the column from the visible set (`columns`); disabled
  with an "Always shown" note for the locked **Client** column. Hiding Notes here
  obeys the same clinical gate as elsewhere (the column only exists for permitted
  roles).
- **Autofit this column / Autofit all columns** — genuinely content-based:
  measures the header label plus every row currently in view for that column
  (canvas text metrics, no DOM reflow) and sets an explicit width that fits
  that content, clamped to [`COL_MIN_W`, 360px] (same effect as
  double-clicking a resize handle). This replaced an earlier version that
  just cleared the override back to a hardcoded per-column default width —
  that default was too narrow for some values (e.g. long Type/Service
  labels), so "autofit" could squeeze cells until badges/text overlapped.
  Because it re-measures on demand, the fit stays correct as data changes —
  no fixed default to fall behind future longer values.

**"Group by this column"** is now built — see "Group by column" below —
generalising the Recurring tab's group-by-client toggle to any of the
lifecycle table's own fields.

**No frozen seam:** the table deliberately uses **no** CSS grid `column-gap` —
columns are spaced by each cell's interior `padding-left`, so a frozen cell's
opaque background sits flush against its neighbour and scrolling content cannot
show through the boundary (the earlier bleed-through bug). A scroll-aware drop
shadow appears on a frozen edge only while there's off-screen content that way.

**Saved views** (`ApptViewsButton`): captures search text, facet filters,
date range, visible columns, and the active lifecycle tab into one named,
persisted object. Views are listed in a popover (bookmark row + a star button
to flag one view as **default** + a delete button), with a "Save current
view" affordance at the bottom that opens a name field. Clicking a saved view
applies all of it at once, including switching tabs. Exactly one view can be
default at a time (starring a second view un-defaults the first; starring the
current default again un-defaults it with no replacement) — the default view,
if any, is read once on mount and seeds the toolbar/table's initial state, so
reopening Appointments lands on it automatically. Any manual edit to search/
filters/date range/columns (or applying a different view) clears the
"currently viewing an unmodified saved view" indicator, matching the same
rule Calendar's saved views already use.

**Row actions**: a single **"⋯" menu** (`RowActionsMenu`) replaces the old bare
icon button(s) — Edit is always present; the status action(s) below it follow
the row's own lifecycle (`rowActionKind`): Approve + Decline for Requests,
Restore for Cancelled, Cancel for everything else, matching **All**'s
per-row-status behavior described below. Choosing Edit or a status action on a
row that belongs to a recurring series opens the scope-picker dialog first
(see "Recurrence" above) before applying the change.

**Bulk actions**: a header checkbox selects every row on the current page;
selecting any row reveals a bulk action bar (selected count + the same
Cancel/Restore or Approve/Decline pairing as the row actions, + Clear). When
more rows match the current filters than fit on the page, a **"Select all N
appointments"** affordance under the bulk bar extends the selection across
*every* filtered row (not just the current page) — important now that the
dataset is expected to run to tens of thousands of records.
Selection and the underlying event-status edits are held in
`AppointmentsScreen`'s own state, which persists across all four tabs without
reload (switching tabs is just local `setTab` — the component never unmounts)
but resets on navigating away and back (fresh copy of `CAL_EVENTS` each mount,
not synced with Calendar's own independent copy).

**New Appointment** button opens the same creation drawer as Calendar,
prefilled only to today's date — Provider, Start time, Room, and Status open
empty for the user to fill in (see "Nothing is pre-selected on a brand-new
draft" above).

**Pagination**: client-side via the shared **`Pagination`** component (DS
"Option E" segmented bar) on both the flat list and the recurring/series list.
Rows-per-page 50/100/200 (default 50); the current-page dropdown jumps
directly to any page; changing page size resets to page 1. The "X–Y of Z"
label counts whichever unit is showing (appointments, or clients/series on the
Recurring tab).

**Filter summary (folded into the pagination bar)**: the count cell shows a
second, muted line — a plain-language sentence describing the *active* filter
state — whenever any filter, search term or date range is applied (nothing when
the view is unfiltered, so the bar is just "X–Y of Z" at rest). It reads e.g.
_"where Status is any of Confirmed or Pending"_, or with more facets _"where
the text "kim" appears; Status is Confirmed; Practitioner is Sarah Kim"_. This
replaces the earlier idea of a separate summary box — the count line and the
filter description are one combined element, so there's a single authoritative
"what am I looking at" line. Grammar rules: values for one field fold into a
single clause joined with "or" ("is any of Confirmed or Pending"); the verb
follows the operator ("is" / "is not" / "is any of" / "is none of" for enums,
"contains" / "is before" / "is between" … for advanced typed operators); an
Advanced model with **match:any** joins its clauses with "or" and nested groups
render parenthesised with their own and/or. Implementation: the sentence is a
pure derivation of the existing `filters`/`filterOps`/`advanced`/`search`/
`dateRange` state — no new state — built by `buildSummary()` in
`AppointmentsScreen`, which delegates the clause grammar to the DS model's new
**`AdvancedFilterModel.describe(group, fields, labelFor)`** (pure, React-free,
exported from `components/AdvancedFilter.jsx` for reuse on any page). Quick
facets round-trip through `AdvancedFilterModel.fromQuick(...)` so one describer
covers both quick and advanced modes. RBAC: `describe` only names facet state
that is already visible to the user, and the advanced **Notes** field is only
present in `advancedFields` when `canViewNotes`, so a clinical-notes condition
never surfaces in the summary for a role without notes access. `Pagination`
gained an optional **`summary`** prop (a React node rendered under the count);
omit it and the bar behaves exactly as before.

**Header row & group-header row colors**: the sticky column-header row and each
group-header row use `var(--muted)`, distinct from row/card background
(`var(--bg-surface)`) in both light and dark themes. Previously the group
header used `var(--bg-subtle)`, which is aliased to `var(--card)` in dark mode
— i.e. visually identical to `--bg-surface`/rows there; fixed by switching to
`--muted`.

## Group by column (lifecycle tables)

A **Group by** toolbar control (next to the result count/Display/Views cluster,
desktop lifecycle tabs only — like freeze/pin, it has no mobile equivalent)
folds the table into collapsible group headers, generalising the Recurring
tab's existing group-by-client toggle to any of six fields: **Status,
Appointment type, Practitioner, Room, Client, Date**. Notes is clinical PHI
and is deliberately never offered as a group field, matching its exclusion
from Columns/export/advanced-filter/search elsewhere on this screen.

- Each group header shows the field's existing table visual (a `Badge` for
  Status, the same colored chip for Type, avatar+name for Practitioner/Client,
  plain text for Room, the short date for Date) plus a count pill and a
  **total booked minutes** readout ("33h 15m total") — both computed from
  every row matching the current tab/search/filters/date-range, not just the
  page in view, so the numbers stay accurate as the user pages through.
- Click the chevron (or the header itself) to collapse/expand a group; a
  **Collapse all / Expand all** button appears next to Group by while grouping
  is active. The whole group-header row is a `role="button"` toggle (keyboard:
  Tab to focus, Enter/Space to collapse/expand), fixing an earlier bug where the
  chevron's `onClick` was silently dropped (the shared `Icon` component didn't
  forward `onClick`/other DOM props — now fixed in `shared.jsx`, so this also
  corrects any other `<Icon onClick>` usage app-wide). Each group header also
  carries its own checkbox that selects/
  deselects every row rendered under it (checked/indeterminate/unchecked),
  feeding the same bulk-action bar as row-level selection.
- **Rows rendered stay page-scoped**, same as the ungrouped table (the
  existing `Pagination` bar is unaffected) — grouping only reorganizes
  whichever rows are already on the current page into labeled clusters; a
  group whose rows span a page boundary simply shows its header again on the
  next page. This keeps the table's DOM bounded to one page's worth of rows
  regardless of dataset size (matching the "designed for 1,000+ rows" rule in
  CLAUDE.md) rather than unbounding it the way collapsing-for-scale would.
- Group order: **Status**/**Appointment type** follow their configured
  fixed-field/legend order; **Date** is chronological; **Practitioner**/
  **Room**/**Client** are alphabetical.
- Keyboard row-nav (J/K/Enter/E/X/D/Delete) walks the currently *visible*
  rows — collapsed groups are skipped — same focus/scroll behavior as the
  ungrouped table.
- **Persistence & saved views**: the chosen field persists to `localStorage`
  (`vitalhis_appt_groupby`, this browser only) and is captured in **saved
  views** (`groupBy` field, see below) like every other view preference here
  (columns, pin, density, widths) — pure view-state, no PHI, no audit trail
  of its own, since it only reorganizes rows the signed-in role can already
  see (Client/Practitioner grouping exposes nothing beyond what the Client/
  Provider columns already show).

**Backend-build notes:** none — grouping is computed client-side from the
already-loaded `events` array; a server-side-paginated implementation (see
"Planned" below) would need the grouping + per-group aggregate to move
server-side too, since the client would no longer hold the full filtered set
to compute accurate totals from.

## Data model — saved views

```
{
  id, name, isDefault,
  search, filters: { type: [], practitioner: [], client: [], service: [], room: [], status: [], duration: [] },
  filterOps: { <facetKey>: 'is' | 'is not' },   // QuickFilter per-facet operator; missing key ⇒ 'is'
  advanced: { match: 'all' | 'any', rules: [ /* condition {id,field,op,value,value2} | nested group {id,kind:'group',match,rules:[…]} */ ] },  // AdvancedFilter root group; when it has rules it REPLACES filters/filterOps (see "Advanced filter")
  dateRange: { from, to }, columns: [colKey, …], pinned: { colKey: 'left' | 'right' }, groupBy: 'none' | 'status' | 'type' | 'practitioner' | 'room' | 'client' | 'date', tab
}
```

`columns` lists the currently-visible non-locked column keys (subset of
`date`/`time`/`type`/`service`/`provider`/`room`/`status`/…); Client is implicit
and always included when a view is applied. `pinned` records which columns are
frozen to which edge (the always-frozen row checkbox and actions column aren't
stored). Applying a view with no `pinned` falls back to the default
(`{ client: 'left' }`).

## Scoped export (CSV) — the toolbar Export button

The toolbar **Export** button (formerly an inert stub) opens an **export dialog**
(`ApptExportDialog` in `Appointments.jsx`):

- **Scope** (radio): **Selected rows** (the current multi-select, across pages;
  disabled when nothing is selected), **This page** (the rows on the current
  page), or **All rows in this view** (every row matching the active tab + search
  + facet filters + date range). Each option shows its live row count.
- **Format** (radio): **CSV** (built). **Excel (.xlsx)** and **PDF** appear
  disabled with a "Soon" tag — see Planned below.
- **Column set**: the CSV is written with exactly the **currently visible columns,
  in their current (drag-reordered, pin-aware) order** — the dialog lists them so
  it's clear what will be written. Hidden columns are omitted.
- Confirming downloads `appointments-YYYY-MM-DD.csv` (client-side `Blob`, the same
  mechanism as the Audit log's CSV export).

### HIPAA / RBAC — export is bulk PHI egress

- **Permission-gated.** The button is enabled only for roles allowed to export
  (`EXPORT_ALLOWED_ROLES` = Administrator / Owner / Practice manager); other roles
  see it disabled with a tooltip explaining why. The gate reads the signed-in user
  from `window.AUDIT_CURRENT_USER`. **This is advisory client-side only — a real
  backend must enforce the role check *and* minimum-necessary row/column scoping
  server-side, and generate the file server-side for large exports.**
- **Audit-logged.** A successful export calls `window.logAudit({ action:
  'exported', resourceType: 'Appointments', … })` recording the row count and the
  chosen scope, so every download appears in the app-wide Audit log under a new
  **Exported** action type (see [`audit-log/`](../audit-log/README.md)). The dialog
  shows a HIPAA notice naming the acting user and reminding to export the minimum
  necessary and store the file securely.
- **Disabled on the Recurring tab** (series-shaped, not a flat row list) — the
  tooltip points the user to a list tab.

## Multi-column sort (lifecycle tables)

Column headers on the lifecycle tables (All / Upcoming / Requests / Past /
Cancelled) support **multi-key sort**:

- **Click** a header sets a single sort key and cycles it asc → desc → off.
- **Shift-click** a header **adds** it as a secondary (then tertiary…) key;
  shift-clicking an already-active key toggles its direction, then removes it.
- Active columns show the direction arrow plus, when more than one key is active,
  a small **order-rank badge** (1, 2, 3…) so precedence is visible. Sorting is
  stable (ties fall back to the tab's natural date order).

Implemented locally to this screen (`cycleSorts` / `applyMultiSort` / `SortHeader`
in `Appointments.jsx`); the shared `useSort`/`applySort`/`SortTH` every other
table uses stay single-key. The **Recurring** tab keeps single-key sort (its
`SortTH` reads the primary key only). Sort state is view-state — **not persisted**
and **not** part of saved views (no PHI).

## Bulk edit and Copy cell/row (2026-07-25) — inline cell editing considered and rejected

**Inline (double-click-to-edit) cell editing was built, then deliberately removed** for
this table. Reasoning: Appointments carries clinical-scheduling PHI (including surgical/
treatment bookings) where a stray double-click silently committing a Provider/Room/
Status change — with no confirmation step for Provider/Room — is an unacceptable
accidental-edit risk, especially given inline edits bypassed the booking drawer's own
conflict detection and room location-access validation. **Do not reintroduce per-cell
inline editing on this table.** Bulk edit was kept because it requires deliberate,
multi-step intent (select rows → open a named dialog → choose fields → confirm) rather
than a single stray double-click, and Copy cell/row was kept because it's read-only.
Any future field-level edit affordance here should go through an explicit, confirmable
step (the row's Edit action into the full drawer, or a dialog like Bulk edit) — never a
silent commit-on-interaction control.

### Bulk edit

The bulk-selection bar's new **Edit** button (`canManage` only) opens `BulkEditDialog` —
a checkbox per field (**Status / Provider / Room**) with a value picker, applying only
the checked fields across every selected row in one commit (`bulkEditFields`).

- **Notes is excluded from bulk edit** — mass-overwriting clinical free text across many
  records without per-record review is a data-integrity/PHI risk, so it's deliberately
  left to per-record editing (inline or the drawer).
- **Status can't be set to Cancelled from bulk edit** — Cancel already has its own
  confirmed, notify-aware bulk action (the bulk bar's Cancel button); duplicating that
  path here would bypass the notify decision and its audit trail.
- Any selected row belonging to a recurring series gets `seriesException: true` (same
  "this occurrence only" treatment as inline edit — no scope dialog, since the bulk
  selection is already an explicit row list, matching how other bulk actions behave).
- One `window.logAudit` entry per bulk-edit commit, resourceType `Appointments`, with a
  diff row per changed field (`before: '(multiple)'`, `after:` the applied value).

### Copy cell / Copy row (right-click)

The row right-click menu (`RowContextMenu`) gained **Copy cell** and **Copy row**,
above the existing **Copy appointment no.**:

- **Copy cell** copies the plain-text value of whichever column cell was right-clicked
  (tracked via a `data-col-key` attribute on each cell, resolved from the click target
  in the row's `onContextMenu` handler) — reuses `apptCsvCell(colKey, ev)`, the same
  per-column text formatter the CSV export already uses, so what's copied matches what
  the column displays/exports.
- **Copy row** copies every visible column's value for that row as a single
  tab-separated line (paste-ready into a spreadsheet) — same `apptCsvCell` per column,
  joined with `\t`, in the current visible/ordered/pinned column set (`eff`).
- Both are plain `navigator.clipboard.writeText` — no new PHI exposure beyond what's
  already rendered on screen (no audit entry, matching "Copy appointment no.", which is
  the same class of read-only clipboard convenience already in this menu).

### Backend-build notes

- Bulk edit's Provider/Room commits don't re-run conflict detection or room
  location-access validation per row — a backend should validate (or at least flag)
  conflicts server-side before persisting.

## Row actions — no per-row "⋯" menu

The desktop lifecycle table has **no per-row "⋯" actions menu**. Row-level actions
(Edit, Approve/Decline · Restore · Cancel, Open details, Copy appointment no.) are
reached via the **right-click context menu** (`RowContextMenu`), the **detail panel**
(opened by clicking a row), the **J/K/E/X keyboard shortcuts**, and — for one-or-many
rows — the **selection checkbox bulk-action bar**. The trailing table column is now
just right-edge gutter. `RowActionsMenu` is retained in source but no longer rendered
here. Read-only roles are unaffected (they never had row actions). No data/PHI/RBAC
change.

## Right-click context menu (lifecycle rows)

Right-clicking a desktop lifecycle row opens a **context menu at the cursor** (`RowContextMenu`) with the row "⋯" menu's actions plus two shortcuts: **Open
details**, **Edit**, the row's lifecycle status action(s) (Approve/Decline ·
Restore · Cancel, following `rowActionKind`), and **Copy appointment no.** (writes
`displayNo` to the clipboard). Edit / status actions on a recurring occurrence
still route through the recurrence scope-picker and the same `window.logAudit`
path as the ⋯ menu — no new PHI surface. Desktop only; the mobile card list is
unaffected.

## Keyboard shortcuts (Jul 2026)

The Appointments list is the first page wired for keyboard control. Handlers live
in `Appointments.jsx`; every shortcut is registered in the app-wide
`window.SHORTCUTS` registry (`pages/Shortcuts.jsx`) which drives the `?` reference
overlay — see [`keyboard-shortcuts/`](../keyboard-shortcuts/README.md) for the
registry contract and the global surface.

- `/` focus search · `N` new appointment · `J`/`↓` · `K`/`↑` move row focus ·
  `Enter` open focused row · `E` edit · `X` select/deselect.
- `N`/`E`/`X` respect the same `canManage` RBAC gate as their buttons (read-only
  roles' keypresses are no-ops); row-nav is desktop-only and skips the Recurring
  tab; all keys are inert while typing or while a drawer/dialog/menu is open.
- Focused row shows a `--ring` outline and is kept in view within the table's own
  scroll region (manual, not `scrollIntoView`); focus resets on tab/page/search
  change. A "⌘ ?" button in the toolbar opens the reference.

## Planned / future enhancements (table page)

The list page is intended as the model for every data table in the app. These
are designed-but-not-built table capabilities, in rough priority order — each
needs its own build and (wherever PHI is touched) a HIPAA review before shipping:

- **Advanced filter builder** — shipped, see "Advanced filter" above.
- **Group by column** — shipped, see "Group by column" above.
- **Bulk edit** — **shipped** (see "Bulk edit and Copy cell/row" above): a
  dialog overwrites Status/Provider/Room across selected rows, audit-logged.
  **Inline (double-click) cell editing was built and then intentionally
  removed** — too easy to trigger by accident on a clinical-scheduling table
  with no per-field confirmation; see that section for the reasoning. Any
  future field-level edit here should stay an explicit, confirmable action.
- **Keyboard navigation** — **shipped** (see "Keyboard shortcuts" below): ↑↓ / j–k
row focus, Enter to open, `e` to edit, `x` to select, plus `/` search and `n` new.
Still a roving visual highlight rather than a full ARIA grid (activedescendant /
role=grid) — that accessibility upgrade is the remaining follow-up.
- **Per-column wrap-vs-truncate** — toggle whether a column ellipsis-clips or
  wraps to multiple lines. (Multi-column sort itself shipped — see "Multi-column
  sort" above.)
- **Export XLSX / PDF formats** — the scoped **CSV** export shipped (see "Scoped
  export" above); still to add a native Excel workbook and a print-ready PDF,
  same scope (current view / selected rows / all matching) and column rules.
  Every format stays bulk PHI egress — permission-gated, audit-logged, and
  minimum-necessary scoped (see [`audit-log/`](../audit-log/README.md)).
- **Alternate view types** — table ↔ board (Kanban by status) ↔ split
  (list + detail pane), toggled per saved view.
- **Server-side pagination + row virtualization** — required for the
  tens-of-thousands scale target; the client currently filters and paginates
  the whole in-memory set.
- **Real-time row updates** (a new request appears / toasts without a reload).
  (Right-click row context menu itself shipped — see "Right-click context menu"
  above.)
- **RBAC column gating** — **shipped for Notes** (see "Role-based access" below);
  extend the same role-scoping to any future PHI column so the Display menu can't
  reveal a field a role isn't permitted to see (CLAUDE.md role-aware architecture).

## Backend / build notes

- **Recurrence now has a real client-side implementation** (see "Recurrence"
  above) — a backend still needs to decide whether to materialize occurrences
  server-side on create (as this prototype does) or resolve them lazily on
  read within a date range, plus real storage for `seriesId`/`seriesIndex`/
  `recurrence`/`seriesException` and an audit trail for scope-based edits
  (this event / this and following / all events).
- **Notify client** and **Block provider calendar** toggles need real
  side-effects (email/SMS dispatch; whether a "soft hold" appointment blocks
  further booking attempts before confirmation).
- **Current branch is now dynamic** (`window.getCurrentBranchId`/
  `setCurrentBranchId` in `data.jsx`, persisted to `localStorage`) but still
  has no real session backing it — it defaults to the first branch in
  `LOCATION_TREE` until set. A backend needs to supply the logged-in staff
  member's assigned/home branch on login, and — once a location switcher UI
  exists — update it when a multi-location staff member switches context.
- "Add new client" from the combobox needs to actually create a client record
  (currently just fills the name field).
- **Requests reuses the plain `pending` status** rather than a distinct model —
  fine for this prototype, but a real implementation likely wants its own
  fields (who/how it was submitted: client self-service vs. staff-entered
  hold vs. waitlist promotion; a requested-at timestamp; an optional expiry)
  and an audit trail of who approved/declined it and when.
- The Appointments list's Cancel/Restore/Approve/Decline/bulk actions only
  mutate local component state — a real backend needs actual status-change
  endpoints (with an audit trail of who acted and when), and Appointments'
  event list should read from and write to the same source of truth Calendar
  uses instead of each page holding its own independent in-memory copy.
- **Central audit log integration.** Appointment create/edit and status
  changes (single + bulk approve/decline/cancel/restore) now call
  `window.logAudit(...)` (resourceType `Appointments`) so they appear in the
  app-wide audit log; cancellations log as `deleted`, other status changes as
  `changed` with a Status before/after diff. See
  [`audit-log/`](../audit-log/README.md).
- **Saved views + column visibility persist only to `localStorage`**
  (`vitalhis_appt_saved_views` key, this browser only) — a real implementation
  needs these server-side and scoped per user (and possibly shareable
  per-clinic/team views), with the "default view" flag stored per user rather
  than globally overwriting one shared list. Column **freeze/pin** state
  persists the same way (`vitalhis_appt_pinned`) and should likewise move
  server-side as a per-user UI preference.
- **Select-all-across-pages + tens-of-thousands scale.** The "Select all N"
  affordance currently materialises every matching id into an in-memory Set
  (fine for the demo dataset). At real scale a backend needs a server-side
  "select all matching this query" primitive so bulk status changes don't
  require the client to hold every id, and list reads should move to
  server-side pagination/virtualization rather than filtering the whole set
  client-side. Any bulk PHI mutation still needs its own audit trail (the
  existing `window.logAudit` bulk-status calls already record the count).

## Recurring tab (series management view)

A dedicated **Recurring** tab (`TAB_ITEMS`/`TAB_META`, also reachable from the
sidebar submenu — see "Sidebar submenu" below) gives admins a series-level view
instead of hunting individual occurrences across the other tabs:

- **One row per series**, not per occurrence — `seriesRows` in
  `Appointments.jsx` groups every event sharing a `seriesId` (from `events`,
  so it reflects live edits/cancellations) into `{ master, occurrences,
  next, total, activeCount, modifiedCount, allCancelled }`. Each row shows the
  client, a plain-English recurrence summary (`buildRecurSummary`), the next
  upcoming (non-cancelled) occurrence, the provider, and a status readout
  ("Active", "6/10 active" once some occurrences are cancelled, "Series
  cancelled", plus an "N modified" note when occurrences have been detached
  via a "this event only" edit).
- **Expand** (chevron / click the row) reveals every occurrence in the series
  — date/time, status badge, "Modified" tag, and a quick Edit action that
  opens that single occurrence in the normal scope-picker flow.
- **Series actions** ("⋯" → `SeriesActionsMenu`): **Edit series** opens the
  booking drawer with scope pre-set to `'all'` (no scope dialog — the row is
  already series-granular), so a field/time change applies to every
  occurrence at once. **Cancel series** / **Restore series** likewise calls
  `applySeriesStatus(..., 'all', ...)` directly on the whole series.
- **Now matches the other tabs' toolbar/table shape**: search, a date-range
  popover (filtered against each series' next occurrence, falling back to the
  master's start date if the series has none upcoming), a **Filters** drawer,
  and a **Columns** picker sit alongside Group by client, and the list itself
  gained a proper sortable table header. This reuses the same `FilterDrawer`/
  `ColumnsButton`/`DateRangePicker` components as the lifecycle tabs, just with
  their own series-scoped state (`recurFilters`/`recurColumns`, independent of
  the lifecycle tabs' `filters`/`columns` — `dateRange` is the one piece of
  toolbar state shared across every tab).
  - **Filters** facets: Appointment type, Practitioner, Service, Room (all
    read off each series' master occurrence), plus a **Series status** facet
    (`seriesStatusOf`) — Active / Has modified occurrences / Series cancelled
    — distinct from an occurrence's own confirmed/pending/cancelled, since a
    series is judged by whether any/all of its occurrences are cancelled or
    exception-modified. No Client/Duration facets here (duration is uniform
    within a template-generated series and adds little; client search already
    covers the client facet).
  - **Columns** (`RECUR_ALL_COLUMNS`): Client (pinned), Appointment No.
    (`displayNo`, the series' master/first-occurrence `APT-…` record number in
    monospace, sortable, em-dash if absent — the per-occurrence numbers still
    differ, this shows the series' representative one), Pattern (the
    `buildRecurSummary` line, now its own column instead of a subtitle under
    the client name), Next occurrence, Provider, Status — each independently
    hideable except Client, same "Select all" checklist pattern as the
    lifecycle tabs' Columns picker. `TABLE_COLS_RECUR` builds the grid template
    from the current visible set, same reclaim-space behavior as `TABLE_COLS`.
  - **Table header**: a real header row (`SortTH` for Client/Appointment
    No./Next occurrence/Provider — Pattern and Status are descriptive, not
    sortable) plus
    a "select all on page" checkbox, matching the lifecycle tabs' header row.
    Sorting is computed pre-grouping (`seriesSorted`); in grouped mode the
    parent client rows then reflect that order instead of the old
    always-next-occurrence sort.
  - **Row selection + bulk actions**: each series row (including nested rows
    inside an expanded multi-series client group) now has its own checkbox;
    a parent "N series" client-group row is not itself selectable, only its
    child series rows are. Selecting any row reveals a bulk bar
    (`SeriesBulkBar`) with **Cancel series**/**Restore series** (`applySeriesStatus`
    scope `'all'`, same as the single-row "⋯" actions) + Clear. Selection
    reuses the same `selected` Set the lifecycle tabs use for occurrence rows
    (already reset on tab switch), just keyed by `seriesId` instead of
    occurrence `id` here.
  - Filters/Columns/selection state does **not** participate in the lifecycle
    tabs' Saved Views (no Views picker on this tab) — saved views remain
    occurrence-shaped.
- The demo dataset now seeds four concrete recurring series (weekly, biweekly,
  monthly, plus a second biweekly series for the same client as the first —
  see `pages/CalendarKit.jsx`'s `seedSeries` calls) so this tab has real
  content, including a multi-series client, instead of an empty state on
  first load.
- **Group by client** (toggle next to the search box, on by default): a
  client can run more than one independent recurring series at once (e.g.
  weekly physio + a separate biweekly follow-up) — grouped mode folds every
  series sharing the same client name (`clientGroups`, grouped from
  `seriesFiltered`) into one parent row showing the client, an "N series"
  badge, an "N active · N cancelled" rollup, and the earliest next
  occurrence across their series. Expanding it reveals each series as its own
  sub-row (`SeriesRow` with `nested`), each independently expandable to its
  occurrences and carrying its own `SeriesActionsMenu` (Edit series / Cancel
  series operate on that one series only). In a nested sub-row the Client
  column no longer repeats the client's name/avatar (the parent group row
  already shows it) — it instead shows the series' **service** (with the
  repeat icon) so the otherwise-empty cell distinguishes that client's
  multiple series at a glance. A client with a single series
  renders exactly as the flat (ungrouped) row — no extra nesting. Toggling the
  control off falls back to the original flat one-row-per-series list, and
  pagination (`seriesPageRows`/`seriesTotalPages`) counts whichever unit —
  clients or series — is currently showing (the "X–Y of Z" footer label
  switches between "clients" and "series" accordingly). Purely a client-side
  view/grouping change — no new data fields, nothing persisted.

## Sidebar submenu

Appointments has a sidebar flyout submenu again (`SUBNAV.appointments` in
`Navigation.jsx`) — hovering/expanding the rail's Appointments item shows All /
Recurring / Upcoming / Requests / Past / Cancelled, same as
Calendar/Clients/Staff's flyouts. It does **not** reintroduce separate routes/screens: every item still
lands on the one `AppointmentsScreen`, which reads the clicked item as a
`route` prop (`appointments.upcoming` → `sub = 'upcoming'`, etc., via the same
`top`/`sub` split `index.html` already computes) and syncs the in-page `tab`
state to it. The plain "Appointments" rail click and the submenu's "All" item
both resolve to `route === 'overview'` and leave `tab` alone, so the existing
default-saved-view-on-load behavior (see "Saved views" below) still applies
when you land on the page without picking a specific lifecycle view first.

## Change: sub-nav → in-page tabs

Upcoming/Requests/Past/Cancelled used to be separate sidebar sub-items
(`appointments`, `appointments.requests`, `appointments.past`,
`appointments.cancelled` routes, shown as a flyout/inline submenu off the
single "Appointments" rail item). They became a `Tabs` switch inside
`AppointmentsScreen` itself, matching the same list-filter `Tabs` idiom used on
Clients/Staff/Forms/Invoices — **and the sidebar submenu is now back**
(see "Sidebar submenu" above) as a shortcut *into* those tabs rather than a
replacement for them: `SUBNAV.appointments`'s items map 1:1 to `TAB_ITEMS`, so
the submenu and the in-page tab bar always agree, and clicking either one
keeps the other in sync (the tab bar is still the primary control — the
submenu is a fast path from anywhere else in the app straight to a specific
lifecycle view).

`SUBNAV.appointments` was removed from `Navigation.jsx` entirely (rather than
left with one item) so the sidebar renders Appointments as a plain link with
no flyout chevron. `Sidebar`'s existing rest-state clients (`labelOf`,
breadcrumb `sectionTitle`) already fall back to `SCREEN_LABELS.appointments`
when no `SUBNAV` entry exists, so no further changes were needed there.

**Update**: `SUBNAV.appointments` is back (see "Sidebar submenu" above) — a
later request wanted a discoverable submenu even though the underlying
lifecycle views stayed in-page tabs, so the two now coexist.

## Record numbering (Jul 2026 — docs/record-numbering)

- `displayNo` = `APT-<BR>-<YYYY>-000123` on every appointment (CAL_EVENTS,
  numbered chronologically; demo branch code DTC). Org-wide sequence; branch
  code is a readable origin segment, not a per-branch counter; year resets.
- Surfaced as the sortable **Appointment No.** table column (monospace, shown by
  default, hideable via the Columns picker), in the appointment detail drawer
  header (monospace), and matched by the Appointments search box + global ⌘K search.
- Backend: atomic org-wide counter, assigned on create, immutable, unique
  index, searchable. Appointment No. references PHI context — same audit rules
  as other PHI access.


## Duplicate & permanent delete + exact-duplicate flagging (2026-07-24)

Rows could be created, edited, approved/declined, cancelled and restored; they can
now also be **duplicated** and **permanently deleted**, and the table calls out rows
that are exact duplicates of another live booking.

### Duplicate

- **Entry points:** row right-click menu (**Duplicate**), the detail drawer footer
  (copy icon), the bulk bar (**Duplicate**, duplicates every selected row), and the
  **D** key on the focused row. Booking permission (`canManage`) required.
- The copy carries **every booking field** (client, date/time, duration, type,
  service, provider, room, status, notes) so it *is* an exact duplicate and is
  flagged as one immediately — the intended workflow is "duplicate, then edit the
  one thing that differs".
- The copy takes a **fresh id and a fresh `displayNo`** (next number in the
  `APT-<BR>-<YYYY>-######` sequence, via `nextApptNo()`) and is **detached from any
  recurring series** (`seriesId/recurrence/seriesException` cleared) — a duplicate is
  a standalone booking, never another occurrence of a series.
- Audit-logged as `created` with a `Duplicated from <displayNo>` diff row.

### Exact-duplicate flagging

- `apptDupKey(ev)` = `client | start | end | type | service | provider | room`.
  Ids, record numbers and notes are excluded — they don't change what was booked.
- `buildDupIndex(events)` counts live rows per key; **cancelled and all-day rows are
  ignored**, so cancelling or deleting one copy clears the tag on the one left over.
- Rows with count > 1 show an amber **"Duplicate"** chip (`DupChip`, with `×N` when
  more than two) next to the client name — desktop table and mobile list — with a
  tooltip explaining what matched and what to do.
- The toolbar shows an amber **"N duplicates"** pill next to the result count when any
  live row in the dataset is duplicated (hidden on the Recurring tab).

### Permanent delete

- **Entry points:** row context menu (**Delete permanently**, below a divider),
  detail drawer footer (trash icon), bulk bar (**Delete**), and the
  **Delete / Backspace** key (selection first, else the focused row).
- Always opens `ApptDeleteDialog`: destructive confirm naming the record
  (client · date · time · appointment no.), a "can't be undone" line, and a
  **"Cancel instead"** action for single rows that aren't already cancelled — Cancel
  stays the reversible, history-preserving default.
- Removes the row from `events`, drops it from the selection and closes the detail
  panel if it was the open record.

### RBAC

- Duplicate = a **manage** action (`MANAGE_ALLOWED_ROLES`) — same gate as create/edit.
- Delete is **narrower**: `DELETE_ALLOWED_ROLES = Administrator / Owner / Practice
  manager` (`apptCanDelete`). Front desk and Practitioners can cancel but not delete.
  The menu item, bulk button, drawer icon and Delete key are all hidden/inert
  otherwise. Advisory client-side only — **the backend must enforce it**.

### HIPAA

- Deletion destroys a record that may be part of the treatment history, so it is
  deliberately gated, confirmed, and **audit-logged** (`deleted`, with the record's
  date/provider captured in the diff so the trail survives the record).
- The dialog steers users to **Cancel** when history matters (minimum-necessary
  destruction), and the audit entry never contains clinical notes.
- Duplicate writes a `created` entry, matching normal booking.

### Backend-build notes

- `POST /appointments/:id/duplicate` should mint the new record number server-side
  (the client's max+1 is prototype-only) and re-run conflict detection.
- `DELETE /appointments/:id` (and a bulk variant) must enforce the delete role,
  write the audit entry, and decide **hard vs soft delete + retention** — a real
  deployment likely wants a soft-delete with a retention window rather than a purge.
- Duplicate detection should be **server-side** too (a unique-ish index over
  client+start+end+provider+room among non-cancelled rows) so the flag is consistent
  across users and pages; the client index only covers rows currently loaded.
- Consider warning at **creation** time when the new booking would be an exact
  duplicate (the conflict banner already covers provider/room overlaps).

## Fixed-field values now drive status & type (2026-07-24)

Appointment status and appointment type values come from **Settings → Fixed field
values** (`pages/FixedFields.jsx`; see `docs/configuration/README.md`):

- `apptStatusValues()` feeds the Status filter facet (and the advanced-filter enum);
  `apptStatusMeta(id)` renders every status badge/label (table, series occurrences,
  mobile, CSV) so **custom statuses** (e.g. "Client cancelled") show with their own
  label and colour, and deleted ids still degrade to a neutral pill.
- `CAL_TYPES` (CalendarKit) is now built from the active appointment types and
  mutated in place on `vh-fixed-fields-change`, so type facets, chips and the
  calendar legends follow the configured list without a reload.
- The screen calls `useFixedFields()` and includes its version in the
  `filterSections` memo deps, so an edit made in Settings (or another tab) refreshes
  the facets live.
- The status default ided `requested` was renamed to **`pending`** (label
  "Requested") to match the id rows already store — the Requests tab is unchanged.


## Client-availability check (Aug 2026)

The New/Edit appointment drawer now resolves the selected client's stated
availability for the chosen date, scoped to the booking's location, service and
provider (`window.clientAvailCheck`, `pages/ClientAvailability.jsx`):

- **Start time** hint lists the client's windows for that weekday
  (Settings → Client availability → *Show availability in the booking drawer*).
- A banner reports the fit — within availability / outside it / client is away —
  and lists the day's windows or the away reason.
- With enforcement set to **Block**, *Create Appointment* is disabled until a role
  at or above the configured override role clicks *Override & book anyway*, which
  is audit-logged. **Warn** shows the banner but leaves saving enabled; **Allow**
  is silent.
- Backend must re-evaluate the same rules server-side; the drawer check is advisory.

Full model and settings: [`../client-availability/README.md`](../client-availability/README.md).
