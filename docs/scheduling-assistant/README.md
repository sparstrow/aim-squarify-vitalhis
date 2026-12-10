# Scheduling assistant

Plan: [scheduling-assistant-plan.md](../scheduling-assistant-plan.md). Built so far: step 1 (permissions), step 2 (client goals), step 3 (standing weekly sessions) and step 4 (therapist weekly hours goal). Weekly drafts, checks and publishing come next.

## Overview
Each client has an **agreed schedule**: the weekly goal per service, as settled with the family when they start. A goal is:
- an amount, in **hours a week** ("6 h a week") or **sessions a week** ("2 sessions a week"), chosen per goal;
- optionally the agreed **session length** ("2 h sessions", so 3 a week);
- dates: **From**, and optionally **Until**;
- a short note for the team. Never clinical details.

Alongside the goals, each client has **standing weekly sessions**: how the agreement is normally booked, one row per weekly session:
- service, therapist, weekday, start time (clinic time) and length;
- location and room (optional, as Clockify values, picked like in the booking form);
- dates: **From**, and optionally **Until**.

Each week's draft will be built from them (step 5). Goals and standing sessions are kept in VitalHIS only; Clockify isn't changed.

**Where it shows**
- **Client view** (`/calendar/clients`), with `schedule.plan`:
  - **Under each client's name**, one line per goal in effect that week. Each line shows a tick when met, "4 of 6 h" (or "1 of 2" sessions) when short, and amber when over. "≠2 h" means some sessions aren't the agreed length. Clients with no goal show **+ Add goal**. Clicking either opens the client's **Agreed schedule** panel.
  - **Goals filter:** All goals / Goal not met / No goal.
  - The week summary counts "N goals not met".
  - Clients with a goal stay listed when **Only clients with sessions** is on, so a client with nothing booked yet still shows.
- **Agreed schedule panel** (side sheet):
  - The client's current and upcoming goals, with past goals behind **Show past goals**. Each has edit and remove.
  - **Add goal** shows a form with a live summary ("6 h a week · 2 h sessions (3 a week)").
  - **Renewals:** adding a goal for a service that already has an ongoing one from an earlier date ends the old one the day before. The form says so ("The current ABA goal … will end on Feb 28").
  - **Remove** is for goals entered by mistake. To stop a goal, set an end date instead.
