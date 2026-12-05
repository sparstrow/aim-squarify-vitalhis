/**
 * Set who is active from Clockify's member export (CSV with Name and Status columns, e.g.
 * "Clockify_Limited_Members_<date>.csv"). Staff whose name is listed with status "active" become
 * active; every other staff member becomes inactive. Names must match Clockify exactly.
 *
 *   pnpm staff:import-active <path-to-csv> [--dry-run]
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadConfig } from '../config.ts';
import { createPool, withTransaction } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'dry-run': { type: 'boolean' } } });
const file = positionals[0];

/** Minimal CSV: quoted fields with "" escapes, comma separated. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells: string[] = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') (cur += '"'), i++;
        else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') cells.push(cur), (cur = '');
      else cur += ch;
    }
    cells.push(cur);
    rows.push(cells);
  }
  return rows;
}

if (!file) {
  console.error('Usage: pnpm staff:import-active <path-to-csv> [--dry-run]');
  process.exitCode = 1;
} else {
  const [header, ...body] = parseCsv(readFileSync(file, 'utf8'));
  const nameCol = header?.findIndex((h) => h.trim().toLowerCase() === 'name') ?? -1;
  const statusCol = header?.findIndex((h) => h.trim().toLowerCase() === 'status') ?? -1;
  if (nameCol < 0) {
    console.error('The CSV needs a "Name" column.');
    process.exitCode = 1;
  } else {
    const listed = new Set(
      body
        .filter((r) => statusCol < 0 || (r[statusCol] ?? '').trim().toLowerCase() === 'active')
        .map((r) => (r[nameCol] ?? '').trim())
        .filter(Boolean),
    );
    const config = loadConfig();
    const db = createPool(config);
    try {
      await withTransaction(db, async (tx) => {
        const { rows: staff } = await tx.query<{ id: string; name: string; active: boolean }>(
          `SELECT id, name, active FROM staff WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[]) ORDER BY lower(name) FOR UPDATE`,
          [config.clockify.workspaceIds],
        );
        const known = new Set(staff.map((s) => s.name.trim()));
        const activate = staff.filter((s) => listed.has(s.name.trim()) && !s.active);
        const deactivate = staff.filter((s) => !listed.has(s.name.trim()) && s.active);
        const unmatched = [...listed].filter((n) => !known.has(n));

        for (const s of activate) console.log(`  active    ${s.name}`);
        for (const s of deactivate) console.log(`  inactive  ${s.name}`);
        for (const n of unmatched) console.log(`  not found ${n}  (no sessions seen for this name; try pnpm staff:discover --from <date>)`);
        console.log(`${listed.size} listed active, ${activate.length} to activate, ${deactivate.length} to deactivate, ${unmatched.length} not found.`);
        if (values['dry-run']) {
          console.log('Dry run: nothing changed.');
          return;
        }

        if (activate.length) await tx.query(`UPDATE staff SET active = true WHERE id = ANY($1::uuid[])`, [activate.map((s) => s.id)]);
        if (deactivate.length) await tx.query(`UPDATE staff SET active = false WHERE id = ANY($1::uuid[])`, [deactivate.map((s) => s.id)]);
        for (const s of [...activate, ...deactivate]) {
          await writeAudit(tx, {
            actorUserId: null,
            action: 'staff.updated',
            outcome: 'success',
            entityType: 'staff',
            entityId: s.id,
            metadata: { changed: ['active'], active: !s.active, via: 'import' },
          });
        }
        await writeAudit(tx, {
          actorUserId: null,
          action: 'staff.status_imported',
          outcome: 'success',
          entityType: 'staff',
          metadata: { via: 'cli', listed: listed.size, activated: activate.length, deactivated: deactivate.length, unmatched: unmatched.length },
        });
      });
    } finally {
      await db.end();
    }
  }
}
