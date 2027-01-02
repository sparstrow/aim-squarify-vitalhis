# Scheduling assistant

Plan: [scheduling-assistant-plan.md](../scheduling-assistant-plan.md). Weeks can also be built and published ahead of time by a scheduled job: [auto-sessions](../auto-sessions/README.md). Built so far: step 1 (permissions), step 2 (client goals), step 3 (weekly recurring sessions), step 4 (therapist weekly hours goal), step 5 (weekly drafts in the week views), step 6 (checks on draft sessions) and step 7 (review and publish). v1 is complete.

## Overview
Each client has an **agreed schedule**: the weekly goal per discipline (ABA, OT, Speech), as settled with the family when they start. A goal is:
- an amount, in **hours a week** ("6 h a week") or **sessions a week** ("2 sessions a week"), chosen per goal;
- optionally the agreed **session length** ("2 h sessions", so 3 a week), typed in hours and minutes (whole 5 minutes, 5 minutes to 12 hours); empty means any length;
- dates: **From**, and optionally **Until**;
- a short note for the team. Never clinical details.

**What counts towards it:** the discipline's services that are given somewhere (the name says clinic, in-home or online, by the [name rules](../name-rules/README.md)), added together. An assessment, supervision, a therapist assistant and fees don't count (`goalServices` in `apps/api/src/lib/agreed-schedule.ts`). How the hours are split between services isn't typed: it comes from the recurring sessions. A service with no discipline has a goal of its own.

Alongside the goals, each client has **weekly recurring sessions**: how the agreement is normally booked, one row per weekly session:
- service, therapist, weekday, start time (clinic time) and length;
- location and room (optional, as Clockify values, picked like in the booking form);
- dates: **From**, and optionally **Until**.

Each week's draft is built from them (step 5). Goals and recurring sessions are kept in VitalHIS only; Clockify isn't changed.

**Where it shows**
- **Client view** (`/calendar/clients`), with `schedule.plan`:
  - **Under each client's name**, one line per goal in effect that week. Each line shows a tick when met, "4 of 6 h" (or "1 of 2" sessions) when short, and amber when over. "≠2 h" means some sessions aren't the agreed length. Clients with no goal show **+ Add goal**. Clicking either opens the client's **Agreed schedule** panel.
  - **Weekly goal** in the calendar's [Filter](../calendar/README.md#filter): Goal met / Goal not met / No goal.
  - The week summary counts "N goals not met".
  - Clients with a goal stay listed when **Only clients with sessions** is on, so a client with nothing booked yet still shows.
- **Agreed schedule panel** (side sheet):
  - The client's current and upcoming goals, with past goals behind **Show past goals**. Each has edit and remove.
  - **Add goal** (any discipline the clinic offers, even before the client has a service of it: `disciplines` on the agreed schedule) shows a form with a live summary ("6 h a week · 2 h sessions (3 a week)").
  - **Renewals:** adding a goal for a discipline that already has an ongoing one from an earlier date ends the old one the day before. The form says so ("The current ABA goal … will end on Feb 28").
  - **Remove** is for goals entered by mistake. To stop a goal, set an end date instead.
