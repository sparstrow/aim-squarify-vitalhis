# Scheduling assistant plan: agreed schedules, weekly drafts, publish to Clockify

## Context
Today each week is booked straight into Clockify, one session or one weekly series at a time. Nothing in the app records what was agreed with a family, so nobody can see at a glance:
- which clients are short of their agreed hours this week, or
- which therapists are under or over their hours.

Cover for a therapist's time off, cancellations and make-up sessions are all worked out by hand.

The assistant:
- records **what each client agreed to** (their goal) and **how it is normally booked** (their standing weekly sessions);
- builds each week as a **draft** in the app from that;
- lets the scheduling team fix the week in the calendar week views, with a tick against every goal;
- **publishes the week to Clockify** in one go.

Clockify stays the system of record for sessions; drafts, goals and standing sessions live only in our Postgres.

## Decisions (from the discussion)
- **Where it is done:** in the existing **Staff** and **Client calendar week views**, which already list one row per person. There is no separate board. A **Draft** switch shows the week's draft. The space under each name shows the goal and its progress, and later the preferences.
- **Goals are the agreement with the client.** The weekly goal is settled with the family when they start, and covers both:
  - the amount, per service, either in hours ("6 h a week") or in sessions ("2 sessions a week"), chosen per client; and
  - how it is booked: the session length ("2 h sessions", so 3 a week; or "1 h sessions", so 6 a week).

  Sessions are booked to match it. Clients' schedules rarely change; therapists change, through time off and cancellations, and then a make-up session is booked on another day.
- **Repeats live in our database, not Clockify.** Clockify has no repeating sessions. The weekly-series booking creates many separate entries far ahead. Instead, each client has **standing weekly sessions**, and each week's draft is built from them. Changes are either *just this week* (kept in the draft) or *from now on* (they change the standing sessions).
- **Publish one week at a time.** Clockify then only holds weeks the team has reviewed. The existing one-off booking and weekly-series booking stay as they are.
- **Who:** Admin and the **Scheduler** role (the scheduling coordinator) can manage drafts, goals and standing sessions, and publish. Therapists see their week **only after it is published**; drafts are never shown to them.
- **v1 scope:** standing sessions, goals with ticks, weekly drafts in the week views, checks, filters, review and publish. Suggestions, preferences and client time off come next (see "After v1").

---

## Step 1: Permissions — built
- New permissions in `packages/shared/src/rbac.ts`, in a new **Scheduling** group on the Roles & access page:
  - `schedule.plan`: see and edit drafts, goals and standing sessions (implies `appointments.read`, `clients.read`, `staff.read`).
  - `schedule.publish`: publish a week to Clockify (implies `schedule.plan` and `appointments.create`).
- Ticked by default for **Admin** and **Scheduler** (Owner always has everything). Therapists never get them.
- The existing **Scheduler** role is the scheduling coordinator; its description changes from "Front desk." to "Front desk and scheduling coordinator." No new role.
- Migration: default grants in `role_permissions`.

## Step 2: Client goals (the agreement) — built
**Fields, per client and service taken:**
- **Amount and unit:** hours a week, or sessions a week.
- **Session length:** for example 2 h. Optional when the unit is hours and the family is flexible.
- **From / to dates:** a goal can change at a renewal without losing the old one.
- **Short note**, for the team. Never clinical details.

**Where:**
- **Client week view:** under the client's name, one line per service, for example "OT 6 h · 2 h × 3". Clicking it opens an **Agreed schedule** panel for that client.
- **Clients page details pane:** the same summary, read-only.

**Tick per service, for the shown week:**
- ✓ when what is booked equals the goal.
- "4 of 6 h" when short.
- Amber "over" when above.
- A note when the session lengths differ from the agreement: "Agreed 2 h × 3, booked 1 h × 6".

**Counted:** draft sessions plus sessions already in Clockify that week. A published week keeps counting from Clockify, so a deleted (cancelled) session shows the client short, which is the cue to book a make-up.

**Done when:** a client with "OT 6 h, 2 h sessions" shows "2 of 6 h" in a week with one 2 h session.

**Built as:** see [scheduling-assistant](scheduling-assistant/README.md). Goal lines sit under each client in the Client view, with a Goals filter (All / Goal not met / No goal). Adding a goal for a service with an ongoing one from an earlier date ends the old one the day before (a renewal).

