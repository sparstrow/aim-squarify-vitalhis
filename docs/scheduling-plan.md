# Scheduling plan: what each therapist can do, and when

## Context
The scheduling team currently keeps each therapist's limits in their heads and in email threads. The export of 43 therapist profiles (`Active_Therapists_Scheduling_Profile_2026-12-06.csv`) shows the same kinds of rules over and over:
- Hours that change by semester.
- Blocks of part of a day.
- People who are leaving or on leave.
- In-home vs. clinic only, and which locations.
- Hour caps and minimums, and who has no car.
- Clients a therapist can't work with.
- A two-week notice rule.

Already built (revised Dec 10, 2026, after the scheduling assistant):
- **Steps 1–3 of this plan:** dated availability schedules, part-day time off, and start date / last day / booking status. See [staff-profile](staff-profile/README.md) and [time-off](time-off/README.md).
- **Booking from the app** (one session or a weekly series, saved to Clockify) with per-session checks: time off, outside hours, hours at another location, already booked, last day, booking status, *No new clients* for a new client, and room space. See [appointments](appointments/README.md#booking-new-sessions).
- **Locations** with rooms and capacity, and a location and room on each session. See [locations](locations/README.md).
- **The scheduling assistant (v1)**, see [scheduling-assistant](scheduling-assistant/README.md):
  - clients' agreed schedules (weekly goals per service, with ticks in the Client view);
  - standing weekly sessions per client;
  - each therapist's **weekly hours goal** (min–max), the hours half of step 6 below;
  - weekly drafts in the Staff and Client week views, checked like bookings, then marked ready and published to Clockify.
- **Client profile page** (Overview, Schedule, Agreed schedule, Services, Billing), click-to-book on empty week-view cells, a discipline filter on the Staff view, and ⓘ help across the app.

**Where every new rule is checked.** Each rule from here on is checked in all of these, sharing one rule function so they never disagree:
1. the booking list and the edit form (`POST /api/staff-availability/check-many` and `/check`);
2. the red outline on the calendars;
3. **standing sessions**, against the next date they fall on (`apps/api/src/lib/agreed-schedule.ts`);
4. **draft sessions**, every time a draft week is read (`apps/api/src/lib/draft-checks.ts`), so the to-check count and cover notes pick it up.

A rule the server must refuse (not just warn) is refused in booking, standing sessions, drafts and publishing.

**Order from here:**
1. **Client time off** (below): built.
2. Step 4: load the email file (round 1). Review file written; on hold until it's reviewed.
3. Step 5: where they work. Built.
4. Step 6: caseload (the hours half is built). Next.
5. Step 8: clients to avoid, merged with the client preference "never with this therapist". Built.
6. Step 7: getting around.
7. Step 4b: load the email file (round 2).
8. Step 9: notice rules and availability change requests. Built.
9. Step 10: "Who can take this slot?", opened from the draft week.
10. The rest of the client preferences (see the end).

Each step ships on its own, gets tried in the browser, and is committed before the next one starts. "Who can take this slot?" uses everything before it.

Rules for every step (CLAUDE.md):
- Zod-validated route, permission check, and audit event (ids and counts only).
- Integration tests.
- Loading, empty, error and no-access states.
- ⓘ help on the new titles, fields, filters and badges.
- A docs entry.
- Health reasons, pay rates, phone numbers and warnings from the emails never go into the app.

---

## Next: Client time off — built
See [client-time-off](client-time-off/README.md). Built as planned; time off is entered in the client's Agreed schedule (profile tab or side sheet), and new drafts from any source (not only standing sessions) leave away sessions out.

**Purpose:** when a family says "we're away the week of Mar 15" or "no session Tuesday after 3", the team records it once. The draft leaves those sessions out, the goal shows **Away** instead of **short**, and booking warns.

**Fields** (like therapists' time off, but entered by the scheduling team; families don't log in):
- **First and last day**, or one day with **from / to times** (part of a day).
- **Reason category:** *Vacation* · *Sick* · *School / activity* · *Other*. No free text beyond a short note for the team; never clinical details.
- **Note** (optional, short).

**Where it shows:**
- **Client profile:** a **Time off** section (list, add, edit, remove), upcoming first.
- **Client week view:** the away days are hatched on that client's row, with "Away" in the cell.
- **Goals:** a week with client time off shows the goal as **Away** (grey) when the booked time is short because of it, not "4 of 6 h".
- **New drafts:** a standing session that falls in client time off isn't drafted; the new-draft result says how many were left out.
- **Checks:** a draft session, a standing session (next date) or a booking that falls in client time off gets a warning: "Client away (Vacation)". Warnings, not refusals: a make-up can still be booked.

**Done when:** with the Test Client away Wed Jan 13, a new draft from standing sessions leaves out that day's session, the Client view shows Wednesday hatched "Away", the goal reads "Away", and adding a session that day warns.

**Technical notes:**
- New `client_time_off` table (`client_id`, `starts_on`, `ends_on`, `start_time`, `end_time`, `reason`, `note`, created/updated by, timestamps, soft delete). PHI: every read and change audited (ids and counts only, never the note).
- Permission: `schedule.plan` to see and change it; sessions readers see only "Away" on the calendar.
- Reuses the part-day rules of staff time off (both times or neither, one day only).
- The check is a new `client_away` warning kind in `draftWarningSchema` and the booking checks.

## Step 1: Availability with dates (term schedules) — built
**Purpose:** a therapist can have a schedule for this term and a different one for the next. The calendars and warnings use the schedule in effect on each day, and the Staff page warns when someone's schedule is about to run out.

**Fields:** availability is grouped into **schedules**. Each schedule has:
- **Starts on** (or "now").
- **Ends on** (or "ongoing").
- An optional **label**, e.g. "Fall 2026".
- The same weekly hours per location as today.

**Real examples from the file:**
- **Andy**: "Fall 2026" from Sep 9 to Dec 31, 2026: Mon all day, Tue 8:00–1:00, Fri all day. A winter schedule will follow.
- **Mona**: "Until Jan 2027": any day except Wed/Thu, afternoons and evenings. Then "Jan–Apr 2027": any day except Mon/Wed/Fri.
- **Sabrina (OT)**: now until Dec 31: hours to 7:00 PM. From Jan 1, 2027: 10:00 AM–6:00 PM.
- **Ishika**: her fall schedule ended Nov 30 and she has none for January. With dates in place, the Staff page would show **"No schedule after Nov 30"**.
- **Jasmine**: temporary hours until she finishes her MSc in Feb 2027 (Mon–Thu open, Fri off, Sat 9–12).

**Where it shows:**
- **Availability tab:** a schedule picker ("Fall 2026 · Sep 9 – Dec 31", "From Jan 1, 2027", **+ New schedule**, **Copy current**).
- **Calendars and session-form warning:** use the schedule for that date.
- **Staff page:** a badge, "Schedule ends in 12 days" or "No schedule after Nov 30".

**Done when:**
- Week of Dec 28 shows Sabrina's new 10–6 hours.
- Ishika shows the "no schedule" badge.
- Existing hours still work as an ongoing schedule.

**Technical notes:**
- Migration: new `staff_availability_schedules` table (`staff_id`, `starts_on`, `ends_on`, `label`). `staff_availability` gets `schedule_id`, and existing rows move into one ongoing schedule.
- Schedules for one person may not overlap in dates.
- The calendar response sends schedules with their date ranges.
- `dayStatus` / `availabilityConflict` (`packages/shared/src/staff-profile.ts`, `apps/web/src/components/calendar/availability.tsx`) pick the schedule by date.
- `/api/staff-availability/check` does the same.

## Step 2: Time off for part of a day — built
**Purpose:** block a few hours instead of a whole day.

**Fields:** optional **from / to time** on a time-off entry or request. It's only offered when the first and last day are the same date. Empty means the whole day.

**Real examples:**
- **Aashiqui**: Wed Dec 2, off after 2:00 PM. She sends "block off Wednesday after 2 PM" emails most weeks.
- **Alexa**: Dec 2 off after 4:00 PM.
- **Lara**: Oct 31, off 9:00–12:00.

**Where it shows:**
- The time-off form (profile and the therapist's own request).
- Calendars: only those hours turn red; the rest of the day stays normal.
- Session form warning: "On time off 2:00–7:00 PM".

**Done when:** Aashiqui's 11:00 session that Wednesday stays normal, and her 3:00 session shows red.

**Technical notes:**
- Migration: `staff_time_off.start_time` / `end_time`, both or neither, and only on a single day.
- `timeOffOn` / `availabilityConflict` compare the time range.
- The calendar response adds the two times.

## Step 3: Start date, last day, and booking status — built
**Purpose:**
- Know who is starting, leaving or shouldn't get new clients.
- Calendars show them as unavailable after their last day.

**Fields:**
- **Start date** (first day with clients).
- **Last day**.
- **Booking status**:
  - *Open*.
  - *No new clients*: keeps their current clients.
  - *Not bookable*: supervisors and managers who don't do sessions.
- A short **status note** for the team, e.g. "Resigned; finishing notes". Never health details.

**Real examples:**
- **Lauren (OTA/SBT)**: last day Thu Dec 17, 2026; *No new clients*. Note: "Leaving, hand over by Dec 17".
- **Alizeh**: resigned, last day Jul 5, 2026, with sessions logged until Oct 30. Set her last day to Oct 30 and make her inactive.
- **Sammy (Therapist Assistant)**: no sessions since Oct 10. Owner to confirm, then set a last day or *No new clients*.
- **Sara Tewari**, **Anojh (OT)**: *Not bookable* (supervisor / assessments only).
- **Manroop (OT)**: *No new clients* for in-person work, with a time-off entry for the leave period. Remote supervision continues.
- **Allaine (OTA)**: started Dec 1, 2026.

**Where it shows:**
- **Profile header:** "Last day Dec 17" in red, and a status badge.
- **Staff page:** filters for "Leaving soon" and "Not bookable".
- **Calendars:** days after the last day are hatched "Left".
- **Session form:** warns when the date is after the last day.

**Booking:**
- Sessions before the start date or after the last day are warned per session; a series running past Dec 17 shows its last sessions in red.
- *Not bookable* staff are left out of the therapist picker (shown under "Not bookable" only when searched by name).
- *No new clients* warns when booking a client they haven't had a session with.

**Done when:** Lauren's calendar is hatched from Dec 18, and Sara doesn't appear as bookable.

**Technical notes:**
- Migration 0023: `staff.last_day`, `staff.booking_status`, `staff.status_note` (≤ 200 characters). The start date is the existing `staff.clinic_start_on` ("Joined the clinic").
- Edited in the existing **Edit details** dialog (`apps/web/src/components/staff-profile/details.tsx`, `PUT /api/staff/:id/details`).

## Step 4: Load the email file (round 1)
**Purpose:** start with real data instead of typing in 43 profiles.

**How it works:**
1. I read the CSV and write a **review file**, one short section per therapist, with what I'd set:
   - Job title.
   - Dated schedules (step 1).
   - Upcoming time off, including part-day entries (step 2).
   - Start date, last day and booking status (step 3).
   - Weekly hours goal, min–max (built in the scheduling assistant).
2. Unclear cases are marked "check". For example, Jean Pierre said "no Saturdays" but works Saturdays 9–3.
3. You correct the review file.
4. A one-off import applies it. It is audited as an import and touches only those fields.

**Left out on purpose:** health reasons (surgery, injury, doctor visits), pay rates, phone numbers, attendance warnings, and client names or initials.

**Done when:** you've approved the review file, and the profiles and calendars match it.

## Step 5: Where they work (settings and locations) — built
See [where-they-work](where-they-work/README.md). Built with the revision below: settings are new; locations come from their hours; the preferred location is the existing primary location.

**Purpose:** the team stops offering in-home sessions to clinic-only therapists, and stops offering Brampton to Mississauga-only staff.

**Fields:**
- **Settings they work in**: Clinic · In-home · Online · Community · School.
- **Locations they'll work at**: from the Locations page.
- Optional **preferred location**.

**Real examples:**
- **Komal**, **Jesslyn**, **Lena**, **Aashiqui**, **Yuti D.**: Clinic only, Brampton.
- **Sabrina (OT)**: Clinic and In-home, Mississauga only.
- **Siya (OTA)**: Clinic, Mississauga only.
- **Swarupa (SLP)**: Clinic, Brampton only.
- **Ahmed (OTA/SBT)**: all settings; prefers Mississauga for clinic.
- **Alexa**: Clinic, In-home, School, Community.
- **Lauren**: no in-home ABA. Set as a booking note, since she leaves Dec 17.

**Where it shows:**
- A "Where they work" card on the Overview tab.
- Session form warning: "Komal doesn't do in-home sessions".
- Calendar: those sessions get the red outline.

**Revised:** availability hours are already set per location, and booking already warns "Works at Brampton then". So **Locations they'll work at** comes from their availability hours (no second list to keep in step); this step adds the **settings** and the **preferred location** only.

**Technical notes:**
- `staff.work_settings` (text[]) and `staff.preferred_location_id`.
- The session's setting comes from its service name (Clinic / In home / Online) and tags (Community).

**Booking:** warns when the service's setting (Clinic / In home / Online) or the location isn't one they work in; the therapist picker sorts people who fit to the top.

## Step 6: Workload (caseload; the hours half is built)
**Purpose:**
- See who has room, who is full, and who is under their minimum.
- Don't break contract caps.

**Built already:** **hours per week**, minimum and maximum, as the **Weekly hours goal** (scheduling assistant step 4), shown under each name in the Staff week view.

**Fields still to add:**
- **Max clients**.
- **Caseload**: *Wants more* · *About right* · *Full*.

**Real examples:**
- **Siya (OTA)**: max 6 clients, max 6 h/week. She was at the cap when YKm had to go to Allaine.
- **Yuti P.**: minimum 20 h/week, and at least 2 sessions a day.
- **Layan**, **Sheenu**, **Komal**: *Wants more*.
- **Lara**, **Swarupa**: *Full* (as of Dec 5).

**Where it shows:**
- Profile Overview: "This week 18.5 / 20–30 h · 5 of 6 clients".
- Staff page: columns and a filter ("Wants more", "Over max").
- Session form warning: "Siya is at 6 of 6 clients".

**Technical notes:**
- `staff.max_clients`, `caseload_status` (`min_week_hours` / `max_week_hours` exist).
- Booked hours and clients come from synced sessions per week.

**Booking:** shows "This week 18.5 / 20–30 h · 5 of 6 clients" for the therapist; a series that would go over the weekly maximum or the client cap is warned on the weeks that break it.

## Step 7: Getting around (travel)
**Purpose:**
- Avoid impossible back-to-back sessions.
- Respect people without a car.

**Fields:**
- **Transport**: Drives · Transit · Gets dropped off.
- **Minutes needed between in-home and clinic**.
- **Group my days** (prefers sessions on days they're already in).

**Real examples:**
- **Prabh**: drives, 35 min between in-home and clinic; avoid 8:15 AM long drives in winter. That last part is a note.
- **Anmol**: no car (gets dropped off); in-home only very close by.
- **Mona**: transit.
- **Layan**: drives; group her days. She'd rather add a client before a 4–6 PM Brampton shift than make a trip for one 2-hour block.

**Where it shows:**
- Calendar: a red outline when there's an in-home ↔ clinic change with less than their buffer between.
- Session form: "Only 10 min after an in-home session; Prabh needs 35".

**Technical notes:**
- `staff.transport`, `staff.travel_buffer_min`, `staff.batch_days`.
- The check uses each session's location and setting.

**Booking:** each session is checked against the therapist's sessions before and after it for the buffer ("Only 10 min after an in-home session; Prabh needs 35").

## Step 8: Clients to avoid (with "never with this therapist") — built
See [clients-to-avoid](clients-to-avoid/README.md). Built as below; therapists on the list are also greyed out in the standing and draft pickers.

This is also the client preference **never with this therapist** from the scheduling assistant plan: one list, edited from either the staff profile or the client profile.

**Purpose:** never book a therapist with a client they can't work with.

**Fields:** a list of clients, each with a short reason category (*Safety* · *Comfort* · *Family request* · *Other*). No free-text clinical details.

**Real examples:**
- **Komal**: one client (safety).
- **Nav**: one client (comfort).
- **Prabh**: asked to come off one client's team.

**Where it shows:**
- The staff profile, for people who can see clients (`clients.read`).
- Session form: a red warning.
- Calendar: a red outline.

**Technical notes:**
- New `staff_client_exclusions` table (staff, client, reason, created_by, soft delete).
- PHI (it links a client), so every read and change is audited.
- Client ids stay out of URLs.

**Booking:** booking a therapist with an excluded client is **refused by the server** (409 `client_excluded`), not just warned, in booking, standing sessions, draft sessions and publishing. The reason is never shown, only "Can't be booked with this client".

## Step 4b: Load the email file (round 2)
Same approach as step 4, for the fields from steps 5–8:
- Settings and locations.
- Hour limits and caps.
- Transport.
- Clients to avoid. These get a separate review, because they are PHI.

## Step 9: Notice rules and availability change requests — built
See [notice-and-new-hours](notice-and-new-hours/README.md). Built as below; "My hours" is a card on the Time off page (therapists have no profile page of their own), and requests reuse the time-off permissions (`time_off.request` / `time_off.approve`).

**Purpose:**
- Make the two-week rule visible.
- Let therapists send new hours the same way they request time off.

**Fields and behaviour:**
- A clinic setting: **notice days**, default 14.
- Time-off requests inside that window show "Short notice (5 days)" to the approver.
- Therapists can **submit a new schedule**: a dated schedule from step 1. It starts as *waiting*; the scheduling team approves it, and only then does it take effect.
- Optional **locked until** date on a schedule (the clinic's 6-month rule).

**Real examples:**
- **Jasmine**'s Oct 10 and Oct 17 requests were refused for short notice. They would show "Short notice" up front.
- **Anmol**'s Sep 9 update took effect from the week of Sep 28 (two weeks).
- **Lena**'s hours from Jun 1, 2026 are locked until the end of 2026.

**Where it shows:**
- Time off page (requests list) and the approver's badge.
- The therapist's own page gains "My hours".

**Technical notes:**
- Reuses the request/approve pattern from `apps/api/src/routes/time-off.ts`.
- Schedules get a `status` (`pending` / `approved`).

**Booking:** a time-off request inside the notice window also shows its "sessions booked then" count; a new schedule waiting for approval shows how many booked sessions fall outside its hours.

## Step 10: "Who can take this slot?"
**Purpose:** answer "who's free Tuesday 4:30–6:30 for in-home ABA in Brampton?" in one screen, instead of an email thread.

**Inputs:** date (or "every Tuesday from Jan 5"), time, location, setting, service, and optionally a client.

**Result:** therapists ranked by fit, each with reasons:
- ✓ hours (step 1)
- ✓ not away (step 2)
- ✓ active and bookable (step 3)
- ✓ setting and location (step 5)
- ✓ under max, with "wants more" first (step 6)
- ✓ travel buffer (step 7)
- ✓ not excluded for that client (step 8)
- ✓ offers the service (existing services offered)
- ✓ not already booked

People who almost fit are listed too, with the reason they don't ("Not after 5 PM").

**Real example:** Ahmed was asked about a 6–7 PM in-home OT slot and has no evening availability. Allaine stops at 5 PM, and Siya is at her cap. The finder would show all three greyed out with those reasons, and list Lara as *Full*.

**Where it shows:** a new **Find a therapist** page (Calendar section), with a "Find someone" link from an empty slot in the Staff day view, and **in draft mode** from an empty cell or a short goal in the Client view ("Who can take this?").

**Booking:** each result has **Book**, which opens the booking form filled in (therapist, client, service, time, and the series, e.g. "every Tuesday from Jan 5"). The finder ranks with the same checks as `check-many`. In draft mode, **Add to draft** puts the session in the week's draft instead.

**Later, if wanted:** auto-fill: short goals filled with proposed draft sessions to accept or reject.

## After: the rest of the client preferences
From the scheduling assistant plan, each becomes a check (all four places above), a note under the client's name, or a finder filter:
- **Availability:** the days and times the client can come.
- **Preferred therapists**, and **this therapist only**: if that therapist is away, the session is left out of the draft for the week instead of reassigned.
- **Needs a second therapist** to assist: one session with two people, each with their own Clockify entry.
- **Session shape preferences**, where the agreement allows flexibility ("2 h × 3 or 1 h × 6").

---

## Verification (every step)
- `pnpm typecheck`, `pnpm test` (new integration tests per step), `pnpm build`.
- Browser check with real staff from the file:
  - the profile tab,
  - the Staff calendar week and day,
  - the profile Schedule,
  - the session form warning (open, never save to Clockify).
- Test data is removed afterwards, and each step is committed before the next.
- Draft check: a draft week with a session that breaks the new rule shows it in the to-check count (dev DB, discarded afterwards).
- Docs: `docs/staff-profile/README.md`, `docs/time-off/README.md`, `docs/scheduling-assistant/README.md` where checks change, and new docs where a step adds a page.
