# Auto scheduling plan

Written 2026-12-26. **Proposed, not built.** The aim is a week that plans itself, with a person only checking it. It gets there step by step: every scenario the team meets and confirms becomes a rule here.

## What it does
On a week's draft (Staff view, Client view or a profile), **Recommend** looks at what isn't right yet and offers up to **three options**. Each one is shown as a list of changes before anything is saved. Picking one changes the draft. **Undo recommendation** puts the draft back as it was, in one click. Nothing goes to Clockify until somebody publishes.

- **For:** the whole clinic, one client or one therapist.
- **Works on:** draft sessions only. It never changes a session that is already in Clockify, a recurring session or a profile.
- **Fixed rules, not AI:** the same draft gives the same options, and every change says why. No client data leaves the app.

## The options
Up to three, only when they really differ. Each shows how many problems it solves, what is left, how many sessions change and how many families are affected.

| Option | Puts first |
|---|---|
| **Fewest changes** | Leave everything that already works; the same day and time with another therapist before another time |
| **Familiar therapists** | Therapists the family prefers or who already see the client, even if the time changes |
| **Even hours** | Therapists who are under their weekly hours goal, and fewer over it |

## Undo
- Picking an option saves what the draft looked like before, for exactly the sessions it touches.
- **Undo recommendation** stays on the Draft week bar until the next recommendation, or until one of those sessions is published.
- If somebody changed one of those sessions by hand afterwards, Undo says which ones and leaves them as they are now.

## Rules it must never break
A recommendation never adds a new warning. It uses the checks the app already has, so the two can't disagree: therapist hours, time off, first and last day, booking status, services offered, clients to avoid, the gender rule, *Only them*, double bookings and dyads, room space, travel time and one location a day, client availability and time off, paused services, siblings and session days, clinic holidays, and the weekly maximum hours.

What it can't solve is listed with the reason, never forced.

## Scenarios
The list the rule in `CLAUDE.md` points to. **Confirmed** means the user said it's right. Each built scenario has a test with the same number in its name.

| # | Scenario | What auto scheduling should do | Confirmed | Built |
|---|---|---|---|---|
| 1 | The therapist of a draft session is on approved time off | Another therapist who fits, at the same time first | No | No |
| 2 | A client has fewer hours or sessions drafted than their weekly goal | Add sessions inside the times they can come | No | No |
| 3 | A draft session has another problem: double booking, outside hours, room full, travel time | Another therapist, room or time that has no problem | No | No |
| 4 | The clinic is closed on the session's day | Another day that week when the client can come, else list it | No | No |
| 5 | The client may only see certain therapists (*Only them*) and none is free | Don't replace: list it, so the family can be told | No | No |
| 6 | The client is away, or the service is paused | Leave the session out; don't make it up | No | No |
| 7 | Nobody is free, but two clients could be a dyad | Offer it as a suggestion only, because families must agree | No | No |

## To decide
See the questions put to the user on 2026-12-26: whether it may move sessions that have no problem, and whether it may change days and times or only therapists.
