# Calendar (Schedule + Floor view)

Source: `ui_kits/vitalhis_app/pages/Calendar.jsx`, `CalendarKit.jsx`,
`CalendarFloor.jsx`, `CalendarStaff.jsx`, `CalendarClient.jsx` · Routes:
`calendar` (Schedule), `calendar.floor` (Floor view), `calendar.staff` (Staff
view), `calendar.client` (Client view). `calendar.availability` exists in the
nav (see `navigation-shell/`) but is a placeholder. The former
`calendar.agenda` nav item was removed — it was a redundant shortcut to
Schedule's Agenda view, already reachable via the Day/Week/Month/Agenda toggle
in the Schedule toolbar.

## Overview

The scheduling core of the product. Four views, sharing one appointment
dataset:

1. **Schedule** — a full enterprise calendar (schedule-x-inspired) with
   Day / Week / Month-grid / Month-agenda views, drag-to-reschedule, resize,
   click-to-create, and a detail popover.
2. **Floor view** — a same-day, spatial view of room occupancy across a
   selected floor, paired with a room-row timeline, both scrubbed by a shared
   time slider.
3. **Staff view** — a per-therapist weekly matrix (rows = staff, columns =
   Mon–Sun), replacing the manually-maintained "Weekly Schedule" spreadsheet
   the clinic was using — see its own section below.
4. **Client view** — the same weekly matrix, rows = clients instead of staff.
   Same component pattern as Staff view (`CalendarClient.jsx` mirrors
   `CalendarStaff.jsx`), just grouped by `ev.title` (client name) instead of
   `ev.staff`.

## Screens & states — Schedule

- **Toolbar**: Today button, prev/next steppers, a clickable date heading that
  opens a mini-month date picker; a free-text **search** box (matches title/
  client, service, staff, room); a **Views** dropdown (saved filter+view-mode
  presets, see below); a **Filters** dropdown (appointment type, practitioner,
  client — each an independent "on by default, click to exclude" checklist,
  with a count badge on the button and a "Select all / Clear" shortcut per
  section); and a Day/Week/Month/Agenda segmented control. Every facet section
  in Filters (shared DS `FilterDrawer`) has its own search-within-section box
  and a "Select all" checkbox (scoped to the current search match, tri-state
  when the section is partially selected) — not just facets with many values. The Filters panel
  (shared DS `FilterDrawer`, see `components/FilterDrawer.jsx`) now opens/closes
  with the same backdrop-fade + spring slide motion as the New Appointment
  drawer (`appt-panel`/`appt-backdrop` in `appointments/README.md`) — the panel
  stays mounted through its ~240ms exit animation instead of vanishing
  instantly, and facet sections stagger in on open. This is the DS-standard
  side-panel motion; any new right-side drawer should reuse it. Facet sections
  now start **collapsed** by default (`FacetSection` in `FilterDrawer.jsx` opens
  only when a section explicitly sets `defaultOpen: true`) — previously every
  section opened expanded, which grew tall/unscannable once a screen had many
  facets or many values per facet.
- **Saved views** (`SavedViewsPanel`): "Save current view" captures the
  current type/practitioner/client filter state, search text, and view mode
  (Day/Week/Month/Agenda) under a name; saved views list in the dropdown with
  a one-line summary (e.g. "3/5 types · practitioners filtered") and a delete
  (trash) action; clicking a saved view re-applies all of it in one step. The
  currently-applied view (if unmodified since) shows as a small chip next to
  the search box with a × to release the binding — it does not clear the
  filters, just the "this matches a saved view" label. Editing any filter or
  the search box after applying a view clears the chip (view-mode changes
  alone do not, since flipping Day/Week/Month is just navigation).
