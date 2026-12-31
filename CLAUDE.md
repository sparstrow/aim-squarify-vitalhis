# VitalHIS — project instructions

## What this is
A minimal, standalone clinic app for **Aim Pediatric Therapy**. Session/time data comes from **Clockify** (detailed report, synced in); everything Clockify can't hold — users, clients, rooms, locations — lives in our own Postgres.

`prototype/` is the old Claude Design clickable prototype. It is **reference only** (design language, page ideas) — don't build on it, and don't port features from it unless the user asks for them.

## Scope: one feature at a time
The user decides which features are needed, one by one. Build only what they ask for. Don't add speculative modules, settings, tiers, or "future-proof" structure. Smaller is better.

## Stack (locked)
- `apps/web` — Vite, React, TypeScript, shadcn/ui (Tailwind v4), TanStack Query + Router.
- `apps/api` — Node, TypeScript, Fastify, Zod, `pg`.
- `packages/shared` — Zod schemas, types, RBAC (`rbac.ts`) used by both sides.
- pnpm workspaces. Background jobs (Clockify sync) will use `pg-boss` when that feature lands.

## Moving off Clockify: every feature works in both modes
VitalHIS will replace Clockify (`docs/standalone-plan.md`): one codebase, the same live database, and a one-way server switch for where sessions are kept. Until then:
- New features read sessions, clients, staff and prices from our own tables, and reach Clockify only through `ClockifyClient` (`apps/api/src/clockify/client.ts`), never directly.
- When a step of the plan ships or a decision changes, update the plan in the same change.

## Database: portable Postgres
Supabase is used **only as a hosted Postgres** today; the plan is to move to AWS RDS. So:
- No Supabase Auth, PostgREST/supabase-js, Edge Functions, Storage, Realtime, or `auth.uid()` RLS.
- Plain SQL migrations in `apps/api/migrations/NNNN_name.sql`, standard Postgres 15+ only. Never edit an applied migration — add a new one (the runner rejects edited files).
- Only `DATABASE_URL` (+ SSL settings) should change when moving hosts.

## HIPAA-minded code (always)
BAA/hosting is out of scope for now, but code must be compliant by construction:
- **Every route** that touches PHI checks a permission from `packages/shared/src/rbac.ts` on the server (`requirePermission`). UI checks are for display only.
- **Every read/write of PHI writes an audit event** (`writeAudit`), inside the same transaction as the change. Audit metadata holds ids/counts only — never names, notes or clinical text. `audit_log` is append-only (DB trigger).
- Minimum necessary: endpoints return only the fields the role needs.
- Never log request bodies, PHI, cookies or tokens. Error messages sent to the client never echo input values.
- PHI tables get `created_at`/`updated_at`/`deleted_at` (soft delete) and stay referenced by the audit log.
- Secrets only in server env vars. Nothing sensitive in the web bundle, URLs or localStorage.
- Sessions: httpOnly SameSite=Strict cookie, server-side idle timeout + client auto-logoff (minutes are a clinic setting, `idleSignOutMinutes`), CSRF header on unsafe methods.

