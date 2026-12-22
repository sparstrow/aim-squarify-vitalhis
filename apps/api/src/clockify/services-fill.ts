import { isFeeService } from '@vitalhis/shared';
import { loadNameRules } from '../lib/clinic-settings.ts';
import type { DbClient } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';

/** What a fill needs from a report entry: project = client, task = service. */
export interface ServiceSighting {
  project_id: string | null;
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
}

/**
 * Add the services seen in report entries (marked source = 'sessions') to the clients who took them.
 * Therapists' services are kept by hand (lib/staff-offers.ts): a session only opens a notification.
 * Only adds: a service already there, or one removed on purpose (a soft-deleted row), is left as is.
 * Matches task names to active client-kind services, case-insensitively. Writes one audit event per
 * client changed (ids and counts only) and one summary. Call inside a transaction.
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

  let entries = 0;
  let matched = 0;
  let fees = 0;
  const unmatched = new Set<string>();
  const clientPairs = new Set<string>();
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
  }

  const clientAdds = new Map<string, number>();
  if (clientPairs.size) {
    const pairs = [...clientPairs].map((p) => p.split('|'));
    const { rows } = await tx.query<{ client_id: string }>(
      `INSERT INTO client_services (client_id, service_id, source)
       SELECT c, s, 'sessions' FROM unnest($1::uuid[], $2::uuid[]) AS x(c, s)
       ON CONFLICT DO NOTHING
       RETURNING client_id`,
      [pairs.map((p) => p[0]), pairs.map((p) => p[1])],
    );
    for (const r of rows) clientAdds.set(r.client_id, (clientAdds.get(r.client_id) ?? 0) + 1);
  }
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
  const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
  const result: ServicesFillResult = {
    entries,
    matched,
    fees,
    unmatchedNames: unmatched.size,
    clients: { updated: clientAdds.size, added: sum(clientAdds) },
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
    },
  });
  return result;
}
