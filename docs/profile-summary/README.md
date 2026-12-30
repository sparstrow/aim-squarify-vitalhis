# Profile summary

## Overview
A **Summary** card at the top of **Overview** on client and staff profiles: the profile in plain English, one short line per topic. Clicking a line opens the tab it comes from.

It is written by fixed rules, never by AI: every sentence is a fact on the profile, it costs nothing, and nothing leaves the app.

| Line | Client | Therapist |
|---|---|---|
| Who they are | status, start date, age (current clients), last day if passed, services, paused services | job title, time at the clinic, experience, services, booking status, status note |
| Usual week | recurring sessions, days said together (`schedule.plan`) | how many recurring sessions run a week, the hours and days, and how many start later (`schedule.plan`) |
| Working hours | – | the schedule in effect today, and when it changes |
| This week | sessions and hours, each weekly goal, the next session going ahead | sessions and hours against the weekly goal, today's, cancelled ones |
| Clients | – | regular clients, and those being handed over (`schedule.plan`) |
| Coming up | time off, therapists starting or stopping, services ending, last day | time off (and whether it's approved), last day |
| Needs a look | a therapist who left, appointments with warnings, recurring sessions to check, services to review, services with no therapist picked (named), recurring sessions with no location or room (how many), other missing information | clients still needing someone else, warnings, recurring sessions to check, time off sessions to decide, new hours waiting, services to review, missing information |
| Keep in mind | notice before a change, only these therapists, therapists to avoid, siblings, session days, dyad | clients to avoid (`clients.read`), one location a day |
| Latest note | the newest valid note, as written | the same |

- The lines are read in this order: Needs a look, Keep in mind, This week, Coming up, Usual week, Working hours and Clients (therapists), Who they are, Latest note (`SUMMARY_ORDER` in `client-profile.tsx` and `staff-profile.tsx`).
- Beside the title are buttons for what is waiting on another tab. On a therapist they use the same counts as the sentence (`staffToCheck`).
- A line with nothing to say is left out. So is a line the reader has no access to: it never reads as "none".
- "Nothing right now." under *Needs a look* shows only when the warnings were read.
- A pair kept apart is named, never the reason.

## Data model
None. The rules are `clientSummary` and `staffSummary` in `packages/shared/src/profile-summary.ts` (pure functions); the card is `apps/web/src/components/profile-summary.tsx`.

## API
No route of its own: it is written in the browser from what the profile reads. `GET /api/clients/:id` gained:
- `thisWeek`: this week's sessions (Monday to Sunday, clinic time) that have an end: service, minutes and whether cancelled. Ones marked as the therapist's time off are left out.
- `nextGoingAheadAt`: the next session that isn't cancelled or during its therapist's time off. (`nextSessionAt` counts those.)

A staff Overview now also reads the caseload (`schedule.plan`) and the clients to avoid (`clients.read`), which their own tab read before.

## Access & audit
Each read keeps its own permission check and audit event (`client.viewed`, `calendar.viewed`, the caseload, exclusions and notes reads). Nothing new is audited.

## Notes
- Supervision this month isn't in the Summary: it's a count for supervisors, with no warning when it's short.
- Weekly goals count cancelled sessions, as Client view does; the sentence says when it did.
- A recurring session that is every 2 weeks says so, with its next date, and counts for half in a therapist's hours a week. A goal for 2 weeks counts both weeks (`otherWeek`).
- Names never decide a pronoun: it always says "they".
- Adding something to a profile? Add its sentence here too, with a test in `apps/api/test/profile-summary.test.ts`.
- Not included: price group and rates, and any shortening of notes. An AI "Summarize the notes" button was left for later, until the AI runs on a service covered for client information ([Ask VitalHIS](../ai-chat/README.md)).
