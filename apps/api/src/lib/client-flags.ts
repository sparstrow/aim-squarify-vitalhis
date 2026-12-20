import { isAssistantService, type NameRules } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

/** A client's flags, for the checks. Only clients with a flag on are loaded. */

export interface KeptTherapist {
  id: string;
  name: string;
  /** The services they are kept for (set per service on the client's services table). */
  services: { id: string; name: string }[];
}
export interface FlagSet {
  notice: boolean;
  /** Empty unless some service has a therapist who must be kept. */
  kept: KeptTherapist[];
}

const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The kept therapists who could be expected for this service, or null when the flag doesn't apply:
 * it's off, none of them offers the service, or it's an assistant session. With no service known,
 * all of them.
 */
export function keptFor(flags: FlagSet | undefined, service: { id?: string | null; name?: string | null }, rules: NameRules): KeptTherapist[] | null {
  if (!flags?.kept.length || isAssistantService(service.name, rules)) return null;
  const known = !!(service.id || service.name);
  const offering = known
    ? flags.kept.filter((k) => k.services.some((s) => s.id === service.id || (!!service.name && tidy(s.name) === tidy(service.name))))
    : flags.kept;
  return offering.length ? offering : null;
}

/** Their names when `staffId` isn't one of them (a warning), else null. */
export function keptInstead(flags: FlagSet | undefined, staffId: string | null, service: { id?: string | null; name?: string | null }, rules: NameRules): string[] | null {
  const kept = keptFor(flags, service, rules);
  return kept && !kept.some((k) => k.id === staffId) ? kept.map((k) => k.name) : null;
}

/** Flags by client id and by "workspace|Clockify project". */
export async function loadClientFlags(q: DbClient, workspaces: readonly string[], clientIds: readonly string[], projectIds: readonly string[] = []) {
  const { rows } = await q.query<{ id: string; workspace_id: string; clockify_project_id: string; notice: boolean; kept: KeptTherapist[] }>(
    `SELECT c.id, c.workspace_id, c.clockify_project_id, c.notice_before_change AS notice,
            coalesce((
              SELECT json_agg(json_build_object('id', t.id, 'name', t.name, 'services', t.services) ORDER BY lower(t.name), t.id)
                FROM (
                  SELECT st.id, st.name, json_agg(json_build_object('id', sv.id, 'name', sv.name) ORDER BY lower(sv.name)) AS services
                    FROM client_service_staff k
                    JOIN staff st ON st.id = k.staff_id AND st.deleted_at IS NULL
                    JOIN services sv ON sv.id = k.service_id
                    JOIN client_services cs ON cs.client_id = k.client_id AND cs.service_id = k.service_id AND cs.deleted_at IS NULL
                   WHERE k.client_id = c.id AND k.deleted_at IS NULL AND k.keep
                   GROUP BY st.id, st.name) t), '[]') AS kept
       FROM clients c
      WHERE c.deleted_at IS NULL
        AND (c.notice_before_change OR EXISTS (SELECT 1 FROM client_service_staff k JOIN client_services cs ON cs.client_id = k.client_id AND cs.service_id = k.service_id AND cs.deleted_at IS NULL WHERE k.client_id = c.id AND k.deleted_at IS NULL AND k.keep))
        AND (c.id = ANY($1::uuid[]) OR (c.workspace_id = ANY($2::text[]) AND c.clockify_project_id = ANY($3::text[])))`,
    [clientIds, workspaces, projectIds],
  );
  const byId = new Map(rows.map((r) => [r.id, { notice: r.notice, kept: r.kept }]));
  const byProject = new Map(rows.map((r) => [`${r.workspace_id}|${r.clockify_project_id}`, { notice: r.notice, kept: r.kept }]));
  return {
    of: (clientId: string | null | undefined): FlagSet | undefined => (clientId ? byId.get(clientId) : undefined),
    ofProject: (workspace: string, project: string | null | undefined): FlagSet | undefined => (project ? byProject.get(`${workspace}|${project}`) : undefined),
  };
}
