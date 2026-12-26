# Auto scheduling

The aim is a week that plans itself, with a person only checking it. It gets there step by step: every scenario the team meets and confirms becomes a rule here (the *Auto scheduling* rule in `CLAUDE.md`).

## Overview
On a week's draft (Staff view, Client view or a profile's Schedule tab), **Recommend** offers up to **three options**. Each lists every change before anything is saved: what it was, what it becomes and why. **Use this option** changes the draft. **Undo recommendation** in the same bar puts it back in one click. Nothing goes to Clockify until somebody publishes.

- **For:** the whole clinic, one client or one therapist (from their profile).
- **Works on:** draft sessions with a problem, and clients short of their weekly goal. A session without a problem is never changed (the user's decision, 2026-12-26). Never a session in Clockify, a recurring session or a profile.
- **Fixed rules, not AI:** the same draft gives the same options. No client data leaves the app.

| Option | Puts first |
|---|---|
| **Fewest changes** | The same day and time with another therapist, before another time |
| **Familiar therapists** | Therapists the family prefers or who have seen the client, even if the time changes |
| **Even hours** | Therapists under their weekly hours goal, then the least booked |

Options that come to the same changes are shown once.

**How it finds them** (`apps/api/src/lib/auto-schedule.ts`)
1. It loads the week once, then tries changes in memory with the draft's own checks (`prepareDraftChecks` in `draft-checks.ts`), so it can't disagree with the warnings.
2. The session with the fewest possible therapists goes first. For each, it tries the best place first and takes the first one that solves the problem.
3. Then it fills weekly goals that fall short.
4. What it can't solve is listed with the reason.

**What it never does**
- Add a warning, to that session or any other. The one exception is the reminder to tell the family first, which is shown on the change.
- Suggest a therapist who hasn't got the service on their list, has no weekly hours filled in, would go over their maximum hours, or is promised to another client then (a recurring session not drafted yet, or a proposal's hold).
- Try another time when it isn't known when the client can come (their Availability tab), or for a client with two therapists at once.
- Bring back a slot somebody removed from this week, or change something that has already started.

## Scenarios
**Confirmed** means the user said the rule is right. "First version" ones were in the design the user went ahead with, and still need a yes one by one. Each built scenario has a test with its number in `apps/api/test/auto-schedule.test.ts`.

| # | Scenario | What it does | Confirmed | Built |
|---|---|---|---|---|
| 1 | The therapist is on approved time off | Another therapist who fits, at the same time first. Time off that isn't approved yet is left to a person | First version | Yes |
| 2 | A client has less drafted than their weekly goal | Adds sessions inside the times they can come, on days without that service first, at their usual start time. Counts what's in Clockify and recurring sessions not drafted yet | First version | Yes |
| 3 | A double-booked therapist, outside hours, a full room, travel time, or another warning about the therapist or time | Another room if only the room is full, else another therapist or time without a problem | First version | Yes |
| 4 | The clinic is closed that day | Another day that week when the client can come, else listed | First version | Yes |
| 5 | *Only them*, and none of those therapists is free | Not replaced: listed | First version | Yes |
| 6 | The client is away, or the service is paused or ended | The session is left out. A client away any day that week isn't given extra sessions | First version | Yes |
| 7 | Nobody is free, but two clients could be a dyad | Never made into a dyad by itself. Suggesting it isn't built | First version | Partly |
| 8 | Two therapists with one client at once, such as supervision during ABA | Neither is moved, and it's listed. If one of the two therapists is away, only that one is replaced, at the same time | **To ask**: is supervision during a session always fine? Then the warning itself could go | Yes, the careful way |
| 9 | Only siblings' pick-up or therapy days don't fit | Left as it is, because the time itself works | **To ask** | Yes |

## Data model (`apps/api/migrations/0098_schedule_recommendations.sql`)
`schedule_recommendations`: `week_id`, `strategy`, `client_id` or `staff_id` (when for one person), `changes` (jsonb: `[{ id, kind: change | add | remove, before, after }]`, with staff id, day, start, minutes, location and room), `created_by`, `undone_at`, `undone_by`. PHI. Options themselves are never stored.

## API
All `schedule.plan`. Shapes in `packages/shared/src/auto-schedule.ts`.

| Method | Path | Notes |
|---|---|---|
| POST | `/api/schedule/weeks/:weekStart/recommend` `{ person? }` | The options. Saves nothing. `409 week_ready` |
| POST | `/api/schedule/weeks/:weekStart/recommend/apply` `{ person?, strategy, signature }` | Works the option out again under a lock on the week. `409 draft_changed` when the result isn't what was shown, `409 publish_running` |
| POST | `/api/schedule/weeks/:weekStart/recommend/:id/undo` | Puts back what it changed. Returns `restored` and `kept` (changed by hand or published since, so left alone). Newest first: `409 nothing_to_undo` otherwise |

`GET /api/schedule/weeks/:weekStart` returns `undo`: the newest recommendation that can still be undone.

## Access & audit
- `schedule.recommendation_viewed` (problems, options), `schedule.recommendation_applied` (option, counts of changed, added, removed and unsolved), `schedule.recommendation_undone` (restored, kept). Ids and counts only.
- Applying needs only `schedule.plan`: it's the same as changing the draft by hand.

## Notes
- It's only as good as what's filled in: weekly goals, when clients can come, therapists' hours and the services they offer.
- A test week of 400 sessions, nearly all with a problem, took 8.5 seconds. A normal week has far fewer.
- The assistant has no tool for it, as for every change to a draft week ([assistant-connector](../assistant-connector/README.md)).
- **Could be settings** if the clinic wants to change them: the half-hour steps between times tried, and how strongly each option prefers a familiar therapist over the same time.
- **Next, when confirmed:** suggesting dyads (7), running by itself after *Make sessions ahead*, and learning from changes people make by hand.