- **On the client profile's Goals and Services tab** the goals are in the [Services and goals](../clients/README.md) card, under the discipline's name. The pencil opens the same form, with **Remove**, and **New goal from a date** for a renewal.
- **Recurring sessions** (in the same panel, under the goals, and on the client profile's **Recurring sessions** tab):
  - One card per recurring session ("Tue 11:00 AM – 1:00 PM · 2 h, ABA Direct - Clinic with Aashiqui"), with edit and remove. Past ones, with no date left before they end (`checkedOn` is null, the same rule as *Ended* on the [recurring sessions page](../standing-sessions/README.md)), are hidden. The **Show past (N)** switch beside **Add** lists them under the current ones, latest first, greyed with a dashed border and a **Past** badge. It's off each time the page opens, and isn't there when nothing is past.
  - Each current goal shows what its recurring sessions add up to: "✓ Recurring sessions give 6 of 6 h", "4 of 6 h" when short, amber "(over)", and "not all 2 h" when lengths differ. It counts the recurring sessions that apply in the week the goal is in effect from today.
  - **Checks**, run on each recurring session's next date: the therapist's hours and location (as in booking), before their first day, starts before the client's start date, runs past their last day, not taking sessions, takes no new clients (and has had no session with this client), another recurring session of the therapist at that time (any client), and another recurring session of this client with someone else at that time. If the next date fits but the therapist's hours change later and it no longer does, it says from which date. Problems show in amber with a "N to check" badge on the section; "No hours set to check against" is a muted note. Warnings never block a save.
  - The form: service, therapist (only those who offer the picked service, with Show all therapists for anyone else; those not taking sessions are listed last), day, start, end and length (hours and minutes, typed; defaults to the goal's agreed length; changing the start or the length moves the end, changing the end changes the length), location and room (room space shown for the next date), from and until.
  - **Remove** is for mistakes; to stop one, set an end date.
- **Clients page details pane and client profile Overview:** "N recurring sessions a week", with the "to check" badge.
- **Clients page details pane:** the goals are on the services' rows, as on the profile; the **Agreed schedule** section under them has **Edit**, opening the same panel.

**Therapist weekly hours goal (step 4)**
- **Min** and **max hours a week** per therapist, on the staff profile **Overview** (a **Weekly hours goal** card with its own Edit dialog, `staff.edit`; `PUT /api/staff/:id/week-hours`). The card also shows this week's booked hours against it. Stored on `staff` (`min_week_hours`, `max_week_hours`); not PHI. See [staff-profile](../staff-profile/README.md).
- **Staff view, Week:** under each name, "Goal 20–30 h" with a tick inside the range, grey "under" and amber "over". Details in [calendar](../calendar/README.md). Shown to everyone who sees that row (a therapist sees their own).
- A guide only: booking and recurring sessions are never blocked by it. In draft mode, draft sessions count toward it too.

**Weekly drafts (step 5)**
A **draft week** (Monday–Sunday) is the plan for one week, kept in VitalHIS until it's published to Clockify. Only with `schedule.plan`; therapists never see drafts.
- **Draft switch** in the Staff and Client week views (toolbar; remembered in the browser as a display choice, no data). When it's on, a **Draft week** bar shows under the toolbar.
- **On a profile:** the Schedule tab of a client or staff profile has the same switch (`ScheduleCalendar` with `staffId` / `clientId`). Day and Week add that person's draft sessions (filtered in the browser from the same `GET /api/schedule/weeks/:weekStart`), with the same forms to add, change and remove them; Month and Agenda show Clockify only. The bar counts, fills and publishes only their sessions, and leaves out **Mark ready**, **Back to draft**, **Publish week** and **Discard**, which affect the whole clinic's week: those are in the Calendar's Staff and Client views (**Whole clinic’s draft** goes there). **New draft** asks whose sessions: only this person's (the default) or everyone's.
- **New draft** for the week shown, starting from:
  - **recurring sessions** (the default): each recurring session in effect on its day that week;
    A client only gets a session on a day they are receiving service: not before their **start date**, not after their **last day**, and not while their care status is **On hold** or **Discharged**. The same rules apply when the "Make sessions ahead" job builds weeks ([auto-sessions](../auto-sessions/README.md)); the other sources are not filtered this way. Whatever the source, a draft after the client's last day (or, with no last day entered, of a client on Stopped service) gets a `client_left` warning and publishing refuses it, so one made before the last day was entered never reaches Clockify. The last day itself is published. A client whose status is **On hold** gets `client_on_hold` and is refused the same way, until the status is Active again. One that's already in Clockify is still linked.
  - **a copy of last week in Clockify**: last week's client sessions a week later, start rounded to 5 minutes and length to whole 5 minutes; non-client work (no client service) and sessions past midnight are left out;
    One-time sessions are left out of either copy, and coverage goes back to the therapist who was covered ([session type](../session-type/README.md));
  - **a copy of an earlier draft**, same days and times;
  - **empty**.
  A candidate that's already in Clockify that week (same client project, therapist, service and start, e.g. from a weekly series) isn't drafted; the toast says how many were "already in Clockify". Recurring sessions in a [clinic holiday](../holidays/README.md) are kept and published as a holiday, not billed (`holiday` count). Copied ones that aren't recurring are left out (`closed` count); any other draft in a closed time shows a `clinic_closed` warning and isn't published.
- **Draft sessions** show with a dashed blue outline on top of the week's Clockify sessions (a **Draft** key joins the colour legend). **Only draft sessions** hides the Clockify ones. In Day mode (Staff view) only that day's drafts show.
- Clicking a draft session, or [dragging, stretching or duplicating it](../calendar/README.md#moving-and-duplicating-sessions), opens the **Draft session** form beside the calendar (instead of the session details): service, therapist, day (within the week), start, end and length (kept in sync as in the recurring session form), location and room (same room picker as booking). **Add session** opens it empty in a side sheet, with a client picker.
- **Just this week / From now on** on every change and on **Remove**:
  - *Just this week* changes only the draft.
  - *From now on* (only for a draft made from a recurring session) also changes the recurring session from that day. If the recurring session starts on or after that day, it's changed in place (or deleted on remove); otherwise it ends the day before and a new one starts on that day. Earlier weeks keep the old one.
- **Counts:** goal ticks under each client, the therapists' hours and weekly hours goal, and the week summary ("· 2 drafts") count draft sessions together with those in Clockify.
- **Discard draft** throws the draft and its sessions away (soft delete); recurring sessions and Clockify aren't changed.
- States: loading skeleton in the bar, "No draft for this week yet", error with retry. Without `schedule.plan` the switch isn't shown.

**Checks on draft sessions (step 6)**
Every draft session is checked whenever the week is opened, so time off approved after the draft was made shows straight away. Warnings never block a save. Publishing refuses only a closed day (unless the session is recurring), a pair that's never booked together, and a client who has left by then or is on hold.
- **The therapist:** before their first day or after their last, time off (approved or requested), outside their hours, working at another location then, not taking sessions, and "no new clients" when they haven't had a session with this client. No weekly hours set is a muted note, not counted.
- **Double-booking:** the therapist already has a session then (another draft, or anything in Clockify, admin hours included); the client already has a session then with someone else (draft or Clockify).
- **Room space:** the room (from Locations) is full then, counting Clockify sessions and other drafts in it the way the room picker does (sessions sharing a therapist or client count once).
- **Shown as:** a red outline on the draft session, the reasons in its tooltip and screen-reader label, a **To check** box at the top of its form, an "N to check" button in the Draft week bar (click it to show only those sessions; it switches off when none are left), "· N to check" in the week summary, and a cover note for approved time off ("Ann off: 3 sessions need cover").
- **Status when published:** on a clinic holiday, or when the therapist (approved time off) or the client is away, the calendar tile, the form and *Publish one by one* show the Session Status the session will get ([therapist](../therapist-time-off/README.md), [client](../client-time-off/README.md)). It isn't stored: it's worked out from the holidays and time off, and left out when publishing would refuse the session, such as after the client's last day.
- The form shows the warnings as last saved; they're checked again after each save, and the message then names anything to check.

**How progress is counted**
- Against the week's finished sessions for that client, matched by the names of the services that count towards it (the Clockify task). This is all of the client's sessions that week, whatever the calendar's filters show. Running timers don't count.
- Hours are met within 5 minutes of the target (setting **Goal tolerance**), because Clockify times drift a little.
- If a goal changes mid-week, the one that started last counts for that week.
- A cancelled session (deleted in Clockify) leaves the client short, which is the cue to book a make-up.

**States:** loading (skeletons), empty ("No goals yet"; when the client takes no services, it says to add them on the Clients page first), error with retry, and no access (the panel and pane section need `schedule.plan`; the goal lines and filter are hidden without it).

**Review and publish (step 7)**
- The draft bar shows the week's status: **Draft**, **Ready** or **Published**.
- **Mark ready** (`schedule.plan`) when planning is done; warnings don't stop it. A ready week can't be changed: **Back to draft** first.
- **Publish week** (`schedule.publish`) asks to confirm (with how many sessions still have warnings; they are published anyway), then creates each draft session in Clockify as the booking form would: the client's project, the service's task (matched by name), the therapist's Clockify user, the time, billable, and the location and room fields.
- Clockify's create isn't idempotent, so each draft session keeps its Clockify entry id the moment Clockify answers, and a session already in Clockify with the same therapist, client and times (one booked by hand, or one an earlier publish didn't get an answer for and the sync since brought in) is linked instead of created again. Publishing again only creates what's still missing. One publish runs at a time per week.
- **One person at a time** (`schedule.publish`): **Publish one by one** in the calendar's bar lists everyone with sessions still in the draft, by therapist or by client; opening one shows their sessions and warnings before publishing only theirs. A profile's bar has **Publish N sessions** for that person.
  - The week doesn't have to be marked ready. It keeps its status while anything is left to publish (also a failed session), then becomes published.
  - So a draft can hold published sessions. Everything that counts draft sessions leaves out those with a `clockify_entry_id`.
- **Add missing recurring** (`schedule.plan`, not in a ready week) adds the recurring sessions the week has no row for yet: one person's on a profile, everyone's in the calendar. On a profile, the ones removed from the week are added again too, as agreed, unless a session for the same client, service and day was added by hand instead. In the calendar they stay removed and the message says how many. The weekly job and **Recommend** never bring them back.
- **Discard draft** after some people were published throws away only the rest. The published sessions move to a new published week, so they keep their link to Clockify and to their recurring session, and the rest can be drafted again.
- **Recommend** and **Undo recommendation**: see [auto scheduling](../auto-scheduling/README.md).
- A draft started for one person is still the clinic's draft of that week: the Make sessions ahead job adds everyone's missing sessions to it and publishes none of them ([auto-sessions](../auto-sessions/README.md)).
- The result shows as a toast and under the bar: "3 created, 1 already in Clockify, 1 failed: <reason>". Failed sessions stay as drafts with a red outline and a **Not published** box in the form; fix or remove them, then publish again.
- Published sessions stop showing as drafts: they are normal sessions now (shown straight away from our copy, then from the sync) and are changed from the session details. A session added to a published week stays a draft until **Publish N sessions** publishes just the missing ones. A published week can't be discarded.

## Data model
`apps/api/migrations/0028_draft_weeks.sql`: two PHI tables.
- `schedule_weeks`: `week_start` (an ISO Monday, one live draft per week), `status` (`draft` / `ready` / `published`), `ready_by`/`ready_at`, `published_by`/`published_at`, `publishing_at` (a claim while a publish runs; a stale one over 10 minutes is taken over), `source` (`standing` / `last_week` / `draft` / `empty`), `created_by`, `updated_by`, timestamps, `deleted_at`.
- `draft_sessions`: `week_id`, `standing_session_id` (null when added by hand or copied from Clockify), `client_id`, `service_id`, `staff_id`, `on_date` + `start_time` (clinic-local) + `minutes` (5–720, ending by midnight), `location`, `room`, `clockify_entry_id` (set when published; unique) and `publish_error` (why the last publish failed: a code from `PUBLISH_ERRORS`), `created_by`, `updated_by`, timestamps, `deleted_at`. The instant is `(on_date + start_time) AT TIME ZONE` the clinic time zone.

`apps/api/migrations/0027_staff_week_hours.sql`: `staff.min_week_hours`, `staff.max_week_hours` (numeric, half hours, 0–80, min ≤ max; not PHI).

`apps/api/migrations/0025_client_goals.sql`: `client_goals`. PHI.

| Column | |
|---|---|
| `client_id`, `discipline_id`, `service_id` | Exactly one of the last two (migration 0107): a discipline the clinic offers a service of that counts towards a goal, or a service without a discipline. Checked when the goal is added, or when that changes. |
| `unit` | `hours` or `sessions`. |
| `amount` | `numeric(5,2)`, > 0 and ≤ 80. Whole numbers for sessions; the API also limits hours to quarter hours and sessions to 40. |
| `session_minutes` | Nullable (flexible), 5–720. |
| `starts_on`, `ends_on` | Inclusive; `ends_on` null = ongoing. |
| `note` | ≤ 200 characters. |
| `created_by`, `updated_by` | |
| `created_at`, `updated_at`, `deleted_at` | Soft delete. |

0107 turned the earlier goals per service into goals per discipline: ones in effect at the same time were added up, with sessions turned into hours when needed. The old rows stay, soft-deleted.

One client's goals for a discipline (or such a service) may not overlap in dates. This is checked in the API under a lock on the client row.

`apps/api/migrations/0026_standing_sessions.sql`: `standing_sessions`. PHI.

| Column | |
|---|---|
| `client_id`, `service_id` | The service must be one the client takes when added or changed. |
| `staff_id` | An active staff member in the client's workspace (an inactive one may stay on a row it was already on). |
| `weekday` | ISO, 1 = Monday. |
| `start_time`, `minutes` | Clinic-local wall-clock start, 5-minute steps; 5–720 minutes, ending by midnight. |
| `location`, `room` | Optional Clockify values (as on sessions); a room needs a location. Stored as text, not a room id, to match what is written to Clockify on publish. |
| `starts_on`, `ends_on` | Inclusive; `ends_on` null = ongoing. |
| `created_by`, `updated_by`, `created_at`, `updated_at`, `deleted_at` | Soft delete. |

Recurring sessions may overlap: overlaps are warnings, not errors.

`0024_schedule_permissions.sql` grants the new permissions (see Access).

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/clients/:id/agreed-schedule` | `schedule.plan` | The client's services taken (with their discipline's name), all live goals and recurring sessions (each with `checkedOn` and `warnings`), the therapists that can be picked, and the client's Clockify project id (for the room picker). Audited `client.goals_viewed` (goal and recurring session counts). |
| `POST /api/clients/:id/goals` | `schedule.plan` | Add a goal (201). It ends an earlier ongoing goal for the same discipline the day before. The errors are listed below. |
| `PUT /api/clients/:id/goals/:goalId` | `schedule.plan` | Change a goal. A discipline or service no longer taken may stay on the goal it was on. Overlaps give 409. |
| `DELETE /api/clients/:id/goals/:goalId` | `schedule.plan` | Soft delete. |
| `POST /api/clients/:id/standing-sessions` | `schedule.plan` | Add a recurring session (201). `400 service_not_taken`, `400 staff_not_found`. |
| `PUT /api/clients/:id/standing-sessions/:standingId` | `schedule.plan` | Change one. A service no longer taken or an inactive therapist may stay as it was. |
| `DELETE /api/clients/:id/standing-sessions/:standingId` | `schedule.plan` | Soft delete. |
| `POST /api/schedule/goals/week` `{ weekStart }` | `schedule.plan` | Every client's goals overlapping that week (weekStart + 6 days). |

| `GET /api/schedule/weeks` | `schedule.plan` | Draft weeks (up to 52, newest first) with session counts, for "copy of an earlier draft". Not audited (no client data). |
| `GET /api/schedule/weeks/:weekStart` | `schedule.plan` | The week's draft (`week: null` when there is none) and its sessions. Audited `schedule.week_viewed`. |
| `POST /api/schedule/weeks` `{ weekStart, source, copyFrom?, person? }` | `schedule.plan` | Start a draft (201, with `linked`: candidates already in Clockify). `person` (`{ kind: 'client' \| 'staff', id }`): only their sessions; `404 person_not_found`. `409 week_exists`; `404 no_week` when the draft to copy is missing; `copyFrom` required for `draft`. |
| `POST /api/schedule/weeks/:weekStart/fill` `{ person? }` | `schedule.plan` | Add the recurring sessions the week doesn't have yet. Returns the week plus `added`, `linked`, `away`, `clientAway`, `holiday`, `closed`. |
| `DELETE /api/schedule/weeks/:weekStart` | `schedule.plan` | Discard (soft delete of the week and its unpublished sessions; published ones stay as a published week). `409 publish_running`. |
| `POST /api/schedule/weeks/:weekStart/sessions` | `schedule.plan` | Add a draft session (201). `400 date_outside_week`, `400 service_not_taken`, `400 staff_not_found`. |
| `PUT /api/schedule/weeks/:weekStart/sessions/:sessionId` | `schedule.plan` | Change one, with `scope` `week` or `from_now`. `400 not_standing` for `from_now` on a session not made from a recurring session. |
| `DELETE /api/schedule/weeks/:weekStart/sessions/:sessionId?scope=` | `schedule.plan` | Remove one; `from_now` also ends (or deletes) the recurring session. |
| `POST /api/schedule/weeks/:weekStart/ready` | `schedule.plan` | Draft → ready. Audited `schedule.week_ready` (session and to-check counts). |
| `POST /api/schedule/weeks/:weekStart/reopen` | `schedule.plan` | Ready → draft. Audited `schedule.week_reopened`. |
| `POST /api/schedule/weeks/:weekStart/publish` `{ person? }` | `schedule.publish` | Creates the ready (or published) week's unpublished sessions in Clockify; with `person` only theirs, in a draft week too. Returns the week plus `created`, `matched`, `failed` and `errors` (by code). `409 publish_running`, `409 not_configured` without Clockify. |

`GET /api/schedule/weeks/:weekStart` and every write return each draft session with its `warnings` (see `draftWarningSchema` in `packages/shared/src/schedule.ts`), built by `apps/api/src/lib/draft-checks.ts` from the same rules as booking (`availabilityConflict`, room occupancy).

Week routes return `404 no_week` for a missing draft. Changing sessions gives `409 week_ready` in a ready week and `409 session_published` for a published session; discarding a published week gives `409 week_published`; publishing a draft gives `409 week_not_draft`. Sessions are returned with `published` and `publishError`; published ones have no warnings and aren't counted in the others' checks as drafts (they count as Clockify sessions).

The `POST /api/clients/:id/goals` errors:
- `400 service_not_taken`: not one of the client's services.
- `409 goal_overlap`: any other overlap with an existing goal.

Writes return the refreshed agreed schedule. Shared schemas and the progress logic (`goalProgress`, `goalsInWeek`, `goalText`, `standingMinutesInWeek`) are in `packages/shared/src/schedule.ts`. The agreed schedule and the standing-session checks are built in `apps/api/src/lib/agreed-schedule.ts`, which reuses `availabilityConflict` from the booking checks with the next date instead of a booked time (time off isn't checked: it belongs to a week, and the drafts will handle it).

## Access & audit
- New permissions, in a **Scheduling** group on Roles & access:
  - `schedule.plan`: agreed schedules now; recurring sessions and drafts later. It requires see sessions, see clients and see staff.
  - `schedule.publish`: publishing a week to Clockify. It requires `schedule.plan` and booking.
- By default they go to Owner, Admin and **Scheduler**. Scheduler is now described as "Front desk and scheduling coordinator". Accountants and therapists don't get them; therapists never see goals or drafts.
- Audit events hold ids and counts only. The note is never in the audit log.
  - `client.goals_viewed` (goal and recurring session counts),
  - `client.goal_created` (goal id, service id, how many goals it ended),
  - `client.goal_updated` (goal id, changed field names; `replacedBy: 'new_goal'` when ended by a renewal),
  - `client.goal_deleted`,
  - `schedule.week_goals_viewed` (week, goal and client counts),
  - `client.standing_session_created` (recurring session, service and staff ids),
  - `client.standing_session_updated` (id, changed field names),
  - `client.standing_session_deleted`.
  - `schedule.week_viewed` (week, session count, how many to check), `schedule.week_created` (week, source, session and linked counts), `schedule.week_discarded`,
  - `schedule.draft_session_created`, `schedule.draft_session_updated` (id, changed field names, scope), `schedule.draft_session_deleted` (id, scope). A *from now on* change also writes the matching `client.standing_session_*` event, in the same transaction.
  - For one person, `schedule.week_created`, `schedule.week_topped_up` and `schedule.week_published` also hold `clientId` or `staffId`; `schedule.week_discarded` holds `kept` when published sessions stayed.
  - `schedule.week_ready` (week, session and to-check counts), `schedule.week_reopened`, `schedule.week_published` (week, created, matched and failed counts; failure only when nothing was published and something failed). Each session created writes `appointment.created` on the new session (with the week and draft session id), in the same transaction as our copy.

## Notes
- Tests: `apps/api/test/draft-weeks.test.ts` covers every warning kind (hours, location, time off including time off added later, double-booking in drafts and Clockify, room space, booking status, the no-hours note and the to-check count), and access, Monday-only weeks, building from recurring sessions with a Clockify match linked, copying last week (rounding, non-client work left out) and a draft, discard, add with validation, week-only moves, the from-now split and removal both ways. `apps/api/test/standing-sessions.test.ts` covers access, validation, every warning kind, clashes across clients, edit and soft delete, audit metadata, and the goal tally. `apps/api/test/client-goals.test.ts` covers access, validation, renewals, overlaps, the week list, the audit events and the progress logic; `apps/api/test/roles.test.ts` covers the defaults.
- Goal **shape preferences** ("2 h × 3 or 1 h × 6") and **client time off** are planned for the client preferences feature after the assistant.
- *From now on* doesn't change drafts already made for later weeks; discard and restart those if needed.
- Client time off and preferences are a later feature.
- `apps/api/test/publish-weeks.test.ts` covers ready/back to draft and access, a publish with created, matched and failed sessions (inactive project, service not on the project, no answer from Clockify), the fields sent to Clockify, our copy and audit, a retry that creates nothing twice and links a session Clockify did save, published sessions locked from draft edits, publishing a session added later, and one publish at a time.
- Booking (`POST /api/appointments`) and publishing share `apps/api/src/clockify/mirror.ts` for our copy of a new Clockify entry.
- Session lengths over the agreed one are only noted ("≠2 h"), never counted as a miss: the tick follows the amount.
