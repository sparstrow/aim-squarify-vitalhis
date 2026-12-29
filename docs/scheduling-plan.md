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
9. Step 10: **Slot Finder**, its own page: who can take this slot. Built ([slot-finder](slot-finder/README.md)).
10. Step 11: **Schedule Proposals**, its own page: a schedule for a new client, proposed, revised until accepted, then saved as standing sessions.
11. The rest of the client preferences (see the end).

Each step ships on its own, gets tried in the browser, and is committed before the next one starts. The Slot Finder uses everything before it, and Schedule Proposals use the Slot Finder. A rule that isn't built yet (caseload, travel) joins the Slot Finder when it lands.

Rules for every step (CLAUDE.md):
- Zod-validated route, permission check, and audit event (ids and counts only).
- Integration tests.
- Loading, empty, error and no-access states.
- ⓘ help on the new titles, fields, filters and badges.
- A docs entry.
- Health reasons, pay rates, phone numbers and warnings from the emails never go into the app.

---

## Next: Client time off — built
See [client-time-off](client-time-off/README.md). Built as planned; time off is entered in the client's Agreed schedule (profile Availability tab or side sheet), and new drafts from any source (not only standing sessions) leave away sessions out.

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

## Step 10: Slot Finder
**Built** ([slot-finder](slot-finder/README.md)). As built: it opens from the sidebar and from a client short of their goal in the Client view (the Staff calendar's Find someone button was removed later), and room space is left to the booking form and drafts.

**What it is:** its own page, **Slot Finder** (sidebar, Calendar section, for anyone with `schedule.plan`). It answers "who's free Tuesday 4:30–6:30 for in-home ABA in Brampton?" in one screen, instead of an email thread. One question: *who can take this slot?*

**Inputs** (a form across the top, kept while you change one thing at a time):
- day: one date, or weekly ("every Tuesday from Jan 5", optionally until a date);
- start and end time;
- service (which also gives the discipline);
- setting and location;
- optionally a client (adds that client's checks: therapists to avoid, client time off, clashes with their other sessions).

**Result:** therapists ranked by fit, each with ticks and crosses for every check, the same rule functions as `check-many`:
- ✓ hours, from the approved schedule for that date (steps 1 and 9)
- ✓ not away (step 2)
- ✓ active, bookable, takes new clients if the client is new (step 3)
- ✓ setting and location (step 5)
- ✓ under their weekly maximum, with "wants more hours" first (step 6, the hours half)
- ✓ travel buffer (step 7, once built)
- ✓ not on the client's avoid list (step 8)
- ✓ offers the service
- ✓ not already booked, and the room has space
- for a weekly slot: on how many of the coming weeks it fits ("fits 7 of 8 weeks: away Jan 19")

Three groups: **Fits**, **Almost fits** (one problem, shown in words: "Not after 5 PM", "At their 30 h maximum", "Away Jan 19") and **Can't** (collapsed). Ranking within Fits: offers the service in that setting, already sees this client, under their hours goal, fewest other changes.

**Real example:** Ahmed was asked about a 6–7 PM in-home OT slot and has no evening availability. Allaine stops at 5 PM, and Siya is at her cap. The finder shows all three under Almost fits with those reasons, and lists Lara as Fits.

**Opened from:** the sidebar; "Find someone" on an empty slot in the Staff day view; and in draft mode, an empty cell or a short goal in the Client view ("Who can take this?"). Each opens the page with the form filled in. The form isn't kept in the URL when a client is chosen (no client ids in URLs).

**Actions on a result:** **Book** opens the booking form filled in (therapist, client, service, time, weekly series). In draft mode, **Add to draft** puts it in that week's draft. Nothing is booked from the finder itself.

**Server:** `POST /api/slot-finder` (`schedule.plan`), Zod body, read-only. Audit `slot_finder.searched` with counts only, and the client id when one is chosen (it reads that client's data).

**Knowledge center:** a *Find who can take a slot* guide.

## Step 11: Schedule Proposals (a schedule for a new client)
**What it is:** its own page, **Schedule Proposals** (sidebar, Clients section, `schedule.plan`), plus a **Proposal** tab on the client profile. It takes a new client from "created" to "booked every week":

1. **Needs:** the client exists, with their agreed schedule (weekly goals per service, already built) and, new here, their **availability**.
2. **Recommend:** the app builds a recommended weekly schedule from the goals, the availability and the Slot Finder.
3. **Adjust:** the scheduler changes sessions and therapists, with the checks live.
4. **Propose:** the schedule is sent to the family (outside the app) and marked *Proposed*.
5. **Revise:** the family asks for changes; the scheduler records them and makes the next version. Repeat.
6. **Accept:** the accepted version becomes the client's **standing sessions** from a start date, and weekly drafts pick them up from there.

### 11a. The client's availability and needs (Built)
- On the client profile (Availability tab): **Client availability**: weekly windows (weekday, from, to), each with a setting (Clinic, In-home, Online, School) and, for clinic, the location. A date range is optional ("until school ends").
- **Preferred therapists** (optional) and the existing **therapists to avoid**.
- **Session shape**: how the weekly goal may be split ("2 h × 3" or "1 h × 6"), from the goal's session length, with a "flexible" switch. *As built:* no new switch; a goal with no session length already means flexible, and the goal card reads "any length".
- This pulls *availability* and *preferred therapists* forward from "the rest of the client preferences". Once saved, booking, standing and draft checks warn on a session outside the client's availability (the four places, as every rule).

### 11b. Recommend and adjust (Built)
*As built:* slots are checked over 4 weeks from the planning week; sessions move by editing day and time (no drag); Alternatives aren't built.
- **Recommend schedule** turns each service's weekly goal into sessions (by the session shape) placed inside the client's windows, then asks the Slot Finder for each one. It prefers:
  1. one therapist per service, and as few therapists as possible overall (continuity for the child);
  2. preferred therapists, then therapists under their hours goal;
  3. the same time on each day, and days spread across the week;
  4. the client's preferred setting and location.
- The result is a week grid (days across, hours down) with each proposed session as a card: time, service, therapist, setting, its checks, and "2 other fits". A summary shows each goal met or short ("ABA 6 of 6 h", "OT 1 of 2 sessions: no OT therapist free on Thursday").
- Adjust: drag a session to another time, change its therapist from the ranked list (the Slot Finder for that slot), add or remove a session. Checks re-run on each change.
- **Alternatives:** up to two other full schedules ("fewest therapists", "earliest start") to compare.

### 11c. Propose, record changes, propose again
**Built.** The hold-ending reminder is a *Hold ends soon* badge on the Schedule Proposals page, not a bell notification. See [schedule-proposals](schedule-proposals/README.md).
- **Mark as proposed** saves the schedule as **version 1** (frozen), with the date. A printable / copyable summary (days, times, services, therapist first names) is made for the scheduler to send; the app sends nothing itself.
- **Holds:** while a version is *Proposed*, its slots are **on hold** for that therapist: the Slot Finder, other proposals and booking show "On hold for a proposal" (a warning, not a block). Holds end when the proposal is accepted, declined or withdrawn, or after **14 days** (a clinic setting), with a notification to the scheduler before it ends.
- **Record the reply:** *Accepted*, *Changes requested* (with what they asked for: a short note, plus ticks on the sessions they can't do) or *Declined*.
- **Changes requested** → **Make version 2**: a copy of version 1 to adjust, with the asked-for changes shown beside it. Then propose again. Every version stays, read-only, with its reply, so the history is in one place instead of an email thread.
- Statuses, shown on the page as a list with filters: *Needs a schedule* · *Drafting* · *Proposed* (with days left on the hold) · *Changes requested* · *Accepted* · *Declined*.

### 11d. Accept: standing sessions
**Built.** Goals aren't changed on accept (a proposal never edits them). See [schedule-proposals](schedule-proposals/README.md).
- **Accept** asks for the **start date** (the first week), re-runs every check for that date (things may have changed since it was proposed) and shows anything that no longer fits before saving.
- It then, in one transaction, creates the client's **standing sessions** from that date (one per accepted session, as if entered on the profile), sets the client's agreed schedule goals if they changed, ends the holds, and marks the proposal *Accepted*.
- From then on it's the ordinary standing sessions: weekly drafts include them from the start date and they're published to Clockify with the week. Nothing goes to Clockify at acceptance itself.

### Data model
- `client_availability`: client, weekday, start, end, setting, location, optional dates, timestamps, soft delete.
- `client_preferred_staff`: client, staff, note.
- `schedule_proposals`: client, status, current version, hold-until, created/updated by, timestamps, soft delete.
- `schedule_proposal_versions`: proposal, number, status (`drafting` / `proposed` / `accepted` / `changes_requested` / `declined` / `withdrawn`), proposed at/by, reply at/by, reply note (≤1000), start date (on accept).
- `schedule_proposal_sessions`: version, weekday, start, end, service, staff, setting, location, and "can't do" from the reply.

### Access and audit
Proposals are PHI (a client's schedule and the family's replies). Every route checks `schedule.plan`. Audit events with ids and counts only: `proposal.created`, `proposal.recommended` (sessions, goals met), `proposal.proposed` (version, sessions), `proposal.reply_recorded` (version, reply, sessions marked), `proposal.accepted` (version, standing sessions created, start date), `proposal.withdrawn`, `client.availability_updated`. The reply note never goes in the audit log or in notifications.

### Build order
11a → 11b → 11c → 11d, each shipped, browser-checked and committed on its own, each with its tests, docs (`docs/schedule-proposals/README.md`) and Knowledge center guide (*Set a client's availability*, *Recommend a schedule*, *Propose and revise a schedule*, *Accept a schedule*), with demo-clinic data for a new client waiting for a schedule.

**Not in step 11:** sending the proposal to the family from the app (email or portal), and a family-facing view.

## After: the rest of the client preferences
From the scheduling assistant plan, each becomes a check (all four places above), a note under the client's name, or a finder filter. *Availability*, *preferred therapists* and *session shape* are built in step 11a.
- **This therapist only**: if that therapist is away, the session is left out of the draft for the week instead of reassigned.
- **Needs a second therapist** to assist: one session with two people, each with their own Clockify entry.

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