- **Day / Week view** (`TimeGrid`): hour gutter (7:00–21:00, configurable via
  `START_H`/`END_H`), all-day row (shown only if there are all-day events),
  current-time red line (`NowLine`, re-reads the clock every 30s), and
  overlap-packed event columns (`packDay`).
  - **Drag to reschedule**: mouse-down on an event body starts a move drag;
    snaps to 15-minute increments (`SNAP`); shows a semi-transparent ghost
    (`DragGhost`) while dragging. On mouse-up the block does **not** commit
    directly — it opens `RescheduleConfirmDialog` (was/now time comparison +
    a "Notify client by email" checkbox, default on) and the event visually
    stays at its original time until confirmed; the block snaps to its
    original slot again if the dialog is dismissed ("Keep original").
  - **Resize**: a bottom strip on each event is an independent resize handle
    (changes only the end time); resizing goes through the same
    `RescheduleConfirmDialog` confirm-before-commit step.
  - Confirming logs a `window.logAudit` entry (`changed`, resourceType
    Appointments) with a Start/End before-after diff and whether the client
    was notified. This does not yet cover Staff view / Client view, which have
    no drag-to-reschedule interaction.
  - **Create**: double-click an empty slot in a day column opens the New
    Appointment drawer prefilled with that day + snapped time.
  - **Click an event**: opens `EventPopover` (title, time, service, staff,
    room, status, Edit/Open buttons).
- **Month grid** (`MonthGrid`): 6×7 cell grid, up to 3 events shown per day
  plus a "+N more" affordance; clicking a day switches to Day view on that
  date; clicking an event opens the popover directly.
- **Agenda** (`AgendaView`): a scrollable list grouped by day (only days that
  have events), each event row shows time · color bar · title · service/staff/room,
  and a "Pending" chip for non-confirmed timed events.
- **New Appointment / Edit / Detail drawers** — see `appointments/README.md`
  for the full spec; Calendar is the primary place they're launched from.

## Screens & states — Floor view

- **Real operating hours**: the floor map/timeline/scrubber's day window is now
  the current floor's *effective* hours (`locEffectiveHours(branch, building)`
  → `locHoursSpanMinutes`, from `LocationKit.jsx`) instead of a fixed
  08:00–18:00 constant — switching to a floor whose building overrides hours
  (e.g. the Wellness Annex's 9:00–20:00 override) reshapes the whole view to
  that window, and the scrubber clamps into range on switch. If the floor's
  branch/building is closed on the demo day (a closed weekday or a holiday —
  `locIsOpen`), a red "Closed today — <reason>" banner shows under the toolbar
  and "New Appointment" disables; sessions still generate/display (the demo has
  no real date navigation) so this only flags the *current* floor's status,
  it doesn't hide the room map.

- **Header**: floor picker (`Select`, built from `LOCATION_TREE`), "New
  Appointment" button.
- **View toggle**: Floor map ↔ Timeline (`Segmented`), plus a color legend for
  the 5 appointment types.
- **Floor map** (`FloorMap`/`FloorMapRoom`): a to-scale canvas of the floor's
  rooms (from `LOCATION_TREE` room geometry), auto-fit zoom via
  `ResizeObserver`. Each room renders occupied/available/maintenance state at
  the scrubbed time; clicking a bookable room selects it.
  - Right rail (`RoomDayRail`): with no room selected, shows the current time,
    an "X/Y rooms in use" progress bar, "In session now" and "Up next" lists
    (click a card to select that room). With a room selected, shows that
    room's full day of sessions instead, with a back button.
- **Timeline** (`Timeline`): one row per bookable room, a horizontal time axis
  (08:00–18:00), positioned session blocks, a vertical "now" line spanning all
  rows; clicking/dragging the empty track scrubs time; clicking a session
  selects its room.
- **Scrubber** (`Scrubber`, shared footer): play/pause (auto-advances the
  clock 4min/120ms while playing), a "Now" reset button, and a draggable
  track with hour tick labels.

## Screens & states — Staff view

- **Real operating hours**: both the week matrix's day-header shading ("Closed"
  label under the date, same treatment as Schedule) and the Day view's hour
  span now read the demo branch's real hours (`locIsOpen`/`locEffectiveHours`/
  `locHoursSpanMinutes`) instead of a hardcoded Sat/Sun guess and a fixed
  8:00–20:00 window — editing hours in Locations → Hours & Holidays reshapes
  both. A closed day blocks click-to-create in the week matrix (cell shows a
  hatch pattern + "Closed" instead of "—") and shows a red "Closed" banner
  across the Day view's column headers (on top of, not replacing, the
  per-staff "Blocked" time-off banner).

