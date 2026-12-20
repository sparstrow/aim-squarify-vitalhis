# Locations

## Overview
The clinic's places at `/locations` (sidebar **Locations**, or the command palette): **Location → Unit (optional) → Room**. It also covers each location's opening hours, and how full each place got in a week. (Clinic holidays moved to **Settings → Holidays**; see [holidays](../holidays/README.md).)

**Layout** (after the prototype's Locations page):
- A **Structure** tree on the left (wide screens only): All locations, then each location, with its units when selected.
- A breadcrumb above the content.
- The selection is in the URL: `?location=<id>&unit=<id>&tab=hours`. These are settings ids, not PHI.

**All locations**
- One card per location:
  - Address, or its hours.
  - A mini-map of its rooms: tiles sized by capacity, coloured by first discipline.
  - Unit, room and capacity counts.
  - This week's sessions and busiest moment.
- An **In Clockify** card lists every value used in the Location and Room no. fields in the last year. It shows the session count for each value and what it links to, or **Not linked**.
- An unlinked room value at a known location has **Add as room**.

**A location.** Shows:
- Stats: rooms, capacity, sessions this week, and the busiest moment against capacity (red when over).

It has two tabs:

**Overview**
- Week navigation.
- A bar per day: most sessions at once, with a dashed capacity line.
- Unit cards with mini-maps. Click one to open that unit.
- The rooms table:
  - Every column sorts from its header and is in its **Filter** menu (done in the browser). Export always holds every room of the location or unit, filtered or not.
  - Room, Unit, Clockify Room no., For (disciplines) and Capacity.
  - Sessions this week.
  - Busiest moment: "peak / capacity", red with minutes over capacity when exceeded.
- A line under the table counts the sessions with no (or an unknown) room.

**Opening hours**
- One opening span per weekday, on 15-minute steps.
- Edited as a draft and saved together. Leaving with unsaved changes asks first.
- Holidays moved from here to **Settings → Holidays** ([holidays](../holidays/README.md)), where one list covers the whole clinic or a single location.

**A unit.** The same Overview, limited to its rooms. It has Rename and Remove; removing a unit keeps its rooms directly under the location.

**Starting data** (migration 0017; the Clockify values are defaults, editable):

| Location | Unit | Room | Capacity | For | Clockify Room no. |
|---|---|---|---|---|---|
| Mississauga | none | Little Learners Room | 3 | ABA, Speech | `Little Learners` |
| Mississauga | none | Advanced Learners Room | 4 | ABA, Speech | `Advanced Learners` |
| Mississauga | none | Sensory Motor Room | 2 | OT | `Sensory Motor` |
| Brampton | Unit 212 | Speech Therapy Room | 2 | Speech | `212 Speech` |
| Brampton | Unit 212 | Room 1 | 2 | ABA | `212 Room 1` |
| Brampton | Unit 212 | Room 2 | 2 | ABA, Speech | `212 Room 2` |
| Brampton | Unit 212 | OT space | 2 | OT | `212 OT` |
| Brampton | Unit 215 | Rooms 1–7 | 2 each | ABA, Speech | `215 Room 1` … `215 Room 7` |

### Capacity: what counts as one session
Capacity is **sessions at once**.
- A child with their therapist is one session.
- A third person in the room (a therapist assistant or a supervisor) doesn't add one. Their time entry shares the child, so it is part of the same session.
- A **dyad** (one therapist, two children) is one session. The entries share the therapist.

So time entries that **overlap and share a staff member or a client** are one session (`countConcurrent` in `packages/shared/src/locations.ts`). The busiest moment is the most such sessions running at the same time. Back-to-back entries (one ends as the next starts) don't overlap.

Only sessions count: not deleted in Clockify, finished, and not on an internal (non-client) task.

### Linking to Clockify
- A location's **Clockify value** is what sessions carry in Clockify's **Location** field (e.g. `Brampton`).
- A room's is what they carry in **Room no.**, unique within its location.
- Matching ignores case and extra spaces.
- Renaming a value here doesn't change sessions in Clockify: they keep the old value until edited there.
- Today every session has a Location, or none. Room no. isn't filled in on sessions yet, so room usage stays at 0 until staff start entering it.

### Picking a room when editing a session
In the session edit form (Calendar, Appointments), **Location** is a dropdown of the locations here. Choosing one clears Room.

**Room** lists that location's rooms:
- Only rooms for the service's discipline (and rooms for any discipline). The hint under it says how many others are hidden.
- Grouped by unit.
- Each shows its space **at the session's time**, updating as date, time, client or service change:
  - "2 of 3 free".
  - "Joins a session here": the child or the therapist is already in that room then (an assistant, supervisor or dyad), so no extra space is needed.
  - **Full**: shown, but it can't be picked.
- If the chosen room becomes full after a time change, the form says so and Save is off.

The API checks the same thing on save:
- Saving a session into a full room is refused with 409 `room_full`, audited as a failed `appointment.updated`. This covers bulk edit too.
- The check only runs when the time, client, location or room changes, so a session already over capacity can still have its tags edited.

Accounts without `locations.read` keep the free-text Location and Room fields.

## Data model
Migration `0017_locations.sql`. Not PHI.

- `locations`:
  - `id`, `name`, `clockify_value`, `address`.
  - `created_by`, timestamps, `deleted_at`.
  - Name and Clockify value are unique (case-insensitive) among live rows.
- `location_units`:
  - `id`, `location_id`, `name` (unique per location).
  - Timestamps, `deleted_at`.
- `rooms`:
  - `id`, `location_id`, `unit_id` (nullable), `name`.
  - `clockify_value`, unique per location.
  - `capacity`, 1–20.
  - `discipline_ids uuid[]`: empty means any. Checked against `disciplines` by the API.
  - Timestamps, `deleted_at`.
- `location_hours`: `(location_id, weekday 1–7)` primary key, `opens < closes`. Replaced as a whole.
- `location_holidays` was replaced by `clinic_holidays` in migration `0064_clinic_holidays.sql` (see [holidays](../holidays/README.md)).

Permissions `locations.read` and `locations.edit` are added to `role_permissions`:
- Owner and Admin: both.
- Accountant and Scheduler: read.

## API
Shapes are in `packages/shared/src/locations.ts`.

| Method & path | Permission | Does |
|---|---|---|
| `GET /api/locations` | `locations.read` | Locations with units, rooms and weekly hours. Disciplines. Clockify Location / Room no. values from the last year with session counts and their match, plus sessions without a Location |
| `POST /api/locations` | `locations.edit` | Add a location (201). 409 `duplicate_name` / `duplicate_value` |
| `PUT /api/locations/:id` | `locations.edit` | Change name, Clockify value, address |
| `DELETE /api/locations/:id` | `locations.edit` | Soft-delete it with its units and rooms (204) |
| `PUT /api/locations/:id/hours` | `locations.edit` | Replace weekly hours. 400 if a weekday repeats, or opening isn't before closing |
| `POST / PUT / DELETE /api/locations/:id/units[/:unitId]` | `locations.edit` | Add, rename, remove a unit. Removing keeps its rooms, without a unit |
| `POST / PUT / DELETE /api/locations/:id/rooms[/:roomId]` | `locations.edit` | Add, change, remove a room. 400 `invalid_unit` / `invalid_discipline`, 409 `duplicate_value`, up to 100 rooms per location |
| `POST /api/locations/room-availability` | `appointments.edit` or `appointments.create` | For a session being edited (`appointmentId`) or booked for a therapist (`staffId`; exactly one of the two), with `start`, `end`, `location`, `projectId`, `service` name: every room at that location with capacity, sessions already in it at once during that time, `joins`, `full`, and whether it fits the service's discipline. The session itself is left out of the counts |
| `GET /api/locations/usage?from=&to=` | `locations.read` | Per location: total sessions, peak, when it was first reached, and minutes over capacity. The same per room, plus sessions without a room, and sessions and peak per day. Dates in clinic time, up to 31 days |

## Access & audit
- Reads of the settings aren't audited: no person is named.
- Changes are audited inside their transaction:
  - `location.created` / `updated` (`changed` fields) / `deleted` (`rooms`, `units` counts).
  - `location.hours_updated` (`openDays`).
  - `location_unit.created` / `updated` / `deleted` (`roomsMoved`).
  - `room.created` / `updated` (`changed`, `capacity`) / `deleted`.
- `GET /api/locations/usage` reads session data, so it writes `locations.usage_viewed` with the range and counts only.
- `POST /api/locations/room-availability` writes `rooms.availability_viewed`, with the session id (or staff id when booking), location id, and counts of rooms and full rooms.
- Nothing returned names a client or staff member.

## Notes
- No floor-plan editor: the mini-maps are drawn from capacity, not drawn by hand.
- Room disciplines decide which rooms the session form offers. The API doesn't refuse a room for another discipline.
- Clinic holidays are managed under **Settings → Holidays** and apply across booking, drafts, Slot Finder, cover and calendars (see [holidays](../holidays/README.md)).
