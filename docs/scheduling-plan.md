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

Already built:
- Weekly availability (one pattern, no dates).
- Whole-day time off with requests and approval.
- Red marks on the calendars.
- A warning in the session form.
- Booking sessions from the app (one or a weekly series, saved to Clockify), added between steps 2 and 3 — see [appointments](appointments/README.md#booking-new-sessions). The clinic's Clockify workspace requires a service on every session, and the sync reads 400 days ahead so booked sessions stay in step.
- Step 3: last day, booking status and status note in **Edit details**; the existing "Joined the clinic" date is the start date (no second field). Badges on the profile and Staff list, Booking / Leaving filters, calendars hatched **Not started** / **Left**, warnings in the booking list and edit form, *Not bookable* hidden from the therapist picker unless searched, *No new clients* noted for a new client. See [staff-profile](staff-profile/README.md).
- Steps 1–2 in booking: per session, the list warns about time off, hours outside their schedule, hours at **another location** ("Works at Brampton then") and sessions already booked then, and notes "No hours set for this day". Location fills from their hours. The edit form also warns about double-booking. Time off shows **"N sessions booked then"** on the requests list and the profile, so they can be moved before approving.

**Booking rule for every later step:** each new rule is checked in three places, all served by `POST /api/staff-availability/check-many` (booking, per session) and `/api/staff-availability/check` (edit form) so the forms need no new endpoints: the booking list, the edit form, and the red outline on the calendars.

**Next:** the [scheduling assistant](scheduling-assistant-plan.md) (agreed schedules, weekly drafts, publish to Clockify) is built before the remaining steps here; this plan gets revised once it and client preferences are built.

This plan adds the rest one feature at a time. Each step ships on its own, gets tried in the browser, and is committed before the next one starts. The last step, "Who can take this slot?", uses everything before it.

Rules for every step (CLAUDE.md):
- Zod-validated route, permission check, and audit event (ids and counts only).
- Integration tests.
- Loading, empty, error and no-access states.
- A docs entry.
- Health reasons, pay rates, phone numbers and warnings from the emails never go into the app.

---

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
2. Unclear cases are marked "check". For example, Jean Pierre said "no Saturdays" but works Saturdays 9–3.
3. You correct the review file.
4. A one-off import applies it. It is audited as an import and touches only those fields.

**Left out on purpose:** health reasons (surgery, injury, doctor visits), pay rates, phone numbers, attendance warnings, and client names or initials.

**Done when:** you've approved the review file, and the profiles and calendars match it.

## Step 5: Where they work (settings and locations)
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

**Technical notes:**
- `staff.work_settings` (text[]), plus a `staff_locations` link table to `locations`.
- The session's setting comes from its service name (Clinic / In home / Online) and tags (Community).

**Booking:** warns when the service's setting (Clinic / In home / Online) or the location isn't one they work in; the therapist picker sorts people who fit to the top.

## Step 6: Workload (hours and caseload)
**Purpose:**
- See who has room, who is full, and who is under their minimum.
- Don't break contract caps.

**Fields:**
- **Hours per week**: minimum and maximum.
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
- `staff.min_hours_week`, `max_hours_week`, `max_clients`, `caseload_status`.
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

## Step 8: Clients to avoid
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

**Booking:** booking a therapist with an excluded client is **refused by the server** (409 `client_excluded`), not just warned. The reason is never shown, only "Can't be booked with this client".

## Step 4b: Load the email file (round 2)
Same approach as step 4, for the fields from steps 5–8:
- Settings and locations.
- Hour limits and caps.
- Transport.
- Clients to avoid. These get a separate review, because they are PHI.

## Step 9: Notice rules and availability change requests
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

**Where it shows:** a new **Find a therapist** page (Calendar section), with a "Find someone" link from an empty slot in the Staff day view.

**Booking:** each result has **Book**, which opens the booking form filled in (therapist, client, service, time, and the series, e.g. "every Tuesday from Jan 5"). The finder ranks with the same checks as `check-many`.

---

## Verification (every step)
- `pnpm typecheck`, `pnpm test` (new integration tests per step), `pnpm build`.
- Browser check with real staff from the file:
  - the profile tab,
  - the Staff calendar week and day,
  - the profile Schedule,
  - the session form warning (open, never save to Clockify).
- Test data is removed afterwards, and each step is committed before the next.
- Docs: `docs/staff-profile/README.md`, `docs/time-off/README.md`, and new docs where a step adds a page.
