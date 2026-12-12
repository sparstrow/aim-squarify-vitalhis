/**
 * Fill clients' "services taken" and staff's "services offered" from the Clockify detailed report:
 * every task (service) a client's project was logged under, and every task a staff member logged.
 * Only adds; never removes, and never re-adds a service that was removed by hand. Fees
 * (cancellation, late pick-up) and internal time are skipped.
 *
 *   pnpm services:fill --from 2023-01-01 [--to 2026-12-31] [--dry-run]
 */
import { parseArgs } from 'node:util';
import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { createClockifyClient, reportEntrySchema } from '../clockify/client.ts';
import { chunks, FETCH_PAD_MS, fetchRange } from '../clockify/sync.ts';
import { fillServicesFromReport, type ServiceSighting } from '../clockify/services-fill.ts';
import { refreshServiceState } from '../clockify/service-usage.ts';

const { values } = parseArgs({ options: { from: { type: 'string' }, to: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
const config = loadConfig();
const parseDate = (s: string | undefined) => {
  if (!s) return undefined;
  const d = new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const from = parseDate(values.from);
const to = parseDate(values.to) ?? new Date(Date.now() + 86_400_000);
const dryRun = !!values['dry-run'];
if (!from || to === null) {
  console.error('Usage: pnpm services:fill --from 2023-01-01 [--to 2026-12-31] [--dry-run]');
  process.exitCode = 1;
} else if (!config.clockify.apiKey || !config.clockify.workspaceIds.length) {
  console.error('Set CLOCKIFY_API_KEY and CLOCKIFY_WORKSPACE_IDS in apps/api/.env first.');
  process.exitCode = 1;
} else {
  const client = createClockifyClient({ apiKey: config.clockify.apiKey, apiUrl: config.clockify.apiUrl, reportsUrl: config.clockify.reportsUrl });
  const db = createPool(config);
  try {
    for (const ws of config.clockify.workspaceIds) {
      // Entries are de-duplicated by id: the padded chunks overlap.
      const byId = new Map<string, ServiceSighting>();
      for (const [s, e] of chunks(from, to)) {
        const raw = await fetchRange(client, ws, new Date(s.getTime() - FETCH_PAD_MS), new Date(e.getTime() + FETCH_PAD_MS));
        for (const r of raw) {
          const p = reportEntrySchema.safeParse(r);
          const id = p.success ? (p.data._id ?? p.data.id) : undefined;
          if (p.success && id) byId.set(id, { project_id: p.data.projectId ?? null, user_id: p.data.userId ?? null, task_name: p.data.taskName ?? null });
        }
        process.stdout.write('.');
      }
      const tx = await db.connect();
      try {
        await tx.query('BEGIN');
        const r = await fillServicesFromReport(tx, ws, byId.values());
        await refreshServiceState(tx, ws);
        await tx.query(dryRun ? 'ROLLBACK' : 'COMMIT');
        console.log(
          `\n${ws}${dryRun ? ' (dry run, nothing saved)' : ''}: ${r.entries} entries, ${r.matched} matched a service, ${r.fees} fees skipped, ` +
            `${r.unmatchedNames} task names with no matching service.\n` +
            `  Clients: ${r.clients.added} services added across ${r.clients.updated} clients.\n` +
            `  Staff:   ${r.staff.added} services added across ${r.staff.updated} staff.`,
        );
      } catch (err) {
        await tx.query('ROLLBACK');
        throw err;
      } finally {
        tx.release();
      }
    }
  } finally {
    await db.end();
  }
}
