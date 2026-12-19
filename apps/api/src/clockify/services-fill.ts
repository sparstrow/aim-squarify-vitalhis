import { isFeeService } from '@vitalhis/shared';
import { loadNameRules } from '../lib/clinic-settings.ts';
import type { DbClient } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';

/** What a fill needs from a report entry: project = client, user = staff, task = service. */
export interface ServiceSighting {
  project_id: string | null;
  user_id: string | null;
  task_name: string | null;
}

// Fees and charges are tasks too, but not a service anyone takes or offers.
// Fees (cancellation fee, late pick-up…) aren't therapy services: the clinic's name rules (Settings) say which.

export interface ServicesFillResult {
  entries: number;
  /** Entries whose task matched an offered client service. */
  matched: number;
  /** Entries skipped as fees (isFeeService). */
  fees: number;
  /** Distinct task names with no live client service of that name (renamed or deleted tasks, internal time). */
  unmatchedNames: number;
  clients: { updated: number; added: number };
  staff: { updated: number; added: number };
}

/**
 * Add the services seen in report entries (marked source = 'sessions') to the clients who took them and the staff who gave them.
 * Only adds: a service already there, or one removed on purpose (a soft-deleted row), is left as is.
 * Matches task names to active client-kind services, case-insensitively. Writes one audit event per
 * client and staff member changed (ids and counts only) and one summary. Call inside a transaction.
 */
export async function fillServicesFromReport(
  tx: DbClient,
  workspaceId: string,
  sightings: Iterable<ServiceSighting>,
  via: 'cli' | 'sync' | 'test' = 'cli',
): Promise<ServicesFillResult> {
  const rules = await loadNameRules(tx);
  const { rows: services } = await tx.query<{ id: string; name: string }>(
    `SELECT id, name FROM services WHERE workspace_id = $1 AND kind = 'client' AND active`,
    [workspaceId],
  );
  const serviceByName = new Map(services.filter((s) => !isFeeService(s.name, rules)).map((s) => [s.name.trim().toLowerCase(), s.id]));
  const { rows: clients } = await tx.query<{ id: string; clockify_project_id: string }>(
    `SELECT id, clockify_project_id FROM clients WHERE workspace_id = $1 AND deleted_at IS NULL`,
    [workspaceId],
  );
  const clientByProject = new Map(clients.map((c) => [c.clockify_project_id, c.id]));
  const { rows: staff } = await tx.query<{ id: string; clockify_user_id: string }>(
    `SELECT id, clockify_user_id FROM staff WHERE workspace_id = $1 AND deleted_at IS NULL`,
    [workspaceId],
  );
  const staffByUser = new Map(staff.map((s) => [s.clockify_user_id, s.id]));

  let entries = 0;
  let matched = 0;
  let fees = 0;
  const unmatched = new Set<string>();
  const clientPairs = new Set<string>();
  const staffPairs = new Set<string>();
  for (const e of sightings) {
    entries++;
    const name = e.task_name?.trim().toLowerCase();
    if (!name) continue;
    if (isFeeService(name, rules)) {
      fees++;
      continue;
    }
    const serviceId = serviceByName.get(name);
    if (!serviceId) {
      unmatched.add(name);
      continue;
    }
    matched++;
    const clientId = e.project_id ? clientByProject.get(e.project_id) : undefined;
    if (clientId) clientPairs.add(`${clientId}|${serviceId}`);
    const staffId = e.user_id ? staffByUser.get(e.user_id) : undefined;
    if (staffId) staffPairs.add(`${staffId}|${serviceId}`);
  }

  const insert = async (table: 'client_services' | 'staff_services', owner: 'client_id' | 'staff_id', pairs: Set<string>) => {
    if (!pairs.size) return new Map<string, number>();
    const [owners, svc] = [...pairs].reduce<[string[], string[]]>(
      (acc, p) => {
        const [o, s] = p.split('|');
        acc[0].push(o!);
        acc[1].push(s!);
        return acc;
      },
      [[], []],
    );
    const { rows } = await tx.query<{ owner: string }>(
      `INSERT INTO ${table} (${owner}, service_id, source)
       SELECT o, s, 'sessions' FROM unnest($1::uuid[], $2::uuid[]) AS x(o, s)
       ON CONFLICT DO NOTHING
       RETURNING ${owner} AS owner`,
      [owners, svc],
    );
    const added = new Map<string, number>();
    for (const r of rows) added.set(r.owner, (added.get(r.owner) ?? 0) + 1);
    return added;
  };

  const clientAdds = await insert('client_services', 'client_id', clientPairs);
  const staffAdds = await insert('staff_services', 'staff_id', staffPairs);
  for (const [id, added] of clientAdds) {
    await writeAudit(tx, {
      actorUserId: null,
      action: 'client.updated',
      outcome: 'success',
      entityType: 'clients',
      entityId: id,
      metadata: { changed: ['services'], added, removed: 0, via: via === 'sync' ? 'sync' : 'report' },
    });
  }
  for (const [id, added] of staffAdds) {
    await writeAudit(tx, {
      actorUserId: null,
      action: 'staff.updated',
      outcome: 'success',
      entityType: 'staff',
      entityId: id,
      metadata: { changed: ['services'], added, removed: 0, via: via === 'sync' ? 'sync' : 'report' },
    });
  }
  const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
  const result: ServicesFillResult = {
    entries,
    matched,
    fees,
    unmatchedNames: unmatched.size,
    clients: { updated: clientAdds.size, added: sum(clientAdds) },
    staff: { updated: staffAdds.size, added: sum(staffAdds) },
  };
  // The sync records its counts in its own audit event.
  if (via === 'sync') return result;
  await writeAudit(tx, {
    actorUserId: null,
    action: 'services.filled_from_report',
    outcome: 'success',
    entityType: 'clockify_workspace',
    entityId: workspaceId,
    metadata: {
      via,
      entries,
      matched,
      fees,
      unmatchedNames: unmatched.size,
      clientsUpdated: result.clients.updated,
      clientServicesAdded: result.clients.added,
      staffUpdated: result.staff.updated,
      staffServicesAdded: result.staff.added,
    },
  });
  return result;
}
