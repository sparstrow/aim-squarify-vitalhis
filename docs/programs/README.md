# Programs & events

## Overview

`/programs` (sidebar) manages camps and multi-day group programs (for example, a week-long Holiday
Camp). A program has:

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

## Data model (`apps/api/migrations/0065_programs.sql`)

| Table | Purpose |
|---|---|
| `programs` | Program header: name, shared `client_id` (project), `service_id`, `clockify_tag_id`/`clockify_tag_name`, `location`, `room`, and short-lived `booking_at` claim. **PHI, soft-deleted.** |
| `program_days` | Dated days per program (`on_date`, `start_time`, `minutes`, `label`). Unique `(program_id, on_date)` while active. **PHI, soft-deleted.** |
| `program_day_staff` | Therapists assigned to a day, with `clockify_entry_id`, `book_error`, `book_error_at`. **PHI, soft-deleted.** |
| `program_clients` | Program client roster with `billing` (`prepaid` \| `session` \| `null`). Unique `(program_id, client_id)` while active. **PHI, soft-deleted.** |
| `program_day_clients` | Clients attending a day, with `staff_id`, `service_id`, `clockify_entry_id`, `book_error`, `book_error_at` for `session` clients. **PHI, soft-deleted.** |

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
  labels), plus `appointment.created` per Clockify entry created.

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