## Step 3: Standing weekly sessions — built
**One row per agreed weekly session:**
- client, service, therapist, weekday, start time, length;
- location and room (optional);
- from date, and to date (optional).

**Where:** the **Agreed schedule** panel (step 2). It lists the client's standing sessions and checks that they add up to the goal: "Standing sessions give 4 of 6 h".

**Checks:** a standing session is checked against the therapist's hours, location, booking status and last day, with the existing checks (the same code as `check-many`, with a weekday instead of a date). Problems are warnings only.

**Done when:** a client's agreed schedule shows their three standing OT sessions, and the panel ticks the goal.

**Built as:** see [scheduling-assistant](scheduling-assistant/README.md). Location and room are stored as Clockify text values (like sessions), not a room id. Time off isn't checked on standing sessions; it belongs to a particular week and the drafts (steps 5–6) handle it.

## Step 4: Therapist weekly hours goal — built
- **Fields:** **Min** and **max hours a week** per therapist, on the staff profile (built as a **Weekly hours goal** card on Overview with its own edit dialog).
- This is the hours part of the main plan's step 6 (workload), built here. The caseload cap stays in step 6.
- **Where:** under the therapist's name in the Staff week view: "18.5 h · 20–30 h", with ✓ inside the range, "under" in grey and "over" in amber.

**Built as:** see [scheduling-assistant](scheduling-assistant/README.md). Whole or half hours, 0–80; either end can be empty. The Staff view row reads "N sessions · 18.5 h · Goal 20–30 h · under".

## Step 5: Weekly drafts in the week views — built
**A draft week (Monday–Sunday)** has a status: **Draft → Ready → Published**.

**Creating it** ("New draft for the week of Jan 4"), with three starting points:
- **From standing sessions** (the default);
- **Copy of last week's sessions in Clockify**;
- **Copy of an earlier draft**;

or empty. A standing session that already has a matching session in Clockify that week (same client, therapist, service and start, for example from an earlier weekly series) is linked, not drafted twice. It shows as "In Clockify".

**Draft mode** in the Staff and Client week views (only with `schedule.plan`):
- Draft sessions have a dashed outline.
- Sessions already in Clockify show as now.
- Add, move, change and remove draft sessions with the same pickers as New session (client, service, therapist, location, room).
- Each change asks whether it is **just this week** or **from now on**. *From now on* updates the standing session from that date.
- Under each name: the goal progress from steps 2 and 4.
- Week header: "36 sessions · 4 warnings · 3 goals short".

**Filters:** therapist, client, service, discipline, location; "Goal not met", "Has warnings", "Not in Clockify yet".

**Done when:** a draft built from standing sessions fills the Client week view, and moving a session to another therapist for that week only leaves the standing session unchanged.

**Built as:** see [scheduling-assistant](scheduling-assistant/README.md). A **Draft** switch in the toolbar and a **Draft week** bar (New draft, count, Only draft sessions, Add session, Discard). The week header shows "· N drafts"; warnings and the "Has warnings" filter arrive with step 6. Only the "Not in Clockify yet" filter is built (as **Only draft sessions**); the other filters are the views' existing ones.

## Step 6: Checks on draft sessions — built
Every draft session is checked with the existing checks, so each later rule appears here for free:
- hours and location (step 1),
- time off (step 2),
- start date, last day and booking status (step 3),
- double-booking.

Double-booking covers both other drafts in the week and sessions already in Clockify, for the therapist and for the client. Room clashes and room capacity use the Locations data.

**Shown as:**
- a red outline on the session,
- the reason on hover,
- the week's warning count.

Time off approved after the draft was made shows straight away, for example "Aashiqui off Tue: 3 sessions need cover". Warnings never block. "Mark ready anyway" is allowed.

