import type { DbClient } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import { clinicToday } from './clinic-time.ts';

/**
 * A therapist's last day has passed: set them to inactive (which makes them Not bookable, by a
 * trigger), turn their app account off (ending its
 * sessions) and, unless the clinic turned it off in Settings, notify owners and admins. Once per
 * last day (staff.last_day_done), so turning someone back on by hand sticks until a new last day.
 * Run by the daily job and right away when a past last day is saved. Owner accounts are left on:
 * the clinic must never lose its last owner to a date.
 */

export interface Departure {
  staffId: string;
  lastDay: string;
  accountTurnedOff: boolean;
}

export async function notificationEnabled(q: DbClient, kind: 'staff_left' | 'client_left'): Promise<boolean> {
  const { rows } = await q.query<{ enabled: boolean }>(`SELECT enabled FROM notification_settings WHERE kind = $1`, [kind]);
  return rows[0]?.enabled ?? true;
}

export async function processDepartures(
  q: DbClient,
  opts: { timeZone: string; workspaceIds: string[]; staffId?: string; actorUserId?: string | null; via: 'job' | 'save' },
): Promise<Departure[]> {
  const today = clinicToday(opts.timeZone);
  const { rows } = await q.query<{ id: string; workspace_id: string; last_day: string; user_id: string | null; role: string | null; is_active: boolean | null; booking_status: string }>(
    `SELECT s.id, s.workspace_id, to_char(s.last_day, 'YYYY-MM-DD') AS last_day, s.booking_status, u.id AS user_id, u.role, u.is_active
       FROM staff s
       LEFT JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL
      WHERE s.deleted_at IS NULL AND s.workspace_id = ANY($1::text[])
        AND s.last_day < $2::date AND s.last_day IS DISTINCT FROM s.last_day_done
        AND ($3::uuid IS NULL OR s.id = $3)
      ORDER BY s.last_day, s.id
      FOR UPDATE OF s`,
    [opts.workspaceIds, today, opts.staffId ?? null],
  );
  if (!rows.length) return [];
  const notify = await notificationEnabled(q, 'staff_left');
  const done: Departure[] = [];
  for (const r of rows) {
    await q.query(`UPDATE staff SET active = false, last_day_done = last_day WHERE id = $1`, [r.id]);
    let accountTurnedOff = false;
    let sessionsRevoked = 0;
    if (r.user_id && r.is_active && r.role !== 'owner') {
      await q.query(`UPDATE users SET is_active = false WHERE id = $1`, [r.user_id]);
      const { rowCount } = await q.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [r.user_id]);
      accountTurnedOff = true;
      sessionsRevoked = rowCount ?? 0;
      await writeAudit(q, {
        actorUserId: opts.actorUserId ?? null,
        action: 'user.deactivated',
        outcome: 'success',
        entityType: 'user',
        entityId: r.user_id,
        metadata: { staffId: r.id, sessionsRevoked, via: 'last_day' },
      });
    }
    await writeAudit(q, {
      actorUserId: opts.actorUserId ?? null,
      action: 'staff.left',
      outcome: 'success',
      entityType: 'staff',
      entityId: r.id,
      metadata: { lastDay: r.last_day, accountTurnedOff, bookingFrom: r.booking_status === 'not_bookable' ? null : r.booking_status, notified: notify, via: opts.via },
    });
    if (notify) {
      await q.query(`INSERT INTO notifications (workspace_id, kind, subject_type, subject_id, details) VALUES ($1, 'staff_left', 'staff', $2, $3)`, [
        r.workspace_id,
        r.id,
        JSON.stringify({ lastDay: r.last_day, account: accountTurnedOff ? 'turned_off' : r.user_id ? 'kept' : 'none' }),
      ]);
    }
    done.push({ staffId: r.id, lastDay: r.last_day, accountTurnedOff });
  }
  return done;
}
