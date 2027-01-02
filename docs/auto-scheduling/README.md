# Auto scheduling

The aim is a week that plans itself, with a person only checking it. It gets there step by step: every scenario the team meets and confirms becomes a rule here (the *Auto scheduling* rule in `CLAUDE.md`).

## Overview
On a week's draft (Staff view, Client view or a profile's Schedule tab), **Recommend** offers up to **three options**. Each lists every change before anything is saved: what it was, what it becomes and why. **Use this option** changes the draft. **Undo recommendation** in the same bar puts it back in one click. Nothing goes to Clockify until somebody publishes.

- **For:** the whole clinic, one client or one therapist (from their profile).
- **First the recurring sessions:** what the family and the therapist agreed comes before everything else (the user's decision, 2026-12-26). Missing ones are added, and in a double booking the session that isn't a recurring one moves.
- **Then:** draft sessions with a problem, and clients short of their weekly goal. A session without a problem is never changed (the user's decision, 2026-12-26). Never a session in Clockify, a recurring session or a profile.
- **Fixed rules, not AI:** the same draft gives the same options. No client data leaves the app.

| Option | Puts first |
|---|---|
| **Fewest changes** | The same day and time with another therapist, before another time |
| **Familiar therapists** | Therapists the family prefers or who have seen the client, even if the time changes |
| **Even hours** | Therapists under their weekly hours goal, then the least booked |

Options that come to the same changes are shown once.

**How it finds them** (`apps/api/src/lib/auto-schedule.ts`)
1. It loads the week once, then tries changes in memory with the draft's own checks (`prepareDraftChecks` in `draft-checks.ts`), so it can't disagree with the warnings.
2. It adds the recurring sessions the week doesn't have, as agreed (`loadAgreedRows` in `draft-rows.ts`). A copied session, or one in Clockify, counts as the recurring one of that client, service and day, so nothing is doubled.
3. Then the problems: sessions that aren't as agreed first, so they make room for those that are, then the ones the fewest therapists could take. For each, it tries the best place first and takes the first one that solves the problem.
4. Then it fills weekly goals that fall short (one per discipline: with the service they have most, else another one that counts towards it).
5. What it can't solve is listed under **Still to check**, with the reason.

**What it never does**
- Add a warning, to that session or any other. Two exceptions: the reminder to tell the family first, which is shown on the change, and a missing recurring session, which is added even when its therapist is away. That is then solved, or listed.
- Suggest a therapist who hasn't got the service on their list, has no weekly hours filled in, would go over their maximum hours, or is promised to another client then (a proposal's hold, or, when it works for one person, somebody else's recurring session not drafted yet).
- Try another time when it isn't known when the client can come (their Availability tab), or for a session somebody else joins (an assistant or a supervisor).
- Bring back a session or a slot somebody removed from this week, or change something that has already started.

## Scenarios
**Confirmed** means the user said the rule is right. "First version" ones were in the design the user went ahead with, and still need a yes one by one. Each built scenario has a test with its number in `apps/api/test/auto-schedule.test.ts`.

| # | Scenario | What it does | Confirmed | Built |
|---|---|---|---|---|
| 1 | The therapist is on approved time off | Another therapist who fits, at the same time first. Time off that isn't approved yet is left to a person | First version | Yes |
| 2 | A client has less drafted than their weekly goal for a discipline | Counts all its services together. Adds sessions of the service they have most, or of another one when nothing fits, inside the times they can come, on days without it first, at their usual start time. Counts what's in Clockify and the recurring sessions, which are added first (10) | One goal per discipline: **Yes**, 2026-12-28. The rest: first version | Yes |
| 3 | A double-booked therapist, outside hours, a full room, travel time, or another warning about the therapist or time | Another room if only the room is full, else another therapist or time without a problem | First version | Yes |
| 4 | A session that isn't recurring is on a day the clinic is closed | Another day that week when the client can come, else listed. A recurring one: see 17 | First version | Yes |
| 5 | *Only them*, and none of those therapists is free | Not replaced: listed | First version | Yes |
| 6 | The client is away | A recurring session stays on the schedule, as cancelled by the client ([client time off](../client-time-off/README.md)); the therapist is free then and nothing is made up. Told with less notice than the cancellation policy asks: listed, a person decides. A session added by hand, or a paused or ended service: left out | **Yes**, 2026-12-26 (paused or ended service: first version) | Yes |
| 7 | Nobody is free, but two clients could be a dyad | Never made into a dyad by itself. Suggesting it isn't built | First version | Partly |
| 8 | Supervision during an ABA session (the supervisor comes in and observes) | Fine: no warning anywhere, and it isn't moved. Never added for a weekly goal: supervision is recorded with a timer, and only [counted by month](../supervision/README.md). A recurring one that is missing is put inside one of the client's ABA sessions. The therapist is away: only that one is replaced, at the same time. Which services are supervision is a setting. Any other two therapists at once: neither is moved, and both are listed | **Yes**, 2026-12-26; not added for a goal: **Yes**, 2026-12-28 | Yes |
| 9 | Only siblings' pick-up or therapy days don't fit | Left alone. The session keeps its warning and is always under **Still to check**, to review and fix by hand | **Yes**, 2026-12-26 | Yes |
| 10 | The week doesn't have a recurring session | Added first, as agreed, also when somebody is away then: the client (6) or the therapist (1). On a closed day it's added as a holiday (17). Not one a person took off that week: **Add missing recurring** on a profile brings that back | **Yes**, 2026-12-26 | Yes |
| 11 | A recurring session and another one are in each other's way | The other one moves. If there is no place for it, both are listed and the recurring one stays | **Yes**, 2026-12-26 ("recurring first") | Yes |
| 12 | A session was moved from its recurring day, time or therapist, and has a problem there | Back to what was agreed when that works, before anything else is tried | Follows from "recurring first"; not asked by itself | Yes |
| 13 | Supervision with no session of the client at the same time | Fine: the supervisor does the paperwork later. No warning, and it isn't moved | **Yes**, 2026-12-26 | Yes |
| 14 | A therapist is off, another accepts to cover and then cancels, and a third covers | Only **time off** makes someone unavailable: a cancellation alone leaves their time open, for this session (last in the list, marked as having cancelled it) and for others. The session asks for a decision again, on the original and on the cancelled cover. Handled where cover is decided ([therapist time off](../therapist-time-off/README.md)), as Recommend changes drafts only | **Yes**, 2026-12-26 | Yes, test in `time-off-sessions.test.ts` |
| 15 | A draft session after the client's last day, or of a client on Stopped service | Left out, never moved to another day. The recurring session itself stays on the profile as a record | Never published: **Yes**, 2026-12-26. Leaving it out here follows from that; not asked by itself | Yes |
| 16 | A draft session of a client whose status is On hold | Left out. The recurring session stays on the profile, and is made again once they're Active | Never published: **Yes**, 2026-12-27. Leaving it out here follows from that; not asked by itself | Yes |
| 17 | A recurring session is on a day the clinic is closed | It stays there as a [holiday](../holidays/README.md): holiday status, not billed, and the therapist is free. It isn't moved, and no other session is moved to that day to solve a problem. Nothing is made up elsewhere in the week | Stays as a holiday: **Yes**, 2026-12-27. Nothing made up: follows from that; not asked by itself | Yes |
| 18 | A therapist cancels a session, with or without time off | Asks for the same decision as time off (cover, another day, family declined, clinic cancelled) and warns until it's made. Left to a person: it's a booked session, and Recommend changes drafts only | **Yes**, 2026-12-27 | Yes, tests in `time-off-sessions.test.ts` |
| 19 | A session isn't where the client usually has the service | The place isn't changed: listed under **Still to check**. Sessions added for a goal go to the service's location | Not asked yet | Yes |
| 20 | The therapist is on approved time off, nobody else can take the session, and somebody is free for the same therapy somewhere else then (the clinic instead of their home, or the other way round) | Not changed by itself, as the family is asked first. Listed under **Still to check** with that service and who is free. The same offer is on [Sick-day cover](../sick-day-cover/README.md) and when deciding a booked session | Offering it: **Yes**, 2026-12-28. Only suggesting, never changing: follows from asking the family | Yes |
| 21 | A week's recurring session was booked and then deleted | The therapist is free then, that week only; the weeks after are still kept for the client. It isn't added again (10) | **Yes**, 2026-12-29 | Yes, in the shared check for who is free; tests in `therapist-picker.test.ts` and `cover.test.ts` |
| 22 | A client stopped service, or a service ended, and the recurring session is still on the profile | It's only a record: its therapist is free then, it clashes with nobody, and a new draft (copies too) leaves it out | **Yes**, 2026-12-29 | Yes, in the shared checks; tests in `therapist-picker.test.ts`, `draft-weeks.test.ts`, `standing-sessions.test.ts` and `hours-outside.test.ts` |
| 23 | A service is paused | Nothing is booked, moved or published on its days, from the first day on hold until somebody resumes it. A draft session then is left out, never moved | **Yes**, 2026-12-29 | Yes, tests in `service-resume.test.ts` |
| 24 | A paused service is resumed | A person ticks which missing sessions come back, up to the last week made: the ones the pause cancelled or removed, and the ones never made. Ones with something to check, or maybe cancelled for another reason, start unticked. Later weeks get theirs as usual | **Yes**, 2026-12-29. Starting those unticked: not asked by itself | Yes, tests in `service-resume.test.ts` |
| 25 | A new client's schedule: nobody is free every week for a session, and a therapist is, except for one single day (a one-off session, a day off) | **Recommend schedule** on the client's proposal picks them and lists the day with who could take that session. A person hands it over; it's never moved by itself. Not with two or more days in the way | **Yes**, 2026-12-29 | Yes, in [Schedule Proposals](../schedule-proposals/README.md) (a week's draft has no weekly question to answer); tests in `proposal-one-day.test.ts` |
| 26 | A recurring session is every 2 weeks, and this week is one it's off | Nothing is added and its therapist is free then. A goal for 2 weeks counts the sessions of both weeks (booked, drafted, or still to be made), so the week off isn't filled | **Yes**, 2026-12-30 | Yes |
| 27 | A draft session is in a week its recurring session is now off (it was made before that changed) | Left to a person: the draft keeps its warning. The client may still be coming | Yes, 2026-12-30 | Yes |
| 28 | A therapist calls in sick | Their sessions are marked Therapist Cancellation, not Therapist time off, also the ones made later for those days. Each one needs a decision. Nothing is scheduled with them then | **Yes**, 2027-01-02 | Yes, tests in `time-off-sessions.test.ts` |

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
- **Slot Finder and Sick-day cover** give the same answer about who is free, weekly hours and rooms ([slot-finder](../slot-finder/README.md)). On purpose different: they're for booked and coming sessions, so the Slot Finder doesn't look at drafts (the [therapist picker](../therapist-picker/README.md) in the session forms does, for people who plan schedules); cover ignores times held for a proposal; and only they suggest dyads.
- It's only as good as what's filled in: weekly goals, when clients can come, therapists' hours and the services they offer.
- A test week of 400 sessions, nearly all with a problem, took 8.5 seconds. A normal week has far fewer.
- The assistant has no tool for it, as for every change to a draft week ([assistant-connector](../assistant-connector/README.md)).
- **Could be settings** if the clinic wants to change them: the half-hour steps between times tried, and how strongly each option prefers a familiar therapist over the same time.
- **Next, when confirmed:** suggesting dyads (7), running by itself after *Make sessions ahead*, and learning from changes people make by hand.
