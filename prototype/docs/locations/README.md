# Locations

Source: `ui_kits/vitalhis_app/pages/Locations.jsx`, `LocationKit.jsx`,
`LocationFloorEditor.jsx` · Routes: `locations` (browse), `locations.floors`,
`locations.rooms`.

## Overview

Manages the clinic's physical footprint as a **Branch → Building → Floor →
Room** hierarchy, including an interactive floor-plan designer, and shows
which staff have access to each location/floor/room.

## Screens & states

### Browse (`LocationsScreen`, default `route="overview"`)

A sticky **Ribbon** shows a breadcrumb (All Locations → Branch → Building →
Floor) and contextual actions (Add branch/building/floor, or Edit layout at
the floor level), a layout switch (Split / Cards / Stack), Export, and a
density toggle. Below it, `FocusContent` renders based on how deep the
breadcrumb is:

- **All branches**: card grid, one per branch (type, city/region, building/
  floor/room counts, active/inactive badge, manager name). "Add branch" tile.
- **Branch selected**: stat row (buildings, floors, rooms, staff-with-access,
  branch code) + an **Overview** / **Hours & Holidays** tab split
  (`SectionTabs`, see below) + either a **Cards** grid of buildings or a
  **Stack** view (`BuildingStack`) — a vertical cross-section of a building's
  floors with a room-type-mix mini-bar per floor, ordered ground-up. "Add
  building" tile.
- **Building selected**: an Overview / Hours & Holidays tab split, same as
  Branch; Overview shows a card grid of floors (room count, total capacity,
  mini floor-plan thumbnail) and "Add floor" tile.
- **Floor selected**: floor-plan preview (`FitPlan`, auto-scaled to its
  container) + "Edit layout" button; a room list (icon, number+name, type,
  capacity, avatar stack of staff with access, status badge); and a
  **"Staff with access"** card (everyone whose `locationAccess` grants reach
  this floor).

Layout persists across sessions (`vitalhis_loc_layout` in localStorage). The
**split** layout adds a left `Tree` (Branch → Building → Floor → Room,
expand/collapse) alongside the same focus content; not offered on mobile.

### Flat views — Floors / Rooms / Hours & Holidays (`locations.floors`, `locations.rooms`, `locations.hours`)

Cross-branch card grid of every floor (`AllFloors`) or a flat table of every
room with its full location breadcrumb (`AllRooms`) — either drills back into
the Browse view at that node. **`AllHours`** (new) lists every branch with a
one-line hours/holiday summary ("5 days/week · 8:00 AM–6:00 PM · 4 holidays")
and, indented under it, any building with a custom-hours override; "Manage"
on either jumps into that branch's/building's Hours & Holidays tab directly
(`sel.tab = 'hours'`).

### Hours & Holidays tab (`HoursHolidaysPanel`, on Branch/Building detail)

- **Branch scope**: owns the default **weekly hours** grid (`WeeklyHoursEditor`
  — Mon→Sun, each day toggled open/closed with a start/end time when open;
  "Sunday closed" is just a closed day in this grid, not a holiday) and the
  branch-wide **holidays & closures** list (`HolidaysEditor` — name, date,
  "repeats yearly" toggle; add/remove). Holidays apply to every building at
  that branch, including ones with custom hours.
- **Building scope**: a segmented **Inherit branch / Custom hours** toggle;
  inheriting shows (and disables) the branch's grid for reference, "Custom
  hours" unlocks its own independent weekly grid (`building.hoursOverride`)
  that replaces the branch default wholesale for every floor/room in that
  building. No holidays editor at building scope — holidays are branch-wide
  only (see Data model below).

### Floor-plan editor (`LocationFloorEditor`)

A full-screen canvas editor opened from "Edit layout":

- **Tools**: Select vs Draw (keyboard `V`/`R`); a palette of room-type presets
  draggable onto the canvas (`ROOM_PRESETS`); in Draw mode, click-drag draws a
  rectangle of the chosen type.
- **Canvas**: grid-snapped rooms (`snap`/`clamp` to grid + floor bounds),
  move/resize (8 handles, rotation-aware math) and rotate (15° steps) via
  handles; keyboard Delete/Backspace to remove, Cmd/Ctrl+D to duplicate.
- **Inspector** (docked or floating): with nothing selected, shows a floor
  summary (room count, total ft², breakdown by type); with a room selected,
  edits name, number, capacity, type, status (available/in-use/maintenance),
  shape (rect/L), rotation (0°/90°), services offered, equipment (free text),
  plus Duplicate/Delete.
