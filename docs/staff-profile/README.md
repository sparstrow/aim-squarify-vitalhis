# Staff profile

## Overview
**Prev** / **Next** in the top bar go through the Staff list on the same tab: see [Previous and next](../clients/README.md#previous-and-next-on-a-profile).

The last breadcrumb is the person's name. Clicking it lists all staff with a search (by full or Clockify name; people who aren't active are grouped at the end). Picking one opens their profile in place on the same tab; the icon on a row opens it in a new browser tab. On phones the same list opens from the button beside the name in the header. It reads `GET /api/staff` (`staff.read`); there is nothing new on the server.

One page per staff member at `/staff/:id`. Open it by **double-clicking a row** on the Staff page, or with **View profile** in the Staff side pane. It needs `staff.read`; the back arrow returns to the list. Navigation is in place, not a new tab.

**Top row** (always visible, `ProfileBar`), the same as on a [client profile](../clients/README.md#client-profile-clientsprofile):
- Initials and name (the **full name** when set).
- Active/Inactive badge; with `staff.edit` it opens a menu to change it. An hours badge when their availability schedules run out (see Availability).
- Status badges: **Starts Dec 1** (joined date still ahead), **Last day Dec 17** (red; **Left Dec 17** once passed), **No new clients**, **Not bookable**, and the status note in italics.
- Job title, sessions and hours in the last 30 days, and where they work (the primary location, **+n** for more). A narrow window leaves the last two out.
- **Edit details** (`staff.edit`) and **All details**, which has:
  - "Clockify name" when it differs, and Locations: the ones with availability, primary first and tagged PRIMARY.
  - **[Gender](../gender-rule/README.md)**, saved as soon as it's picked (`staff.edit`).
  - **At the clinic**: years since they joined, and since when.
  - **Experience**: years since their career started, and since when. It keeps counting each year.
  - App account, and their role (only for `users.manage`).
  - First and last session, the last 30 days, and the services they offer.
- On phones the facts and Edit details are on a **Details** tab.

**Edit details** sets the **full name**, the job title, the date they joined the clinic, and their career start. Career start can be entered either as a year (month optional) or as **years of experience**; the dialog shows the other one as you type (6 years → "Career started around Dec 2020"). Either way a year and month are stored, so experience goes up on its own.

It also sets who is starting, leaving or can be booked (scheduling plan, step 3):
- **Joined the clinic** doubles as their **first day with clients**: sessions before it are flagged.
- **Last day** (optional, not before they joined): after it the calendars hatch their days **Left**, sessions are flagged, and the booking list warns per session ("After their last day (Dec 17)") Saving one sets booking Open → No new clients, and the day after it they go inactive with their account off: see [staff-last-day](../staff-last-day/README.md).
- **Booking**: *Open*; *No new clients* (keeps current clients; booking a client they've never had a session with warns); *Not bookable* (supervisors, managers: left out of the booking form's therapist picker, listed under "Not bookable" only when searched by name, and warned if picked).
- **Status note**, up to 200 characters, for the team ("Leaving, hand over by Dec 17"). The form says never to add health details, and the note is never written to the audit log.

**Weekly hours goal** (scheduling assistant, step 4): a card on **Overview**. It shows the goal ("20–30 h", "at least 20 h", "up to 6 h", or "No goal set") and this week's booked hours against it: "18.5 h booked this week · under the goal" (grey), a tick when within it, amber when over. With `staff.edit`, **Edit** (or **Set goal**) opens a small dialog with just Min and Max, saved on its own. Whole or half hours from 0 to 80; either can be left empty for no limit; the minimum can't be more than the maximum, and a maximum must be more than 0. The Staff week view shows the same under each name (see [calendar](../calendar/README.md)). It's a guide only: booking is never blocked.

**Tabs.** The tab is in the URL (`?tab=`), so a link opens the same tab. `←`/`→`, `Home` and `End` move between tabs. A tab the account can't use falls back to Overview.

| Tab | Shows | Who |
|---|---|---|
| Overview | Laid out like the client's (`apps/web/src/components/profile-overview.tsx`). [Summary](../profile-summary/README.md) in plain English, with buttons for clients who need someone else, time off sessions to decide, recurring sessions to check, hours to approve and services to review. Beside it (under it when narrower than 64rem): [Upcoming appointment warnings](../appointments/README.md) (`schedule.plan`), [missing information](../staff/README.md), weekly hours goal, upcoming time off, and where they work, when that is on. Under it: sessions today, sessions this week, services offered and available hours per week (the schedule in effect today) in one strip, then the notes, one line on short screens (the sessions themselves are on the Schedule tab) | Session parts need `appointments.read` |
| Schedule | Their **actual sessions**, with the Calendar's Day / Week / Month / Agenda views, search, filters and the appointment pane (same keys: D/W/M/A, T, ←/→, /). Day view is one column. With `schedule.plan`, a **Draft** switch adds their [draft sessions](../scheduling-assistant/README.md). | `appointments.read` (or `read_own`, which only ever shows their own) |
| Availability | When they **can** work: dated schedules of weekly hours per location, on a 06:00–21:00 timeline (wider if hours fall outside) | Read: `staff.read`. Change: `staff.edit` |
| Services | [Services offered](../service-dates/README.md), each with an optional first and last day; the same list, review and legend as the side pane. **Save services** lists the sessions it would leave out first | Read: `staff.read`. Change: `staff.edit` |
| Clients | The clients they're listed for, per service, and **Switch clients** ([caseload](../caseload/README.md)); beside it, [Clients to avoid](../clients-to-avoid/README.md) | Caseload: `schedule.plan`. Clients to avoid: `clients.read` |
| Time off | Waiting for approval (with Approve / Decline for the scheduling team), now and upcoming, then past and declined: type, dates, days, note | Read: `staff.read`. Change: `staff.edit`. Decide: `time_off.approve` |
| Conversations | The chats they were shared in, and **Share in chat** ([chat](../chat/README.md)); the number on the tab is how many | `chat.use` |
| Access | The Access section: invite, role, turning the account off | `users.manage` only |

"Schedule" in the old prototype meant working hours; that is **Availability** here. **Schedule** is what is actually booked in Clockify.

### Open a profile in a new tab
A small button (`OpenStaffProfile` / `OpenClientProfile`, `apps/web/src/components/open-profile-button.tsx`) beside a therapist's or client's name opens their profile in a new browser tab, so the page stays as it is. It is on Appointment details, the draft session sheet, the calendars' name columns, the Appointments, Weekly recurring sessions, Clients, Staff, Users and Notes tables (and the Clients and Staff cards), Time off, Notifications, Slot Finder, Sick-day cover, Schedule Proposals, programs, and the lists on both profiles. **When a new screen shows a client's or therapist's name, put it there too.**
- It shows only with `staff.read` (therapists) or `clients.read` (clients), and only when the name has a profile.
- Some open on the tab that fits: a time off request on Time off, a proposal on Proposal, a caseload row on Goals and Services.
- A staff profile is a plain link. A client's goes through the [one-time hand-off](../clients/README.md#client-profile-clientsprofile), so no client id is in the URL.
- `GET /api/appointments/:id`, `POST /api/appointments/query` and the session changes that return a session carry `clientId` and `staffId` for it (`apps/api/src/lib/session-people.ts`), each only for someone with the permission above. `POST /api/appointments/warnings/upcoming` carries both (`schedule.plan` needs both permissions).

### Availability
- **Schedules:** hours are grouped into dated schedules, so a therapist can have one set of hours for this term and another for the next (e.g. "Fall 2026", until Dec 31; then from Jan 1, 2027).
  - Each has an optional name (up to 60 characters), a **Starts on** and an **Ends on** date. An empty date means no limit ("Ongoing", "Until Dec 31, 2026", "From Jan 1, 2027").
  - One person's schedules can't overlap in dates. The dialog says which one clashes, and the server checks again (409) under a lock on the staff row.
  - The picker above the cards shows each one, with **CURRENT** on the one covering today and "Ended" on past ones. It opens on the current one, else the next to start.
  - **New schedule** asks for the name and dates. The start defaults to the day after the latest end, and "Start with the hours of …" copies the selected schedule's hours.
  - **Edit dates** and **Delete schedule** act on the selected one. Delete asks first.
  - With unsaved hours, switching schedules is disabled until you save or discard.
- **Staff page and profile badge** (active staff only):
  - "Hours end Dec 31": the schedules run out within 21 days (setting **Hours end soon**) with nothing after (back-to-back schedules count as one stretch).
  - "No hours after Nov 30": the last schedule has ended and none covers today.
  - "No hours until Jan 5": none covers today, but one starts later.
  - "Hours start Jan 5": the first schedule hasn't started yet.
  - Nothing when hours run on, or when no hours were ever set.
- **Cards:** one per location, plus "Any location" for hours not tied to one. Each card shows hours per week, a **Make primary** button (with more than one location) and a remove button.
- **Editing a day:** click a day's track. Enter one or more time ranges on 15-minute steps, and optionally copy them to other days ("Same hours on", or **Weekdays**).
- **Overlaps:** hours can't overlap on the same day, even at different locations, because one person can't be in two places. The dialog says which hours clash, and the server checks again.
- **Sessions outside the new hours:** before hours or a schedule's dates are saved, a pop-up lists the recurring, booked and draft sessions still to come that fitted before and won't after, with booked ones today or tomorrow called out. **Save anyway** saves; **Go back** keeps the draft. Saving is never refused for it, and nothing is moved or cancelled. The save counts them again and says how many. They're then flagged in **Upcoming appointment warnings** (booked) and on the **recurring sessions** (now, or "from Jan 5" when the hours change later). Sessions already outside aren't listed again; checks switched off in Settings don't count.
- **Saving:** changes are a draft. **Save availability** stores the selected schedule's hours at once (replace-all for that schedule) and **Discard** drops it. Closing the tab with unsaved changes asks first.
- **Add location:** choose from the locations seen on Clockify sessions in the last year (the session location field), or "Any location". It then opens Monday's hours.
- **Location is checked:** a session at a location their hours that day don't name (when the hours name one) is flagged "Works at Brampton then" in the booking list, the session form and the calendars' red outline. "Any location" hours match everywhere. Booking fills Location from where their hours put them, else the primary location.
- **Primary location:** one per person, across schedules. The first named location given hours becomes primary. The primary must have hours in some schedule; deleting the last hours there clears it.
- **Preferred location:** hours at "Any location" have a **Prefers** picker (or *No preference*). It is the same primary location, so it can then be any location seen on sessions in the last year. Booking fills it in; sessions elsewhere aren't flagged. All details shows "Any location, prefers Mississauga".
- **States:**
  - Empty: "No availability set", with **Add hours** for editors. Saving then creates an ongoing schedule.
  - A schedule with no hours: "No hours in this schedule".
  - Loading skeleton.
  - Error with retry.

### Time off
- **Types:** Vacation, Sick leave, Personal, Training, Other.
- **Dates:** first and last day, both included. A single day can be **part of the day**, with one or more time blocks (e.g. off 9–10 AM and after 2 PM); see [time-off](../time-off/README.md).
- **Note:** optional, up to 300 characters. The form says not to add health details, and the note is never written to the audit log.
- **Away now:** shown on approved time off that covers today; for part of a day, only during one of its blocks.
- **Editing:** add, edit and remove from each entry's menu. Remove asks first and is a soft delete. Entries added here are approved as entered.
- **Requests:** therapists ask for time off on the Time off page; see [time-off](../time-off/README.md).
- **States:** empty, loading, error.

## Data model (`apps/api/migrations/0016_staff_profile.sql`)
- `staff.primary_location`: text, nullable. Kept while they have hours there or at any location (`dropUnusedPrimary`).
- `staff_availability`: `staff_id`, `location` (null = any), `weekday` (ISO 1 = Monday … 7 = Sunday), `start_time`, `end_time`, `created_by`, timestamps.
  - A schedule template, not PHI.
  - Saving replaces all of a member's rows in one transaction.
- Migration 0019 adds `staff_availability_schedules`: `staff_id`, `label`, `starts_on`, `ends_on` (dates, inclusive, null = open), `created_by`, timestamps. `staff_availability.schedule_id` (required) links each block to its schedule. Existing hours moved into one ongoing schedule per person. Deleting a schedule deletes its blocks (not PHI, no soft delete).
- `staff_time_off`: `staff_id`, `kind`, `starts_on`, `ends_on` (dates, inclusive), `note`, `created_by`, timestamps, `deleted_at` (soft delete).

- Migration 0023 adds `staff.last_day` (date), `staff.booking_status` (`open` \| `no_new_clients` \| `not_bookable`, default `open`) and `staff.status_note` (≤ 200 characters).
- Migration 0041 adds `staff.full_name` (≤ 120 characters). `staff.name` stays the name Clockify shows and follows Clockify on sync; the full name is ours. The Staff page shows it under the Clockify name and its search matches either.
- Migration 0018 adds `staff.job_title`, `staff.clinic_start_on` (date), `staff.career_start_year` and `staff.career_start_month` (month optional), and time-off status (see [time-off](../time-off/README.md)).

Shared schemas: `packages/shared/src/staff-profile.ts`.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/staff/:id` | `staff.read` | One `StaffMember` (same shape as the list, which now carries `hoursSchedules: [{ startsOn, endsOn }]` for the badge). 404 if unknown. |
| PUT | `/api/staff/:id/details` | `staff.edit` | Body `{ jobTitle, clinicStartOn, careerStart: { year, month } \| null, lastDay?, bookingStatus?, statusNote? }` (the last three are kept when left out). 400 when the last day is before they joined. Returns the `StaffMember` (now with `lastDay`, `bookingStatus`, `statusNote`). |
| PUT | `/api/staff/:id/details` | `staff.edit` | Also takes `fullName` (string or null; kept when left out); `changed` includes `fullName`. `StaffMember.fullName` is returned everywhere staff are listed. |
| PUT | `/api/staff/:id/booking-status` | `staff.edit` or `staff.scheduling` (the assistant) | Body `{ bookingStatus }`. The status alone; the profile's form saves it with the other details. `409 inactive` for someone inactive. Audited as `staff.details_updated` with `{ changed: ['bookingStatus'] }`. |
| PUT | `/api/staff/:id/week-hours` | `staff.edit` or `staff.scheduling` | Body `{ minWeekHours, maxWeekHours }`, each a number of hours (half hours, 0–80) or null for no limit; min ≤ max, max > 0, else 400. Audited as `staff.details_updated` with `{ changed: ['weekHours'] }` (nothing when unchanged). Returns the `StaffMember` (with `minWeekHours`, `maxWeekHours`). |
| GET | `/api/staff/:id/availability` | `staff.read` | `{ schedules: [{ id, label, startsOn, endsOn, blocks }], primaryLocation, knownLocations }`, earliest first. |
| POST | `/api/staff/:id/availability/schedules` | `staff.edit` | Body `{ label, startsOn, endsOn, blocks, primaryLocation }`. Adds a schedule; returns the availability. 400 on overlapping hours, end before start, or a primary location without hours there or at any location; 409 when the dates overlap another schedule. Up to 20 per person. The answer also has `outside: { booked, drafts, standing }`: sessions the save left outside the hours. |
| POST, PUT | the same two, with `?preview=true` | `staff.edit` | Same body and checks, nothing saved. Returns `{ booked, drafts, standing, sessions }`: the counts, and up to 100 sessions (day, times, client, service, location, `problem`). Booked ones are listed with `appointments.read`, drafts and standing with `schedule.plan`; the counts cover all. |
| PUT | `/api/staff/:id/availability/schedules/:scheduleId` | `staff.edit` | Same body. Replaces that schedule's dates and hours. 404 if unknown. |
| DELETE | `/api/staff/:id/availability/schedules/:scheduleId` | `staff.edit` | Deletes it and its hours; returns the availability. |
| GET | `/api/staff/:id/time-off` | `staff.read` | `{ timeOff }`, newest start first. |
| POST | `/api/staff/:id/time-off` | `staff.edit` | Body `{ kind, startsOn, endsOn, hours?: [{ start, end }], note? }` (time blocks only on a single day). Returns 201. |
| PUT | `/api/staff/:id/time-off/:timeOffId` | `staff.edit` | Same body. |
| DELETE | `/api/staff/:id/time-off/:timeOffId` | `staff.edit` | 204. Soft delete. |
| POST | `/api/calendar/query` | as before | New optional `staffId` limits sessions to that person (Schedule tab and Overview), with view `profile`. |

## Access & audit
- Audited, with ids and counts only:
  - `staff.availability_schedule_added` and `staff.availability_updated` `{ scheduleId, blocks, locations, minutesPerWeek, outside }`.
  - `staff.availability_previewed` `{ scheduleId?, booked, drafts, standing, listed }`: the preview shows client names, so it is audited, with counts only.
  - `staff.availability_schedule_deleted` `{ scheduleId, blocks }`.
  - `staff.time_off_created` `{ timeOffId, kind, days, timeBlocks }`.
  - `staff.time_off_updated` `{ timeOffId, changed }` (`times` when the time blocks change).
  - `staff.time_off_deleted` `{ timeOffId }`.
  - `staff.details_updated` `{ changed }` (field names only).
- Session reads on the profile go through `calendar.viewed`, which records `staffId`, because client names are PHI.
- Availability and time off are workforce data, not PHI.
- The staff id in the URL is not PHI. Client ids are never put in URLs.
- Tests: `apps/api/test/staff-profile.test.ts`, `apps/api/test/hours-coverage.test.ts` (which schedule applies, the badge logic), `apps/api/test/hours-outside.test.ts` (sessions outside new hours, in the preview and both warnings lists; preferred location).

## Notes
- Availability locations are the free-text values of Clockify's location field.
- Availability and time off show on the calendars, and the session form warns about them: see [time-off](../time-off/README.md).
