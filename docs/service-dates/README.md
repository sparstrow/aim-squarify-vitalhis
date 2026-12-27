# Therapist services, with dates

## Overview
The services a therapist offers are **kept by hand**, each with an optional **first day** and **last day**. "ABA Direct - Clinic", "- In home" and "- Online" are separate services, so this list also says who works in a clinic, at home or online.

- **Where:** the **Services** tab of a staff profile, and the Staff side pane (List view). The Staff table's Services cell adds and removes services quickly, without dates.
- **Dates:** both days count; empty means no limit. A service past its last day stays on the list as **Ended**. Remove one only when it was a mistake.
- **Sessions never change the list.** The Clockify sync used to add a service after a single session, so one cover made someone an in-home therapist. Now a session for a service that isn't on the list, or is outside its dates, opens a **notification**: **Add to their services** or **Ignore, one-off**. Clients' services are still added from sessions.
- **Regular clients:** each service says how many regular clients the person has for it, linked to the [Clients tab](../caseload/README.md) (Plan schedules). After a service is ended or removed, those clients are named and can be switched from the day after.
- **Coverage** never opens the "booked for a service they don't offer" notification ([session type](../session-type/README.md)).
- **Pickers** (booking, session form, drafts, recurring sessions, caseload switch) list what's offered on the session's date. **Show all** still lists the rest, for coverage. The Slot Finder says "Doesn't offer this service", or on which days when it's only some of them.
- **Warnings, never a refusal:** "The therapist doesn't offer this service", "… offers this service from Jan 15, 2027", "… until Jun 30, 2027". On booking and the session form, the appointments table and Upcoming appointment warnings, drafts and programs, and recurring sessions (also when one runs past the last day).
- **Before saving a change** that leaves sessions out, a pop-up lists the recurring, booked and draft sessions: **Go back** or **Save anyway**. Nothing is moved or cancelled.

Not checked: fees (Settings, name rules), internal time, and therapists whose services were **never** entered. Once someone has had a list, an empty one means they offer nothing.

## Data model (`0086_staff_service_dates.sql`)
- `staff_services.starts_on`, `ends_on` (dates, `NULL` = no limit, start not after end) and `reviewed_at` (when someone last added, dated or removed it).
- `clockify_time_entries.assigned_at`: when a session got its current therapist and service (set on insert, and by a trigger when either changes). Sessions stored before the migration are `NULL` and never open a notification.
- `notifications.kind = 'service_not_offered'` (subject = staff, with `service_id`; `details = { sessions, firstOn, lastOn }`), resolutions `added`, `ignored`, `removed` and `not_used` (the sessions were corrected or cancelled).
- No list was changed by the migration. Rows the sync added before keep `source = 'sessions'` and can still show "needs review".

The rule is `notOffered` in `packages/shared/src/offered-services.ts`; the server loads the lists with `apps/api/src/lib/staff-offers.ts`. The warning kind is `service_not_offered { reason: not_listed | before | ended, date }`.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| PUT | `/api/staff/:id/services` | `staff.edit` or `staff.scheduling` (the assistant) | Body `{ services: [{ id, startsOn, endsOn }] }`, the whole list. Returns the member. With `?preview=true` nothing is saved: returns `{ booked, drafts, standing, sessions }`, the sessions ahead that are offered now and wouldn't be. Booked ones are listed with `appointments.read`, drafts and standing with `schedule.plan`; the counts are always complete. |
| POST | `/api/staff/:id/services/:serviceId/not-offered` | `staff.edit` | Body `{ action: 'add' \| 'ignore' }`. Closes the notification for everyone. `add` puts the service on the list with no dates. `404` when it's already closed. |
| GET | `/api/appointments/edit-options/services` | booking or editing | Takes `date`: `staffOffers` holds what the therapist offers that day (today when left out). |
| POST | `/api/staff-availability/check`, `/check-many` | as before | Return `notOffered` for the session's day, or `null`. |

Pickers get `serviceIds` plus `serviceDates` (only the services that have a date) from the agreed schedule, the recurring sessions options and the caseload.

## Access & audit
- Therapists' services are workforce data. The preview names clients, so it's audited: `staff.services_previewed` with counts only.
- Changes audit `staff.updated` with `{ changed: ['services'], added, removed, dates }`; from a notification `{ via: 'not_offered', review, serviceId, notificationId }`. No names.

## Notes
- Notifications are refreshed on each Clockify sync and when a list is saved. One is open per therapist and service; ignoring it covers the sessions known then, and a later session opens a new one.
- The assistant's connector holds back a booking for a service the therapist doesn't offer until the person says to save it anyway, as with any other warning, and `list_therapists` leaves out ended services and shows first and last days. It can change the list with `change_therapist_services`, which is held back when sessions ahead would be left out.
- One first and one last day per service: when someone starts again, the old dates are replaced. Past sessions show what they did.
- Tests: `apps/api/test/staff-service-dates.test.ts`.
