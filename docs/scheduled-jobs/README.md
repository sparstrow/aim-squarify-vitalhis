# Scheduled jobs

## Overview
**Settings → Organization → Scheduled jobs** (`/settings/scheduled-jobs`) lists every automatic job. Each has an on/off switch, an editable schedule, next and last run, a **Recent runs** list (last 10) and **Run now**. Owners and Admins only (`settings.access`).

| Job id | Name | What it does | Schedule kind | Default |
|---|---|---|---|---|
| `auto_sessions` | Make sessions ahead | Creates each client's sessions in Clockify for the coming weeks from their recurring sessions, and the coming dates of [weekly groups](../programs/README.md) (`lib/auto-sessions.ts`, `lib/program-weeks.ts`) | weekly | Sunday 01:00, **off** |
| `clockify_sync` | Clockify sync | Reads sessions, clients and staff from Clockify | every 5/15/30/60 min | every 15 min, on |
| `last_days` | Last days | Staff and clients past their last day: set inactive, accounts off, notify | daily | 00:05, on |

Schedules are **presets**, never free-text cron: `{kind:'every', minutes}`, `{kind:'daily', time:'HH:MM'}` (5-minute steps), `{kind:'weekly', weekday 1..7 (ISO), time}`. Times are in the clinic time zone (`CLINIC_TIME_ZONE`). Which kind each job allows is fixed in `packages/shared/src/jobs.ts`, which also holds the job names and descriptions and the one preset → cron function (`scheduleToCron`).

Confirmations: turning **Last days** off ("staff and clients past their last day keep their access and status until it runs again") and turning **Make sessions ahead** on ("check the Recurring sessions page first") each ask first.

States: loading skeleton, error with retry, no-access. ⓘ help on the title, each job, the schedule, the switch, Run now and Recent runs (`apps/web/src/pages/scheduled-jobs.help.ts`).

## Data model
Migration `0069_jobs.sql`:
- `job_settings (job PK, enabled, schedule jsonb, updated_by, updated_at)`: seeded for `last_days` and `auto_sessions`.
- `job_runs (id, job, started_at, finished_at, outcome 'success'|'failed'|'skipped', counts jsonb, error_code, triggered_by)`, indexed on `(job, started_at DESC)`. Counts only, never names; a failure stores a short code, never a message. `triggered_by` is set for Run now.

Each run's counts: last days `{staff, clients}`; sync `{workspaces, fetched, inserted, updated, removed, failedWorkspaces}`; make sessions ahead the `AutoSessionsResult` (`weeks, createdWeeks, added, published, matched, failed, withWarnings, skippedWeeks, clockifyOff`, and `groupDates` when dates were added to weekly groups).

## API
- `GET /api/jobs`: each job's `enabled`, `schedule`, allowed `kinds`, `nextRunAt` (null when off or unavailable), `available`, `lastRun` and last 10 `runs`; plus `clockifyConnected`.
- `PUT /api/jobs/:job` `{ enabled?, schedule? }`: validates the kind is allowed (400 `schedule_not_allowed`), saves, calls `jobs.applySchedules()`, returns the list. The sync answers 409 `not_configured` without Clockify.
- `POST /api/jobs/:job/run`: 202, `jobs.requestRun(job, userId)`. The sync answers 409 `not_configured` without Clockify; make sessions ahead still runs and reports `clockifyOff`.

## Access & audit
Every route needs `settings.access` (denials audited as `access.denied`). `job.updated` (job id and the keys changed: `enabled`, `schedule`) and `job.run_requested` (job id). Nothing here is PHI.

## Notes
- **How it runs.** pg-boss stores its schedules in Postgres, so one instance's change applies to all. `startJobs` reads `job_settings`, `schedule`s each enabled job (`tz` = clinic zone) and `unschedule`s the rest; `applySchedules()` repeats that after each save. Workers wrap their work in `recordRun` (`jobs/runs.ts`), which writes the `job_runs` row. Queues: `clockify-sync`, `staff-departures` (Last days), `auto-sessions`, all "stately" (one queued, one running).
- **Start-up catch-up.** One Last days run is queued at start-up, only when the job is on.
- **The sync schedule moved from env to the database.** `CLOCKIFY_SYNC_CRON` is now only the first default: if there is no `clockify_sync` row at start-up it is created from it (`*/N * * * *` with N 5/15/30/60 → every N; empty → off, every 15; anything else → every 15). After that the Settings page is the source of truth and the env value is ignored.
- Last days used to be fixed at `5 0 * * *`; it is now the same default but editable.
- Next run is worked out by the API from the preset and the clinic time zone (`lib/job-schedule.ts`).
- Tests: `apps/api/test/jobs.test.ts`.
