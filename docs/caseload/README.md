# Therapist caseload and switching clients

## Overview
Some services belong to one person: a client's **ABA Supervision** is done by their supervisor and nobody else. That is the therapist listed on the service with **Only them** ([client-flags](../client-flags/README.md)). This feature adds what happens when that person changes:

- **Staff profile → Clients tab:** the clients a therapist is listed for, per service, with who takes over and from when.
- **Switch clients:** tick clients, pick the day the new therapist starts, and one therapist for all or one each. The current therapist stays on until the day before. Opened from a last day it starts the day after it.
- **Entering a last day** says how many clients have only that therapist, and offers the switch after saving.
- **When a therapist has left** (inactive, or past their last day) and nobody is set to take over, the client's **Overview** shows a red issue naming the service, who left and when, with **Choose who takes over**. It is also in **Missing info** on the Clients table as *Replacement therapist*.

| Situation | Shows |
|---|---|
| A session with the old therapist after the switch day, or with the new one before it | "Client keeps their therapist" on the standing, draft or booked session |
| A switch is planned but its day hasn't come | No issue on the client; both names with their dates on the service |
| The one taking over has left too | The issue again, naming them |
| The new therapist is on the avoid list, breaks the gender rule, or leaves before the day | Named beside the client; nothing is saved until someone else is picked |
| Client stopped service, service ended, or the therapist is listed without Only them | No issue |

### Sessions still planned with the old therapist
The pop-up lists them per client (booked, how many are inside the notice hours, standing, in drafts) and asks:

| Choice | Standing and draft sessions | Booked sessions |
|---|---|---|
| Give them to the new therapist (default) | Move, same day and time, and are checked like any other | Stay, flagged |
| Remove them | Standing sessions end the day before; drafts are removed | Deleted, in Clockify too (needs `appointments.delete`; otherwise they stay, flagged) |
| Leave them | Stay, flagged | Stay, flagged |

The list is made again when saving, so sessions booked in the meantime are included.

## Data model
`0076_service_staff_dates.sql` adds `starts_on` and `ends_on` (inclusive, empty = no limit) to `client_service_staff`. A switch ends the old row the day before and adds one for the new therapist from the day, with the same `keep`. Every reader asks "who is kept **on this date**" (`keptFor(..., on)`, `staffRowOnSql` in `apps/api/src/lib/client-flags.ts`). The rules are in `apps/api/src/lib/caseload.ts`; who has left is `therapistLeftFrom` in `client-missing.ts`.

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/staff/:id/caseload` | `schedule.plan` | The therapist's clients per service, and who else offers those services (active and bookable). |
| `POST /api/staff/:id/caseload/switch-preview` | `schedule.plan` | `{ from, items: [{ clientId, serviceId, toStaffId }] }` (up to 200): sessions still planned and any refusal, per client. |
| `POST /api/staff/:id/caseload/switch` | `schedule.plan` | The same plus `sessions: 'move' \| 'delete' \| 'keep'`. All or nothing; 409 `switch_refused` or `not_on_caseload`. Booked sessions are deleted afterwards through `POST /api/appointments/bulk-delete`. |

`GET /api/clients/:id` includes `therapistLeft`; `PUT /api/staff/:id/details` returns `lastDayEffects.clientsToHandOver`.

## Access & audit
- `staff.caseload_viewed` `{ count }`, or `{ preview, from, count, booked }`. One `client.therapist_switched` per client: ids, the day, the choice and counts, never names.
- Client ids are sent in request bodies, never in a URL.

## Notes
- A booked session's therapist can't be changed in bulk: change each from the calendar.
- Knowledge center: *Switch a therapist's clients to someone else* (`switch-clients`).
- Tests: `apps/api/test/caseload.test.ts`.
