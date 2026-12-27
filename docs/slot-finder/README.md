# Slot Finder

Plan: [scheduling-plan.md](../scheduling-plan.md), step 10.

## Overview
Its own page, **Slot Finder** (`/slot-finder`, sidebar under Appointments and in the command palette, for `schedule.plan`). It answers one question: *who can take this slot?*, for example "who's free Tuesday 4:30–6:30 for in-home ABA?".

**The slot** (a form across the top, kept while you change one thing and search again):
- **Day**, and **Repeat**: just this day, or the same weekday every week for 4, 8, 12 or 26 weeks.
- **Start** and **End**, on the quarter hour.
- **Service**: therapists must offer it (staff profile → Services). Its name gives the setting (In-home, Clinic, Online).
- **Location**: *Any*, or one of ours. Hours at another location that day are a problem.
- **Client** (optional): adds the client's checks.

**Checks**, per active therapist and per day asked, with the same shared rules as booking and drafts (`availabilityConflict`, `settingMismatch`):
- offers the service; bookable; not taking new clients (only when a client is chosen and they've never seen them);
- on the client's avoid list;
- where they work (only while the Where they work setting is on);
- before their first day or after their last; time off (approved or asked for); their approved hours that day (no hours set is a problem: we can't say they're free); hours at another location;
- already has a session in Clockify then, or a recurring session. A cancelled one, or a recurring one whose client is away that day, keeps nobody busy. Unpublished drafts aren't looked at;
- over their weekly maximum with this slot (booked hours that week in Clockify, without cancelled sessions, + the slot).

**Results**, in three groups:
- **Fits**: no problem on any day asked.
- **Almost fits**: one kind of problem, in words ("Works 9 AM–5 PM", "Away: Tue, Jan 19", "Would be 21 h, max 20 h a week"). A weekly slot shows "Fits 7 of 8 weeks". When the thing in the way is one other client and both can be in a [dyad](../dyads/README.md), it reads "Could be a dyad with …" and their time instead of "Already booked then".
- **Can't** (hidden until *Show*): doesn't offer the service, not bookable, can't be booked with this client, or two kinds of problem or more.

Within a group, best first: already sees this client, wants more hours (under their weekly minimum), fits more days, fewer problems, least booked against their maximum, then by name. Each row shows the hours booked that week and the weekly goal.

**About the client** (when one is chosen): a note above the groups when the client is away at that time, already has a session then, or doesn't take this service, or when the time doesn't suit siblings' pick-up or their therapy days ([siblings and session days](../client-grouping/README.md)). Days when the clinic or chosen location is closed for a [holiday](../holidays/README.md) are left out of the days checked and listed in `closed`.

**No room free then** (when a location is picked): every room there that suits the service's discipline is full at that time (`noRoom`, the days). A therapist assistant or supervisor shares the room of the session they join, so for those it's only checked with a client.

**The same answer everywhere:** who is free, weekly hours, rooms and siblings follow the draft checks that [Recommend](../auto-scheduling/README.md) and the warnings use, here and in [Sick-day cover](../sick-day-cover/README.md). `apps/api/test/same-answers.test.ts` asks all three about the same therapists.

**Actions:** **Book** opens the booking form with the therapist, client, service (matched by name once the client's services load), day, start, length and (for a weekly slot) a weekly series of that many sessions filled in. **Add to draft** (when a client is chosen and the first day's week has a draft) puts the session in that week's draft. Nothing is booked from the finder itself.

**Opened from:** the sidebar; **Find someone** in the Staff calendar's toolbar (planners, filled with the day shown); and **Find a therapist** under a client whose weekly goal isn't met in the Client view (filled with the week and the client). The fill is kept in memory, never the URL.

States: skeleton while the pickers load, error with retry, a start message before the first search, skeleton while searching, an error with *Try again*, "No active therapists", and a no-access page without `schedule.plan`. ⓘ help on the page title, the form, each field that needs it, each group, the hours and the client note (`apps/web/src/components/slot-finder/help.ts`).

## Data model
No tables of its own: it reads `staff` (booking status, work settings, first and last day, weekly min/max), `staff_services` (with their [dates](../service-dates/README.md)), approved `staff_availability_schedules` / `staff_availability`, `staff_time_off`, `staff_client_exclusions`, `clockify_time_entries`, `client_time_off`, `client_services`, `locations` and `schedule_weeks`.

Shared: `packages/shared/src/slot-finder.ts` (`slotFinderQuerySchema`, `slotFinderResultSchema`, `slotFinderOptionsSchema`, `SLOT_PROBLEMS`, `slotGroup`).

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/slot-finder/options` | `schedule.plan` | The pickers: client services, active clients (id, name, Clockify project id for Book), locations, weeks with a draft. |
| `POST /api/slot-finder` | `schedule.plan` | `{ date, weeks (1–26), start, end, serviceId, location?, clientId? }` → the days, the service and its setting, the client note, and every active therapist with `group`, `fitsDays`, `problems`, hours that week and goal. Read-only. `404` for an unknown service or client. |

## Access & audit
- `slot_finder.options_viewed` (`{ clients, services }` counts) when the page loads its pickers (client names).
- `slot_finder.searched` when a client is chosen: entity = the client, metadata `{ days, fits, almost, dyads }` (`dyads` = therapists offered as a dyad, each naming the other client). Searches without a client read no client data and aren't audited.
- No names, times or reasons in the audit log. The client is never in the URL.

## Notes
- Not checked yet: travel between sessions (step 7) and caseload (step 6), room space (no room is picked in the finder; the booking form and drafts check it), and the client's own availability (step 11a).
- "Already booked" and the weekly hours count Clockify sessions only, not drafts.
- The booking form's service lookup now accepts project ids with `-` and `_` (the demo clinic's made-up ids); before, booking in the demo couldn't load services.
- [Sick-day cover](../sick-day-cover/README.md) runs the same checks with `cover: true`, which changes who counts as free on the day (see there). The Slot Finder itself is unchanged.
- The [therapist picker](../therapist-picker/README.md) in the session forms runs the same checks for the session being filled in, and does count drafts.
- Knowledge center: *Find who can take a slot* (`slot-finder`).
- Tests: `apps/api/test/slot-finder.test.ts`.
