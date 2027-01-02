# Calendar

## Overview
Three screens of sessions from Clockify, under **Calendar** in the menu. Links at the top switch between them. Clicking a session opens the same details pane as on Appointments. From there, **Edit** puts the appointment edit form in the pane, and saving refreshes the calendar. Sessions can also be [dragged, duplicated and right-clicked](#moving-and-duplicating-sessions).

Accounts that see only their own sessions (`appointments.read_own`) get one screen instead: [My calendar](#my-calendar).

**Session cards** (every calendar, and the recurring-sessions calendars) show the start and end time and how long the session lasts; Agenda rows show both too. A running timer has no end, so it shows its start only. On a narrow card the length drops under the times; on a narrow card placed by time it goes to the bottom, so a short block keeps the client's name. One-line cards (Month, very short blocks) show the start only when narrow, with the length last, so it is the first thing cut off.

- **Schedule** (`/calendar`): Day / Week / Month / Agenda. The chosen view is kept in the browser (`localStorage`, the view name only).
  - **Week:** one column per day, with sessions placed by time. If a day needs more than 3 side-by-side lanes, it shows hourly blocks instead ("14 sessions", with a bar coloured by discipline). Clicking a block opens that day, scrolled to that hour. At this clinic's volume (about 80 sessions a day), side-by-side cards would be too thin to read.
  - **Day:** one column per staff member who has sessions that day, sorted by name, with "Unknown staff" last. A day with no sessions shows a single empty column.
  - **Month:** a grid of the weeks. Each day shows its first few sessions and "+N more", which opens the day.
  - **Agenda:** a list grouped by day.
  - **Search box:** client, staff, service, location or room.
- **Staff view** (`/calendar/staff`): Week or Day, kept in the browser.
  - **Week:** a matrix with one row per staff member and one column per day. Each row shows the session count and hours, plus an "Inactive" badge where it applies.
  - **Weekly hours goal** (scheduling assistant step 4): when the staff member has a min/max hours a week set (Weekly hours goal on their profile Overview), the row adds "Goal 20–30 h" with a tick when the week's hours are inside the range, grey "under" below it and amber "over" above it. Hours are their finished sessions that week, every service included; running timers add nothing. The calendar response carries `minWeekHours` / `maxWeekHours` on each staff row. Day mode doesn't show it.
  - **Day:** one time column per staff member.
  - **Only staff with sessions** (off by default) hides people with nothing in the range. The last choice is kept in the browser (`localStorage`, a display preference only) and comes back next time.
  - The search box searches staff names.
  - With `staff.read`: an open-in-new-tab icon beside each name (Week and Day) opens the staff profile in a new tab.
- **Client view** (`/calendar/clients`): a week matrix with one row per client in care.
  - Each row shows the session count, the hours, and an "On hold" / "Stopped service" badge where it applies.
  - A **No client** row collects sessions whose Clockify project isn't a known client.
  - **Only clients with sessions** is off by default; turn it on to shorten the list (there are about 300 clients in care). The last choice is kept in the browser and comes back next time.
  - With `clients.read`: an open-in-new-tab icon beside each name opens the client profile in a new tab, without the client in the URL (see [clients](../clients/README.md#client-profile-clientsprofile)).
  - With `schedule.plan`: each client's weekly goals with a tick or "4 of 6 h" under the name, **+ Add goal** for clients without one, and **Weekly goal** in the Filter (Goal met / Goal not met / No goal). Clients with a goal stay listed even with no sessions. See [scheduling-assistant](../scheduling-assistant/README.md).
  - The search box searches client names.
- **A client's days** (Client view, and the client profile's Schedule tab): days after their **last day** are hatched and marked **Left**, and their time off is marked **Away** (see [client-time-off](../client-time-off/README.md)). A client whose last day falls in the range stays listed. `POST /api/calendar/query` returns each client's `lastDay`.
- **Clinic holidays** (from [holidays](../holidays/README.md)): closed days or part-day closures for the whole clinic or a location are shown on the calendar.
- **Draft mode** (Staff and Client week views, `schedule.plan` only): a **Draft** switch shows the week's draft sessions (dashed blue outline) with the Clockify ones, a Draft week bar to start, add to or discard the draft, and counts (goals, hours, summary) that include drafts. Clicking a draft opens its form beside the calendar, not the session details, and it can be [dragged and duplicated](#moving-and-duplicating-sessions) like a booked one. Draft sessions with warnings (step 6) get the same red outline as booked sessions that clash, with the reasons in the tooltip, and the summary adds "· N to check". See [scheduling-assistant](../scheduling-assistant/README.md).
- **New session from an empty cell** (Staff and Client week views): clicking the empty space in a cell (or its **+**, shown on hover and keyboard focus) opens **New session** with that day, 9:00 AM, and the row's therapist (Staff view) or client (Client view) filled in. In draft mode, when the week has a draft, it opens **Add a draft session** instead. Staff Day view's empty time slots do the same, at the clicked time. Needs `appointments.create` (or `schedule.plan` for drafts).

### Toolbar
Every calendar has the same toolbar (`CalendarToolbar`, `components/calendar/calendar-chrome.tsx`): the three screens, My calendar, the profiles' Schedule tabs and the clinic's usual week (**Recurring sessions**, without the dates). Always in this order:
1. The dates: Today, back, forward, and the range, which opens a date picker.
2. What narrows them: the search box, **Filter**, **Advanced**, **Views**, then that screen's own switch (Only staff with sessions).
3. How it is shown: Day / Week / …, and New session.

It goes by its own width, not the window's (a container query), so a profile counts: one row where it all fits (the search box gives way first), else two. On a phone it is three rows (dates; search, Filter and **Options**, which folds the rest; the view and New session), and the year is left out of the dates when it is this year.

**The grid gets the height.** On the three screens and My calendar there is one line above the toolbar (`CalendarHeader`): the links, Booked or Recurring sessions, **Draft** (Staff and Client view), the totals and the Key. There is no page heading: the top bar names the page. On a profile and on a phone, Booked or Recurring sessions and Draft are in the toolbar, and a profile has the totals under it.

Only the grid and the pane beside it scroll, never the whole page, down to a window about 450px high (`CalendarPage`, and `page` on `CalendarWithPane`). Whatever scrolls inside a side pane must be `relative`: the hidden field of a dropdown is positioned absolutely, and would else hang out of the pane and give the page a scroll bar.

The totals (`CalendarStatus`) say how many cancelled sessions are on screen (they leave them out), with the discipline colours beside them where there is room. **Key** explains the outlines, symbols and shading; the colours are in there too. The usual week has only the colours.

### Hours shown
Every calendar with hours down the side (`TimeColumns`: Schedule Day and Week, Staff view Day, My calendar, the profiles' Schedule tabs and one person's usual week) opens on the hours that have sessions, so none is below the screen while empty hours fill the top.
- **Which hours:** the first to the last session shown, with a free hour on both sides where there is room, and at least 8 hours (`fittedHours`, `packages/shared/src/calendar-hours.ts`). With nothing booked, the full day.
- **How tall:** the hours share the height there is, 40 to 80 pixels each. My calendar needs at least 48, and more where sessions are listed under each other. Below that the calendar scrolls.
- **Full day** (`FullDayButton`, beside the Key, or beside the colours of a usual week) shows 7 AM to 8 PM, wider for a session outside it, at a fixed height. One choice for every calendar, kept in the browser.
- **Out of sight:** "1 more below, 3 PM" or "6 more above, up to 10 AM" counts the sessions that can't be seen, whether the calendar or the page around it has to scroll. A click goes to the nearest.
- The hours stay put during a drag, and are fitted again after the drop.

### Filter
One **Filter** menu on every calendar (`components/calendar/calendar-filter.tsx`), the same one the tables use (`FilterMenu`), with a chip for each filter that is on:
- **Fields:** Location, Session type (Recurring, One-time), Status (Draft included), Setting, Discipline, Service, Staff, Client and Room, plus Weekly goal in Client view (`schedule.plan`). A session with nothing in a field is under **Not set**.
- Values ticked in one field match any of them; fields add up.
- Every field lists every value there is, with 0 for one no session in the dates has, so a filter can be set first and the dates moved after. Locations, rooms, services and statuses come from `GET /api/calendar/filter-values` (sessions on any date, plus our own lists; own sessions only for `appointments.read_own`; no names of people, so not audited). Staff and clients are the ones the calendar itself lists, so an account with only its own sessions sees the clients of the dates shown. A field with a single choice is left out.
- The number beside a value is how many sessions have it. The usual week (Recurring sessions) works the same, without session type, status and setting.
- **Staff and Client view:** a filter leaves only the rows with a matching session. A person ticked by name stays listed with none.
- Totals follow the filter and say "(filtered)". Weekly goals and hours goals always count every session.
- Filtering works in the browser on the sessions already loaded (`packages/shared/src/calendar-filter.ts`), so no extra audit event.
- It is kept in memory only, never in the URL or the browser's storage, because it can name a client. Leaving the page clears it, unless it is saved as a view.

**Advanced** (Shift+F) is the tables' own sheet (`AdvancedFilterSheet`) on the same fields: match All or Any, one level of groups, and is / is not / contains / does not contain / is empty / is not empty. Fields whose value is an id or a code (staff, client, discipline, session type, setting, weekly goal) have no "contains". It is on every calendar, profiles and the usual week too.
- In Staff and Client view a rule about the person (or the weekly goal) is judged on the row, so "Staff is not X" keeps the others with an empty week; a rule about sessions, "is not" included, needs a session that matches (`calendarRowMatches`).
- An advanced filter shows as one chip that opens the sheet again.

**Views** (V) saves the filter, the mode (Day / Week / Month / Agenda) and the Only with sessions switch under a name; never the dates, the search or Draft.
- The tables' saved views ([table-toolkit](../table-toolkit/README.md)): `/api/table-views`, per person, on the server only, soft-deleted, audited without names or values. Table keys `calendar_schedule` (My calendar too), `calendar_staff` and `calendar_clients`; reading and saving them needs `appointments.read` or `appointments.read_own`, like the calendar itself.
- The starred view is applied once when the page opens, except when it was opened on one session's day (a notification), so nothing hides that session. D / W / M / A from another calendar keeps the mode asked for and takes only the filter.
- Not on profiles or the usual week.
- On a phone it opens as a sheet from the bottom, with **Clear all** and a **Show N** button.

### Moving and duplicating sessions
On every calendar of booked sessions, the client and staff profiles' Schedule tabs included:
- **Drag** a session to another time or day (`appointments.edit`), or its top or bottom edge to change how long it is. It lands on quarter hours (`dragTimes`, `packages/shared/src/session-drag.ts`). In Staff view and the Schedule's Day view, dropping it on another therapist gives it to them; that also needs `appointments.create` and `appointments.delete`, as in the form.
- **Nothing is saved by the calendar.** The unsaved change is drawn where it would go and the original is faded; the form opens beside the calendar and only its **Save changes** writes it, through the same `PATCH /api/appointments/:id` with the same warnings and the same question for a recurring session. **Cancel** puts it back. Typing in the form moves the card, and dragging again fills in the form. Esc cancels a drag.
- **Duplicate** (`appointments.create`; right-click menu or the details pane) opens New session with a copy: client, therapist, service, location, room and length. The copy is a one-off (no status, series or cover) and can't be booked while it's still on top of its original. Booking uses `POST /api/appointments`.
- **Draft sessions** (`schedule.plan`, the draft on screen passed to `useSessionEdit`) drag, stretch and duplicate the same way. Their form is `DraftSessionForm`, saved with the draft week's own routes; they stay in their week, and can't be moved once it's marked ready. While one is dragged the calendar's own checks outline it (hours, time off, setting; not in Client view, which doesn't load them); the server's checks run when it's saved, and the message names what to check. Publishing or removing the draft from the bar while its form is open closes the form and says so.
- **Can't be dragged:** drafts in a week marked ready, running timers, sessions locked in Clockify, the usual week, and anything by touch (the page scrolls instead).
- **Right-click menu** (`components/app-context-menu.tsx`, for the whole app): a session has Open details, Edit, Duplicate, the two profiles and Delete, each only for those who may; a draft session has Open details, Duplicate, the profiles and Remove (from this week only); an empty time has New session (or Add a draft session) there; everywhere else Back, Forward, Reload, Search and Keyboard shortcuts. The browser's own menu stays on text boxes, links, pictures, selected text and pop-ups, and with Shift held.

All of it lives in `components/calendar/session-edit.tsx` (`useSessionEdit`), one per calendar page.

### My calendar
What a therapist's account (`appointments.read_own` without `appointments.read`) sees at `/calendar`. It is the Schedule laid out for one person (`own` on `ScheduleCalendar`):
- No Schedule / Staff view / Client view links, since those compare people. `/calendar/staff` and `/calendar/clients` redirect to `/calendar`, and the command palette leaves them out.
- **Week and Day** always show the sessions themselves, never hourly counts. Cards say the start and end, client, service, and location and room. Sessions at the same time are listed under each other when side by side would cut the names short (`stackLanes` on `TimeColumns`).
- Each day's header has its session count and hours. The **weekly hours goal** (Week view) is beside the week's totals.
- **Now and next**: the session under way and the next one (`NextUp`), worked out from the dates already loaded, so there is no extra read. Shown only when those dates include today. Cancelled sessions and ones marked as time off are left out.
- Their own hours and time off are marked, with "Not working" in grey instead of red. An account linked to more than one Clockify user has no hours marked and no goal.
- The key lists only what is on screen. **Filter** has no Staff list, and offers only what their own sessions have.

**Layout.** Each screen fills the window and only its grid or list scrolls (the header and toolbar stay put).

**Colours.** Session chips are coloured by the discipline of their service (see [disciplines](../disciplines/README.md)). Services with no discipline are grey. A running timer (no end yet) has a dashed border. A session that is part of a recurring session (or an older booked series) has the **repeat symbol** in its top right corner, on every screen and on the Schedule tabs of the client and staff profiles (left out of cards too narrow for it, where the hover text says it; phones' month view shows dots only); in the Agenda it follows the client's name (see [recurring-appointments](../recurring-appointments/README.md)). The colours are on the line above each calendar, and **Key** explains the rest.

**Keyboard.** These work on all three screens:
- **T** jumps to today.
- **← / →** step back or forward.
- **/** focuses the search box.
- **F** opens the Filter menu.
- **D / W / M / A** switch to the Day, Week, Month or Agenda view (lower-case; Shift+D is the theme toggle). On Staff view D / W switch its own mode; a view the page doesn't have (M / A there, D / M / A on Client view) opens the Schedule in that view.
- **Esc** closes the details pane.

All of them appear under "Calendar" in the shortcuts sheet (`?`).

**States.** Every screen has these:
- A skeleton on first load. The view dims while the next range loads.
- An error state with **Retry**.
- **No access** without an appointments-read permission.
- "Your account isn't linked to Clockify yet" for a Staff-role account with no linked staff.
- An empty range, or "No … match" with **Clear search and filters**.
- A notice when the range has more than 5,000 sessions and some were left out.

## Data model
No new tables. The screens read `clockify_time_entries` (synced from Clockify), joined to:
- `clients`, by Clockify project.
- `staff`, by Clockify user.
- `services`, by task name, which gives `discipline_id`.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/api/calendar/query` | `appointments.read` or `appointments.read_own` | See the body and response below. |

- **Body:** `{ from, to, view }`.
  - `from` and `to` are ISO times, and `from` must be before `to`. The range is at most 43 days (a month grid).
  - `view` is `schedule`, `staff` or `clients`. It is recorded in the audit event only.
  - It's a POST, so the dates stay out of URLs and logs.
- **Response:** `{ sessions, staff, clients, disciplines, closed, truncated, own? }`.
  - `sessions`: `{ id, startAt, endAt, clientId, clientName, serviceName, disciplineId, staffId, staffName, location, room, locked? }` (`locked` only when Clockify has it locked, so it isn't draggable). They are sorted by start time and capped at 5,000; `truncated` is true when there were more.
  - `closed`: closed days (`closedDaySchema`) in the range for the whole clinic or a location.
  - `staff`: active staff (if the account has `staff.read`), plus anyone with a session in the range.
  - `clients` (`{ id, name, careStatus, projectId }`, `projectId` being the Clockify project id the booking form uses): clients in care, meaning active or on hold and not archived (if the account has `clients.read`), plus anyone with a session in the range.
  - `own: { linkedStaff }`: only present for a Staff-role account.

## Access & audit
- **Owner and admin** see every session.
- **Staff-role accounts** (`appointments.read_own`) get only their linked staff's sessions. The staff list is only themselves, and the clients list is only clients from those sessions. These limits are applied on the server; [My calendar](#my-calendar) is only how it looks.
- **Audit:** every query writes `calendar.viewed` on `clockify_time_entries` with `{ view, from, to, sessions, clients, staff, truncated, scope: 'all' | 'own' }`. It holds counts and dates only, never names.
- Nothing about clients is stored in the browser. Only the chosen view name (`vitalhis.calendar.view`, `vitalhis.calendar.staffMode`) and Full day (`vitalhis.calendar.fullDay`) are kept in `localStorage`.

## Notes
- Times are shown in the browser's time zone, and weeks start on Monday.
- Tests: `apps/api/test/calendar.test.ts`, `apps/api/test/calendar-hours.test.ts`, `apps/api/test/calendar-filter.test.ts`, `apps/api/test/session-drag.test.ts`.
