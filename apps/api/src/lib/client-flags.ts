import { isAssistantService, type NameRules } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

/** A client's flags, for the checks. Only clients with a flag on are loaded. */

export interface KeptTherapist {
  id: string;
  name: string;
  /** The services they are kept for (set per service on the client's services table). */
  services: KeptService[];
}
export interface KeptService {
  id: string;
  name: string;
  /** From when until when (inclusive); null or absent = no limit. A switch to another therapist sets these. */
  startsOn?: string | null;
  endsOn?: string | null;
}
export interface FlagSet {
  notice: boolean;
  /** Empty unless some service has a therapist who must be kept. */
  kept: KeptTherapist[];
}

const DAY_MS = 86_400_000;
const dayAfter = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
const inEffect = (s: KeptService, on: string) => (!s.startsOn || s.startsOn <= on) && (!s.endsOn || on <= s.endsOn);

const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The kept therapists who could be expected for this service on a day (YYYY-MM-DD, clinic time), or
 * null when the flag doesn't apply: it's off, nobody is kept for the service that day, or it's an
 * assistant session. With no service known, all of them.
 */
export function keptFor(flags: FlagSet | undefined, service: { id?: string | null; name?: string | null }, rules: NameRules, on: string): KeptTherapist[] | null {
  if (!flags?.kept.length || isAssistantService(service.name, rules)) return null;
  const known = !!(service.id || service.name);
  const offering = flags.kept.filter((k) =>
    k.services.some((s) => inEffect(s, on) && (!known || s.id === service.id || (!!service.name && tidy(s.name) === tidy(service.name)))),
  );
  return offering.length ? offering : null;
}

/** Their names when `staffId` isn't one of them (a warning), else null. */
export function keptInstead(flags: FlagSet | undefined, staffId: string | null, service: { id?: string | null; name?: string | null }, rules: NameRules, on: string): string[] | null {
  const kept = keptFor(flags, service, rules, on);
  return kept && !kept.some((k) => k.id === staffId) ? kept.map((k) => k.name) : null;
}

/**
 * The same over a stretch of days (a standing session carries on; `to` null = no end): the first day
 * in it on which somebody else is kept, so a planned switch shows before it happens.
 */
export function keptInsteadBetween(
  flags: FlagSet | undefined,
  staffId: string | null,
  service: { id?: string | null; name?: string | null },
  rules: NameRules,
  from: string,
  to: string | null,
): string[] | null {
  // Who is kept only changes when a row starts or the day after one ends.
  const changes = (flags?.kept ?? []).flatMap((k) => k.services.flatMap((s) => [s.startsOn, s.endsOn && dayAfter(s.endsOn)])).filter((d): d is string => !!d);
  for (const day of [from, ...[...new Set(changes)].filter((d) => d > from && (to === null || d <= to)).sort()]) {
    const names = keptInstead(flags, staffId, service, rules, day);
    if (names) return names;
  }
  return null;
}

/** SQL: this client_service_staff row is in effect on a day (a date expression). */
export const staffRowOnSql = (alias: string, day: string) => `(${alias}.starts_on IS NULL OR ${alias}.starts_on <= ${day}) AND (${alias}.ends_on IS NULL OR ${alias}.ends_on >= ${day})`;

/** Flags by client id and by "workspace|Clockify project". */
export async function loadClientFlags(q: DbClient, workspaces: readonly string[], clientIds: readonly string[], projectIds: readonly string[] = []) {
  const { rows } = await q.query<{ id: string; workspace_id: string; clockify_project_id: string; notice: boolean; kept: KeptTherapist[] }>(
    `SELECT c.id, c.workspace_id, c.clockify_project_id, c.notice_before_change AS notice,
            coalesce((
              SELECT json_agg(json_build_object('id', t.id, 'name', t.name, 'services', t.services) ORDER BY lower(t.name), t.id)
                FROM (
                  SELECT st.id, st.name, json_agg(json_build_object('id', sv.id, 'name', sv.name, 'startsOn', to_char(k.starts_on, 'YYYY-MM-DD'), 'endsOn', to_char(k.ends_on, 'YYYY-MM-DD')) ORDER BY lower(sv.name)) AS services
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
