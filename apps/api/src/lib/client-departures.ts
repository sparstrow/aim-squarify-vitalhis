import type { DbClient } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import { clinicToday } from './clinic-time.ts';
import { notificationEnabled } from './staff-departures.ts';

/**
 * A client's last day has passed: set them to stopped service and, unless the clinic turned it off
 * in Settings, notify owners and admins. Once per last day (clients.last_day_done), so setting them
 * back to active by hand sticks until a new last day. A client already stopped is only marked done.
 * Run by the daily job and right away when a past last day is saved.
 */
export async function processClientDepartures(
  q: DbClient,
  opts: { timeZone: string; workspaceIds: string[]; clientId?: string; actorUserId?: string | null; via: 'job' | 'save' },
): Promise<{ clientId: string }[]> {
  const today = clinicToday(opts.timeZone);
  const { rows } = await q.query<{ id: string; workspace_id: string; last_day: string; care_status: string }>(
    `SELECT id, workspace_id, to_char(last_day, 'YYYY-MM-DD') AS last_day, care_status
       FROM clients
      WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[])
        AND last_day < $2::date AND last_day IS DISTINCT FROM last_day_done
        AND ($3::uuid IS NULL OR id = $3)
      ORDER BY last_day, id
      FOR UPDATE`,
    [opts.workspaceIds, today, opts.clientId ?? null],
  );
  if (!rows.length) return [];
  const notify = await notificationEnabled(q, 'client_left');
  const done: { clientId: string }[] = [];
  for (const r of rows) {
    await q.query(`UPDATE clients SET care_status = 'discharged', last_day_done = last_day WHERE id = $1`, [r.id]);
    if (r.care_status === 'discharged') continue;
    await writeAudit(q, {
      actorUserId: opts.actorUserId ?? null,
      action: 'client.left',
      outcome: 'success',
      entityType: 'clients',
      entityId: r.id,
      metadata: { notified: notify, via: opts.via },
    });
    if (notify) {
      await q.query(`INSERT INTO notifications (workspace_id, kind, subject_type, subject_id, details) VALUES ($1, 'client_left', 'client', $2, $3)`, [
        r.workspace_id,
        r.id,
        JSON.stringify({ lastDay: r.last_day }),
      ]);
    }
    done.push({ clientId: r.id });
  }
  return done;
}