- Zoom controls, grid toggle, snap toggle. Autosaves on every change (calls
  `onCommit(rooms)` back to the parent, which persists to `locStore`).

### Add modal

A single modal (`AddModal`) whose fields change by `kind`: Branch (name,
code, type, city, province), Building (name, code, description), Floor (name,
level number, plan size preset: Small/Medium/Large), Room (name, number,
type — actual room creation typically happens via the floor editor instead).

## Data model (`data.jsx`: `LOCATION_TREE`, `LocationKit.jsx`: taxonomy/access/hours helpers)

```
Branch:   { id, name, code, type, status, street, city, region, postal, country,
            phone, email, manager, timezone,
            hours: DayHours[7],       // weekly grid, Mon→Sun, branch default
            holidays: Holiday[],      // full-day closures, branch-wide
            buildings: Building[] }
Building: { id, name, code, desc, hoursOverride: DayHours[7] | null,  // null = inherit branch
            floors: Floor[] }
Floor:    { id, name, level, gw, gh, rooms: Room[] }   // gw/gh = canvas plan size
Room:     { id, number, name, type, x, y, w, h, rotation, shape: 'rect'|'L',
            capacity, status: available|in-use|maintenance,
            services: string[], equipment: string[] }
DayHours: { on: boolean, start: 'HH:MM', end: 'HH:MM' }   // on:false = closed that day
Holiday:  { id, name, date: 'YYYY-MM-DD', recurring: boolean }  // recurring = same month+day every year
```

**Hours resolution helpers** (`LocationKit.jsx`, also consumed by Calendar —
see `calendar/README.md`):
- `locEffectiveHours(branch, building)` — the weekly grid actually in effect
  (building's `hoursOverride` wins wholesale if set, else the branch default;
  pass `building: null` for the branch's own default).
- `locIsOpen(branch, building, date)` — checks holidays first, then the
  effective weekly grid for that date's day-of-week; returns
  `{ open, reason: 'holiday'|'closed', holiday? }` or `{ open: true, start, end }`.
- `locHoursSpanMinutes(hours)` — overall min-open/max-close across the week,
  for sizing a calendar's hour gutter to real hours instead of a constant.
- `locHoursRangeLabel(hours)` / `locFmtHM`/`locFmtHolDate` — display formatting
  (used by the `AllHours` summary cards).

**Room types** (`ROOM_TYPES`): consultation, exam, treatment, office, waiting,
lab, reception, storage, restroom — each with a label, color, and icon.
`roomMetrics(room)` estimates real-world sqft from canvas units (24 units ≈ 1 ft).

**Location access grants** (also documented in `staff/README.md`, defined
here in `LocationKit.jsx` since Locations and Staff both consume it):
```
{ mode: 'all' | 'custom', branches: id[], floors: id[], rooms: id[] }
```
Tri-state helpers (`locAccessBranchState`/`FloorState`/`RoomState` →
`'full'|'partial'|'none'`) and toggle functions (`locToggleBranch/Floor/Room`)
implement "unchecking a child of a fully-granted parent splits the grant down
to unaffected siblings" — the same idiom as nested folder sharing. This is
the single access model shared by: the Staff profile's Locations tab, the
Locations page's "staff with access" views, and the Appointment drawer's
room-filtering (see `appointments/README.md`).

**Shared `Select` control** (`LocationKit.jsx`, exposed on `window.Select` —
used by every dropdown across the whole app, not just Locations): its option
list is portalled to `document.body` so it can escape scroll containers and
animation-created stacking contexts. `useSelectOutside`'s document-level
`mousedown` listener closes the dropdown on any click outside the trigger —
it now explicitly excludes clicks inside the portalled list (`data-select-drop`
via `closest()`). Without that exclusion, the outside-click handler fired (and
unmounted the portal) on `mousedown`, before the option's own `onClick` could
run, so clicking an option never actually changed the field's value. Any new
portalled dropdown/menu should follow the same pattern.

## Interactions & business rules

- Room floor-plan geometry (x/y/w/h/rotation) is authored visually and is
  the same geometry rendered by Floor view's spatial map (see
  `calendar/README.md`) — the two features share `LOCATION_TREE`.
- Only **Branch (Location) / Floor / Room** are grantable access levels —
  "Building" is deliberately not a grain, per product decision noted in code.
