# Clinic holidays

## Overview
**Settings → Holidays** (`/settings/holidays`, under **Configuration → Scheduling**) keeps **one** list of days, or parts of a day, when the clinic is closed. It replaces the per-location holiday list that used to live on the Locations page (which had no effect on scheduling).

Each holiday has:
- **Name** (up to 80 characters, e.g. `Family Day`, `Good Friday`, `Staff training`).
- **Date** (`YYYY-MM-DD`).
- **Repeats every year** (optional, for fixed calendar dates such as New Year's Day or Christmas Day; a yearly Feb 29 occurs only in leap years). Moving holidays such as Good Friday must be added each year.
- **Where:** **Whole clinic** (covers every session, including in-home and online sessions) or **one location** (covers only sessions at that location).
- **When:** **All day** or **part of the day** (`start` to `end` on 15-minute steps, with `24:00` for end of day).

`closedAt` in `packages/shared/src/holidays.ts` is the single rule used across the app to check whether a date, time span and location fall in a closure.

### Recurring sessions on a holiday
Each client's usual (recurring) sessions stay on the schedule, so families, therapists and billing can see the day was a holiday:
- They're kept in the draft week with a note (`clinic_closed` with `marked`), and nothing has to be done about them. Nobody is busy then: no double bookings, travel or room warnings.
- Publishing, by a person or by [Make sessions ahead](../auto-sessions/README.md), saves them with the **holiday status** and the **holiday tag** from the [name rules](../name-rules/README.md), **not billed**. The holiday says it all, whoever else is away that day.
- The status has to be a choice in Clockify's Session Status field. Without it they stay a draft with the reason (`no_holiday_status`). Without the tag they're saved without it.
- Changing the status back, if the clinic opens after all, makes the session billable again (`status_undo`; with the cancellation policy on, the policy decides).
- A session in a **Repeats weekly** booking gets the same on its closed dates.
- By hand: **Book as Holiday** in the booking form's closed message picks the holiday status (or pick it under Status). It's never billed and gets the tag. The assistant does the same with `status` in `add_sessions`; when it's refused for a closed time, `whenClosed` in the answer says so.

### What else a holiday affects
Nothing else is scheduled in a closed time:
- **Booking (`POST /api/appointments`):** booking a single session in a closed time is refused (`failed`, code `clinic_closed`, message `The clinic is closed then ({holiday name}).`). Several loose sessions at once: those in a closed time are `skipped` with the same code. Only a session with the holiday status, or a date of a weekly recurring session, goes through (above).
- **Moving or editing (`PATCH /api/appointments/:id`, `POST /api/appointments/bulk-update`):** moving a session into a closed time is refused (`409` / per-row failure code `clinic_closed`, message `The clinic is closed then ({holiday name}).`).
- **Draft weeks:** starting a new draft (`POST /api/schedule/weeks`) keeps recurring sessions as a holiday (`holiday` count in `DraftWeek`) and leaves out copied ones that aren't recurring (`closed` count). Other draft sessions in a closed time show a `clinic_closed` warning, and publishing (`POST /api/schedule/weeks/:weekStart/publish`) refuses them (`PUBLISH_ERRORS.clinic_closed`: `The clinic is closed then. Move or remove this session.`).
- **Slot Finder (`POST /api/slot-finder`):** closed days are left out of the days checked and returned in `closed` (`{ date, name }`).
- **Sick-day cover (`POST /api/cover`):** when the clinic is closed then, `closed` holds the holiday's name and there is nothing to cover.
- **Calendar (`POST /api/calendar/query`):** returns `closed` (`ClosedDay[]`) for the range and shows the holiday on the calendar.

### Sessions already booked
Sessions already booked before a holiday is added are **never changed automatically**:
- On **Settings → Holidays**, each upcoming holiday shows how many sessions are still booked during its closed time on its next occurrence (`booked` count, cancelled sessions left out).
- Clicking **Mark as Holiday** fetches those session ids (`GET /api/holidays/:id/sessions`) and updates them with the existing `POST /api/appointments/bulk-update` (`{ ids, changes: { status: holidayStatus } }`), using the `Holiday` status configured in [name rules](../name-rules/README.md).
- Because marking uses `bulk-update`, the [cancellation policy](../cancellation-policy/README.md) applies only when it is turned on (with `Holiday` in `notBilled`, it sets `billable = false`); when the cancellation policy is off, only the status changes. Marking doesn't add the holiday tag.
- Removing a holiday does not unmark sessions that have the holiday status, marked by hand or made so. Change their status to have them.
- Sessions booked directly in Clockify are not stopped by VitalHIS.

## Data model
- `apps/api/migrations/0064_clinic_holidays.sql`:
  - Creates `clinic_holidays`: `id`, `name` (non-empty, `<= 80`), `on_date` (`date`), `location_id` (nullable `uuid` referencing `locations`), `repeats_yearly` (`boolean NOT NULL DEFAULT false`), `start_time`, `end_time` (`time`, both `NULL` for all day, `24:00` for end of day, `start_time < end_time`), `created_by`, `created_at`, `updated_at`, `deleted_at` (soft delete). Not PHI.
  - Unique index `clinic_holidays_day_key` on `(on_date, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE deleted_at IS NULL` (one entry per day for the whole clinic, and one per location).
  - Migrates existing `location_holidays` rows (days shared by every live location with the same name and `repeats_yearly` become whole-clinic holidays; the rest stay with their location) and drops `location_holidays`.
  - Adds `"holidayStatus": "Holiday"` to `clinic_settings.name_rules`.
- `apps/api/migrations/0102_holiday_tag.sql` adds `"holidayTag": "Holiday"` there.
- Shared (`packages/shared/src/holidays.ts`):
  - `HOLIDAYS_MAX` (`300`), `HOLIDAY_NAME_MAX` (`80`), `HOLIDAY_SESSIONS_MAX` (`500`).
  - `holidaySchema`, `holidayInputSchema`, `holidayListSchema`, `holidaySessionsSchema`, `closedDaySchema`.
  - `holidayFallsOn(h, date)` and `closedAt(closed, span, location)`.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| `GET` | `/api/holidays` | `locations.read` or `locations.edit` | Returns `holidayListSchema`: `{ holidays, locations, holidayStatus, holidayStatusProblem }` (the problem says why the status is null: `not_set_up` when `CLOCKIFY_STATUS_FIELD_ID` is empty or unknown, `unreadable` when Clockify can't be read, `no_match` when no choice has that name), sorted by `next` date then past holidays (latest first). |
| `POST` | `/api/holidays` | `locations.edit` | Body: `holidayInputSchema`. Returns `holidayListSchema`. `409 holiday_exists` ("There is already a holiday on this date. Change that one instead."), `400` for an unknown location or over `HOLIDAYS_MAX`. |
| `PUT` | `/api/holidays/:id` | `locations.edit` | Body: `holidayInputSchema`. Returns `holidayListSchema`. `404 not_found`, `409 holiday_exists`, `400` for an unknown location. |
| `DELETE` | `/api/holidays/:id` | `locations.edit` | Soft-deletes the holiday and returns `holidayListSchema`. `404 not_found`. |
| `GET` | `/api/holidays/:id/sessions` | `appointments.edit` | Returns `holidaySessionsSchema` (`{ date, ids }`, up to `HOLIDAY_SESSIONS_MAX`) for sessions still booked on the holiday's next date. |

Marking those sessions uses `POST /api/appointments/bulk-update` (`appointments.edit`) with `{ ids, changes: { status: holidayStatus } }`.

## Access & audit
- Holiday definitions are not PHI. Reading the list needs `locations.read` or `locations.edit`; adding, editing or removing holidays needs `locations.edit` (Owner and Admin by default).
- Looking up and marking booked sessions requires `appointments.edit`.
- Audit events (`packages/shared/src/audit.ts`): `holiday.created`, `holiday.updated`, `holiday.deleted`, `holiday.sessions_viewed` (ids and counts only, never client or staff names). Marking sessions writes the normal `appointments.bulk_updated` and `appointment.updated` events.

## Notes
- **Audit:** `schedule.week_created`, `schedule.week_topped_up` and `schedule.week_published` count them as `holiday`.
- **Whole-clinic vs location:** a whole-clinic holiday covers every session, including in-home and online sessions. A location holiday covers only sessions at that location.
- **Clockify:** Clockify has no concept of clinic holidays, so sessions entered directly in Clockify are not blocked.
- **Knowledge center:** *Add a clinic holiday* (`holidays`).
