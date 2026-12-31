# Schedule Proposals

## Overview
Step 11 of the [scheduling plan](../scheduling-plan.md): taking a new client from "created" to "booked every week". It ships in four parts:

| Part | What | Status |
|---|---|---|
| 11a | The client's availability and preferred therapists | Built |
| 11b | Recommend and adjust a weekly schedule | Built |
| 11c | Propose, record changes, propose again | Built |
| 11d | Accept: the schedule becomes recurring sessions | Built |

### 11a: when the client can come
On the client profile (**Availability** tab, and the services on **Goals and Services**):

- **Client availability**: weekly times the family offers, shown and entered like a therapist's hours (`components/hours/week-hours.tsx` is shared). A card per place (Any, Clinic, In-home, Online, Community, School, with an optional location), a bar per time; click a day to type its times (quarter hours, or *Until end of day*) and copy them to other days. **Save availability** saves them together.
  - **Schedules**: the times that share the same dates (for a school term, say). There is no table for them: the dates are on each time. Like a therapist's, new dates can't overlap another schedule. Times added one at a time (the assistant, or before this page) may still share days; then the times of both count, and a line says so.
  - The same time may be at two places (either is fine for the family); it counts once in the weekly total. Times at one place can't overlap.
  - **Before saving**, the booked, draft and recurring sessions ahead that fit before and wouldn't after are listed, with **Save anyway** or **Go back** (`clientSessionsOutside` in `apps/api/src/lib/client-availability.ts`, also used by the assistant). They're kept and flagged. Not asked when the clinic setting for client availability is off.
- **Preferred therapists**: set per service, in the service's pop-up (pencil, on the Goals and Services tab), with an optional team note each. Only active therapists who offer that service are listed, never someone on the client's avoid list. **Only them** on a service also keeps the client to those therapists for that service (see [client-flags](../client-flags/README.md)).
- **Session shape** is the goal's session length, as before: the goal card reads "6 h a week · 2 h sessions (3 a week)", or adds "any length" when no length is set (no separate switch was added).

Once a client has at least one time in effect on a date, any session that date not inside a time on that weekday is flagged **Outside when the client can come**:

- the booking form and the session form (a warning; saving still works);
- recurring sessions and draft-week sessions (a warning in their list of things to check);
- the Slot Finder, in the *About the client* note.

The Slot Finder also lists the client's preferred therapists for the chosen service first among those who fit.

With no time set (or none in effect that date), nothing is flagged.

### 11b: recommend and adjust
A **Proposal** tab on the client profile (`schedule.plan`; `?tab=proposal`). **Start a proposal** makes version 1, *Drafting*, planned from next Monday.

- **Recommend schedule** splits each weekly goal into sessions by its shape (session length; flexible hours goals use up to 2 h sessions, flexible session goals 1 h), and tries every half-hour slot inside the client's times whose setting matches the service.
  - Each slot is checked with the Slot Finder over **4 weeks** (setting **Proposal check weeks**) from the planning week, so time off, a last day or bookings in those weeks count. Sessions already booked or drafted are looked for up to 26 weeks ahead.
  - **Free every week first.** Only for what's left once every goal has been tried with those therapists, it takes one who is free every week except **one single day** (a one-off session, a day off, a week over their hours or too little time to travel). Never one with two or more such days, or another client every week. Days in the past or when the clinic is closed don't count. This is the [therapist picker](../therapist-picker/README.md)'s weekly answer (`weeklyFit`, `apps/api/src/lib/weekly-picks.ts`).
  - It prefers, in order: therapists already on this client's schedule; one therapist covering the whole goal; the Slot Finder's order (preferred therapists, those who see the client, those under their hours goal, least booked); then the same start time on as many days as possible, spread across the week.
  - The client is never double-booked. Bigger goals are placed first. What it can't place is noted per goal.
