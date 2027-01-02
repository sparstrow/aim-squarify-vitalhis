# Sessions during a therapist's time off

## Overview
A therapist who is away keeps their sessions on the calendar, marked **Therapist time off**, and each one says what was decided. A session with no decision yet has an amber dashed outline and a warning, so none is forgotten.

**1. Marked.** A session gets the Session Status `Therapist time off` and stops being billed when:
- **time off is approved**, added as already approved, or its dates change: a pop-up lists the sessions booked then (those starting within the notice hours are called out) and marks the ticked ones;
- **it is made during approved time off**, by *Make sessions ahead* or by publishing a week: setting **Mark sessions during time off** (Settings, Scheduling rules; on by default). A draft week shows the status before it's published (`draftStatus` in `packages/shared/src/schedule.ts`), and still counts the session as *to check*;
- someone picks the status by hand.

**When Clockify can't be reached:** time off with no sessions booked then saves as usual (the preview asks Clockify for the status only when there is something to mark). With sessions booked, nothing is saved and it says to try again. A session made ahead or published that needs its own status (time off, the client away, a holiday) stays a draft (`clockify_failed`) for the next run, never booked as an ordinary one.

**Sick leave is different:** it marks with the therapist's cancellation status (the first of **Therapist cancelled: statuses starting with**, `Therapist Cancellation`), because calling in sick is the therapist cancelling. That covers the pop-up, sessions made ahead, program dates and the draft week's preview; a session picked by hand keeps whatever was picked. Which leave types do this is fixed in `cancelsSessions` (`packages/shared/src/time-off-sessions.ts`), not a setting. Removing or shortening sick leave offers every session its therapist cancelled in those days to be put back, including one picked by hand. Changing the type of leave that is already approved leaves marked sessions as they are. The therapist gets no "session cancelled" notification for a therapist cancellation.

A session its therapist **cancelled** (a status from **Therapist cancelled: statuses starting with** in Settings, `Therapist Cancellation` to start with) asks for the same decision, with or without time off entered: the same button, choices, warning and amber tile, and it's on Sick-day cover. It keeps its status, and the cover is billed. Once something is decided the cancelled session itself isn't billed (it can still be when the cancellation policy is off); its billing comes back if it goes ahead after all. It doesn't ask:
- when it stood in for another session: that one asks (see 3);
- when it was more than 7 days ago (`ASK_BACK_DAYS`) and nothing was decided: those were dealt with at the time.

Setting its status back to a normal one takes the decision back.

Time off still waiting for approval never marks anything.

**2. Decided**, with **Decide** in the session's details or on [Sick-day cover](../sick-day-cover/README.md):

| Answer | What happens | The away therapist's tile | The new session's [type](../session-type/README.md) |
|---|---|---|---|
| Another therapist covers it, at the same or another time | it is booked for them | Covered by Priya (and when, if the time differs) | Coverage, for the therapist away |
| Move it to another day with their own therapist | it is booked on that day | Moved to Fri, 3:00 PM | One-time |
| The family doesn't want cover | nothing is booked, no fee | Family declined cover | |
| The clinic cancelled it | nothing is booked, no fee; the reason goes in a note on the session | Cancelled by the clinic | |

The new session has the same client, service, length and billing.

**Service that day** (cover at the same time): when somebody is free for the same therapy somewhere else, such as the clinic instead of their home, it can be picked instead ([which ones](../sick-day-cover/README.md)). It fills in the location, lists who is free for it, reminds to ask the family first and says whether the price is different. The server checks the service is one of those (`400 service_not_offered`) and that the client's Clockify project has it (`409 no_task`). Only that date changes: the recurring session and the client's services stay, the hours count towards the weekly goal, and the audit event gets the `serviceId`.

 The away one keeps its own type. For cover at the same time the form lists who is free first (the Sick-day cover checks); for any time it shows the usual booking warnings. The new session's tile says "For Ann, was Tue, 9:00 AM" or "Moved from …", and each links to the other.

**3. Followed.** The tile is worked out from the new session each time it's shown:
- moved or given to someone else: the tile shows it;
- cancelled by its therapist, or deleted: **Cover fell through, needs a decision**. The cancelled session has a **Find cover again** button too, for the same decision, and later says who has it now;
  - the therapist who cancelled is still free then: only their time off says they aren't. They're offered last, marked *Cancelled this session*. If they take it after all, their own session goes ahead again instead of a second one being booked;
  - picking a therapist's cancellation as a status reminds you to add their time off when they're away;
- its therapist goes on time off too: that session is marked and asks for the decision, so there's only one to make;
- cancelled by the family: **Family cancelled the cover**. The [cancellation policy](../cancellation-policy/README.md) applies to that session as to any other.

