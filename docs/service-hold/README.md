# Service hold

## Overview
A client can pause or end **one service** without touching the others ("ABA on hold until January, then back, but no SLP/OT").

- **Pause** (a client's service, optional return date): the service reads "On hold until <date>". New drafts and *Make sessions ahead* leave its sessions out.
- **End** (a last day): the service stays on the client as "Ended on <date>", so the clinic knows what they used to take. Sessions after that day aren't made. **Bring back** undoes it. Ending a paused service clears the pause.
- **Check before ending:** picking the last day in the End pop-up checks what is still planned after it: booked sessions that haven't happened yet (Clockify), sessions in unpublished drafts, and standing sessions that carry on. If there are any, the pop-up warns and asks "Can these be deleted?" with **End and delete them** or **End, keep them**. Deleting ends the standing sessions on the last day, removes the draft sessions, and deletes the booked sessions through the normal delete (each audited). Needs schedule access for drafts and standing sessions, and delete-session access for booked ones; what you can't do is said in the pop-up. Pausing does not check yet.
- **Reminder:** `RESUME_REMINDER_DAYS` (7) days before a return date, one notification asks someone to confirm with the family and **Resume**. Raised by the daily *Last days* job, and right away when a hold is saved with a date already inside the window.
- **Never automatic:** a hold doesn't end on its date. It stays "confirm and resume" in amber until someone presses Resume (on the service or the notification). Changing the date replaces the reminder.
- Where: the client's **Services** list (Pause / End / Resume / Change date / Bring back, under each service name), and **Notifications** (Resume service).

States: loading, error and no-access come from the client page; the buttons need `clients.edit`, read-only users still see what is paused or ended.

## Data model (`0071_service_hold.sql`)
- `client_services`: `on_hold`, `hold_until` (date, null = unknown), `hold_reminded` (reminder already raised for this hold), `ended_on` (date). Checks: `hold_until` / `hold_reminded` only while on hold; never on hold and ended.
- `notifications`: new kind `service_resume` (client + service, `details = { resumeOn }`); new resolutions `resumed` and `rescheduled`. A removed service closes it as `gone`.
- Shared: `LinkedService.hold` (`{ until }` or null) and `endedOn` (always null for staff services), `serviceHoldSchema`, `serviceEndSchema`, `RESUME_REMINDER_DAYS`. Server: `apps/api/src/lib/service-hold.ts`.

## API
| Route | Permission | Does |
|---|---|---|
| `PUT /api/clients/:id/services/:serviceId/hold` `{ until }` | `clients.edit` | Pause, or change the return date (`until` today or later, or null). `404` if the client doesn't take the service, `400 bad_date` for a past date. Returns the client. |
| `DELETE /api/clients/:id/services/:serviceId/hold` | `clients.edit` | Resume. Closes the reminder as `resumed`. |
| `PUT /api/clients/:id/services/:serviceId/end` `{ endedOn, cleanup? }` | `clients.edit` | End on a day, or `null` to bring it back. `cleanup: true` also ends its standing sessions on that day and removes its unpublished draft sessions after it (needs `schedule.plan`, else 403). Booked sessions are deleted by the app with `POST /api/appointments/bulk-delete`. |
| `POST /api/clients/:id/services/:serviceId/end-preview` `{ endedOn }` | `clients.edit` | `{ standing, drafts, booked, bookedIds, canPlan, canDeleteBooked }`: what is still planned after that day. Counts for what you can't see are 0; `bookedIds` only with `appointments.delete`. |

## Access & audit
- Same permission as the rest of the client's services. Notifications about clients are only listed to users with `clients.read`.
- Audit (ids and flags only, never names or dates): `client.service_held` (`serviceId`, `hasReturnDate`, `changedDate`, `notificationId`), `client.service_resumed`, `client.service_ended` (`ended`, `wasHeld`, and with cleanup `standingRemoved`, `standingEnded`, `draftsRemoved`), `client.service_end_previewed` (counts), `client.resume_reminder` (`serviceId`). The *Last days* run counts `resumeReminders`.

## Notes
- **Drafts:** `lib/auto-sessions.ts` counts a candidate session as `away` (left out) when its service is on hold or the session falls after `ended_on`. The draft message reads "left out: client away or service paused".
- **Not built:** a warning on sessions already in a draft or on the calendar when a service is paused later; the client's care status isn't derived from its services ("Partly on hold" is not shown); the reminder lead time is a constant, not a setting.
- Tests: `apps/api/test/service-hold.test.ts`.