- **Hours cascade**: Branch sets default weekly hours; a Building may
  inherit (default) or override wholesale — there's no per-floor/per-room
  override, by the same "keep the grain small" decision as access grants.
  **Holidays** live at Branch level only and apply to every building
  underneath, including ones with custom hours — a building can't remove or
  add its own holiday on top of the branch's list in this prototype.
- Calendar (Schedule, Floor view, Staff view, Client view) all read these
  hours/holidays live via `locIsOpen`/`locEffectiveHours`/`locHoursSpanMinutes`
  — see `calendar/README.md` for exactly what each view does with them
  (closed-day shading, hour-span sizing, booking validation).

## Per-location settings — inherit/override (2026-07-18)

Source: `pages/LocationSettings.jsx` (`LocationSettingsPanel`), mounted as the
**Settings** tab on a branch (`BranchDetail` in `Locations.jsx`, tabs Overview ·
Hours & Holidays · Settings). Fully functional and dynamic — renders for every
branch in the location tree.

- **Model:** each setting inherits the practice default (spec `LOCSET_GROUPS`
  mirrors `SettingsCatalog.jsx` values) until explicitly overridden for that
  branch. Groups: Scheduling, Online booking, Client notifications,
  Cancellation policy.
- **Row states:** inherited → dimmed non-interactive control + "Inherited from
  Practice settings" + an **Override** button; overridden → tinted row,
  OVERRIDDEN badge, live editable control (toggle / select / segmented / time),
  **Reset** reverts to inherit.
- **Header card:** explains inheritance, shows the branch's override count and
  a **Reset all**. Per-group "N overridden" chips.
- **Persistence:** `vitalhis_location_settings_v1` →
  `{ [branchId]: { [settingKey]: localValue } }`; key present ⇔ overridden.
- **Backend notes:** store per-location values sparsely (only overrides);
  effective value = location override ?? practice default, so changing a
  practice default propagates to all non-overriding locations. Operating hours
  stay in the Hours & Holidays tab (branch/building hours model), not here.
  **Location-based service pricing** follows the same inherit/override principle
  but lives under Rates › Location pricing (tiers + absolute per-branch prices)
  — see `docs/rates`, not this panel.

## Persistence

`localStorage` key **`vitalhis_loc_tree_v1`** (the whole tree, including
hours/holidays) and **`vitalhis_loc_layout`** (Split/Cards/Stack preference),
seeded from `data.jsx`'s `LOCATION_TREE`.

**Schema-migration guard**: `locStore.load()` validates that every branch in
the cached tree has array-shaped `hours`/`holidays` (the shape the Hours &
Holidays feature introduced — branch `hours` used to be a plain display
string like `"Mon–Fri · 8:00–18:00"`). If a stale pre-feature cache is found,
it's discarded in favor of a fresh tree from `data.jsx` rather than silently
making every day read as closed everywhere hours are checked. This is a
making-the-demo-not-lie safeguard, not a real migration system — a real
backend needs a proper schema version, not a shape sniff.

## Backend / build notes

- Room `status` (available/in-use/maintenance) is set manually in the editor
  today; a real system should derive "in-use" live from the appointments
  booked into that room (as Floor view already visually implies) rather than
  storing it as an independent, editable field.
- The Add modal's Room fields exist but room *creation* really happens via
  the floor editor's draw/preset-drag tools — worth deciding on one canonical
  room-creation path.
- Access grants need real enforcement server-side (not just UI filtering) —
  e.g. the Appointment drawer's room list is currently a client-side filter
  only.
- Hours/holidays are edited and read from the same client-side `locStore`
  copy everything else in Locations uses — no server round-trip, no
  optimistic-update/conflict story if two admins edit the same branch's hours
  at once.
- The multi-location booking sequencing note from the original feature
  discussion still applies: the Appointment drawer is hard-scoped to one
  branch (`AppointmentForm.jsx`'s `APPT_BRANCH_ID`), so per-location hours
  only fully matters once a real build lets a booking pick its branch.

## Record numbering (Jul 2026 — docs/record-numbering)

- Branches get `BR-001`…, rooms `RM-0001`… via
  `RecordNo.assignLocationNos(tree)` (idempotent walk — also applied to
  locStore-loaded trees by the global search). Short codes (DTC, room "101")
  stay for display/segments. Reachable via ⌘K; list-row surfacing deferred.
- Location-visibility scope (Settings → Team) documented in
  docs/settings/README.md — centralized data + RBAC scope filter, NOT
  per-branch workspaces (see docs/record-numbering §4 for the rationale).
