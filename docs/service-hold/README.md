# Service hold

## Overview
A client can pause or end **one service** without touching the others ("ABA on hold until January, then back, but no SLP/OT").

- **Pause** (a client's service, a first day, optional return date): the service reads "On hold from <date> until <date>". The first day can be ahead (sessions before it stay) or past (entered late). New drafts and *Make sessions ahead* leave out its sessions from that day.
- **A series, kept as history:** every pause is a row with its first day and the actual first day back. Ones that are over are listed under "earlier pauses" below the service. Pauses can't overlap: once one has a first day back, **Pause again** adds the next.
- **End** (a last day): the service stays on the client as "Ended on <date>", so the clinic knows what they used to take. Sessions after that day aren't made. **Bring back** undoes it. Ending a service, or taking it off the client, stops a pause going on (kept as history) and takes off the ones ahead.
- **Check before pausing or ending:** both pop-ups check what is still planned in the window they cover: for **End**, everything after the last day; for **Pause**, from its first day (today at the earliest) until the return day (everything ahead when there is no return day). They look for booked sessions that haven't happened yet (Clockify), sessions in unpublished drafts and, for End only, recurring sessions that carry on. If there are any, the pop-up lists them and asks "What should happen to them?":
  - **Cancel them for the client** (client cancellations): each booked session gets the Session Status for the client cancelling. With **enough notice** (the notice hours or more before it starts, default 24) it's saved as the *status with enough notice*. A session that starts **inside the notice hours** is a *late cancellation*: the pop-up says so, shows (with the cancellation policy on) how many would be billed a fee or covered as free, and **only cancels them if you tick "Cancel the late ones too"**; otherwise they stay booked. The notice is checked again when you save, so a session that has become late in the meantime isn't cancelled by mistake. Fees and free ones then follow the [cancellation policy](../cancellation-policy/README.md) exactly as when the status is changed on a session. Needs permission to edit sessions and the Session Status field set up in Clockify.
  - **Delete them:** removes the booked sessions in Clockify (the normal delete, each audited), the draft sessions in the window, and for End ends the recurring sessions on the last day. Needs delete-session and schedule access.
  - **Keep them for now:** nothing is touched.
  Choosing cancel or delete also removes the draft sessions in the window (and ends the recurring ones when ending); what you can't do is said in the pop-up.
- **Warnings:** a session for a held or ended service gets a warning wherever "Client away" does: **Service on hold until <date>** (or just "on hold") on the days it's paused (a recurring session also says from when, if the pause is ahead), and **Service ended on <date>** for a session after that day, or for a recurring session that still carries on past it. They show on appointments (the warnings list and details), draft sessions, recurring sessions and program sessions, and count as something to check. The booking form (each time of a series) and the edit form show it too, as soon as the client and service are picked, before anything is saved. Warnings only: a make-up can still be booked. Cancelled sessions aren't checked, as before.
- **Reminder:** **Paused service reminder** days (setting `resumeReminderDays`, default 7) before a return date, one notification asks someone to confirm with the family and **Resume**. Never before the pause has started. Raised by the daily *Last days* job, and right away when a hold is saved with a date already inside the window.
- **Never automatic:** a pause doesn't end on its return date. It stays "confirm and resume" in amber until someone presses **Resume** (on the service or the notification) and picks the first day back, which can be ahead. **Change dates** opens it again and replaces the reminder. **Remove pause** takes off one that hasn't started.
- Where: the client's **Services** list (Pause and End in the **…** menu on its row; Resume / Set first day back / Change dates / Remove pause / Bring back under its name), and **Notifications** (Resume service).

States: loading, error and no-access come from the client page; the buttons need `clients.edit`, read-only users still see what is paused or ended.

## Data model (`0073_service_hold.sql`, `0103_service_pauses.sql`)
- `client_service_pauses`: one row per pause: `starts_on`, `expected_back` (null = unknown), `resumed_on` (first day back; null = open), `reminded`, `service_ended` (it closed because the service ended). It covers `starts_on` up to, not including, `resumed_on`. At most one open per service. 0103 filled it from the audit log and what was paused then.
- One rule says whether a service is off on a day: `serviceOffSql` in SQL, `serviceOffAt` / `serviceOffAhead` in code.
- `client_services`: `ended_on` (date). `on_hold`, `hold_until` and `hold_reminded` are no longer read; a later migration can drop them.
- `notifications`: new kind `service_resume` (client + service, `details = { resumeOn }`); new resolutions `resumed` and `rescheduled`. A removed service closes it as `gone`.
- Shared: warning kinds `service_held` `{ until, from? }` and `service_ended` `{ endedOn }` (`serviceHeldWarningSchema`, `serviceEndedWarningSchema` in `schedule.ts`, in the draft and standing warnings); `LinkedService.pauses` (oldest first, empty for staff services) and `endedOn` (always null for staff services), `servicePauseSaveSchema`, `servicePauseResumeSchema`, `serviceEndSchema`. Server: `apps/api/src/lib/service-hold.ts`.

## API
| Route | Permission | Does |
|---|---|---|
| `POST /api/clients/:id/services/:serviceId/pauses` `{ from, until, cleanup? }` | `clients.edit` | Pause. `until` is after `from` and today or later, or null. `409 pause_overlaps` when another pause is open or later. `cleanup: true` also removes the unpublished draft sessions in the pause (needs `schedule.plan`, else 403). Returns the client. |
| `PUT …/pauses/:pauseId` `{ from, until, cleanup? }` | `clients.edit` | Change its dates; it's open again. |
| `POST …/pauses/:pauseId/resume` `{ on }` | `clients.edit` | The first day back. Closes the reminder as `resumed`. The day the pause starts takes it off (soft delete). |
| `PUT /api/clients/:id/services/:serviceId/end` `{ endedOn, cleanup? }` | `clients.edit` | End on a day, or `null` to bring it back. `cleanup: true` also ends its recurring sessions on that day and removes its unpublished draft sessions after it (needs `schedule.plan`, else 403). Booked sessions are deleted by the app with `POST /api/appointments/bulk-delete`. |
| `POST /api/clients/:id/services/:serviceId/end-preview` `{ endedOn }`, `POST …/hold-preview` `{ from, until }` | `clients.edit` | `{ standing, drafts, booked, bookedLate, bookedIds, lateIds, canPlan, canDeleteBooked, canCancelBooked, noticeHours, statuses: { onTime, late } }`: what is still planned in the window. Counts for what you can't see are 0; the ids only with `appointments.edit` or `appointments.delete`. The cancel itself is `POST /api/appointments/bulk-update` (`changes.status`) and delete is `POST /api/appointments/bulk-delete`: existing, audited paths. |

## Access & audit
- Same permission as the rest of the client's services. Notifications about clients are only listed to users with `clients.read`.
- Audit (ids and flags only, never names or dates): `client.service_held` (`serviceId`, `pauseId`, `startsLater`, `hasReturnDate`, `changedDate`, `notificationId`, and with cleanup `draftsRemoved`), `client.service_resumed` (`pauseId`, `removed`), `client.service_ended` (`ended`, `wasHeld`, and with cleanup `standingRemoved`, `standingEnded`, `draftsRemoved`), `client.service_plans_previewed` (counts), `client.resume_reminder` (`serviceId`). The *Last days* run counts `resumeReminders`.

## Notes
- **The whole client on hold** is a status, not a paused service: publishing refuses all their drafts ([scheduling-assistant](../scheduling-assistant/README.md)). A draft of one paused service that somebody chose to keep is still published, with its warning.
- **Drafts:** `lib/auto-sessions.ts` counts a candidate session as `away` (left out) when its service is on hold or the session falls after `ended_on`, or the client has stopped by then. The draft message reads "left out: client away or stopped, or service paused".
- **Settings:** the notice hours (default 24) and the two cancellation statuses live in the cancellation policy (`statusBilling.noticeHours`, `clientCancelStatus`, `clientLateStatus`; **Settings → Cancellations → Client cancellations**). Older saved policies get the defaults.
- **Booking checks:** `POST /api/staff-availability/check` and `check-many` now return `serviceHold` (`service_held` / `service_ended` or null; `check-many` needs `projectId` and `service`). Matches the service by name within the client's workspace, like the rest of the session checks.
- **Not built:** the client's care status isn't derived from its services ("Partly on hold" is not shown); the reminder lead time is a constant, not a setting.
- Sessions already cancelled (status, cancellation fee service or tag) aren't listed again by the check.
- Checked in the demo clinic in the browser: pause with cancel (incl. late ones), end with cancel, the reminder and Resume, and the Settings card. The screenshots in the guide come from it.
- Tests: `apps/api/test/service-hold.test.ts`.
