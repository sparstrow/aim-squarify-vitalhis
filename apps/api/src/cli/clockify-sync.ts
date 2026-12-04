/**
 * Run a Clockify sync now, outside the schedule. Use it for the first backfill.
 *
 *   pnpm clockify:sync                          # the usual lookback window
 *   pnpm clockify:sync --from 2025-01-01        # backfill from a date (to tomorrow)
 *   pnpm clockify:sync --from 2025-01-01 --to 2025-07-01
 *   pnpm clockify:sync --list                   # workspaces this API key can see
 *   pnpm clockify:sync --fields                 # time-entry custom fields (for CLOCKIFY_LOCATION_FIELD_ID)
 */
import { parseArgs } from 'node:util';
import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { createClockifyClient } from '../clockify/client.ts';
import { runClockifySync } from '../clockify/sync.ts';

const { values } = parseArgs({ options: { from: { type: 'string' }, to: { type: 'string' }, list: { type: 'boolean' }, fields: { type: 'boolean' } } });
const config = loadConfig();
if (!config.clockify.apiKey) {
  console.error('Set CLOCKIFY_API_KEY in apps/api/.env first.');
  process.exit(1);
}
const client = createClockifyClient({ apiKey: config.clockify.apiKey, apiUrl: config.clockify.apiUrl, reportsUrl: config.clockify.reportsUrl });

// After a fetch, end by letting the event loop drain (process.exitCode), not process.exit():
// exiting while undici is closing its sockets crashes Node on Windows.
if (values.list) {
  for (const w of await client.listWorkspaces()) console.log(`${w.id}  ${w.name}`);
} else if (!config.clockify.workspaceIds.length) {
  console.error('Set CLOCKIFY_WORKSPACE_IDS in apps/api/.env first (see --list).');
  process.exitCode = 1;
} else if (values.fields) {
  for (const ws of config.clockify.workspaceIds) {
    console.log(`Workspace ${ws}:`);
    for (const f of await client.listCustomFields(ws)) console.log(`  ${f.id}  ${f.name}  (${f.type}, ${f.status.toLowerCase()})`);
  }
} else {
  await runSync();
}

async function runSync() {
  const parseDate = (s: string | undefined, name: string) => {
    if (!s) return undefined;
    const d = new Date(`${s}T00:00:00`);
    if (Number.isNaN(d.getTime())) {
      console.error(`--${name} must be a date like 2025-01-31.`);
      process.exit(1);
    }
    return d;
  };

  const db = createPool(config);
  try {
    const results = await runClockifySync(
      { db, config, client, log: { info: () => {}, error: () => {} } as never },
      { trigger: 'cli', from: parseDate(values.from, 'from'), to: parseDate(values.to, 'to') },
    );
    for (const r of results) {
      console.log(
        r.status === 'succeeded'
          ? `${r.workspaceId}: ${r.fetched} fetched, ${r.inserted} new, ${r.updated} changed, ${r.removed} removed`
          : `${r.workspaceId}: ${r.status}${r.error ? ` - ${r.error}` : ' (another sync is running)'}`,
      );
    }
    if (results.some((r) => r.status === 'failed')) process.exitCode = 1;
  } finally {
    await db.end();
  }
}