Two view modes, toggled by a Week/Day `Segmented` control in the toolbar
(persisted to `localStorage` under `vitalhis_staff_view`, mirroring Schedule's
last-used-mode pattern): the original **Week matrix** (rows = staff, columns =
Mon–Sun) and a new **Day** view (columns = staff, rows = hours) for a
resource-timeline read of a single day across the whole team.

- **Toolbar**: Today button, prev/next steppers (step by day in Day mode, by
  week in Week mode), a clickable heading (week range or full day date) that
  opens the same `MiniMonth` date picker as Schedule, a **search staff** box
  (filters columns/rows by name, shared by both modes), the Week/Day toggle,
  and a color legend (the 5 appointment-type swatches Schedule uses, plus a
  dashed swatch explaining the pending treatment).

### Week matrix

- **Matrix**: a CSS-grid table — a sticky staff column (avatar, name, role) on
  the left, sticky day headers (Mon–Sun, with the current day highlighted) on
  top, both axes scrollable for long staff lists / narrow viewports. One row
  per staff member; row height auto-fits whichever day has the most
  appointments that week (no fixed row height, so light weeks stay compact).
- **Chips**: each appointment renders as a small card (time · client · service
  · room) colored by appointment type — the *same* `CAL_COLORS`/`colorFor`
  palette Schedule uses, not a separate color scheme. A **pending** appointment
  renders as a dashed outline in its type color (no fill) instead of a solid
  chip, rather than introducing an unrelated "to be confirmed" color. Clicking
  a chip opens the same `EventPopover` → Edit/Open flow as Schedule.
- **Empty cells are clickable**: clicking anywhere in a staff+day cell with no
  appointments opens the New Appointment drawer prefilled to that staff member
  and day (9:00 default start) — `AppointmentDrawer`'s `prefill.staff` (new)
  lets a prefill specify the provider, not just day/time/type.
- Rows come from the full practitioner roster (`STAFF_MEMBERS`/`stfStore`,
  role `rl-pract` — previously a stale 4-entry `window.STAFF` list that never
  reflected roster growth) that `CalendarKit` also seeds `CAL_EVENTS` from —
  every provider always has a row, even with zero
  appointments that week, matching the spreadsheet's "every therapist gets a
  row" convention.

### Day view (`StaffDayGrid` in `CalendarStaff.jsx`)

