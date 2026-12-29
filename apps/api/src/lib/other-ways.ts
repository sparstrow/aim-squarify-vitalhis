import { sessionSetting, type NameRules, type WorkSetting } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { countsTowardsGoal } from './agreed-schedule.ts';

/** The same therapy somewhere else: at the clinic instead of in their home, or the other way round. */
export interface OtherWay {
  serviceId: string;
  serviceName: string;
  setting: WorkSetting;
  /** One of the services they take already. */
  taken: boolean;
  /** Where they'd have it, when that's known (a Clockify value). */
  location: string | null;
}

/** Offered to every family; other places (online, school…) only to those who have it there already. */
const SWAPS: readonly WorkSetting[] = ['clinic', 'in_home'];

/**
 * What could be offered to a family for one date when their therapist is away, by `client|service`:
 * services of the same discipline given somewhere else. Never supervision, the assistant's or a fee, nor
 * anything whose name doesn't say where it's given. `on`: leaves out one that is paused or ended that day
 * (null for a week's draft: its own checks do that). PHI: callers check permission and audit.
 */
export async function loadOtherWays(q: DbClient, rules: NameRules, sessions: readonly { clientId: string; serviceId: string }[], on: string | null): Promise<Map<string, OtherWay[]>> {
  const out = new Map<string, OtherWay[]>();
  if (!sessions.length) return out;
  const { rows } = await q.query<{ client_id: string; from_id: string; from_name: string; id: string; name: string; taken: boolean; location: string | null; places: string[] | null }>(
    `SELECT DISTINCT c.id AS client_id, f.id AS from_id, f.name AS from_name, s.id, s.name, cs.client_id IS NOT NULL AS taken, l.clockify_value AS location,
            ARRAY(SELECT DISTINCT l2.clockify_value FROM client_services c2 JOIN locations l2 ON l2.id = c2.location_id AND l2.deleted_at IS NULL
                   WHERE c2.client_id = c.id AND c2.deleted_at IS NULL) AS places
       FROM unnest($1::uuid[], $2::uuid[]) AS x (client_id, service_id)
       JOIN clients c ON c.id = x.client_id
       JOIN services f ON f.id = x.service_id AND f.discipline_id IS NOT NULL
       JOIN services s ON s.workspace_id = f.workspace_id AND s.discipline_id = f.discipline_id AND s.kind = 'client' AND s.active AND s.id <> f.id
       LEFT JOIN client_services cs ON cs.client_id = c.id AND cs.service_id = s.id AND cs.deleted_at IS NULL
       LEFT JOIN locations l ON l.id = cs.location_id AND l.deleted_at IS NULL
      WHERE (cs.ended_on IS NULL OR cs.ended_on >= coalesce($3::date, cs.ended_on))
        AND NOT EXISTS (SELECT 1 FROM client_service_pauses p WHERE p.client_id = c.id AND p.service_id = s.id AND p.deleted_at IS NULL
                           AND p.starts_on <= $3::date AND (p.resumed_on IS NULL OR p.resumed_on > $3::date))
      ORDER BY s.name, s.id`,
    [sessions.map((s) => s.clientId), sessions.map((s) => s.serviceId), on],
  );
  for (const r of rows) {
    const from = sessionSetting(r.from_name, [], rules);
    const setting = sessionSetting(r.name, [], rules);
    if (!from || !setting || setting === from || !countsTowardsGoal(r.from_name, rules) || !countsTowardsGoal(r.name, rules)) continue;
    if (!r.taken && !(SWAPS.includes(from) && SWAPS.includes(setting))) continue;
    // A clinic they'd come to for the first time: the one they go to for something else, if there's one.
    const usual = setting === 'clinic' && r.places?.length === 1 ? r.places[0]! : null;
    const key = `${r.client_id}|${r.from_id}`;
    out.set(key, [...(out.get(key) ?? []), { serviceId: r.id, serviceName: r.name, setting, taken: r.taken, location: r.location ?? usual }]);
  }
  for (const list of out.values()) list.sort((a, b) => Number(b.taken) - Number(a.taken));
  return out;
}