## Settings, not hardcoded policy
Clinic **policy** belongs in settings; only **technical** limits belong in code.
- Before writing a number, a list, a name to match or an on/off rule, ask: *would the clinic manager ever want to change this?* If yes, it's a setting. Examples: notice days, hold days, "leaving soon" windows, max dyads, default open hours, contact relationships, exclusion reasons. Anything read from a Clockify service, status or type name goes through the name rules (`packages/shared/src/name-rules.ts`): never match a name in code.
- Clinic-wide settings live in the one-row `clinic_settings` table (new migration per column, `NOT NULL DEFAULT <today's value>` + a `CHECK` range), the Zod schema in `packages/shared/src/clinic-settings.ts`, `loadClinicSettings()` on the server and a control on `/settings` with an ⓘ help. Changes go through `PUT /api/settings` (`users.manage`) and audit `settings.updated` (keys changed only, never values that could be PHI). A group of word lists edited together (like `name_rules`) can be one `jsonb` column validated by its Zod schema; lists whose items have a life of their own (reasons, relationships) get their own small table.
- The server reads the setting; never duplicate the value in the web app — the client gets it from `GET /api/settings`.
- Deployment/infra values (DB, Clockify keys and field ids, cron, longest sign-in, SMTP, AI keys, time zone) stay in env (`apps/api/src/config.ts`). Pure technical limits (page sizes, batch sizes, retries, timeouts, max lengths) stay as named constants.
- Don't add settings speculatively: when a feature has a policy value, ship it with today's value as the default and **tell the user it could be a setting** — they decide. Only build the settings the user asks for.
- The prototype's Settings (`prototype/ui_kits/vitalhis_app/pages/Settings.jsx`, `SettingsCatalog.jsx`) is the reference for how the page grows: areas (Organization, Scheduling, Clients, People & access, Notifications, Security & data) with a left rail. Use its layout, not its feature list.

## Design language
shadcn/ui, Neutral base, Clockify blue primary (`#0287c5` light / `#03a9f4` dark), light + dark themes. Tokens in `apps/web/src/index.css`. Add components with the shadcn CLI from `apps/web` (`pnpm dlx shadcn@latest add <name>`) — then check imports: the CLI has written `from "cn"` instead of `from "@/lib/utils"`. Use the motion tokens (`--dur-*`, `--ease-*`); reduced motion is respected globally.

## Appointments: validate, warn, explain (always)
Any feature that changes data that can affect appointments (sessions, drafts, standing sessions, services a client takes, holds or end dates, staff hours or time off, client availability or time off, rooms and locations, clinic settings such as holidays or cancellation rules) must do all three:
- **Validate on the server** against the appointments it touches (booked sessions in Clockify, draft sessions, standing sessions), in the same request as the change. A UI-only check doesn't count. Warn, never silently drop or move sessions; refuse only what the product already refuses.
- **Show the result as warnings** on the appointments: add or reuse a warning kind in the shared warning schema (`packages/shared/src/schedule.ts`) and produce it where the others are (`checkDrafts` for appointments, drafts and programs, `agreed-schedule.ts` for standing sessions, the booking checks in `routes/staff-profile.ts`), so the appointments table and the session warnings list flag a later problem, not only the moment of the change. Add a test for each place.
- **Pop up the affected appointments while the change is being made**: before saving, list what is affected (counts, the late or risky ones called out, what will happen to each) and ask what to do (cancel, delete, keep). Check again when saving, because time passes. Reference: the pause/end pop-up in `apps/web/src/components/service-hold.tsx` and `apps/api/src/lib/service-hold.ts`.

## Auto scheduling: it learns every confirmed scenario (always)
The goal is a schedule that plans itself. Auto scheduling (`docs/auto-scheduling/README.md`) is kept up to date with how the clinic really schedules:
- **Notice new scenarios.** Whenever the work or the user brings up a scheduling situation that isn't in its *Scenarios* table (a new rule, an exception, a warning, a fix somebody made by hand), say so and suggest what auto scheduling should do.
- **Ask whether it's right.** Only what the user confirms becomes a rule. Never turn a one-off, or a guess, into one.
- **Update it in the same change.** A confirmed scenario gets its row in the table, the rule in the auto scheduling code and a test. A new scheduling check or warning is used by auto scheduling too. Until the code exists, or if the rule can't be built yet, add the row as confirmed and not built, and tell the user.
- Clinic policy in a rule is a setting, and it uses the app's own checks, never a copy of them. It changes drafts only, says why for every change, and can be undone.

