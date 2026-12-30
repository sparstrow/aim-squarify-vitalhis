# Time off requests and availability on the calendars

## Overview
- **Two tabs on the Time off page (`/time-off`, `?tab=team|mine`):**
  - **Team requests** (`?tab=team`, needs `time_off.approve`): the **Requests** card (time off) and **New hours** card (weekly hours). When items are waiting, the tab shows an amber waiting count (time off + new hours waiting combined, shared with the menu badge); hidden when 0.
  - **My time off** (`?tab=mine`, needs `time_off.request`): the **My time off** card and **My hours** card.
  - **Who sees which:** people with both permissions (Owner, Admin, Admin (no billing) by default) see both tabs with **Team requests** open by default; only the open tab is mounted so the other tab's queries don't run until opened. People with only one permission (Scheduler: `time_off.approve` only; Therapist: `time_off.request` only) see no tab bar—just that tab's cards. People with neither see the no-access state. Invalid or not-allowed `?tab` values fall back to the user's default tab.
- **Therapists ask for their own time off** on the **Time off** page (`/time-off`, **My time off** tab when both tabs are shown), for the staff member their account is linked to. A request starts **Waiting for approval**. They can withdraw it until it's decided.
- **The scheduling team approves or declines** it, on the same page under **Team requests → Requests** (or in place on the staff profile's Time off tab). **Team** in the menu, and Time off in its list, show how many are waiting. Decided requests stay listed for 60 days with who decided.
- **The scheduling team enters requests on the profile** (Time off tab → **Add time off**; owners, admins and the Scheduler role: `staff.edit` or `time_off.approve`). Therapists often ask by email, so the form has:
  - **Asked on**: the day they asked (defaults to today, can't be after today). The notice is counted from it.
  - **Owner's approval** (when adding): **Waiting for approval** (the default) while the scheduler checks with the owner, or **Already approved**. A waiting entry is listed under *Waiting for approval* on the profile and on the Time off page with the therapists' own requests, counts in the menu, and shows on the calendars as requested. When the owner says yes, click **Approve**; when they say no, **Decline** (it moves to *Past and declined* and leaves the calendars).
  - **Approved on (optional)**: for approved entries (when adding as *Already approved*, or editing an approved one), the day the owner said yes, e.g. the date of their email. Not after today, not before *Asked on*. Left empty, it's the day it was approved in the app. Approved rows read "Asked Mon, Nov 30, 2026 · Approved Thu, Dec 3, 2026".
- **Back to waiting (undo a decision):** approved or declined something by mistake? On the profile, the row's **⋯** menu has **Move back to waiting**; on the Time off page (**Team requests** tab), each row under *Decided in the last 60 days* has **Back to waiting**. The entry waits for approval again (listed with the requests, counted in the menu, amber on the calendars), and its decision and approval date are cleared. Then approve or decline it again. Needs `time_off.approve`.
- **Short notice:** a red **"Short notice (5 days)"** badge when the first day is fewer days after **Asked on** than the clinic's notice days (Settings, default 14): on the profile's waiting and upcoming rows, and on requests on the Time off page. The add/edit form warns as you pick the dates ("Short notice: asked 5 days before the first day. The clinic asks for 14 days."). E.g. a vacation entered today that was asked for weeks ago shows no warning once the real Asked on date is entered. Each profile row reads "Asked Mon, Nov 30, 2026".
- Therapists' own requests are asked on the day they send them.
- **Part of a day:** when the first and last day are the same, **Part of the day** offers one or more time blocks (typed From / To on 15-minute steps, or **Until end of day** for the last To), up to 8. **Add another time** adds a block at the first free hour from 9 AM; blocks can't overlap. E.g. "off 9–10 AM and after 2 PM" is one entry with two blocks. Lists read "Wed, Dec 9, 2026 · 9:00 AM – 10:00 AM, 2:00 PM – end of day" instead of "1 day".
- **Sessions booked then:** an amber **"3 sessions booked then"** badge on a request (Requests list, the therapist's own list) and on the profile's Time off row counts the staff member's sessions during it — inside its time blocks for part of a day — so they can be moved before it's approved. A count only, no session details; none on declined entries, and 0 once the time off is over.
- **Covered:** when somebody else already has some of those sessions ([coverage](../session-type/README.md)), or that was decided for some of them ([sessions during time off](../therapist-time-off/README.md)), the badge reads **"2 sessions to decide, 3 covered, 1 not covered"**, and turns green once none are left to decide. Cancelled sessions don't count. **Find cover** (Plan schedules) opens [Sick-day cover](../sick-day-cover/README.md) for that person on the next day they still have a session.
- **Approving asks about the sessions booked then:** for people who can edit sessions, approving (or adding approved time off, or changing its dates) lists them and marks the ticked ones "Therapist time off"; removing it or moving it back to waiting offers to put them back. See [sessions during time off](../therapist-time-off/README.md).
- **Away now** shows on approved time off covering today, and for part of a day only while the current time is inside one of its blocks.
- **Calendars show when someone can't work**, from their weekly hours (Availability tab: the schedule whose dates cover that day) and time off:
  - Hours outside their weekly hours: red diagonal hatching. A day with no hours: hatched and labelled **Not working**.
  - Approved time off: a red band labelled **Time off**. A request still waiting: an amber dashed outline, **Time off requested**, without the red hatching, so the scheduler sees it while booking and checks with the team first. Declined requests don't show. The key lists both.
  - Part-day time off covers only its blocks, each labelled like **Off 2:00 PM – end of day** (**Off requested …** while waiting). In Week cells and Month it's a small red label; the rest of the day stays as usual. Whole-day time off wins over part-day.
  - A session booked while they're away, outside their hours, or at a location their hours aren't at then (when the session has a location and the hours name one) gets a **red outline**, and its tooltip and screen-reader label say why ("Works at Brampton then").
  - Where: Staff view (Week cells and Day columns), Schedule Day view (one column per person), and the Schedule tab of a staff profile (Day, Week, Month). The Schedule Week view mixes everyone, so it only outlines sessions.
  - Someone with **no hours set** is never hatched; only their time off shows. The same goes for a day no schedule covers.
  - A key next to the discipline colours explains the marks when any are on screen.
- **Session form:** editing a session whose therapist is on time off, at a time outside their hours, or at a location their hours aren't at then shows a red warning; another of their sessions at that time shows an amber **Already has a session then**. Either way the button reads **Save anyway**. For part-day time off it names the hours ("On time off 2:00 PM – end of day"), and only sessions that overlap those hours are flagged. It doesn't block saving: sessions come from Clockify and record what happened.

States: loading skeletons, an "All caught up" empty state, "No time off yet", "Your account isn't linked to Clockify yet" (with what to do), error with retry, and no-access.

## Data model (`apps/api/migrations/0018_staff_details_time_off_requests.sql`)
- `staff_time_off.status`: `pending`, `approved` or `declined`. Existing rows and profile entries are `approved`.
- `staff_time_off.decided_by`, `decided_at`: who approved or declined it, and when. Profile entries are decided by whoever entered them, at the same moment.
- Withdrawing a request soft-deletes it (`deleted_at`).
- Migration 0036 adds `staff_time_off.requested_on` (date, nullable): the day it was asked for. NULL = the day the row was entered (`created_at` in clinic time), which covers every existing row and therapists' own requests. Existing rows keep their status (approved, unless a therapist's request is still waiting). `noticeDays` = `starts_on − coalesce(requested_on, created_at date)`.
- Migration 0020 added `staff_time_off.start_time` / `end_time`; migration 0021 moves them to `staff_time_off_hours` (`time_off_id`, `start_time`, `end_time`, `24:00` allowed as the end, start before end) so a day can have several blocks. No rows = the whole day(s). Blocks only go with a single-day entry and can't overlap (checked by the schemas; written in the same transaction as the entry).
- Migration 0042 adds `staff_time_off.approved_on` (date, nullable): the approval day entered by the team. `approvedOn` in the API = `approved_on`, else `decided_at` in clinic time, for approved entries only (null otherwise); `approvedOnEntered` says which. Cleared when an entry goes back to waiting.
- Grants `time_off.request` to Therapist and `time_off.approve` to Scheduler (Owner and Admin get both).

Shared: `packages/shared/src/staff-profile.ts` (schemas, `availabilityConflict`, `dayIntervals`, `timeOffOn`). Calendar marks: `apps/web/src/components/calendar/availability.tsx`.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/time-off/mine` | `time_off.request` | `{ staff, timeOff }`: the linked staff and their entries, newest start first. Every time-off entry returned anywhere carries `bookedSessions` (nothing decided yet), `coveredSessions` (covered or moved) and `declinedSessions` (counts) and `nextBookedOn`. |
| POST | `/api/time-off/mine` | `time_off.request` | Body `{ staffId?, kind, startsOn, endsOn, hours?: [{ start, end }], note? }` (times `HH:MM`, single day only, no overlaps; 400 otherwise). 201, status `pending`. 409 `not_linked` without a linked staff member; 400 `staff_required` when linked to several and none is chosen. |
| DELETE | `/api/time-off/mine/:id` | `time_off.request` | Withdraw. 204. 409 `already_decided` once decided. 404 for someone else's. |
| GET | `/api/time-off/requests/summary` | `time_off.approve` | `{ pending }`, for the nav badge. |
| GET | `/api/time-off/requests` | `time_off.approve` | `{ pending, decided }` with the staff member's name. `decided` covers 60 days and only requests (not profile entries). |
| POST | `/api/time-off/:id/decision` | `time_off.approve` | Body `{ decision: 'approved' \| 'declined' \| 'pending' }`. Approve or decline a waiting entry (409 `already_decided` otherwise), or `pending`: put an approved or declined entry back to waiting, clearing its decision and approval date (409 `already_pending`). Also decides entries the team added as waiting. |
| GET | `/api/staff/:id/time-off` | `staff.read` | The profile's entries, each with `requestedOn` and `noticeDays`. |
| POST | `/api/staff/:id/time-off` | `staff.edit` or `time_off.approve`, or `time_off.edit` (the assistant: entries wait for approval, and changing an approved one puts it back to waiting; 403 `needs_approval` if it says approved) | Body `{ kind, startsOn, endsOn, hours?, note?, requestedOn?, status?: 'pending' \| 'approved' }`. `requestedOn` left out = today; after today → 400 `requested_in_future`. `status` left out = `approved` (decided by whoever added it); `pending` waits for a decision. `approvedOn?` (approved only, else 400 `not_approved`): not after today (400 `approved_in_future`), not before `requestedOn` (400 `approved_before_asked`). |
| PUT | `/api/staff/:id/time-off/:timeOffId` | `staff.edit` or `time_off.approve`, or `time_off.edit` (the assistant: entries wait for approval, and changing an approved one puts it back to waiting; 403 `needs_approval` if it says approved) | Same body; `requestedOn` and `approvedOn` left out = unchanged, `approvedOn: null` clears it; `status` is ignored (use the decision route). |
| DELETE | `/api/staff/:id/time-off/:timeOffId` | `staff.edit` or `time_off.approve` | Soft delete. |
| POST | `/api/staff-availability/check` | `appointments.edit` | Body `{ appointmentId, start, end, location? }`. `{ staffId, hoursSet, conflict, booked }` (a time-off conflict carries its `hours`; `wrong_location` with the hours' `locations` when `location` is given and their hours then are elsewhere; `booked` = their other sessions overlapping the new time, a count), worked out in the clinic's time zone (`CLINIC_TIME_ZONE`). Returns no names or notes. |
| POST | `/api/calendar/query` | as before | Now also returns `availability` (one entry per dated schedule: `{ staffId, startsOn, endsOn, blocks: [{ weekday, start, end, location }] }`) and `timeOff` (`{ staffId, startsOn, endsOn, hours, status }`, pending or approved) for the staff in the response. No kind or note. Also `employment` (`{ staffId, startsOn, lastDay }` for those with either set): days before the first day are hatched **Not started**, after the last day **Left**. |

## Access & audit
- Audited, with ids and counts only:
  - `staff.time_off_requested` `{ timeOffId, kind, days, timeBlocks }`.
  - `staff.time_off_withdrawn` `{ timeOffId }`.
  - `staff.time_off_approved` and `staff.time_off_declined` `{ timeOffId, days }`.
  - `staff.time_off_reopened` `{ timeOffId, days, from }` (back to waiting; `from` is `approved` or `declined`).
  - `staff.time_off_created` `{ timeOffId, kind, days, timeBlocks, status, noticeDays, approvedOnEntered }`, `staff.time_off_updated` `{ timeOffId, changed }` (field names, `requestedOn` and `approvedOn` among them), `staff.time_off_deleted` `{ timeOffId }`.
- The note is never audited. The calendar gets only that someone is away, not the kind (e.g. sick leave) or the note.
- A therapist's own calendar only ever has their own hours and time off (same scoping as their sessions).
- The availability check and the request lists aren't audited: they return workforce data only, no PHI.
- Tests: `apps/api/test/time-off.test.ts`.

## Notes
- Approvers aren't emailed; the menu count is the signal. The owner's OK is asked offline; the app records the scheduler's Approve or Decline.
- Guide: Knowledge center → *Enter a time-off request for the owner's OK*.
- A session spanning midnight is checked against its first day.
- Hours are checked regardless of location (someone with hours only at Brampton is "available" for a session at Vaughan in those hours).
