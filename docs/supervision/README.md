# Supervision

## Overview
How many hours of supervision a client should get a month, next to what they have had. It's a count, nothing more:
- **Needed** follows from the client's [weekly goal](../scheduling-assistant/README.md) for the discipline: a table of weekly hours and hours a month.
- **Recorded** is the supervision hours in Clockify since the 1st. Supervisors record them with a timer as they happen; a running timer counts once it's stopped, and cancelled entries don't.

It isn't booked, isn't part of the weekly goal, and there is **no warning** when it's short. Auto scheduling and proposals never add supervision for a goal ([scenario 8](../auto-scheduling/README.md)).

**Where it shows:** in **Services and weekly goals** (a client's Goals and Services tab), under the discipline: "Supervision in December: 0.75 of 4 h recorded". A goal in sessions of no agreed length has no hours to go by, so only the recorded hours show. A discipline with no supervision service, or no goal now, has no line.

**The table** is under **Settings → Configuration → Scheduling rules**. Each row is "under" or "up to" a number of weekly hours, from few to many; the first that fits counts, and the last line is for more than all of them. Which services are supervision is a [name rule](../name-rules/README.md).

## Data model
`clinic_settings.supervision_hours jsonb` (`apps/api/migrations/0108_supervision_hours.sql`), checked by `supervisionHoursSchema` in `packages/shared/src/supervision.ts`. Nothing is stored per client: both numbers are worked out when read (`apps/api/src/lib/supervision.ts`).

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/clients/:id/agreed-schedule` | `schedule.plan` | `supervision`: per discipline the month, `needed` (null when it can't be told) and `done` |
| `GET` / `PUT /api/settings` | `settings.read` / `users.manage` | `supervisionHours` |

## Access & audit
Reading is part of `client.goals_viewed`. Changing the table writes `settings.updated` with the key only.

## Notes
- The month is the calendar month, clinic time.
- Tests: `apps/api/test/client-goals.test.ts` (hours, the table's edges, cancelled and earlier entries) and `clinic-settings.test.ts`.