Coverage booked the usual way at an overlapping time, for the same client, is found without using Decide.

**4. Put back.** Removing or shortening time off, or moving it back to waiting, lists the marked sessions and puts the ticked ones back: the usual status, and the billing they had. Sessions somebody else has start unticked; if one is put back, the other must be cancelled by hand.

**Everywhere else** a marked session counts as cancelled (goals, hours, caseload, double bookings, calendar totals), except that one still to decide counts as to cover: the time off badge ("2 sessions to decide, 3 covered, 1 not covered"), Find cover and Sick-day cover.

**Warnings** (session details, Has warnings, upcoming warnings, the job's count):
- *Therapist time off: decide who covers it*, or *Therapist cancelled: decide who covers it* (`time_off_undecided`, with `therapistCancelled`);
- *Marked as therapist time off, but they aren't away then* (`not_time_off`): a week duplicated in Clockify copies the status too, or the time off was removed without putting the session back.

**Copying a week** in VitalHIS brings the away session back as a normal one, and leaves out the sessions that stood in for it, also a cover that was cancelled.

## Setup
Add the option `Therapist time off` to Clockify's **Session Status** field. No new field is needed. Another name can be set in Settings, Clockify names, **Therapist time off status**. Until the option exists the pop-up says so, and sessions are made as before.

## Data model
- `0089_time_off_sessions.sql`: `session_time_off_decisions` (`entry_id`, `action` `cover` / `move` / `declined` / `clinic_cancelled` (added by `0093_time_off_clinic_cancelled.sql`), `replacement_id`, `decided_by`). No row: nothing decided. Taking a decision back soft-deletes it. `clinic_settings.mark_time_off_sessions`. Name rules `therapistOffStatus` and `therapistCancelStatuses` (which statuses mean the therapist cancelled, so a new decision is needed).
- The state (`undecided`, `covered`, `moved`, `declined`, `clinic_cancelled`, `cancelled`) is never stored: `apps/api/src/lib/time-off-sessions.ts`.
- `clockify_time_entries.status_undo` keeps the billing from before the mark.
- A decision follows its session when a therapist change makes Clockify replace the entry, and is dropped at the next sync if the status was changed in Clockify.

Migration 0100 adds `fell_ids`: covers whose therapist cancelled before somebody else took the session, so each still says whose it was for (`insteadOf.now`).

Shared: `packages/shared/src/time-off-sessions.ts`.

## API
| Route | Permission | Does |
|---|---|---|
| `POST /api/time-off-sessions/preview` | `appointments.edit` | `{ staffId, timeOffId?, to }` (`to`: the approved time off as it will be, with its `kind`, or null) → `{ status, mark, restore, drafts }`. Changes nothing. |
| `POST /api/time-off-sessions/apply` | `appointments.edit` | `{ staffId, mark, restore }` after the time off is saved. Each session is checked again; one failure doesn't stop the rest. `409 not_configured` without the Clockify option. |
| `POST /api/appointments/:id/time-off` | `appointments.edit`, and `appointments.create` to cover or move | `{ action: 'cover', staffId, start, location, room }`, `{ action: 'move', start, … }`, `{ action: 'declined' }`, `{ action: 'clinic_cancelled' }` or `{ action: 'undecided' }`. Returns the session. `409 already_decided`, `409 not_time_off`, `400 still_away`, and the booking refusals (closed day, full room, clients to avoid). |

Sessions carry `timeOff` (`therapistCancelled` when they cancelled it) and `insteadOf` in the calendar, the appointments list and details. Changing a marked session's therapist is refused (`409 time_off_session`): the new therapist gets a session of their own.

## Access & audit
- `time_off_sessions.viewed` (counts), `time_off_sessions.applied` (`{ marked, restored, failed }`), `appointment.time_off_decided` (`{ action, replacementId?, sameTime? }`), plus the usual `appointment.updated` / `appointment.created`. Never names.
- Someone who can approve time off but not edit sessions gets no pop-up; the sessions then show the time off warning.

## Notes
- The assistant can list the sessions that need a decision, look for cover and decide (`find_sessions`, `find_cover`, `decide_time_off_session` in the [assistant connector](../assistant-connector/README.md)). A cover or move with a warning is held back until the person says to save it anyway.
- The status stays in Clockify's own totals: the away therapist's hours still appear there, non-billable.
- "This and following" on a recurring session leaves marked sessions alone, like cancelled ones.
- Not built: cancelling the cover automatically when a session is put back.
- Knowledge center: *Sort out sessions while a therapist is away* (`therapist-time-off`).
- Tests: `apps/api/test/time-off-sessions.test.ts`.
