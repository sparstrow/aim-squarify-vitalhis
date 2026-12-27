# Service hold

## Overview
A client can pause or end **one service** without touching the others ("ABA on hold until January, then back, but no SLP/OT").

- **Pause** (a client's service, optional return date): the service reads "On hold until <date>". New drafts and *Make sessions ahead* leave its sessions out.
- **End** (a last day): the service stays on the client as "Ended on <date>", so the clinic knows what they used to take. Sessions after that day aren't made. **Bring back** undoes it. Ending a paused service clears the pause.
- **Check before pausing or ending:** both pop-ups check what is still planned in the window they cover: for **End**, everything after the last day; for **Pause**, from today until the return day (everything ahead when there is no return day). They look for booked sessions that haven't happened yet (Clockify), sessions in unpublished drafts and, for End only, recurring sessions that carry on. If there are any, the pop-up lists them and asks "What should happen to them?":
  - **Cancel them for the client** (client cancellations): each booked session gets the Session Status for the client cancelling. With **enough notice** (the notice hours or more before it starts, default 24) it's saved as the *status with enough notice*. A session that starts **inside the notice hours** is a *late cancellation*: the pop-up says so, shows (with the cancellation policy on) how many would be billed a fee or covered as free, and **only cancels them if you tick "Cancel the late ones too"**; otherwise they stay booked. The notice is checked again when you save, so a session that has become late in the meantime isn't cancelled by mistake. Fees and free ones then follow the [cancellation policy](../cancellation-policy/README.md) exactly as when the status is changed on a session. Needs permission to edit sessions and the Session Status field set up in Clockify.
  - **Delete them:** removes the booked sessions in Clockify (the normal delete, each audited), the draft sessions in the window, and for End ends the recurring sessions on the last day. Needs delete-session and schedule access.
  - **Keep them for now:** nothing is touched.
  Choosing cancel or delete also removes the draft sessions in the window (and ends the recurring ones when ending); what you can't do is said in the pop-up.
- **Warnings:** a session for a held or ended service gets a warning wherever "Client away" does: **Service on hold until <date>** (or just "on hold") while the service is held, and **Service ended on <date>** for a session after that day, or for a recurring session that still carries on past it. They show on appointments (the warnings list and details), draft sessions, recurring sessions and program sessions, and count as something to check. The booking form (each time of a series) and the edit form show it too, as soon as the client and service are picked, before anything is saved. Warnings only: a make-up can still be booked. Cancelled sessions aren't checked, as before.
- **Reminder:** **Paused service reminder** days (setting `resumeReminderDays`, default 7) before a return date, one notification asks someone to confirm with the family and **Resume**. Raised by the daily *Last days* job, and right away when a hold is saved with a date already inside the window.
- **Never automatic:** a hold doesn't end on its date. It stays "confirm and resume" in amber until someone presses Resume (on the service or the notification). Changing the date replaces the reminder.
- Where: the client's **Services** list (Pause / End / Resume / Change date / Bring back, under each service name), and **Notifications** (Resume service).

States: loading, error and no-access come from the client page; the buttons need `clients.edit`, read-only users still see what is paused or ended.

## Data model (`0073_service_hold.sql`)
- `client_services`: `on_hold`, `hold_until` (date, null = unknown), `hold_reminded` (reminder already raised for this hold), `ended_on` (date). Checks: `hold_until` / `hold_reminded` only while on hold; never on hold and ended.
- `notifications`: new kind `service_resume` (client + service, `details = { resumeOn }`); new resolutions `resumed` and `rescheduled`. A removed service closes it as `gone`.
- Shared: warning kinds `service_held` `{ until }` and `service_ended` `{ endedOn }` (`serviceHeldWarningSchema`, `serviceEndedWarningSchema` in `schedule.ts`, in the draft and standing warnings); `LinkedService.hold` (`{ until }` or null) and `endedOn` (always null for staff services), `serviceHoldSchema`, `serviceEndSchema`. Server: `apps/api/src/lib/service-hold.ts`.

## API
| Route | Permission | Does |
|---|---|---|
| `PUT /api/clients/:id/services/:serviceId/hold` `{ until }` | `clients.edit` | Pause, or change the return date (`until` today or later, or null). `404` if the client doesn't take the service, `400 bad_date` for a past date. Returns the client. |
| `DELETE /api/clients/:id/services/:serviceId/hold` | `clients.edit` | Resume. Closes the reminder as `resumed`. |
| `PUT /api/clients/:id/services/:serviceId/hold` `{ until, cleanup? }` | `clients.edit` | Pause, or change the return date (`until` today or later, or null). `cleanup: true` also removes the unpublished draft sessions before the return day (needs `schedule.plan`, else 403). |
| `PUT /api/clients/:id/services/:serviceId/end` `{ endedOn, cleanup? }` | `clients.edit` | End on a day, or `null` to bring it back. `cleanup: true` also ends its recurring sessions on that day and removes its unpublished draft sessions after it (needs `schedule.plan`, else 403). Booked sessions are deleted by the app with `POST /api/appointments/bulk-delete`. |
| `POST /api/clients/:id/services/:serviceId/end-preview` `{ endedOn }`, `POST …/hold-preview` `{ until }` | `clients.edit` | `{ standing, drafts, booked, bookedLate, bookedIds, lateIds, canPlan, canDeleteBooked, canCancelBooked, noticeHours, statuses: { onTime, late } }`: what is still planned in the window. Counts for what you can't see are 0; the ids only with `appointments.edit` or `appointments.delete`. The cancel itself is `POST /api/appointments/bulk-update` (`changes.status`) and delete is `POST /api/appointments/bulk-delete`: existing, audited paths. |

## Access & audit
- Same permission as the rest of the client's services. Notifications about clients are only listed to users with `clients.read`.
- Audit (ids and flags only, never names or dates): `client.service_held` (`serviceId`, `hasReturnDate`, `changedDate`, `notificationId`, and with cleanup `draftsRemoved`), `client.service_resumed`, `client.service_ended` (`ended`, `wasHeld`, and with cleanup `standingRemoved`, `standingEnded`, `draftsRemoved`), `client.service_plans_previewed` (counts), `client.resume_reminder` (`serviceId`). The *Last days* run counts `resumeReminders`.

## Notes
- **The whole client on hold** is a status, not a paused service: publishing refuses all their drafts ([scheduling-assistant](../scheduling-assistant/README.md)). A draft of one paused service that somebody chose to keep is still published, with its warning.
- **Drafts:** `lib/auto-sessions.ts` counts a candidate session as `away` (left out) when its service is on hold or the session falls after `ended_on`. The draft message reads "left out: client away or service paused".
- **Settings:** the notice hours (default 24) and the two cancellation statuses live in the cancellation policy (`statusBilling.noticeHours`, `clientCancelStatus`, `clientLateStatus`; **Settings → Cancellations → Client cancellations**). Older saved policies get the defaults.
- **Booking checks:** `POST /api/staff-availability/check` and `check-many` now return `serviceHold` (`service_held` / `service_ended` or null; `check-many` needs `projectId` and `service`). Matches the service by name within the client's workspace, like the rest of the session checks.
- **Not built:** the client's care status isn't derived from its services ("Partly on hold" is not shown); the reminder lead time is a constant, not a setting.
- Sessions already cancelled (status, cancellation fee service or tag) aren't listed again by the check.
- Checked in the demo clinic in the browser: pause with cancel (incl. late ones), end with cancel, the reminder and Resume, and the Settings card. The screenshots in the guide come from it.
- Tests: `apps/api/test/service-hold.test.ts`.
