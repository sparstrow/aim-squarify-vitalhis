/**
 * Find staff in older Clockify history without storing those sessions. Reads the detailed report
 * over the range (in the same chunks as the sync) and adds anyone not seen yet; names follow the
 * newest entry. Sessions themselves are only stored by the normal sync.
 *
 *   pnpm staff:discover --from 2024-01-01 [--to 2026-12-01]
 */
import { parseArgs } from 'node:util';
import { loadConfig } from '../config.ts';
import { createPool, withTransaction } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import { createClockifyClient, reportEntrySchema } from '../clockify/client.ts';
import { chunks, FETCH_PAD_MS, fetchRange } from '../clockify/sync.ts';
import { syncStaff, type StaffSighting } from '../clockify/staff.ts';

const { values } = parseArgs({ options: { from: { type: 'string' }, to: { type: 'string' } } });
const config = loadConfig();
const parseDate = (s: string | undefined) => {
  if (!s) return undefined;
  const d = new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const from = parseDate(values.from);
const to = parseDate(values.to) ?? new Date(Date.now() + 86_400_000);
if (!from || to === null) {
  console.error('Usage: pnpm staff:discover --from 2024-01-01 [--to 2026-12-01]');
  process.exitCode = 1;
} else if (!config.clockify.apiKey || !config.clockify.workspaceIds.length) {
  console.error('Set CLOCKIFY_API_KEY and CLOCKIFY_WORKSPACE_IDS in apps/api/.env first.');
  process.exitCode = 1;
} else {
  const client = createClockifyClient({ apiKey: config.clockify.apiKey, apiUrl: config.clockify.apiUrl, reportsUrl: config.clockify.reportsUrl });
  const db = createPool(config);
  try {
    for (const ws of config.clockify.workspaceIds) {
      const sightings: StaffSighting[] = [];
      let fetched = 0;
      for (const [s, e] of chunks(from, to)) {
        const raw = await fetchRange(client, ws, new Date(s.getTime() - FETCH_PAD_MS), new Date(e.getTime() + FETCH_PAD_MS));
        fetched += raw.length;
        for (const r of raw) {
          const p = reportEntrySchema.safeParse(r);
          const start = p.success ? p.data.timeInterval?.start : null;
          if (p.success && start) sightings.push({ clockify_user_id: p.data.userId ?? null, user_name: p.data.userName ?? null, start_at: new Date(start).toISOString() });
        }
        process.stdout.write('.');
      }
      const result = await withTransaction(db, async (tx) => {
        const r = await syncStaff(tx, ws, sightings);
        await writeAudit(tx, {
          actorUserId: null,
          action: 'staff.discovered',
          outcome: 'success',
          entityType: 'clockify_workspace',
          entityId: ws,
          metadata: { via: 'cli', fetched, seen: r.seen, added: r.added, renamed: r.renamed },
        });
        return r;
      });
      console.log(`\n${ws}: ${fetched} entries read, ${result.seen} staff seen, ${result.added} new, ${result.renamed} renamed`);
    }
  } finally {
    await db.end();
  }
}