- **Location** comes from the client's service ([service-locations](../service-locations/README.md)) and can't be typed here. It's read each time, also for a proposed schedule and when accepting, so a change on the service carries over, and therapists are checked against it. A service with no answer shows **No location yet** on the page, in the session and when accepting, with a button to Goals and Services; nothing is blocked. An assistant's session is where the session it goes with is. `schedule_proposal_sessions.location` is only used while a service has no answer (what was typed before, or the client's availability).
- **Goals** shows each goal met or short ("4 of 6 h"), with Recommend's reason.
- **The week**: days across, hours down. The client's times are shaded and each session is a card. A card with anything in the way is red with a warning sign; "N other fits" counts other free therapists.
- **Days to sort out**: under the week (and in the session, and when accepting), each therapist who is free every week except single days, picked by Recommend or by hand: the day, what they have then, who could take it and **Give it to them** (the therapist picker's, saved at once for that day only). It's worked out again each time the proposal is read, so a day goes from the list once its session is moved or given away. Its card has an orange outline and says *Except* and the day; it isn't counted as needing a look. A therapist whose other weekly session only starts after the weeks checked gets a red line.
- **Adjust**: click a card to change its day, times, how often it repeats, service or therapist (the Slot Finder list for that slot, or the button beside it: the [therapist picker](../therapist-picker/README.md), which tells who is free every week from who only has one-off sessions to sort out), or to remove it. **Add session** adds one. Every change is re-checked.
- **Drag** (while drafting; not on a phone, where the week is a list): hold a card and drag it to another day or time, in 15-minute steps, inside the days and hours the grid shows. The spot it's over is checked by the server (`/check`, the same checks as saving) and what's in the way shows beside the pointer. Dropped with nothing in the way it's saved at once, with **Undo**; otherwise a pop-up lists it and asks **Move it anyway** or **Put it back**. Length, therapist and how often it comes stay the same. On a touch screen it's held first, so a swipe still scrolls. Escape stops a drag.

Deviations from the plan, kept small on purpose: **Alternatives** (other full schedules to compare) are not built.

### 11c: propose, reply, propose again
- **Mark as proposed** (needs at least one session and a therapist on each) freezes the version and sets `hold_until` to today + the clinic's **Proposal hold days** (Settings, default 14, 1–60).
- **Times already on hold**: Mark as proposed first looks for sessions whose therapist is held at an overlapping time for another client's proposed schedule. If there are any, a pop-up lists them with the other client and the last day of the hold: **Go back** or **Propose anyway**. The server looks again when saving and refuses without `anyway`. A session every 2 weeks counts every week, as its hold does.
- **Holds**: while proposed and until `hold_until`, each session holds its therapist's time weekly for this client. Other clients see **On hold for a proposal** — a warning, not a block — in the Slot Finder (problem `on_hold`, so the therapist is *Almost fits*), in other proposals' checks and therapist picker, and in the booking form (`onHold` per session in `check-many`). The client's own proposal never counts. Holds end when the reply is recorded, the proposal is withdrawn, or the date passes.
- **Summary to send** (`packages/shared/src/proposal-summary.ts`): a table of days and times, services, therapists' first names, and the sessions and hours a month, with Copy and Print. A month is counted as 4 weeks (4 sessions, or 2 when every 2 weeks), and the table says so. Copy puts a formatted table on the clipboard for an email, and plain lines for places that take only text. The app sends nothing.
- **Record the reply**: *Changes requested* (a note ≤ 1000 characters and ticks on the sessions they can't do) or *Declined* (the proposal ends). Accepting is step 11d.
- **Make version N+1** (after changes requested): a drafting copy of the last version. Sessions they couldn't do stay red ("The family can't do this one") until changed; the last reply is shown above. Earlier versions stay read-only under **Earlier versions**, with their reply.
- **Delete** is for a proposal no version of which was ever marked as proposed (a test, a false start), open or withdrawn. It's a soft delete (`deleted_at`): it's gone from the list and the profile, and a client who still needs a schedule is *Needs a schedule* again.
- **Withdraw** takes its place once a version was marked as proposed: it ends the proposal (holds released) and keeps it in the list, because the family may have it. A new one can then be started.
- **Schedule Proposals page** (menu, under Planning, `schedule.plan`): every client's latest proposal by status, plus active clients with a weekly goal in effect and no recurring sessions (*Needs a schedule*). Filters by status; proposed rows show the hold date and days left, and **Hold ends soon** when two days or less remain. A row opens the client's **Proposal** tab.

### 11d: accept
- **Accept** (on a proposed version) asks for a **start date** (today or later; defaults to the planning week). Every session is checked again over the same number of weeks from its first day on or after that date, and the dialog lists what no longer fits, and the single days to sort out with who could take them. You can still accept (it asks first) and fix the recurring sessions afterwards.
- Accepting, in one transaction: a **recurring session** per session (weekday, start, length, service, therapist, location; from the start date, no end), each audited as `client.standing_session_created` as if entered on the profile; the version gets `start_date` and status *Accepted*; the proposal is *Accepted* and its holds end. It's refused if any session has no therapist or a therapist is on the client's avoid list.
- Nothing goes to Clockify at acceptance: weekly drafts include the recurring sessions from the start week and publish them with the week.
- The Proposal then shows "Version N accepted" with the start date and **Start a new proposal**; the client leaves *Needs a schedule* (they now have recurring sessions).
- Deviation: goals aren't changed by accepting. A proposal never edits goals (they're edited on the Goals and Services tab), so there's nothing to copy back.

Deviation: the plan's "notification before a hold ends" is the *Hold ends soon* badge on the page rather than a bell notification (the bell is owners/admins only and service reviews only).

## Data model
Migration `0037_client_availability.sql`:

- `client_availability`: `client_id`, `weekday` (1 = Monday … 7), `start_time` < `end_time` (`24:00` allowed), `setting` (nullable = any), `location` (≤ 120), `starts_on` / `ends_on` (optional), `created_by` / `updated_by`, timestamps, `deleted_at`.
- `client_service_staff` (migration 0057, replacing `client_preferred_staff`): `client_id`, `service_id`, `staff_id`, `keep`, `note` (≤ 200), timestamps, `deleted_at`. At most one live row per client, service and therapist.

Both are ours only; Clockify isn't changed.

Migration `0039_proposal_holds.sql`: `clinic_settings.proposal_hold_days` (default 14, 1–60).

Migration `0038_schedule_proposals.sql` (the whole step 11 model; 11c/11d fill the reply and acceptance columns):

- `schedule_proposals`: `client_id`, `status` (drafting / proposed / changes_requested / accepted / declined / withdrawn), `hold_until`, created/updated by, timestamps, `deleted_at`. One open proposal (drafting, proposed or changes requested) per client.
- `schedule_proposal_versions`: `proposal_id`, `number`, `status`, `week_of` (a Monday), `notes` (Recommend's per-service shortfall text, no PHI), proposed/reply fields, `reply_note` (≤ 1000), `start_date`.
- `schedule_proposal_sessions`: `version_id`, `weekday`, `start_time`, `end_time`, `service_id`, `staff_id` (nullable), `setting`, `location`, `cant_do`, timestamps, `deleted_at`.

## API
All need `schedule.plan`. Each write returns the client's whole agreed schedule (`AgreedSchedule`), which now carries `availability` and `preferred`. Each staff entry also carries `offersClientService`.

| Method | Path | Notes |
|---|---|---|
| POST | `/api/clients/:id/availability` | `{weekday, start, end, setting?, location?, startsOn?, endsOn?}` → 201 |
| PUT | `/api/clients/:id/availability/:windowId` | Same body |
| DELETE | `/api/clients/:id/availability/:windowId` | Soft delete |
| PUT | `/api/clients/:id/availability/schedule` | What the page uses. `{replaces: {startsOn, endsOn} or null, startsOn, endsOn, windows: [{weekday, start, end, setting, location}]}` saves one schedule as a whole; no windows deletes it. Answers the agreed schedule with `outside` (counts). `?preview=true` saves nothing and lists the sessions left out. 404 `not_found`, 409 `schedule_overlap`. Audited as `client.availability_updated` or `client.availability_previewed` (counts only) |
| PUT | `/api/clients/:id/service-staff` | `{rows:[{serviceId, staffId, keep, note?}]}` replaces the client's therapists per service. 400 `service_not_taken` / `bad_choice`; 409 `client_excluded` (avoid list) |

Proposals (each returns `{ proposal }`, the open proposal with every session checked and the goal summary):

| Method | Path | Notes |
|---|---|---|
| GET | `/api/clients/:id/proposal` | `{ proposal: null }` when there's none |
| POST | `/api/clients/:id/proposal` | `{weekOf?}` (default next Monday) → 201; 409 `proposal_open` |
| POST | `/api/proposals/:id/recommend` | Replaces the drafting version's sessions |
| POST | `/api/proposals/:id/sessions` | `{weekday, start, end, serviceId, staffId?, everyWeeks?}` → 201; 400 `service_not_taken` |
| PUT | `/api/proposals/:id/sessions/:sessionId` | Same body |
| POST | `/api/proposals/:id/sessions/:sessionId/check` | `{weekday, start, end}` → `{session}` as it would be there; saves nothing, names no other client. 409 `not_drafting` |
| DELETE | `/api/proposals/:id/sessions/:sessionId` | Soft delete |

| POST | `/api/proposals/:id/propose-check` | `{held}`: its sessions at a time held for another client, with that client and the hold's last day |
| POST | `/api/proposals/:id/propose` | `{anyway?}`; 409 `not_drafting`, `no_sessions`, `missing_therapist`, `times_on_hold` (unless `anyway`) |
| POST | `/api/proposals/:id/reply` | `{reply: changes_requested\|declined, note?, cantDo?: sessionId[]}`; 409 `not_proposed`. Declined returns `{proposal: null}` |
| POST | `/api/proposals/:id/versions` | → 201; 409 `not_changes_requested` |
| POST | `/api/proposals/:id/withdraw` | → `{proposal: null}` |
| DELETE | `/api/proposals/:id` | Soft delete → `{proposal: null, last}`; 409 `already_proposed` once a version was marked as proposed |
| POST | `/api/proposals/:id/accept-check` | `{startDate}` → `{proposal}` checked from that date; nothing saved. 400 `start_in_past`, 409 `not_proposed` |
| POST | `/api/proposals/:id/accept` | `{startDate}` → `{standingSessions, startDate}`; 409 `missing_therapist`, `client_excluded`, `not_proposed` |
| GET | `/api/schedule-proposals` | `{items: [{clientId, clientName, status (needs_schedule or a proposal status), proposalId, version, sessions, holdUntil, updatedAt}]}` |

A proposed version can't change: 409 `not_drafting`. With no open proposal, `GET /api/clients/:id/proposal` also returns `last: {id, canDelete, status, version, startDate, at}` for the latest one. The proposal carries `canDelete`, `holdUntil`, `version.replyNote`, each session's `cantDo`, `weekly` (`free`, `sort`, `busy` or null), `inTheWay` (the therapist's sessions then) and `sortDays`, and `history` (earlier versions with their reply and sessions).

The checks add:

- `outsideAvailability` (boolean) to `POST /api/staff-availability/check` and to each result of `check-many`;
- `{kind: 'outside_availability'}` to recurring and draft warnings;
- `client.outside` (dates) and `candidate.preferred` to the Slot Finder result.

## Access & audit
- Permission: `schedule.plan` on every route; the profile's Goals and Services, Recurring sessions, Availability and Proposal tabs need it.
- Audit (same transaction, ids only):
  - `client.availability_updated` `{change: created|updated|deleted, availabilityId}`;
  - `client.service_staff_updated` `{added, removed, changed, kept}`.
  - `proposal.viewed` `{version, sessions, clients?}` (`clients`: how many other clients it names, in the way);
  - `proposal.created` `{version}`;
  - `proposal.recommended` `{version, sessions, goals, goalsMet, toSort}`;
  - `proposal.session_changed` `{change: added|updated|removed, sessionId}`;
  - `proposal.spot_checked` `{sessionId}`: another day and time was checked while dragging;
  - `proposal.proposed` `{version, sessions, holdDays, held?}` (`held`: sessions proposed at a time on hold for another client);
  - `proposal.holds_checked` `{version, held, clients}`;
  - `proposal.reply_recorded` `{version, reply, sessionsMarked, note: boolean}` (never the note itself);
  - `proposal.version_created` `{version}`;
  - `proposal.withdrawn` `{version}`;
  - `proposal.deleted` `{version, sessions}`;
  - `proposal.list_viewed` `{items}`;
  - `proposal.accepted` `{version, standingSessions, startDate}`, plus `client.standing_session_created` `{standingSessionId, serviceId, staffId, proposalId}` per session.
- `settings.updated` records `proposalHoldDays` when changed.
- The note is free text for the team; the form says never to write clinical details. It's never logged or put in audit metadata.

## Notes
- Times are clinic-local (the configured time zone), like recurring sessions.
- The check is per date: a time with dates only counts within them; on a date where no time is in effect, the client is treated as "not set".
- Demo clinic: *Maya Singh (MS)* is a new client waiting for a schedule: goals for ABA (6 h, 2 h sessions) and Speech (1 × 1 h), clinic times Mon–Wed 3–7 PM and Fri 2–6 PM, and a preferred therapist. Existing demo databases get new migrations without a rebuild: `pnpm --filter @vitalhis/api demo:migrate`.
- Since 11d the shared slot check also counts **other clients' recurring sessions** as *Already booked* from their start date (before, only sessions synced from Clockify counted, so a recommended or accepted slot could clash with a recurring session in an undrafted week). This applies to the Slot Finder, Recommend, proposal checks and Accept.
- The Slot Finder's checking code lives in `apps/api/src/lib/slot-finder.ts` (`evaluateSlot`), shared by the Slot Finder route and Recommend.
- Demo clinic: *Lily Chen (LC)* has an OT goal and nothing else, so she's listed as *Needs a schedule*.
- Knowledge center: *Set when a client can come*, *Recommend a schedule for a new client*, *Propose and revise a schedule*, *Accept a schedule*.
