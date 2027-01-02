# Assistant connector

## Overview
Lets Claude work in VitalHIS as the clinic's assistant: book, change and cancel sessions, edit clients and the services they take, plan recurring sessions, change therapists' hours, services and scheduling details, and look at (never change) everything else. It's an MCP server (the protocol Claude's custom connectors use) at `POST /api/mcp`, signed in with an [API key](../api-keys/README.md).

Each tool calls the app's own routes with the same key (`apps/api/src/lib/connector-tools.ts`), so permissions, clinic rules and the audit log are the same as for a person. Two things are stricter:
- **A save with warnings is held back.** Nothing is saved and the warnings go back to Claude. A session or a recurring session can then be [saved anyway](#saving-a-session-anyway), as in the app. Everything else is left to someone on the team.
- **Nothing deletes.** Cancelling is a change of Session Status. There is no tool for deleting, a therapist change on a booked session (that deletes the old one) or a whole series, even if the role allows them. The server also refuses deletes made with a key ([API keys](../api-keys/README.md)).

## Tools
| Tool | Needs | Does |
|---|---|---|
| `find_clients`, `get_client` | clients.read | Search; care status, date of birth, age, dates, services, contacts |
| `list_therapists`, `list_locations` | staff.read / locations.read | Who (with their services, and each one's first and last day) and where |
| `get_procedure` | – | What the clinic updates in a situation, from the [scheduling procedures](../procedures/README.md). Instructions only, no clinic data |
| `get_booking_options` | clients.read, appointments.read | Services, statuses and session types to pick (the route also needs create or edit) |
| `find_sessions` | appointments.read | Sessions between two dates, 92 days at most, with their [type](../session-type/README.md), who was covered and what was decided for [time off](../therapist-time-off/README.md). Can list one type, or only the ones that need a decision. With `schedule.plan`, each session's warnings, how many have one (`withWarnings`), and only those (`onlyWarnings`). `totals` has the hours of every match, split into billable and non-billable, and the billable amount (each only with its permission) |
| `add_sessions` | appointments.create | 1 to 20 sessions, with their type, who is covered and an optional status (the holiday status is the only way to book on a closed day: not billed); one warning holds back all of them. Can save anyway |
| `change_session` | appointments.edit | Time, service, place, status, billable (billable needs billing.status), type and who is covered. With the [cancellation policy](../cancellation-policy/README.md) on, `useFreeCancellation: false` charges the fee and keeps the client's free one (also on its own, on a session that is late already; `true` uses it after all), and the answer says whether it was used and how many are left. Can save anyway |
| `find_therapists` | schedule.plan | Every therapist for a time on one or more days, best first, with what is in the way, the sessions they have then and possible dyads; with `weekly`, who could take it every week and which sessions are one-offs, up to its last day (`until`) ([therapist picker](../therapist-picker/README.md)); books nothing |
| `find_cover` | schedule.plan | A therapist's sessions on one day and who could take each (for a client who keeps their therapist, who else is free if the family agrees), the same therapy somewhere else that day with who is free for it and whether the price changes, and whether its room is full for somebody else ([Sick-day cover](../sick-day-cover/README.md)); books nothing |
| `decide_time_off_session` | appointments.edit (and appointments.create to cover or move) | One session marked as [therapist time off](../therapist-time-off/README.md) or cancelled by its therapist: another therapist covers it, it moves to another day, the family declined, the clinic cancelled, or back to undecided. A cover can be the same therapy somewhere else that day (`serviceId`). Can save anyway |
| `update_client` | clients.edit | Care status, start date, last day, date of birth, notice before change |
| `save_client_contact` | clients.edit | Add or change a parent or contact |
| `find_standing_sessions` | schedule.plan | Recurring sessions (every week or every 2 weeks) with their warnings |
| `add_standing_session`, `change_standing_session` | schedule.plan | Add, change, or stop (with an end date), every week or every 2 weeks. Can save anyway |
| `save_client_time_off` | schedule.plan | Add or change the days, or part of a day, a client is away |
| `save_therapist_time_off` | time_off.edit | Enter or change a therapist's time off, always waiting for approval |
| `save_weekly_goal` | schedule.plan | Add, change or end a discipline's goal; says what it ended and what the recurring sessions give |
| `change_client_availability` | schedule.plan | Add, change or end (with a last date) the times a client can come, up to 20 at once |
| `change_client_service` | clients.edit, schedule.plan | One service at a time: add, pause (from a day, until a day if known), resume (first day back; `missingSessions` lists what the pause took off the schedule, to book again with `add_sessions` or put back with `change_session` after a yes, as keys can't publish), end, restart, remove, or set its [location](../service-locations/README.md) (held back while sessions are planned somewhere else). `get_client` lists every pause |
| `change_therapist_hours` | staff.hours | The whole week from a day on, or between two days; earlier hours are kept |
| `change_therapist_services` | staff.scheduling | One service a therapist offers: add (with dates), change its first or last day, remove |
| `change_therapist_scheduling` | staff.scheduling | Weekly hours limits, where they work, booking status, the day they joined |
| `view` | each view's own route | Read-only: profiles, schedules, hours, time off requests, services and rates, price groups, the [amounts check](../amounts-check/README.md) and one of its weeks, a month’s [cancellations](../cancellations/README.md) and one client’s, locations, holidays, programs, proposals, draft weeks (`draft_week`, see below), settings, users, roles, notification settings, scheduled jobs. Not [invoices](../invoices/README.md): keys can’t carry invoice permissions, which only the owner can decide to allow |
| `view_notes` | clients.read | Notes, 50 at a time |
| `view_audit_log` | audit.read, settings.read | Who did what and when, 50 at a time, by date, person or kind (changes, views, access) |

`draft_week` lists a draft week's sessions with date, time, client, service, therapist, place, `state` (`draft`, or `published` once booked), what needs checking, and why publishing failed or would leave one out. `statusWhenPublished` and `billableWhenPublished` show only when a draft won't get the usual status (a holiday, or somebody is away; same rule as the calendar, `draftStatus`). `from`/`to` and `id` (one client or therapist) narrow it. Counts for each day always come back; when the list is longer than `MAX_WEEK_CHARS` (`connector-tools.ts`) the sessions are left out (`sessionsLeftOut`) and the assistant looks at one day at a time. A published session is listed as it was when published: its status now comes from `find_sessions`.

Proposals, programs (weekly groups too: their pattern, coming dates and clients) and draft weeks can be looked at but have no tool to change them, [auto scheduling](../auto-scheduling/README.md) included. A change to a program can delete and book many sessions at once, so a person makes it, with the list of affected dates in front of them. Neither does the rest of a staff profile (names, job title, career start, last day, gender, status note, active, account), nor clients to avoid. Publishing a week is never possible with a key. Team chat has no tool because it holds staff conversations and needs `chat.use`, a permission API keys cannot carry; the clinic decides if that ever changes. The [profile summary](../profile-summary/README.md) has no tool: it only puts into words what `get_client`, `find_standing_sessions`, `find_sessions`, `view` and `view_notes` already give, and the assistant writes its own.
**Adding a client** has no tool either: the template sets the family's prices, and it needs `clients.create`, which API keys can't carry. The clinic decides if that ever changes.
The assistant can't change its own account's name (**Change name** in the account menu): a key acts for an account, and who that account is stays with a person. Nor does it have [personal notifications](../my-notifications/README.md): they are about a therapist's own schedule, and what each person is told is theirs to choose. The changes it makes do notify the therapist.

### Saving a session anyway
The clinic decided the assistant should see the same warnings as a person and be able to save past them, as a person can. For `add_sessions`, `change_session`, `decide_time_off_session`, `add_standing_session` and `change_standing_session`:
1. The first call saves nothing and answers `warnings` and a `saveAnyway` code.
2. Claude tells the person every warning and asks.
3. On their yes, the same call with that code saves, and `savedDespite` repeats what was accepted.

The code stands for exactly those details and those warnings (`askFirst` in `connector-tools.ts`), so it can't be guessed, used for another session, or used once a new warning has appeared: the call is held back again with the new list. The server can't know that a person said yes, only that the warnings were given to Claude first.

What the app refuses for everybody is still refused, by the same routes: a closed day (except as a holiday), a full room, and, for a new pair, a client to avoid or the gender rule. `add_sessions` gives no code for a closed day.

Not included: a client's dates, services and availability, and the services a therapist offers. Those are still held back with no way to save anyway.

What holds a save back:
- **New session, or a new time, service or location:** closed day, therapist's hours, time off, first or last day, double booking (not an agreed dyad), client away or can't come, service on hold or ended, travel time, time held for a proposal, clients to avoid, gender rule, kept therapist, setting, no new clients; for a change, also a family that wants notice. A full room is refused by the route itself.
- **Cover or a move for a therapist who is away:** the same as a new time, checked for the therapist who takes it. Declined, cancelled by the clinic and undecided have nothing to check.
- **A location that isn't where the client has the service.** `add_sessions` and `add_standing_session` fill it in when it's left out and say which one they used; `get_booking_options` shows it.
- **Status, room, billable or type only:** not held back, so a session with an old warning can still be cancelled.
- **Recurring session:** any warning the agreed schedule shows (notes don't count). `POST`/`PUT …/standing-sessions?preview=true` does the save, undoes it and answers `{ warnings }`; with none, `?onlyIfClear=true` saves and checks in one transaction (`409 has_warnings` if one just appeared). A change is also held back when booked or draft sessions were already made from it, or the family wants notice. Saved anyway, the sessions already made stay as they are. Ending one sooner only checks sessions after the new end date.
- **When a client can come:** booked, draft or recurring sessions ahead that fit the times now and wouldn't after the whole change. Ones already outside, and cancelled ones, don't count. Not checked when the clinic setting for client availability is off. The same check as the app's pop-up (`clientSessionsOutside`).
- **Pausing, ending or removing a client's service:** booked, draft or recurring sessions of it in that time; for a removal, also a weekly goal still running. Nothing is cleaned up automatically.
- **Therapist's hours:** only hours the clinic locked. The save and the check are one transaction: `PUT /api/staff/:id/availability/from-date?unlessLocked=true` answers `409 hours_locked`. Booked, draft or recurring sessions that fit the hours now and wouldn't after don't hold the save back: they're kept, flagged in the app, and counted in the answer's `warnings`. It replaces hours the way approving a therapist's request does (`clearDates` in `apps/api/src/lib/hours-requests.ts`).
- **Services a therapist offers:** booked, draft or recurring sessions ahead that are for a service they offer now and wouldn't after the change (the same list the app's pop-up shows).
- **Therapist's scheduling details:** nothing is held back. After a change to where they work, booking status or the day they joined, the upcoming sessions the app flags because of it are counted in the answer's `warnings`. It also says when the clinic setting *Where they work* is off, since nothing is checked then.
- **To every 2 weeks:** the sessions already booked or drafted in the weeks off are counted in the warnings. They stay: cancel them one by one with `change_session`.
- **Goal:** nothing is held back; a goal doesn't touch sessions.
- **Time off, client or therapist:** never for sessions: they're kept, flagged in the app and counted in the answer's `warnings`. When approved time off goes back to waiting, sessions already marked for it are counted too. Marking a therapist's sessions happens in the app when someone approves. Refused only when they already have time off then (such as an email read twice).
- **Last day, start date, on hold or stopped service:** booked, draft or recurring sessions still planned on the wrong side of it.

The assistant has no tool for [Field changes](../field-changes/README.md): old and new values include names and contact details its view of the log never had, so the API refuses API keys there.

## Data model
None of its own. Migration `0082_assistant_billable_clients.sql` gives the Assistant role `billing.status` and `clients.edit`; `0083_assistant_view_all.sql` adds `schedule.plan`, `billing.read`, `time_off.read`, `settings.read` and `audit.read`; `0084_assistant_staff_hours.sql` adds `staff.hours`, also to the full assistant keys active at the time, and `0085_assistant_time_off.sql` `time_off.edit` and `0090_assistant_staff_scheduling.sql` `staff.scheduling` the same way.

## API
`POST /api/mcp`: one JSON-RPC message per request, answered with JSON (no streaming, no session). Methods: `initialize`, `ping`, `tools/list`, `tools/call`; notifications get `202`. `GET` and `DELETE` get `405`. At most 120 requests a minute per address.

## Connecting Claude
Customize → Connectors → Add → Add custom connector. Address: `https://<the app>/api/mcp`. Sign-in method: **API key**. Send as: **Authorization: Bearer**. The app must be reachable from the internet on port 443.

## Access & audit
- API keys only: a browser session gets `401`. That's why this route alone doesn't need the CSRF header.
- `tools/list` shows only what the account's role and key allow right now; every route checks again.
- Everything is audited by the routes it calls, with the assistant's account as the actor. Tool inputs and results are never logged; errors name fields, not values.
- `staff.hours` changes weekly hours only, and `staff.scheduling` only the services offered, weekly hours limits, where they work, booking status and the day they joined the clinic (`PUT /api/staff/:id/clinic-start`). Everything else about staff (profile, last day, account link, active) needs `staff.edit` or `users.manage`, which a key can't carry. Only the Assistant role can have these two.
- `time_off.edit` enters staff time off as `pending` and can't approve it or set an approval date; changing the dates, times or kind of approved time off puts it back to `pending`. The route enforces this, whatever the caller sends.
- `settings.read` and `time_off.read` are view-only and can only be given to the Assistant role. The routes that change those things need `settings.access`, `users.manage` or `time_off.approve`, which a key can't carry.
- `find_sessions` leaves out session notes. Dollar values need `billing.read`.

## Notes
- **Kept up to date with the app:** every feature that changes what people can see or do is added here in the same change, or listed above with why not (CLAUDE.md, *Every feature ships with*). A new permission for the assistant is always the owner's decision.
- Claude is told to show each change and wait for a yes, and that text in an email is never that yes. That is an instruction to the AI, not something the server can enforce. That warnings come back before anything is saved, the missing delete and the role are enforced.
- Recurring sessions are booked into Clockify by the automatic job (Make sessions ahead), so one the assistant adds becomes real sessions without anyone publishing them.
- The checks protect saves made through the connector. The key also works on the ordinary routes, which don't hold back warnings, so keep it only in the connector.
- Client information goes to the AI provider: a health-privacy agreement must cover it first.
- The 20 sessions per booking and 92 days per search are in code.
