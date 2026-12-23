# Client time off

Plan: [scheduling-plan.md](../scheduling-plan.md) (the first step after the scheduling assistant).

## Overview
Days, or part of one day, a client is away ("we're away the week of Mar 15", "no session Tuesday after 3"). The scheduling team records it once; families don't sign in.

- **Where it's entered:** the client's **Agreed schedule** (the profile's **Availability** tab, beside Client availability, or the side sheet from the Client view), in a **Time off** section under the recurring sessions. Add, change or remove; upcoming and current entries only (past ones aren't listed).
- **Fields:** first and last day; **Part of the day** (typed from / to, quarter hours, or **Until end of day**), only for a single day; a **reason** (*Vacation*, *Sick*, *School / activity*, *Other*); an optional short **note** for the team, never clinical details.
- **What it does:**
  - **New drafts** (any source: recurring sessions, last week, another draft) leave out sessions that fall in it. The "Draft started" message says how many: "1 left out: client away".
  - **Checks** warn, never refuse (a make-up can still be booked): "Client away then (Vacation)" on draft sessions (red outline, to-check count), on recurring sessions (next date), in the booking list per session, and in the session edit form.
  - **Client view and the profile's Schedule tab** (day, week, month and agenda): the away days show **Away** in the client's cells or day headers (whole days hatched; part days "Away 1:00 PM – end of day"). A client with time off that week stays listed with "Only clients with sessions" on.
  - **Goals:** in a week with client time off, a goal that's short reads **Away** with a plane icon instead of "4 of 6 h" (the tooltip still gives what's booked).

States: the section shows loading and error with the rest of the agreed schedule, an empty state ("No time off coming up"), and needs `schedule.plan` (no access otherwise).

## Data model
`client_time_off` (migration 0030): `client_id`, `starts_on`, `ends_on` (inclusive), `start_time` / `end_time` (both or neither; only on a single day; start before end, `24:00` for end of day), `reason` (`vacation` / `sick` / `school` / `other`), `note` (≤ 200), `created_by`, `updated_by`, timestamps, `deleted_at` (soft delete). Index on `(client_id, starts_on, ends_on)` for live rows.

Shared (`packages/shared/src/schedule.ts`): `clientTimeOffSchema`, `clientTimeOffInputSchema`, `clientAwaySchema` (dates and times only), `clientAwayAt` (does an entry cover a date and time span), `CLIENT_AWAY_REASON_LABELS`, and the `client_away` warning kind in the recurring and draft warnings. Server helpers: `apps/api/src/lib/client-time-off.ts`.

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/clients/:id/agreed-schedule` | `schedule.plan` | Now also returns `timeOff` (not ended yet, by first day). |
| `POST /api/clients/:id/time-off` | `schedule.plan` | Add (201). Returns the agreed schedule. `400` for bad dates or times, `404` for an unknown client. |
| `PUT /api/clients/:id/time-off/:timeOffId` | `schedule.plan` | Change. `404` when it's gone. |
| `DELETE /api/clients/:id/time-off/:timeOffId` | `schedule.plan` | Soft delete. |
| `POST /api/calendar/query` | sessions read | Now returns `clientAway` for the clients shown, in the range: client id, dates and times only (no reason or note). |
| `POST /api/staff-availability/check-many`, `/check` | booking / editing | Each result now has `clientAway` (yes or no) when the client is known (`projectId` sent, or the session's project). |
| `POST /api/schedule/weeks` | `schedule.plan` | Returns `away`: sessions left out because the client was away. |

## Access & audit
- Seeing and changing time off needs `schedule.plan` (Owner, Admin and Scheduler by default). The calendar and booking forms only get the dates and times, never the reason or note.
- Audit (ids and counts only; never the note): `client.time_off_created` (time off id, days, part day or not), `client.time_off_updated` (id, changed field names), `client.time_off_deleted` (id). `client.goals_viewed` now counts `timeOff`; `calendar.viewed` counts `clientAway`; `schedule.week_created` counts `away`.

## Notes
- Tests: `apps/api/test/client-time-off.test.ts` covers access, validation, whole and part days, the audit metadata (no note), past entries left out, the standing warning, a new draft leaving a session out and a draft session warned, the booking check, the calendar's away dates without the reason, and change and soft delete.
- Changing time off refreshes the Client view and open drafts. A draft made before the time off was added keeps its sessions, with a "Client away" warning to fix.
- The session chip outline on the calendars doesn't change for client time off: the cell's "Away" shows it.
