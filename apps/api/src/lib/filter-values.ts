import { can, type FacetBucket, type Permission } from '@vitalhis/shared';
import type { Db } from '../db/pool.ts';

/**
 * Filters list every value there is, not only those of the rows on screen: one that no row has is
 * listed with 0, so a filter can be set first and the dates (or the tab) changed after.
 */
export interface ListedNames {
  client: string[];
  service: string[];
  staff: string[];
  location: string[];
  room: string[];
}

/**
 * The names on our own lists, each only for people who may open that list. Someone who sees only
 * their own sessions gets none: their filters hold what their sessions have.
 */
export async function loadListedNames(db: Db, ws: readonly string[], granted: readonly Permission[], own: boolean): Promise<ListedNames> {
  const names = async (permission: Permission, sql: string, params: unknown[] = []) => {
    if (own || !can(granted, permission)) return [];
    return (await db.query<{ name: string }>(sql, params)).rows.map((r) => r.name);
  };
  const [client, service, staff, location, room] = await Promise.all([
    names('clients.read', `SELECT name FROM clients WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[])`, [ws]),
    names('services.read', `SELECT name FROM services WHERE active AND workspace_id = ANY($1::text[])`, [ws]),
    names('staff.read', `SELECT name FROM staff WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[])`, [ws]),
    names('locations.read', `SELECT clockify_value AS name FROM locations WHERE deleted_at IS NULL`),
    names('locations.read', `SELECT r.clockify_value AS name FROM rooms r JOIN locations l ON l.id = r.location_id AND l.deleted_at IS NULL WHERE r.deleted_at IS NULL`),
  ]);
  return { client, service, staff, location, room };
}

/** Adds the values missing from `buckets` with 0. Most used first, then by name; "not set" last. */
export function withEvery(buckets: readonly FacetBucket[], values: readonly (string | null)[]): FacetBucket[] {
  const key = (v: string | null) => v?.toLowerCase() ?? null;
  const seen = new Set(buckets.map((b) => key(b.value)));
  const out = [...buckets];
  for (const value of values) {
    if (value === '' || seen.has(key(value))) continue;
    seen.add(key(value));
    out.push({ value, count: 0 });
  }
  return out.sort((a, b) => Number(a.value === null) - Number(b.value === null) || b.count - a.count || (a.value ?? '').localeCompare(b.value ?? '', undefined, { sensitivity: 'base' }));
}
