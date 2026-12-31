# Travel time between locations

## Overview
A therapist can give hours at more than one clinic location (for example Mississauga and Brampton). Moving between them takes time, so the clinic sets how long (**Settings → Travel time between locations**, default **45 minutes**, `0` turns it off).

A session is flagged **"Only 20 min after a session at Mississauga: 45 min needed to travel"** when the therapist's nearest other session that day, before or after it, is at a different location with less than that time between them. Back-to-back sessions say "Right after…". Warnings only; nothing is blocked.

**Between the clinic and in-home.** Going from the clinic to a client's home (or back) has its own setting (**Settings → Travel time between clinic and in-home**, default **20 minutes**, `0` turns it off). In-home sessions are usually saved with the clinic's location name, or none, so comparing locations never showed this. The session's setting comes from its service name (`sessionSetting`, the name rules): one session has to be *Clinic* and the other *In-home*. The warning reads **"Right before an in-home session: 20 min needed to travel"** or "Only 10 min after a clinic session at Brampton: …". Exactly the set minutes is enough.
- Different locations as well: the longer of the two times is needed.
- Two in-home sessions: only their location names are compared, as before. How far apart two homes are isn't known.
- A service that names no setting (supervision, admin), online, community and school: only their location names are compared, as before.

Where both show:
- **Booking form:** under the therapist, per time of a series ("amber" row, counted in the warnings).
- **Session form:** an amber "Not much time to travel" alert (Save anyway still works).
- **Draft weeks, recurring sessions, session warnings** (`/api/appointments/warnings`): a `travel_gap` warning, counted as something to check.
- **Slot Finder and sick-day cover:** a therapist whose own session is too close to the slot at another location is *Almost fits* with the reason, instead of fitting.
- **Staff profile → Availability:** when hours are at two or more locations, a note says how much travel time is needed and lists the days where hours at different locations are closer than that (e.g. "Tue: back to back at 12:00"). It is a note, not an error: hours can still be saved.

**One location per day (per therapist).** A switch on the staff profile's Availability tab (`staff.edit`). On: the therapist prefers one location on a given day, so a session at a different location than *any* other of their sessions that day is flagged ("Prefers one location a day, and also has a session at Brampton then"), however far apart, and even with the travel time set to 0. Off (the default): the travel time above applies. The tab also notes weekdays where their hours name two locations.

For the time between locations, only sessions at a **different, known** location count (names compare ignoring case and spacing). Sessions with no location, "Any location" hours, and overlapping sessions (that is a double-booking, reported separately) are not travel problems.

## Data model
`clinic_settings.travel_gap_minutes integer NOT NULL DEFAULT 45 CHECK (0..240)` (migration 0071); `clinic_settings.in_home_travel_minutes integer NOT NULL DEFAULT 20 CHECK (0..240)` (migration 0117); `staff.one_location_per_day boolean NOT NULL DEFAULT false` (migration 0072). Shared: `packages/shared/src/travel.ts` (`travelGapConflict`, `travelBlockGaps`, `travelGapText`, `TRAVEL_GAP_MAX`, `travelGapSchema`). The `travel_gap {gap, needed, location, side, other}` kind (`other`: `clinic` or `in_home`, set when the clinic to in-home time is the one that counts; `location` is null when that session has none) is in the draft and standing warnings; `travel` on the availability checks; `travel_gap` in the Slot Finder problems.

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/settings`, `PUT /api/settings` | signed in / `users.manage` | `travelGapMinutes`, `inHomeTravelMinutes` (0–240). |
| `PUT /api/staff/:id/availability/preference` | `staff.edit` | `{ oneLocationPerDay }`; returns the availability (which has `oneLocationPerDay`). Audited as `staff.details_updated` with `{ changed: ['oneLocationPerDay'], oneLocationPerDay }` (no names). |
| `POST /api/staff-availability/check`, `…/check-many` | booking / `appointments.edit` | Return `travel` (null, or the tight neighbour). |
| Draft weeks, session warnings, agreed schedule | `schedule.plan` / sessions | Sessions carry `{ kind: 'travel_gap', … }`. |
| `POST /api/slot-finder` | `schedule.plan` | A `travel_gap` problem with `travel` details. |

## Access & audit
Workforce and location data only, no PHI: the checks return the other session's **location name**, whether it's a clinic or in-home one, and minutes, never a client. Changing a setting writes `settings.updated` with `{ changed: ['travelGapMinutes'], travelGapMinutes }` (or `inHomeTravelMinutes`).

## Notes
- Tests: `apps/api/test/session-warnings.test.ts` ("travel between locations") covers both sides, the same location, the setting (shorter, off, out of range) and the hours note logic; "travel between the clinic and in-home" covers both sides, no location, the exact time, its setting, the booking and session form checks and recurring sessions; `slot-finder.test.ts` covers the Slot Finder.
- The check looks at the therapist's other sessions in Clockify (and other drafts / recurring sessions in those views), not at their weekly hours, so it works the same whether or not hours are set.