- **Layout**: an hour gutter (8:00–20:00, `SD_START_H`/`SD_END_H`) on the
  left, one scrollable column per staff member (same full practitioner roster,
  search-filtered) with an avatar + name header, a red-line "now" indicator
  when the selected day is today, and overlap-packed event blocks
  (`packDay`, the same helper Schedule's day/week grid uses) positioned
  absolutely by time — same color coding, dashed-pending treatment, and
  click → `EventPopover` → Edit/Open flow as the week matrix and Schedule.
- **Create**: clicking anywhere in an empty column opens the New Appointment
  drawer prefilled to that staff member, the clicked day, and the time under
  the click (snapped to 30 minutes) — a more direct version of the week
  matrix's "click cell → 9:00 default" affordance.
- **Blocked columns**: if a staff member has an **approved** time-off request
  (`STAFF_TIMEOFF`, joined to `STAFF_MEMBERS` by id — the same roster the
  column names come from) covering the selected day, their column shows a red
  "Blocked" banner under the header and renders a diagonal-hatch background
  for the whole day — the column is not clickable to create. This reuses the
  real Staff/Time-off data model rather than inventing a separate
  "blocked" concept.

## Screens & states — Client view

Same structure as Staff view (see above), with these differences:

- **Real operating hours**: same week-matrix closed-day shading/blocking as
  Staff view (no Day view exists here, so no hour-span change needed).

- **Rows** come from `window.CLIENTS` (client name, email, phone, last/next
  visit, `status` of `active`/`new`) instead of the staff roster; each row shows
  the client's name + a status `Badge` instead of a role line.
- **Chips** show time · service · provider (the appointment's `staff`,
  surname only) instead of time · client · service — the row already tells you
  the client, so the chip surfaces who they're seeing instead.
- **Search** filters by client name; **empty-cell click** opens New
  Appointment prefilled to that client + day (`AppointmentDrawer`'s new
  `prefill.client`, mirroring `prefill.staff`).
- Same color legend, same pending-as-dashed-outline treatment, same
  EventPopover → Edit/Open flow, same local `allEvents` copy (see Backend notes
  below for the shared-store caveat this implies).

## Data model

### Schedule (`CalendarKit.jsx`)

- `CAL_EVENTS[]` — generated deterministically (`mulberry32` seeded PRNG) from
  `CLIENTS` × `STAFF` across 1 May – 21 Jun 2026, so every view has believable
  content. Event shape:
  `{ id, type (consultation|treatment|followup|assessment|group|null), special (closed|training|note|null), title, service, staff, room, start (Date), end (Date), allDay, status (confirmed|pending|cancelled) }`.
  A handful of hand-authored all-day markers are appended (staff training,
  a statutory holiday closure, a fire-safety inspection, an EHR rollout note).
- `CAL_TYPES` — the 5 toggleable "calendars" (Consultation, Physiotherapy,
  Follow-up, Assessment, Group Therapy).
- `CAL_COLORS` / `SPECIAL` — per type/marker triplets ({bg, border, text}) built
  from the theme-aware `--tile-*` tone tokens in `colors_and_type.css`
  (`--tile-<tone>-bg | -line | -text`, plus `--tile-fg` / `--tile-fg-muted` for
  text sitting on a tile fill). In light mode they resolve to pastel fills with
  dark text; in dark mode to deep, low-luminance tinted fills with light text, so
  event blocks no longer read as bright light "islands" on the dark grid. The same
  tokens back `APPT_C` (data.jsx — Dashboard + Floor view) and `TONE_PASTEL`
  (FixedFields.jsx — custom appointment-type colours), so all four surfaces stay in
  sync. Add new tones in the CSS (both the `:root` and `[data-theme="dark"]`
  blocks) rather than hard-coding hexes in a page.
- `CAL_NOW` — the fixed demo "now": Friday 29 May 2026, 11:20.
- `PROVIDER_TYPES` — which appointment types each named provider is eligible
  for, used only by the demo generator to keep schedules realistic.

### Staff view (`CalendarStaff.jsx`)

- Reads the same `CAL_EVENTS`/full practitioner roster (`STAFF_MEMBERS`)
  Schedule uses (filtered per
  staff+day, sorted by start time) — no separate dataset, unlike Floor view.
- Local `allEvents` state (seeded from `CAL_EVENTS`) mirrors Schedule's own
  copy so appointments created/edited from Staff view render immediately; the
  two screens don't share a live store, so an edit made in one won't appear in
  the other until reload — see "Backend / build notes" below.
- The Day view's "Blocked" banner reads `window.STAFF_TIMEOFF` (raw seed, not
  the persisted `stfStore` — so a time-off request approved/edited in the
  Staff section during the same session won't be reflected here until
  reload) filtered to `status: 'approved'` and joined to `window.STAFF_MEMBERS`
  by id to resolve a name, then matched against the staff-column name shown
  in the column. Same "separate in-memory copy" caveat as the calendars not
  sharing one appointments store.

### Client view (`CalendarClient.jsx`)

- Reads the same `CAL_EVENTS`/`window.CLIENTS` Schedule uses (filtered per
  client+day by matching `ev.title`, sorted by start time).
- Local `allEvents` state, same caveat as Staff view — not a shared live store
  with Schedule.

### Floor view (`CalendarFloor.jsx`)

- Reads `LOCATION_TREE` (see `locations/README.md`) for real room geometry and
  filters to rooms whose `type` is schedulable (`consultation`, `exam`,
  `treatment`, `lab` map to appointment types via `SCHED`).
- Sessions are generated per-room with the same seeded-PRNG approach
  (`genSessions`), not read from `CAL_EVENTS` — **the two calendars do not
  share a single appointments dataset in this prototype.**

## Interactions & business rules worth carrying into a backend