- **Standing sessions** (in the same panel, under the goals, and on the client profile's **Agreed schedule** tab):
  - One card per standing session ("Tue 11:00 AM – 1:00 PM · 2 h, ABA Direct - Clinic with Aashiqui"), with edit and remove; ended ones behind **Show ended standing sessions**.
  - Each current goal shows what its standing sessions add up to: "✓ Standing sessions give 6 of 6 h", "4 of 6 h" when short, amber "(over)", and "not all 2 h" when lengths differ. It counts the standing sessions that apply in the week the goal is in effect from today.
  - **Checks**, run on each standing session's next date: the therapist's hours and location (as in booking), before their first day, runs past their last day, not taking sessions, takes no new clients (and has had no session with this client), another standing session of the therapist at that time (any client), and another standing session of this client with someone else at that time. Problems show in amber with a "N to check" badge on the section; "No hours set to check against" is a muted note. Warnings never block a save.
  - The form: service, therapist (those not taking sessions are listed last), day, start, length (defaults to the goal's agreed length), location and room (room space shown for the next date), from and until.
  - **Remove** is for mistakes; to stop one, set an end date.
- **Clients page details pane and client profile Overview:** "N standing sessions a week", with the "to check" badge.
- **Clients page details pane:** an **Agreed schedule** section lists the current goals, with **Edit** (or **Add goal**) opening the same panel.

**Therapist weekly hours goal (step 4)**
- **Min** and **max hours a week** per therapist, on the staff profile **Overview** (a **Weekly hours goal** card with its own Edit dialog, `staff.edit`; `PUT /api/staff/:id/week-hours`). The card also shows this week's booked hours against it. Stored on `staff` (`min_week_hours`, `max_week_hours`); not PHI. See [staff-profile](../staff-profile/README.md).
- **Staff view, Week:** under each name, "Goal 20–30 h" with a tick inside the range, grey "under" and amber "over". Details in [calendar](../calendar/README.md). Shown to everyone who sees that row (a therapist sees their own).
- A guide only: booking and standing sessions are never blocked by it. Drafts (step 5) will count toward it too.

**How progress is counted**
- Against the week's finished sessions for that client, matched by service name (the Clockify task). This is all of the client's sessions that week, whatever the discipline filter shows. Running timers don't count.
- Hours are met within 5 minutes of the target, because Clockify times drift a little.
- If a goal changes mid-week, the one that started last counts for that week.
- A cancelled session (deleted in Clockify) leaves the client short, which is the cue to book a make-up.

**States:** loading (skeletons), empty ("No goals yet"; when the client takes no services, it says to add them on the Clients page first), error with retry, and no access (the panel and pane section need `schedule.plan`; the goal lines and filter are hidden without it).

## Data model
`apps/api/migrations/0027_staff_week_hours.sql`: `staff.min_week_hours`, `staff.max_week_hours` (numeric, half hours, 0–80, min ≤ max; not PHI).

`apps/api/migrations/0025_client_goals.sql`: `client_goals`. PHI.

| Column | |
|---|---|
| `client_id`, `service_id` | The service must be one the client takes (client services only) when the goal is added, or when its service changes. |
| `unit` | `hours` or `sessions`. |
| `amount` | `numeric(5,2)`, > 0 and ≤ 80. Whole numbers for sessions; the API also limits hours to quarter hours and sessions to 40. |
| `session_minutes` | Nullable (flexible), 5–720. |
| `starts_on`, `ends_on` | Inclusive; `ends_on` null = ongoing. |
| `note` | ≤ 200 characters. |
| `created_by`, `updated_by` | |
| `created_at`, `updated_at`, `deleted_at` | Soft delete. |

One client's goals for a service may not overlap in dates. This is checked in the API under a lock on the client row.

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

Standing sessions may overlap: overlaps are warnings, not errors.

`0024_schedule_permissions.sql` grants the new permissions (see Access).

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/clients/:id/agreed-schedule` | `schedule.plan` | The client's services taken, all live goals and standing sessions (each with `checkedOn` and `warnings`), the therapists that can be picked, and the client's Clockify project id (for the room picker). Audited `client.goals_viewed` (goal and standing session counts). |
| `POST /api/clients/:id/goals` | `schedule.plan` | Add a goal (201). It ends an earlier ongoing goal for the same service the day before. The errors are listed below. |
| `PUT /api/clients/:id/goals/:goalId` | `schedule.plan` | Change a goal. A service no longer taken may stay on the goal it was on. Overlaps give 409. |
| `DELETE /api/clients/:id/goals/:goalId` | `schedule.plan` | Soft delete. |
| `POST /api/clients/:id/standing-sessions` | `schedule.plan` | Add a standing session (201). `400 service_not_taken`, `400 staff_not_found`. |
| `PUT /api/clients/:id/standing-sessions/:standingId` | `schedule.plan` | Change one. A service no longer taken or an inactive therapist may stay as it was. |
| `DELETE /api/clients/:id/standing-sessions/:standingId` | `schedule.plan` | Soft delete. |
| `POST /api/schedule/goals/week` `{ weekStart }` | `schedule.plan` | Every client's goals overlapping that week (weekStart + 6 days). |

The `POST /api/clients/:id/goals` errors:
- `400 service_not_taken`: not one of the client's services.
- `409 goal_overlap`: any other overlap with an existing goal.

Writes return the refreshed agreed schedule. Shared schemas and the progress logic (`goalProgress`, `goalsInWeek`, `goalText`, `standingMinutesInWeek`) are in `packages/shared/src/schedule.ts`. The agreed schedule and the standing-session checks are built in `apps/api/src/lib/agreed-schedule.ts`, which reuses `availabilityConflict` from the booking checks with the next date instead of a booked time (time off isn't checked: it belongs to a week, and the drafts will handle it).

## Access & audit
- New permissions, in a **Scheduling** group on Roles & access:
  - `schedule.plan`: agreed schedules now; standing sessions and drafts later. It requires see sessions, see clients and see staff.
  - `schedule.publish`: publishing a week to Clockify, for a later step. It requires `schedule.plan` and booking.
- By default they go to Owner, Admin and **Scheduler**. Scheduler is now described as "Front desk and scheduling coordinator". Accountants and therapists don't get them; therapists never see goals or drafts.
- Audit events hold ids and counts only. The note is never in the audit log.
  - `client.goals_viewed` (goal and standing session counts),
  - `client.goal_created` (goal id, service id, how many goals it ended),
  - `client.goal_updated` (goal id, changed field names; `replacedBy: 'new_goal'` when ended by a renewal),
  - `client.goal_deleted`,
  - `schedule.week_goals_viewed` (week, goal and client counts),
  - `client.standing_session_created` (standing session, service and staff ids),
  - `client.standing_session_updated` (id, changed field names),
  - `client.standing_session_deleted`.

## Notes
- Tests: `apps/api/test/standing-sessions.test.ts` covers access, validation, every warning kind, clashes across clients, edit and soft delete, audit metadata, and the goal tally. `apps/api/test/client-goals.test.ts` covers access, validation, renewals, overlaps, the week list, the audit events and the progress logic; `apps/api/test/roles.test.ts` covers the defaults.
- Goal **shape preferences** ("2 h × 3 or 1 h × 6") and **client time off** are planned for the client preferences feature after the assistant.
- Session lengths over the agreed one are only noted ("≠2 h"), never counted as a miss: the tick follows the amount.
