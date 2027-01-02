# Make sessions ahead (auto sessions)

## Overview
A scheduled job that keeps the next weeks planned: it creates sessions from each client's **recurring sessions**, a few weeks ahead, and publishes them to Clockify, so nobody has to press New draft and Publish week by week. When it runs is set in **Scheduled jobs** (weekly, Sunday by default, plus a **Run now** button); this page is about what it does.

How far ahead is the clinic setting **Weeks of sessions ahead** (Settings, Scheduling rules; 1 to 12, default 5). For each of the next N weeks, starting with the first Monday after today (clinic time):
1. **No draft for the week:** it builds one from the recurring sessions, exactly like New draft with *recurring sessions* ([scheduling-assistant](../scheduling-assistant/README.md)), marks it as made by the job and publishes it. The week goes straight from draft to published.
2. **The week already has a draft:** it tops it up with the recurring sessions the week doesn't have yet (a recurring session added or extended later). A recurring session that already has a row in the week, even a removed one, is never added again by the job, so a session someone removed stays removed and a changed one is left alone.
3. **Publish:** weeks the job made, and weeks already published, get every unpublished session created in Clockify (warnings don't stop it, as with Publish week). A session already in Clockify with the same therapist, client and times is linked, not created twice. A failure leaves the session as a draft with its reason, and the next run tries again.
4. **A week a person is planning** (status Draft, or Ready, not made by the job) is never published by the job. A draft is topped up; a ready week is left completely alone. Both count as "skipped". This also goes for a draft somebody started for one client or therapist only: the job adds everyone's missing sessions to it and books none of them.

5. **Weekly groups:** programs that repeat every week get their coming dates in the same run, and are booked once somebody has booked the group by hand ([programs](../programs/README.md)). Their sessions count in published, linked and failed; `groupDates` is the number of dates added.

What is left out of the sessions it makes:
- services that are paused or ended (resuming one offers the sessions it's missing in the weeks already made, see [service-hold](../service-hold/README.md));
- a session already in Clockify at the same time (for example from a weekly series);
- clients before their **start date**, after their **last day**, or **On hold** or **Discharged**. The manual New draft with recurring sessions follows the same client rules, and a copy of last week or of another draft leaves out clients who have stopped too. A session drafted before the client's last day was entered, or before they were put on hold, stays a draft: publishing refuses it (`client_left`, `client_on_hold`) and it counts as failed.

A session whose therapist is on **approved time off** is still made, but with the status "Therapist time off" and not billed, so someone decides who covers it ([sessions during time off](../therapist-time-off/README.md)). Setting **Mark sessions during time off**, on by default.

A session during its **client's time off** is also made, as cancelled by the client and not billed, when the family said so in time ([client-time-off](../client-time-off/README.md)). Setting **Keep sessions while a client is away**, on by default; off, those are left out.

It is safe to run again: a second run on the same day adds and publishes nothing new. Without Clockify configured it only builds and tops up drafts.

The result of a run: weeks looked at, new draft weeks, sessions added, published, linked, failed, published sessions with warnings now, weeks skipped, and whether Clockify was off.

A recurring session that is [every 2 weeks](../every-two-weeks/README.md) is made in its own weeks only.

Weeks booked by **Repeats**, joined by **Add to recurring sessions**, or left out when booking already have a row for their recurring session, so the job doesn't make them again ([recurring-appointments](../recurring-appointments/README.md)).

Sessions the job made stay linked to their recurring session (`draft_sessions.standing_session_id` and `clockify_entry_id`), which is what lets them be changed together later: editing one in Appointments or a calendar can change the recurring session from that date and every session already made from it ("This and following"), or only the ticked ones ([appointments](../appointments/README.md)); and editing a recurring session can offer to change the sessions already made ([standing-sessions](../standing-sessions/README.md)).

## Data model
`apps/api/migrations/0068_auto_sessions.sql`:
- `clinic_settings.auto_session_weeks` (integer, default 5, 1 to 12).
- `schedule_weeks.made_by_job` (boolean, default false): the job built the week, so the job may publish it.
- Clients' `start_date` is from migration 0067.

The code is `apps/api/src/lib/auto-sessions.ts`: `createDraftWeek`, `topUpWeek` and `publishWeek` are shared with the routes `POST /api/schedule/weeks` and `POST /api/schedule/weeks/:weekStart/publish`, and `runAutoSessions` is what the scheduler calls.

## API
No route of its own. `runAutoSessions({ db, config, clockify }, { triggeredBy })` returns `{ weeks, createdWeeks, added, published, matched, failed, withWarnings, skippedWeeks, clockifyOff, groupDates? }`; the scheduler and Run now button (Scheduled jobs) call it. The setting is read and changed with `GET`/`PUT /api/settings` as `autoSessionWeeks` (`users.manage`).

Also for scoped changes: `GET /api/appointments/:id/series`, `PATCH` and `DELETE /api/appointments/:id` with `scope`, `POST /api/standing-sessions/made` and `apply-made` (see the two pages above).

## Access & audit
- The setting is changed by owners and admins only. The sessions it creates are PHI like any draft session; the result counts hold no client data.
- Audit (ids and counts only, `via: 'job'`, actor = the user who pressed Run now, none for the schedule): `schedule.week_created` (week, source `standing`, counts), `schedule.week_topped_up` (week, added and left-out counts; written only when something was added), `schedule.week_published` (created, matched, failed) and `appointment.created` for each session created in Clockify. Changing the setting is `settings.updated`.

## Notes
- When a recurring session is split by "This and following", the draft rows of the old one on or after the split date (made, removed or not yet in Clockify) move to the new one. The top-up looks for a row of the recurring session in the week, so it adds nothing next to them. Deleting "this and following" ends or removes the recurring session, keeps the draft rows of the deleted sessions (with their Clockify ids, so the job never makes them again) and drops the drafts not in Clockify yet from that date.
- Help: the setting has an ⓘ ("Weeks of sessions ahead").
- A recurring session falls on one day a week, so "already in the week" is by recurring session: moving a draft session to another day does not bring the recurring day back.
- A session already in Clockify when the job looks (for example from a weekly series) is kept in the week as a published row linked to that session, so if it is later deleted or cancelled in Clockify the job doesn't make it again. (A person's own New draft only leaves it out, as before.)
- Sessions on a [clinic holiday](../holidays/README.md) are made with the holiday status, not billed. If the holiday is removed later they stay so: change their status to have them. One made as cancelled for a client's time off stays: removing the time off offers to put it back.
- Tests: `apps/api/test/auto-sessions.test.ts` covers building and publishing N weeks with warnings counted, holidays, start date, last day, on hold and discharged, a session already in Clockify, the second run changing nothing, top-up, a removed session staying removed, Clockify off, a person's draft week topped up but not published, a ready week untouched, and audit rows. `draft-weeks.test.ts` and `publish-weeks.test.ts` cover the shared routes.