## Every feature ships with
- Server: Zod-validated routes, permission check, audit events, integration tests (`apps/api/test`, real Postgres).
- Client: loading, empty, error and no-access states.
- Client: keep the browser tab title updated to the current page or open profile/record (`<Name> · VitalHIS`) via `PageHeader` (which calls `useTabTitle(tabTitle ?? title)`) or `useTabTitle(...)` in `apps/web/src/lib/tab-title.ts` when a page doesn't render `PageHeader`. On profile/detail pages and sub-views (client, staff, program, selected location/unit, open service, guide, etc.), show the record's name — never leave the tab stuck on a generic section name. Only pass `tabTitle` to `PageHeader` when the visible heading isn't a tab name (e.g. a greeting on Home) or when a sub-selection narrows the page.
- Client: an ⓘ help button (`HelpTarget`, `apps/web/src/components/help/`) on the page title, each section or card title, and any field, filter, column or badge whose meaning isn't obvious (never inside a button, link or tab trigger: put it beside them). Each says what it is and what it's for, in a sentence or two of plain language for clinic staff. Keep the help text in one `HelpMap` per page or feature (`help.ts` next to it). Never put client names, notes or other PHI in help text.
- Appointments: if it changes data that can affect appointments, the three rules in "Appointments: validate, warn, explain" above.
- Profile summary (the **Summary** card on top of Overview, `packages/shared/src/profile-summary.ts`): keep it true **in the same change**. Whenever something is added to, changed on or removed from a client or therapist profile (a field, a tab, a flag, a status, a warning or a missing-information item), ask: *would someone reading only the Summary need to know this?* If yes, add or change its sentence; if no, say so in the pull request. If a tab is renamed or its content moves, fix the line's `tab`. The rules:
  - Fixed rules, never AI. Short plain sentences that say "they", and only facts that are on the profile.
  - Something the reader has no permission for is passed as `null` and its line is left out: never "none". Never the reason a pair is kept apart, and no prices or rates.
  - Its numbers match the rest of the page (the same counting as the cards, the calendar and the goals).
  - Each sentence gets a test in `apps/api/test/profile-summary.test.ts`. Then read the Summary of a few demo clinic clients and therapists, and update the table in `docs/profile-summary/README.md` and the *Read a client's or therapist's profile in plain English* guide.
- Assistant connector (the MCP server, `apps/api/src/lib/connector-tools.ts`): keep it up to date with the app **in the same change**. Whatever the feature lets people see, the assistant can look at (a field on what a tool returns, or a `view`); whatever it lets people do with sessions, schedules, clients or therapists, the assistant has a tool for, or `docs/assistant-connector/README.md` says why not. Tools call the app's own routes, hold back a save with warnings (a session tool can then save it with the `saveAnyway` code, after the person has seen every warning and said yes), never delete, and get a test through `/api/mcp`. If a tool would need a permission API keys can't carry yet, **ask the user first**; never widen the assistant's access on your own. Update the tool table in `docs/assistant-connector/README.md` and the *Connect Claude as the clinic's assistant* guide too.
- Docs: a `docs/<feature>/README.md` (Overview / Data model / API / Access & audit / Notes) and an entry in `docs/README.md`.
- Scheduling procedures (`/procedures`, `packages/shared/src/procedures.ts`): the admin team follows them, so keep them true **in the same change**. If the change adds, removes, renames or reorders anything someone does to a therapist profile, a client profile or the schedule, or what the app then does by itself, update every situation it touches; add a situation when none covers it, and a row for every new warning kind. `apps/api/test/procedures.test.ts` catches renamed buttons, tabs and warnings, but not steps that are now wrong: read the situations yourself. Say in the pull request which ones changed, or that none did. How: `docs/procedures/README.md`.
- Knowledge center: every feature and workflow built adds a guide to `/knowledge` or updates the one it changes (`packages/shared/src/guides.ts`): the steps, what the app shows in each situation, who gets to see it (`needs`: the permission the page or button needs), and a sharp screenshot beside each step taken in the demo clinic only (made-up people, never the dev app). How: `docs/knowledge-center/README.md`.

## Commands
`pnpm db:up` (Docker Postgres on :15432) · `pnpm db:migrate` · `pnpm --filter @vitalhis/api db:seed:dev` · `pnpm dev` · `pnpm test` · `pnpm typecheck` · `pnpm build`