- **Conflict detection** happens in the Appointment drawer, not here (see
  `appointments/README.md`), but Schedule's drag/resize does *not* currently
  block or warn on a resulting conflict — it just commits the move.
- **Recurring events**: the New Appointment drawer captures a full recurrence
  config and, on create, materializes the whole series into concrete calendar
  events (see `appointments/README.md` → "Recurrence") — Schedule, Staff view,
  and Client view all render every occurrence, each tagged with a small repeat
  icon. Editing or cancelling one occurrence (via its popover/detail drawer's
  Edit, reached from any of these three views) opens the same This event /
  This and following events / All events scope-picker used on the Appointments
  list, then applies the change across that scope within the view's own
  in-memory event copy.
- Cancelled events render dimmed/strikethrough but are excluded from conflict
  checks.
- Room/provider colour coding, and the "closed Sundays" + one statutory
  holiday exclusion in the generator, are worth keeping as real business rules
  (clinic hours, holiday calendar) once this is backed by a real schedule.
- Search and the practitioner/client filters run entirely client-side over
  the in-memory event list (`allEvents`) — fine for the demo dataset, but a
  real backend should expose these as query params so filtering scales past
  what fits in memory.

## Persistence

None for appointment data — `allEvents` in `CalendarScreen` is in-memory React
state seeded from the generated `CAL_EVENTS`; a refresh regenerates the same
deterministic demo data and loses any edits made in the session. Floor view
sessions are similarly regenerated per floor on every mount (memoized only
within the session).

**Last-used view mode**: the Day/Week/Month/Agenda segmented choice persists to
`localStorage` under `vitalhis_calendar_view` and is restored on load — Schedule
now reopens on whichever mode you left it in instead of always resetting to
Week (desktop) / Day (mobile).

**Saved calendar views** persist to `localStorage` under
`vitalhis_calendar_saved_views` as an array of
`{ id, name, enabled, practEnabled, clientEnabled, search, view }` (the three
`*Enabled` maps use the same `id/name -> false` "excluded" shape as the live
filter state; only exclusions are stored, so the schema is forward-compatible
with new practitioners/clients/types). This is the only durable state in the
Calendar feature today.

## Backend / build notes

- Needs a single appointments API that Schedule, Floor view, Staff view, and
  Client view all read from and write through — today Schedule, Staff view,
  and Client view each hold their own in-memory copy of the same seed data
  (edits in one don't appear in the others), and Floor view generates an
  independent dataset entirely.
- Needs real conflict detection shared between drag/resize commits and the
  Appointment drawer's live conflict banner.
- Needs recurrence expansion (materializing occurrences, or computing them
  on read) if the recurrence UI in the New Appointment drawer is to do
  anything. **Update**: the prototype now does this client-side
  (`expandRecurrence`/`applySeriesFieldUpdate`/`applySeriesStatus` in
  `pages/RecurrenceKit.jsx`) — a real backend still needs to decide
  server-side materialization vs. lazy resolution, and durable storage for the
  series/scope model (see `appointments/README.md`).
- ~~"Now" (`CAL_NOW`) and clinic hours (`START_H`/`END_H`, Floor view's
  `DAY_START`/`DAY_END`) should come from clinic/location settings, not
  hardcoded constants.~~ **Done** — Schedule, Floor view, Staff view, and
  Client view all now read real branch/building hours and holidays via
  `LocationKit.jsx`'s `locIsOpen`/`locEffectiveHours`/`locHoursSpanMinutes`
  (see `locations/README.md`). `CAL_NOW` (the fixed demo "now") is unchanged —
  that's a demo-data concern, not a settings one.
- Floor view has no date navigation, so its closed-day banner only ever
  reflects the demo day (`CAL_NOW`'s date) — a real build should pair it with
  the same date navigation Schedule has.
- **Drag/resize now confirms before committing** (`RescheduleConfirmDialog`,
  see "Screens & states — Schedule" above) with a client-notify checkbox — the
  notify choice is captured in the audit log entry only; a real backend needs
  to actually dispatch the notification and record delivery status. Same
  pattern as the Appointments list's cancel/decline confirm (see
  `appointments/README.md`).
