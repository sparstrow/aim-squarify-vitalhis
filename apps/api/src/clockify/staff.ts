import type { DbClient } from '../db/pool.ts';

/** What staff sync needs from a report entry. */
export interface StaffSighting {
  clockify_user_id: string | null;
  user_name: string | null;
  start_at: string;
}

export interface StaffSyncResult {
  /** Distinct staff in the entries. */
  seen: number;
  added: number;
  renamed: number;
}

/**
 * Upsert staff from report entries: one per Clockify user id, named as on their newest entry.
 * Clockify reports carry the user's current name, so a rename lands on the next sync that
 * fetches any of their entries. Never changes `active`.
 */
export async function syncStaff(db: DbClient, workspaceId: string, entries: Iterable<StaffSighting>): Promise<StaffSyncResult> {
  const latest = new Map<string, { name: string; seen: string }>();
  for (const e of entries) {
    const name = e.user_name?.trim();
    if (!e.clockify_user_id || !name) continue;
    const cur = latest.get(e.clockify_user_id);
    if (!cur || e.start_at > cur.seen) latest.set(e.clockify_user_id, { name, seen: e.start_at });
  }
  if (!latest.size) return { seen: 0, added: 0, renamed: 0 };

  const payload = [...latest].map(([user_id, v]) => ({ user_id, name: v.name, seen: v.seen }));
  const { rows } = await db.query<{ inserted: boolean; renamed: boolean }>(
    `WITH incoming AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(user_id text, name text, seen timestamptz)
     ), before AS (
       SELECT s.clockify_user_id, s.name FROM staff s JOIN incoming i ON i.user_id = s.clockify_user_id WHERE s.workspace_id = $1
     )
     INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at)
     SELECT $1, user_id, name, seen FROM incoming
     ON CONFLICT (workspace_id, clockify_user_id) DO UPDATE
        SET name = EXCLUDED.name, name_seen_at = EXCLUDED.name_seen_at
      WHERE EXCLUDED.name_seen_at >= staff.name_seen_at
        AND (staff.name IS DISTINCT FROM EXCLUDED.name OR staff.name_seen_at <> EXCLUDED.name_seen_at)
     RETURNING (xmax = 0) AS inserted,
               (xmax <> 0 AND name IS DISTINCT FROM (SELECT b.name FROM before b WHERE b.clockify_user_id = staff.clockify_user_id)) AS renamed`,
    [workspaceId, JSON.stringify(payload)],
  );
  return {
    seen: latest.size,
    added: rows.filter((r) => r.inserted).length,
    renamed: rows.filter((r) => r.renamed).length,
  };
}