**Built as:** see [scheduling-assistant](scheduling-assistant/README.md). Checked on every read of the week (server, `lib/draft-checks.ts`). An "N to check" button in the Draft week bar filters to them (the plan's "Has warnings" filter), and the cover note names each therapist on approved time off. The client double-booking warning counts only sessions with a different therapist (the same therapist is the therapist warning).

## Step 7: Review and publish — built
- **Mark ready:** with `schedule.plan`. **Publish week:** with `schedule.publish`. Admin or Scheduler publishes.
- **Publish** creates the week's draft sessions in Clockify (client project, service task, therapist, time, location and room fields, as the booking form does).
- **Clockify create is not idempotent.** Each draft session stores its Clockify entry id as soon as it is created. A retry after a failure creates only those still missing. Publishing never makes duplicates.
- **Result:** "42 created, 1 failed: the service isn't on this client's project in Clockify". Failed ones stay in the draft to fix and publish again.
- **After publish:**
  - The week is **Published**.
  - Therapists see their sessions as they do today.
  - Changes go through the normal edit form (Clockify).
  - Adding a session to a published week publishes just that one.

## Data model (sketch)
All of these are PHI (they tie a client to times and therapists). Each table has `created_at`, `updated_at` and `deleted_at` (soft delete) and is referenced by audit events.
- `client_goals`:
  - `client_id`, `service_id`;
  - `unit` (`hours` | `sessions`), `amount`, `session_minutes` (nullable);
  - `starts_on`, `ends_on`;
  - `note` (≤ 200 characters).
- `standing_sessions`:
  - `client_id`, `service_id`, `staff_id`;
  - `weekday` (ISO 1–7), `start_time`, `minutes`;
  - `location`, `room_id`;
  - `starts_on`, `ends_on`.
- `staff`: `min_week_hours`, `max_week_hours` (not PHI).
- `schedule_weeks`:
  - `week_start` (a Monday, unique);
  - `status` (`draft` | `ready` | `published`);
  - `ready_by`, `ready_at`, `published_by`, `published_at`.
- `draft_sessions`:
  - `week_id`, `standing_session_id` (nullable);
  - client, service, staff, start and end, location, room;
  - `clockify_entry_id` (set once created in Clockify);
  - `publish_error`.

## API (sketch)
- `GET|PUT /api/clients/:id/agreed-schedule`: goals and standing sessions.
- `POST /api/schedule/weeks`: create a draft from standing sessions, from last week, from a draft, or empty.
- `GET /api/schedule/weeks/:weekStart`: draft sessions, checks and goal progress for the week. Read through the existing calendar query where possible.
- `POST|PATCH|DELETE /api/schedule/weeks/:weekStart/sessions`: with `scope: 'week' | 'from_now'`.
- `POST /api/schedule/weeks/:weekStart/ready`
- `POST /api/schedule/weeks/:weekStart/publish`

All of these use POST bodies, never URLs, for client ids in searches. Each route has a permission check. Each read and write writes an audit event with ids and counts only, for example `schedule.publish` with `{ weekStart, created: 42, failed: 1 }`.

## Verification (every step)
- `pnpm typecheck`, `pnpm test` (integration tests per step on real Postgres), `pnpm build`.
- Browser check in the week views with real staff and clients. Drafts are created and removed in the dev database.
- **Publishing is tested only with the Test Client project** and the Aim Pediatric Therapy account, at times away from real sessions. Every created entry is deleted afterwards and reported.
- Docs: a new `docs/scheduling-assistant/README.md` and an entry in `docs/README.md`. `docs/calendar`, `docs/clients` and `docs/access` are updated.

---

## After v1: client preferences and client time off
Its own feature, planned after the assistant is in use. Each item becomes a check on draft sessions, a note under the client's name, or a filter for finding cover:
- **Client time off / time away:** whole days or part of a day, like therapists' time off (step 2 of the main plan). Their standing sessions are left out of the draft, and the goal shows "Away" instead of "short".
- **Availability:** the days and times the client can come.
- **Preferred therapists**, and **this therapist only**: if that therapist is away, the session is cancelled for the week instead of reassigned.
- **Never with this therapist:** the server refuses it. This merges with the main plan's step 8 (clients to avoid).
- **Needs a second therapist** to assist: one session with two people, each with their own Clockify entry.
- **Session shape preferences**, where the agreement allows flexibility ("2 h × 3 or 1 h × 6").

Later, if wanted:
- **Suggestions:** "Who can take this slot?" (main plan step 10) opened from an empty slot or a short goal in draft mode.
- **Auto-fill:** short goals filled with proposed sessions to accept or reject.

## After both are built: revise the main scheduling plan
Once the assistant and client preferences are built, `docs/scheduling-plan.md` needs revising:
- Step 6 loses its hours part (built here in step 4).
- Step 8 merges with "never with this therapist".
- Step 10's finder opens from the draft week.
- Each remaining step adds its rule to draft sessions as well as to booking.
