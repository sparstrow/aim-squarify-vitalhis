import { isAssistantService, type AgreedServiceLocations, type UsualLocation } from '@vitalhis/shared';
import { loadNameRules } from './clinic-settings.ts';
import type { DbClient } from '../db/pool.ts';

/** Where a client has each service (locations per service). Reads only; callers check permissions and audit. */

export async function loadServiceLocations(q: DbClient, clientId: string): Promise<AgreedServiceLocations> {
  // One query at a time: q may be a transaction's client.
  const rules = await loadNameRules(q);
  const flag = await q.query<{ enabled: boolean }>(`SELECT per_service_locations AS enabled FROM clients WHERE id = $1`, [clientId]);
  const set = await q.query<{ serviceId: string; locationId: string; name: string }>(
    `SELECT cs.service_id AS "serviceId", cs.location_id AS "locationId", s.name
       FROM client_services cs
       JOIN services s ON s.id = cs.service_id AND s.kind = 'client'
       JOIN locations l ON l.id = cs.location_id AND l.deleted_at IS NULL
      WHERE cs.client_id = $1 AND cs.deleted_at IS NULL
      ORDER BY lower(s.name)`,
    [clientId],
  );
  const options = await q.query<{ id: string; name: string; clockifyValue: string }>(
    `SELECT id, name, clockify_value AS "clockifyValue" FROM locations WHERE deleted_at IS NULL ORDER BY lower(name)`,
  );
  return {
    enabled: flag.rows[0]?.enabled ?? false,
    services: set.rows.filter((r) => !isAssistantService(r.name, rules)).map(({ name: _n, ...r }) => r),
    options: options.rows,
  };
}

/** Lower-cased service name → the client's usual location, for a client given by its Clockify project. */
export async function usualLocationsByService(
  q: DbClient,
  workspaceId: string,
  projectId: string,
): Promise<{ clientId: string | null; byService: Map<string, UsualLocation> }> {
  const rules = await loadNameRules(q);
  const { rows } = await q.query<{ clientId: string; service: string; name: string; value: string }>(
    `SELECT c.id AS "clientId", s.name AS service, l.name, l.clockify_value AS value
       FROM clients c
       JOIN client_services cs ON cs.client_id = c.id AND cs.deleted_at IS NULL
       JOIN services s ON s.id = cs.service_id AND s.kind = 'client'
       JOIN locations l ON l.id = cs.location_id AND l.deleted_at IS NULL
      WHERE c.workspace_id = $1 AND c.clockify_project_id = $2 AND c.deleted_at IS NULL AND c.per_service_locations`,
    [workspaceId, projectId],
  );
  return {
    clientId: rows[0]?.clientId ?? null,
    byService: new Map(rows.filter((r) => !isAssistantService(r.service, rules)).map((r) => [r.service.trim().toLowerCase(), { name: r.name, value: r.value }])),
  };
}
