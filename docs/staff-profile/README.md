# Staff profile

## Overview
One page per staff member at `/staff/:id`. Open it by **double-clicking a row** on the Staff page, or with **View profile** in the Staff side pane. It needs `staff.read`; the back arrow returns to the list. Navigation is in place, not a new tab.

**Header** (always visible):
- Initials and name, with the **job title** under it.
- Active/Inactive badge.
- Role badge, shown only to owners and admins (`users.manage`).
- Sessions and hours in the last 30 days.
- Facts:
  - **At the clinic**: years since they joined, and since when.
  - **Experience**: years since their career started, and since when. It keeps counting each year.
  - App account.
  - Locations: the ones with availability, primary first and tagged PRIMARY.
  - First session.
  - Last session.
- With `staff.edit`, **Edit details** and the Status select.

**Edit details** sets the job title, the date they joined the clinic, and their career start. Career start can be entered either as a year (month optional) or as **years of experience**; the dialog shows the other one as you type (6 years → "Career started around Dec 2020"). Either way a year and month are stored, so experience goes up on its own.

**Tabs.** The tab is in the URL (`?tab=`), so a link opens the same tab. `←`/`→`, `Home` and `End` move between tabs. A tab the account can't use falls back to Overview.

| Tab | Shows | Who |
|---|---|---|
| Overview | Sessions today, sessions this week, services offered, available hours per week; this week's sessions by day (today highlighted); upcoming time off | Session parts need `appointments.read` |
| Schedule | Their **actual sessions**, with the Calendar's Day / Week / Month / Agenda views, search, filters and the appointment pane (same keys: D/W/M/A, T, ←/→, /). Day view is one column. | `appointments.read` (or `read_own`, which only ever shows their own) |
| Availability | When they **can** work: weekly hours per location, on a 06:00–21:00 timeline (wider if hours fall outside) | Read: `staff.read`. Change: `staff.edit` |
| Services | Services offered, with the same picker, review list and legend as the side pane. Saved with **Save services** | Read: `staff.read`. Change: `staff.edit` |
| Time off | Waiting for approval (with Approve / Decline for the scheduling team), now and upcoming, then past and declined: type, dates, days, note | Read: `staff.read`. Change: `staff.edit`. Decide: `time_off.approve` |
| Access | The Access section: invite, role, turning the account off | `users.manage` only |

"Schedule" in the old prototype meant working hours; that is **Availability** here. **Schedule** is what is actually booked in Clockify.

### Availability
- **Cards:** one per location, plus "Any location" for hours not tied to one. Each card shows hours per week, a **Make primary** button (with more than one location) and a remove button.
- **Editing a day:** click a day's track. Enter one or more time ranges on 15-minute steps, and optionally copy them to other days ("Same hours on", or **Weekdays**).
- **Overlaps:** hours can't overlap on the same day, even at different locations, because one person can't be in two places. The dialog says which hours clash, and the server checks again.
- **Saving:** changes are a draft. **Save availability** stores everything at once (replace-all) and **Discard** drops it. Closing the tab with unsaved changes asks first.
- **Add location:** choose from the locations seen on Clockify sessions in the last year (the session location field), or "Any location". It then opens Monday's hours.
- **Primary location:** the first named location given hours becomes primary. The primary must have hours.
- **States:**
  - Empty: "No availability set", with **Add hours** for editors.
  - Loading skeleton.
  - Error with retry.

### Time off
- **Types:** Vacation, Sick leave, Personal, Training, Other.
- **Dates:** first and last day, both included.
- **Note:** optional, up to 300 characters. The form says not to add health details, and the note is never written to the audit log.
- **Away now:** shown on an entry that covers today.
- **Editing:** add, edit and remove from each entry's menu. Remove asks first and is a soft delete. Entries added here are approved as entered.
- **Requests:** therapists ask for time off on the Time off page; see [time-off](../time-off/README.md).
- **States:** empty, loading, error.

## Data model (`apps/api/migrations/0016_staff_profile.sql`)
- `staff.primary_location`: text, nullable.
- `staff_availability`: `staff_id`, `location` (null = any), `weekday` (ISO 1 = Monday … 7 = Sunday), `start_time`, `end_time`, `created_by`, timestamps.
  - A schedule template, not PHI.
  - Saving replaces all of a member's rows in one transaction.
- `staff_time_off`: `staff_id`, `kind`, `starts_on`, `ends_on` (dates, inclusive), `note`, `created_by`, timestamps, `deleted_at` (soft delete).

- Migration 0018 adds `staff.job_title`, `staff.clinic_start_on` (date), `staff.career_start_year` and `staff.career_start_month` (month optional), and time-off status (see [time-off](../time-off/README.md)).

Shared schemas: `packages/shared/src/staff-profile.ts`.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/staff/:id` | `staff.read` | One `StaffMember` (same shape as the list). 404 if unknown. |
| PUT | `/api/staff/:id/details` | `staff.edit` | Body `{ jobTitle, clinicStartOn, careerStart: { year, month } \| null }`. Returns the `StaffMember`. |
| GET | `/api/staff/:id/availability` | `staff.read` | `{ blocks, primaryLocation, knownLocations }`. |
| PUT | `/api/staff/:id/availability` | `staff.edit` | Body `{ blocks, primaryLocation }`. Replaces everything. 400 on overlap, or a primary location without hours. |
| GET | `/api/staff/:id/time-off` | `staff.read` | `{ timeOff }`, newest start first. |
| POST | `/api/staff/:id/time-off` | `staff.edit` | Body `{ kind, startsOn, endsOn, note? }`. Returns 201. |
| PUT | `/api/staff/:id/time-off/:timeOffId` | `staff.edit` | Same body. |
| DELETE | `/api/staff/:id/time-off/:timeOffId` | `staff.edit` | 204. Soft delete. |
| POST | `/api/calendar/query` | as before | New optional `staffId` limits sessions to that person (Schedule tab and Overview), with view `profile`. |

## Access & audit
- Audited, with ids and counts only:
  - `staff.availability_updated` `{ blocks, locations, minutesPerWeek }`.
  - `staff.time_off_created` `{ timeOffId, kind, days }`.
  - `staff.time_off_updated` `{ timeOffId, changed }`.
  - `staff.time_off_deleted` `{ timeOffId }`.
  - `staff.details_updated` `{ changed }` (field names only).
- Session reads on the profile go through `calendar.viewed`, which records `staffId`, because client names are PHI.
- Availability and time off are workforce data, not PHI.
- The staff id in the URL is not PHI. Client ids are never put in URLs.
- Tests: `apps/api/test/staff-profile.test.ts`.

## Notes
- Availability locations are the free-text values of Clockify's location field.
- Availability and time off show on the calendars, and the session form warns about them: see [time-off](../time-off/README.md).
