# Dyads

## Overview
A **dyad** is one therapist with two clients at the same time. Each client's profile (Overview, and the client side pane) has **Can be in a dyad**: Yes, No (the parents said no), No (a clinician said no), or Not set. Not set never counts as Yes.

Two sessions on one therapist are a dyad when the clients are different, both Yes, both therapist (or both therapist assistant) sessions, at the same location (or one has none), one lasts the whole of the other, and there are never three at once. Everything else is a double-booking; if a different client pairing involves someone marked No, the warning also says who refused. Warnings only: nothing is blocked.

| Where | Dyad | Refused |
|---|---|---|
| Standing sessions, agreed schedule | a "Dyad" note, not counted under To check | "Therapist double-booked" plus "Can't be a dyad" |
| Week drafts | a "Dyad" note | the same, on the draft session |
| Booking and editing a session | a "Dyad" note instead of "Already has a session then" | the warning plus who said no |
| Schedule proposals | "Dyad" on the session, not "Already booked then" | "Already booked then" |
| [Sick-day cover](../sick-day-cover/README.md) | suggested when nobody is free | never suggested |

## Data model
`clients.dyad` (migration `0053_client_dyad.sql`): `yes`, `no_parents`, `no_clinician`, or null. Ours only, never sent to Clockify. The rules are `pairing()` in `packages/shared/src/dyad.ts`, used by every check above.

## API
| Route | Permission | Does |
|---|---|---|
| `PUT /api/clients/:id/dyad` | `clients.edit` | `{ dyad }` (null = not set). Returns the client. |

`GET /api/clients/:id` includes `dyad`. The booking checks (`POST /api/staff-availability/check` and `check-many`) return `dyad`: `"ok"`, a list of who refused, or null.

## Access & audit
- Changing it writes `client.updated` with `{ changed: ['dyad'] }` (not the value).
- The checks say only "dyad" or who refused: they name no other client. Sick-day cover does name them (it needs `schedule.plan`) and counts them in its audit event.

## Notes
- The Slot Finder and Recommend schedule don't offer dyads: a therapist booked then is still "Already booked".
- Room space already counted a dyad as one session (same therapist).
- Knowledge center: *Set who can be in a dyad* (`dyads`).
- Tests: `apps/api/test/dyad.test.ts`.
