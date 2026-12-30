# Programs & events

## Overview

`/programs` (menu, under Sessions) manages camps and multi-day programs (for example, a week-long Holiday
Camp), and **groups that repeat every week** (a school skills group every Monday), which are the same
thing with a weekly pattern: see [Weekly groups](#weekly-groups). A program has:

- **Details:** name, a shared Clockify **project** (a row in `clients`) and **service** for staff
  camp entries, a Clockify **tag** (must already exist in Clockify), and an optional **location** and
  **room**.
- **Client roster:** each client enrolled in the program, marked **Prepaid** (`prepaid`),
  **Regular session** (`session`), or left unchosen (`null`; there is no default).
- **Days:** dated days (`YYYY-MM-DD`, clinic-local start time, length in minutes 5–720 ending by
  midnight, optional label such as *Holiday event*), each with:
  - **Therapists:** one billable Clockify entry per therapist per day on the shared camp project and
    service, with the program's tag, billed at the shared project's own rate (normally `$0`).
  - **Clients:** **Prepaid** clients never create, link, or touch anything in Clockify. **Regular
    session** clients get a normal billable Clockify session on the client's own Clockify project,
    with a therapist and one of the client's own services chosen per day, no tag, and dyads allowed.

**Booking & retry (`POST /api/programs/:id/book`):**

- A day the clinic is closed (Settings, Holidays) shows a warning and its rows fail with `clinic_closed`; a session already in Clockify is still linked. New entries get the session status field's default.
- Booking is refused until at least one day exists, every enrolled client has **Prepaid** or
  **Regular session** chosen, every **Regular session** client-day has a therapist and service, and
  (if any therapist is assigned) the program's project, service and tag are set.
- Each unbooked therapist-day and `session` client-day is booked through the shared
  `lib/book-session.ts` helper (up to 4 at a time, with room capacity checks skipped).
- **Linking existing entries:** if a matching live Clockify entry (same workspace, therapist,
  project, start and end) is already in our mirror, it is linked to the row (`matched`) instead of
  creating a duplicate.
- **A client who has left or is on hold:** a date after the client's last day shows the `client_left`
  warning, a coming one of a client on hold `client_on_hold`. Booking a group doesn't refuse them: untick
  the date, or take the client out.
- **Unconfirmed entries & retry:** if Clockify times out or returns a 5xx (`unconfirmed`), the row
  records `book_error = 'unconfirmed'` and is not retried automatically; subsequent booking runs
  skip it until a successful Clockify sync has started after `book_error_at`. Other failed rows can
  be retried directly. If a previously linked Clockify entry was deleted in Clockify and synced, its
  old id is cleared and the row can be booked again.
- **Protected once booked:** while a row is booked (its `clockify_entry_id` is set and not marked
  `deleted_in_source_at`), the program's project/service/tag (when any therapist is booked),
  location/room (when any therapist or client is booked), deletion of the program, removing a
  booked day or changing its date/time/length, removing a booked therapist or client, or changing a
  booked client's billing, therapist, or service are all refused (`409 booked`) until the session is
  deleted in Clockify.
- **Sync flags:** booked therapist rows whose mirrored Clockify entry lacks the program's tag set
  `tagMissing: true`; booked `session` client rows whose mirrored entry is non-billable set
  `notBillable: true`. A Clockify sync is queued 20 seconds after a run creates or leaves
  unconfirmed entries.

**Checks (`lib/program-checks.ts`):** computed on `GET /api/programs/:id` for callers with
`schedule.plan` (excluding the program's own linked Clockify entries):

- **Therapist rows:** availability conflicts (before start / after last day, approved or pending time
  off, outside weekly hours, wrong location), `no_hours` (note when no schedule covers the day),
  `not_bookable`, and `staff_booked` (other Clockify sessions overlapping the day; never clashes with
  this program's own billed client sessions).
- **Regular session client rows** (when caller has `billing.status`): run together through
  `checkDrafts` (room capacity skipped), returning therapist availability/hours/location/employment/
  `not_bookable`/`new_client`, `staff_booked`, `client_booked`, `client_away`, `wrong_setting`,
  `client_excluded`, `outside_availability`, `dyad`, `dyad_refused`, `keep_therapist`,
  `tell_family`, `sibling_apart`, `not_stacked`, `split_days`, plus `camp_overlap` (info note when
  the client's therapist is also on that day's therapist list).
- **Every client row** (including `prepaid`, even without `billing.status`): `client_away` (client
  time off) and `client_has_session` (count of overlapping live, non-cancelled Clockify sessions not
  belonging to this program).

**Example (made-up names):** *Holiday Camp* runs next week Mon–Thu, 13:00–16:00 at *Main Clinic*
using shared project *Demo Camp*, service *Holiday Camp*, and tag *Holiday camp* (Thursday
labelled *Holiday event*). Two therapists (*Alex Rivera* and *Leo Martin*) are on all four days. Five
clients are *Prepaid* on all four days (never sent to Clockify). Two clients (*Hana Ito* and *Mason
Reid*, both marked *Can be in a dyad: Yes*) are *Regular session* on Thursday only with *Leo
Martin* for *ABA Direct - Clinic* — showing a `dyad` and `camp_overlap`. One more client (*Kai
Bennett*) is on Thursday with billing unchosen, so booking is refused until *Prepaid* or *Regular
session* is picked.

## Weekly groups

**When it runs** in New program is *On set dates* (the days are added by hand) or *Every week*: a
weekday, start and end, a **lead therapist**, the date it starts on or after, and an optional last date.

- **Clients** are on the list every week. A Regular session client also has a service and who it's booked
  under *each week*: the lead (no therapist stored), a shared account
  ([Group program accounts](../settings/README.md), the default when there is one) or another therapist.
- **Dates** are ordinary program days, so one date can still be changed, unticked for a client, or
  removed. They are made as far ahead as *Weeks of sessions ahead* (at least the first week of a group
  that starts later): when the group is made, when its pattern changes, by the *Make sessions ahead*
  job, and with **Add coming dates** (shown while the job is off). Left out: weeks the clinic is closed
  (looked at again next time), weeks somebody removed (never made again), and dates that have started.
- **Who is on a new date:** the lead, unless they no longer work here, and the clients on the list, except
  those in their time off, before their start date, after their last day, on hold, discharged, archived or
  who have left the group; and a regular session whose service is on hold or ended.
- **Booking:** the first **Book in Clockify** is by hand (`book_weekly`). From then on the job books new
  dates too: only complete rows, only dates to come, and never a session again that somebody deleted.
  A date in a therapist's approved time off is booked with the time off status, not billed
  ([therapist-time-off](../therapist-time-off/README.md)).
- **One date with another therapist:** a booked session given to someone else on Appointments, or covered
  at the same time through *Decide*, moves the program's row with it.
- **The page** shows the dates from this week's Monday on (`weekly.daysFrom`). *Earlier dates* reads the
  ones before, 60 at most, and they are never changed or booked from here. The list counts dates from this week on.

**Changing the group (*Change group*)** changes the day, time, lead, place, or first and last date from
now on. It reaches the coming dates that still follow the pattern: a date whose day, time or therapist was
changed by hand keeps that. This week stays where it is when the new day is already over.

**Taking a client out (*Take out…*)** is from a date on (`left_on`). Their row stays, for the dates they came.

Validate, warn, explain, for both:
- **Before saving**, a pop-up lists every coming date the change touches: where it goes, how many booked
  sessions are in the way, which are inside the cancellation notice, and the warnings the date would have.
  The server tries the change out in a transaction it undoes, so these are the real checks.
- **Booked sessions:** *delete* them in Clockify and book the dates that still run again with the change
  (`replace`), or *leave* those dates exactly as they are (`keep`). Deleting needs `appointments.delete`,
  `schedule.publish` and `billing.status` (owners and admins); others can only keep. Notes and Team chat
  cards of a session go to the one booked instead.
- **On saving** it is all worked out again. Booked dates without a choice are refused (`booked_affected`).
  A session that can't be deleted (locked, changed in Clockify, not synced or not confirmed yet) keeps its whole date as it was.
- A lead who may not be booked with a client in the group (clients to avoid, the gender rule) is refused.
- Later problems show as the usual checks on each date, and on the booked sessions everywhere else.

A weekly group that has been booked can't be deleted: it ends with a last date.

## Data model (`apps/api/migrations/0065_programs.sql`, weekly groups `0096_weekly_programs.sql`)

| Table | Purpose |
|---|---|
| `programs` | Program header: name, shared `client_id` (project), `service_id`, `clockify_tag_id`/`clockify_tag_name`, `location`, `room`, and short-lived `booking_at` claim. **PHI, soft-deleted.** |
| `program_days` | Dated days per program (`on_date`, `start_time`, `minutes`, `label`). Unique `(program_id, on_date)` while active. **PHI, soft-deleted.** |
| `program_day_staff` | Therapists assigned to a day, with `clockify_entry_id`, `book_error`, `book_error_at`. **PHI, soft-deleted.** |
| `program_clients` | Program client roster with `billing` (`prepaid` \| `session` \| `null`). Unique `(program_id, client_id)` while active. **PHI, soft-deleted.** |
| `program_day_clients` | Clients attending a day, with `staff_id`, `service_id`, `clockify_entry_id`, `book_error`, `book_error_at` for `session` clients. **PHI, soft-deleted.** |

`0096` adds: `programs.weekday` (NULL: set dates), `weekly_start`, `weekly_minutes`, `weekly_starts_on`,
`weekly_ends_on`, `lead_staff_id` and `book_weekly`; `program_days.weekly_on` (the weekly date a day stands
for: kept when it's moved or removed by hand, so that week isn't made again; cleared when a change of the
pattern takes the day away); `program_clients.staff_id` and `service_id` (each week) and `left_on`.

## API

Request and response shapes are in `packages/shared/src/programs.ts`.

| Method | Path | Permission | Does |
|---|---|---|---|
| GET | `/api/programs` | `appointments.read` or `appointments.read_own` | Lists visible programs with date range, counts, and `bookedState` (`none` \| `some` \| `all`). |
| GET | `/api/programs/options` | `schedule.plan` | Active staff, unarchived clients/projects, active services, and locations with rooms. |
| GET | `/api/programs/options/clients/:clientId/services` | `schedule.plan` + `billing.status` | One client's active `client`-kind services. |
| GET | `/api/programs/:id` | `appointments.read` or `appointments.read_own` | Program detail, version, `canEdit`, days, staff/clients, and checks (when `schedule.plan`). |
| POST | `/api/programs` | `schedule.plan` | Creates a program header. |
| PATCH | `/api/programs/:id` | `schedule.plan` | Updates program header fields (protected if booked). |
| DELETE | `/api/programs/:id` | `schedule.plan` | Soft-deletes the program and child rows (refused if any row is booked). |
| PUT | `/api/programs/:id/plan` | `schedule.plan` (+ `billing.status` if sending billing/staff/service) | Replaces roster and days while preserving existing row ids and booking state; checks `version` and client exclusions. |
| GET | `/api/programs/:id?earlier=true` | as above | A weekly group with its dates before this week instead, newest first, no checks. |
| POST | `/api/programs/:id/weekly/preview` | `schedule.plan` | What a new pattern does to each coming date. Changes nothing. |
| PUT | `/api/programs/:id/weekly` | `schedule.plan` (+ the three above for `booked: 'replace'`) | Changes the pattern from now on. Body: the whole pattern, `location`, `room`, `version`, `booked?`. Answers `{ detail, changed, kept, added, deleted, rebooked, failed }`. |
| POST | `/api/programs/:id/clients/:clientId/leave/preview` | `schedule.plan` | The dates a client comes off. |
| POST | `/api/programs/:id/clients/:clientId/leave` | `schedule.plan` (+ the same for `replace`) | Not in the group from `from` on; `from: null` keeps them after all. |
| POST | `/api/programs/:id/dates` | `schedule.plan` | Adds the coming dates that are missing. |
| POST | `/api/programs/:id/book` | `schedule.publish` + `billing.status` | Books all unbooked therapist and `session` client rows to Clockify. |

## Access & audit

- **Owner, Admin, Scheduler:** full access — list, detail, checks, create/edit/delete/plan, client
  billing, and booking to Clockify.
- **Admin (no billing):** can list, view, create, edit, delete, and plan days/therapists/client
  roster, and sees `client_away` / `client_has_session` checks, but never receives or sets `billing`,
  `staffId`, `serviceId`, `booked`, `entryId`, `bookError`, `notBillable`, or session-client checks;
  cannot book; list `bookedState` counts therapist slots only.
- **Accountant:** read-only (`canEdit: false`); sees all programs, billing choices, and booked
  status, with checks omitted.
- **Therapist (`appointments.read_own`):** sees only programs and days where their linked staff
  record is assigned; no project/service/tag, no billing or Clockify booking details, no checks,
  `canEdit: false`, and `clientCount` counts only clients on their visible days.
- **Audited:** `programs.viewed`, `program.viewed`, `program.options_viewed`, `program.created`,
  `program.updated`, `program.deleted`, `program.booked` (ids and counts only, never names or
  labels), plus `appointment.created` per Clockify entry created. Weekly groups:
  `program.weekly_previewed`, `program.weekly_updated` (field names and counts), `program.client_left`,
  `program.dates_added` (`via: 'job'` from the job), and `appointment.deleted` per session deleted.

## Notes

### Known gap: overlapping hours

A therapist who runs the program and also has billed clients at that time has overlapping Clockify
entries (for example, camp 3 h + a dyad of two 3 h sessions = 9 h for 3 h worked). VitalHIS doesn't
calculate pay today, but pay worked out from Clockify hours — by hand or in a future accounts
payable feature — must count overlapping time once. The page marks these sessions (`camp_overlap`).

### Other notes

- **Room capacity isn't checked** for programs (a program is one group in one room).
- **Prepaid clients on calendars:** a prepaid client's program days don't show on the client's
  calendar and don't warn when booking them elsewhere (prepaid never goes to Clockify;
  `client_has_session` only warns on the program page when a Clockify session already overlaps).
- **Clockify tag must already exist:** VitalHIS selects from existing Clockify tags and stores the
  tag id and name; it does not create tags in Clockify.
- **Weekly groups:** a repeating slot isn't checked against recurring sessions beyond the weeks already
  made; the coming dates are checked against what is booked then, like any program day. A group has one
  weekday (make two groups for two days). A client left off a date because they were away or on hold isn't
  put back by the job when that changes: tick the date.
- Code: `lib/program-weeks.ts` (dates and changes), `lib/program-booking.ts` (booking, shared with the job).
  Tests: `apps/api/test/weekly-programs.test.ts`.
