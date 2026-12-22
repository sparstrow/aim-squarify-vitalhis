import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { JOBS, jobIdSchema, jobUpdateSchema, scheduleAllowed, type JobId, type JobRun, type JobStatus, type JobsResponse } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { nextRunAt } from '../lib/job-schedule.ts';
import { clockifyConfigured, type Jobs } from '../jobs/index.ts';
import { loadJobSettings } from '../jobs/settings.ts';

const RUNS_SHOWN = 10;

interface RunRow {
  id: string;
  job: JobId;
  started_at: Date;
  finished_at: Date | null;
  outcome: JobRun['outcome'];
  counts: Record<string, number | boolean>;
  error_code: string | null;
  triggered_by: string | null;
}

const toRun = (r: RunRow): JobRun => ({
  id: Number(r.id),
  startedAt: r.started_at.toISOString(),
  finishedAt: r.finished_at?.toISOString() ?? null,
  outcome: r.outcome,
  counts: r.counts,
  errorCode: r.error_code,
  manual: r.triggered_by !== null,
});

/**
 * Settings -> Organization -> Scheduled jobs: every automatic job with its switch, schedule and run
 * history. Owners and Admins only (settings.access). Nothing here is PHI: ids, schedules and counts.
 */
export async function jobRoutes(
  app: FastifyInstance,
  { config, db, jobs }: { config: Config; db: Db; jobs: (Pick<Jobs, 'requestClockifySync'> & Partial<Pick<Jobs, 'applySchedules' | 'requestRun'>>) | null },
) {
  const access = requirePermission(db, 'settings.access');
  const jobParams = z.object({ job: jobIdSchema });

  async function status(): Promise<JobsResponse> {
    const connected = clockifyConfigured(config);
    const settings = await loadJobSettings(db);
    const out: JobStatus[] = [];
    for (const s of settings) {
      const { rows } = await db.query<RunRow>(`SELECT id, job, started_at, finished_at, outcome, counts, error_code, triggered_by FROM job_runs WHERE job = $1 ORDER BY started_at DESC, id DESC LIMIT $2`, [s.job, RUNS_SHOWN]);
      const runs = rows.map(toRun);
      const available = s.job !== 'clockify_sync' || connected;
      out.push({
        id: s.job,
        enabled: s.enabled,
        schedule: s.schedule,
        kinds: [...JOBS[s.job].kinds],
        nextRunAt: s.enabled && available ? nextRunAt(s.schedule, new Date(), config.timeZone).toISOString() : null,
        available,
        lastRun: runs[0] ?? null,
        runs,
      });
    }
    return { jobs: out, clockifyConnected: connected };
  }

  app.get('/api/jobs', { preHandler: requirePermission(db, ['settings.access', 'settings.read']) }, async () => status());

  app.put('/api/jobs/:job', { preHandler: access }, async (req) => {
    const { job } = jobParams.parse(req.params);
    const body = jobUpdateSchema.parse(req.body);
    if (body.schedule && !scheduleAllowed(job, body.schedule)) {
      throw new HttpError(400, 'schedule_not_allowed', `${JOBS[job].name} can't use that kind of schedule.`);
    }
    if (job === 'clockify_sync' && !clockifyConfigured(config)) {
      throw new HttpError(409, 'not_configured', 'Clockify isn’t connected on this server, so the sync can’t be scheduled.');
    }
    await withTransaction(db, async (tx) => {
      const cur = (await loadJobSettings(tx)).find((s) => s.job === job)!;
      const enabled = body.enabled ?? cur.enabled;
      const schedule = body.schedule ?? cur.schedule;
      const changed: string[] = [];
      if (enabled !== cur.enabled) changed.push('enabled');
      if (JSON.stringify(schedule) !== JSON.stringify(cur.schedule)) changed.push('schedule');
      await tx.query(
        `INSERT INTO job_settings (job, enabled, schedule, updated_by, updated_at) VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (job) DO UPDATE SET enabled = EXCLUDED.enabled, schedule = EXCLUDED.schedule, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [job, enabled, JSON.stringify(schedule), req.auth!.user.id],
      );
      await writeAudit(tx, { ...auditContext(req), action: 'job.updated', outcome: 'success', entityType: 'job', metadata: { job, changed } });
    });
    await jobs?.applySchedules?.();
    return status();
  });

  app.post('/api/jobs/:job/run', { preHandler: access }, async (req, reply) => {
    const { job } = jobParams.parse(req.params);
    if (job === 'clockify_sync' && !clockifyConfigured(config)) {
      throw new HttpError(409, 'not_configured', 'Clockify isn’t connected on this server, so the sync can’t run.');
    }
    if (!jobs?.requestRun) throw new HttpError(503, 'jobs_unavailable', 'Background jobs aren’t running on this server.');
    await withTransaction(db, (tx) => writeAudit(tx, { ...auditContext(req), action: 'job.run_requested', outcome: 'success', entityType: 'job', metadata: { job } }));
    await jobs.requestRun(job, req.auth!.user.id);
    return reply.code(202).send({ ok: true });
  });
}
