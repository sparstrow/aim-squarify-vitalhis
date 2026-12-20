import { JOBS, JOB_IDS, scheduleSchema, type JobId, type Schedule } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

export interface JobSetting {
  job: JobId;
  enabled: boolean;
  schedule: Schedule;
}

/** The sync schedule env gave before it moved to the database: only used when no row exists yet. */
export function syncSettingFromEnv(cron: string): { enabled: boolean; schedule: Schedule } {
  const trimmed = cron.trim();
  if (!trimmed) return { enabled: false, schedule: JOBS.clockify_sync.defaultSchedule };
  const m = /^\*\/(5|15|30|60) \* \* \* \*$/.exec(trimmed);
  if (m) return { enabled: true, schedule: { kind: 'every', minutes: Number(m[1]) as 5 | 15 | 30 | 60 } };
  if (trimmed === '0 * * * *') return { enabled: true, schedule: { kind: 'every', minutes: 60 } };
  return { enabled: true, schedule: JOBS.clockify_sync.defaultSchedule };
}

/** Creates the Clockify sync row from CLOCKIFY_SYNC_CRON if there isn't one. Env is only the first default. */
export async function ensureSyncSetting(db: DbClient, syncCron: string): Promise<void> {
  const s = syncSettingFromEnv(syncCron);
  await db.query(`INSERT INTO job_settings (job, enabled, schedule) VALUES ('clockify_sync', $1, $2) ON CONFLICT (job) DO NOTHING`, [s.enabled, JSON.stringify(s.schedule)]);
}

/** Every job's setting; a job with no row (the sync before start-up) gets its default. */
export async function loadJobSettings(db: DbClient): Promise<JobSetting[]> {
  const { rows } = await db.query<{ job: JobId; enabled: boolean; schedule: unknown }>(`SELECT job, enabled, schedule FROM job_settings`);
  return JOB_IDS.map((job) => {
    const row = rows.find((r) => r.job === job);
    const parsed = row ? scheduleSchema.safeParse(row.schedule) : null;
    if (row && parsed?.success) return { job, enabled: row.enabled, schedule: parsed.data };
    return { job, enabled: JOBS[job].defaultEnabled, schedule: JOBS[job].defaultSchedule };
  });
}
