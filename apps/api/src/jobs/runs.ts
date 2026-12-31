import type { JobId, JobOutcome } from '@vitalhis/shared';
import type { Db } from '../db/pool.ts';
import { changeActor } from '../lib/change-actor.ts';

export type RunCounts = Record<string, number | boolean>;
export interface RunResult {
  outcome?: JobOutcome;
  counts?: RunCounts;
  /** Short code (letters and underscores) when the outcome is "failed". */
  errorCode?: string;
}

/** Only a short code goes in the history: error messages can carry data. */
export function errorCodeOf(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[a-z][a-z0-9_]{0,40}$/.test(code) ? code : 'unexpected_error';
}

/**
 * Wraps a job's work so every run leaves a job_runs row: when it started and finished, how it ended
 * and counts (never names). A thrown error is recorded as a code and thrown again.
 */
export async function recordRun(db: Db, job: JobId, triggeredBy: string | null, work: () => Promise<RunResult | void>): Promise<void> {
  const { rows } = await db.query<{ id: string }>(`INSERT INTO job_runs (job, triggered_by) VALUES ($1, $2) RETURNING id`, [job, triggeredBy]);
  const id = rows[0]!.id;
  let result: RunResult | void;
  try {
    result = await changeActor.run(() => ({ email: null, source: 'Scheduled job' }), work);
  } catch (err) {
    await db.query(`UPDATE job_runs SET finished_at = now(), outcome = 'failed', error_code = $2 WHERE id = $1`, [id, errorCodeOf(err)]);
    throw err;
  }
  await db.query(`UPDATE job_runs SET finished_at = now(), outcome = $2, counts = $3, error_code = $4 WHERE id = $1`, [
    id,
    result?.outcome ?? 'success',
    JSON.stringify(result?.counts ?? {}),
    result?.errorCode ?? null,
  ]);
}
