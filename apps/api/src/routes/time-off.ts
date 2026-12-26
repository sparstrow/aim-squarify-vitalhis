import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  TIME_OFF_DECIDED_DAYS,
  myTimeOffInputSchema,
  timeOffDecisionSchema,
  type MyTimeOff,
  type TimeOffRequest,
  type TimeOffRequests,
  type TimeOffSummary,
  type NameRules,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { loadNameRules } from '../lib/clinic-settings.ts';
import { HttpError } from '../lib/errors.ts';
import { tellStaff } from '../lib/my-notifications.ts';
import { timeOffColumns, TIME_OFF_JOINS, loadTimeOff, saveTimeOffHours, toTimeOff, type TimeOffRow } from './staff-profile.ts';

/**
 * Time off requests: a therapist asks for their own time off (time_off.request, for the staff
 * members their account is linked to) and the scheduling team approves or declines it
 * (time_off.approve). Workforce data, not PHI; changes are audited with ids and counts only.
 */

const idParams = z.object({ id: z.string().uuid() });
const notFound = () => new HttpError(404, 'not_found', 'This time off request no longer exists. Reload the page.');

type RequestRow = TimeOffRow & { staff_id: string; staff_name: string };
const toRequest = (r: RequestRow): TimeOffRequest => ({ ...toTimeOff(r), staff: { id: r.staff_id, name: r.staff_name } });

const requestSelect = (timeZone: string, rules: NameRules) => `SELECT ${timeOffColumns(timeZone, rules)}, s.id AS staff_id, s.name AS staff_name
  FROM staff_time_off t
  JOIN staff s ON s.id = t.staff_id AND s.deleted_at IS NULL AND s.workspace_id = ANY($1::text[])
  ${TIME_OFF_JOINS}
 WHERE t.deleted_at IS NULL`;

export async function timeOffRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;
  const select = async () => requestSelect(config.timeZone, await loadNameRules(db));

  const linkedStaff = async (userId: string) =>
    (
      await db.query<{ id: string; name: string }>(
        `SELECT id, name FROM staff WHERE user_id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) ORDER BY lower(name), id`,
        [userId, ws],
      )
    ).rows;

  // ─── One's own ───

  app.get('/api/time-off/mine', { preHandler: requirePermission(db, 'time_off.request') }, async (req) => {
    const staff = await linkedStaff(req.auth!.user.id);
    const { rows } = await db.query<RequestRow>(
      `${await select()} AND s.user_id = $2 ORDER BY t.starts_on DESC, t.created_at DESC, t.id`,
      [ws, req.auth!.user.id],
    );
    const body: MyTimeOff = { staff, timeOff: rows.map(toRequest) };
    return body;
  });

  app.post('/api/time-off/mine', { preHandler: requirePermission(db, 'time_off.request') }, async (req, reply) => {
    const input = myTimeOffInputSchema.parse(req.body);
    const staff = await linkedStaff(req.auth!.user.id);
    if (!staff.length) throw new HttpError(409, 'not_linked', 'Your account isn’t linked to a staff member yet. Ask a clinic owner or admin to link it.');
    const target = input.staffId ? staff.find((s) => s.id === input.staffId) : staff.length === 1 ? staff[0] : undefined;
    if (!target) throw new HttpError(400, 'staff_required', 'Choose which staff member this time off is for.');

    const created = await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on, note, created_by, status)
         VALUES ($1, $2, $3::date, $4::date, $5, $6, 'pending') RETURNING id`,
        [target.id, input.kind, input.startsOn, input.endsOn, input.note || null, req.auth!.user.id],
      );
      await saveTimeOffHours(tx, rows[0]!.id, input.hours);
      const row = await loadTimeOff(tx, rows[0]!.id, config.timeZone);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.time_off_requested',
        outcome: 'success',
        entityType: 'staff',
        entityId: target.id,
        metadata: { timeOffId: row.id, kind: row.kind, days: row.days, timeBlocks: row.hours.length },
      });
      return row;
    });
    return reply.code(201).send(toRequest({ ...created, staff_id: target.id, staff_name: target.name }));
  });

  /** Withdraw one's own request while it is still waiting. Kept as history (soft delete). */
  app.delete('/api/time-off/mine/:id', { preHandler: requirePermission(db, 'time_off.request') }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ staff_id: string; status: string }>(
        `SELECT t.staff_id, t.status
           FROM staff_time_off t
           JOIN staff s ON s.id = t.staff_id AND s.deleted_at IS NULL AND s.workspace_id = ANY($2::text[])
          WHERE t.id = $1 AND t.deleted_at IS NULL AND s.user_id = $3
          FOR UPDATE OF t`,
        [id, ws, req.auth!.user.id],
      );
      const cur = rows[0];
      if (!cur) throw notFound();
      if (cur.status !== 'pending') throw new HttpError(409, 'already_decided', 'This request was already decided. Ask the scheduling team to change it.');
      await tx.query(`UPDATE staff_time_off SET deleted_at = now() WHERE id = $1`, [id]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.time_off_withdrawn',
        outcome: 'success',
        entityType: 'staff',
        entityId: cur.staff_id,
        metadata: { timeOffId: id },
      });
    });
    return reply.code(204).send();
  });

  // ─── The scheduling team ───

  /** The nav badge's count: time off and new hours waiting. A count only, so not audited. */
  app.get('/api/time-off/requests/summary', { preHandler: requirePermission(db, ['time_off.approve', 'time_off.read']) }, async () => {
    const { rows } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM staff_time_off t
         JOIN staff s ON s.id = t.staff_id AND s.deleted_at IS NULL AND s.workspace_id = ANY($1::text[])
        WHERE t.deleted_at IS NULL AND t.status = 'pending'`,
      [ws],
    );
    const { rows: hours } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM staff_availability_schedules h
         JOIN staff s ON s.id = h.staff_id AND s.deleted_at IS NULL AND s.workspace_id = ANY($1::text[])
        WHERE h.status = 'pending'`,
      [ws],
    );
    const body: TimeOffSummary = { pending: rows[0]!.n + hours[0]!.n };
    return body;
  });

  app.get('/api/time-off/requests', { preHandler: requirePermission(db, ['time_off.approve', 'time_off.read']) }, async () => {
    const [pending, decided] = await Promise.all([
      db.query<RequestRow>(`${await select()} AND t.status = 'pending' ORDER BY t.starts_on, t.created_at, t.id`, [ws]),
      // Requests only, not entries added straight onto a profile (those are decided as they're created).
      db.query<RequestRow>(
        `${await select()} AND t.status <> 'pending' AND t.decided_at > now() - make_interval(days => $2)
           AND t.decided_at > t.created_at
         ORDER BY t.decided_at DESC, t.id LIMIT 200`,
        [ws, TIME_OFF_DECIDED_DAYS],
      ),
    ]);
    const body: TimeOffRequests = { pending: pending.rows.map(toRequest), decided: decided.rows.map(toRequest) };
    return body;
  });

  app.post('/api/time-off/:id/decision', { preHandler: requirePermission(db, 'time_off.approve') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { decision } = timeOffDecisionSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ staff_id: string; staff_name: string; status: string }>(
        `SELECT t.staff_id, s.name AS staff_name, t.status
           FROM staff_time_off t
           JOIN staff s ON s.id = t.staff_id AND s.deleted_at IS NULL AND s.workspace_id = ANY($2::text[])
          WHERE t.id = $1 AND t.deleted_at IS NULL
          FOR UPDATE OF t`,
        [id, ws],
      );
      const cur = rows[0];
      if (!cur) throw notFound();
      if (decision === 'pending') {
        // Undo a decision made by mistake: back to waiting, and the approval details go with it.
        if (cur.status === 'pending') throw new HttpError(409, 'already_pending', 'This time off is already waiting for approval. Reload the page.');
        await tx.query(`UPDATE staff_time_off SET status = 'pending', decided_by = NULL, decided_at = NULL, approved_on = NULL WHERE id = $1`, [id]);
      } else {
        if (cur.status !== 'pending') throw new HttpError(409, 'already_decided', 'Someone already decided this request. Reload the page.');
        await tx.query(`UPDATE staff_time_off SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [id, decision, req.auth!.user.id]);
      }
      const row = await loadTimeOff(tx, id, config.timeZone);
      await writeAudit(tx, {
        ...auditContext(req),
        action: decision === 'approved' ? 'staff.time_off_approved' : decision === 'declined' ? 'staff.time_off_declined' : 'staff.time_off_reopened',
        outcome: 'success',
        entityType: 'staff',
        entityId: cur.staff_id,
        metadata: decision === 'pending' ? { timeOffId: id, days: row.days, from: cur.status } : { timeOffId: id, days: row.days },
      });
      await tellStaff(tx, cur.staff_id, req.auth!.user.id, {
        kind: 'time_off',
        details: { action: decision === 'pending' ? 'reopened' : decision, kind: row.kind, startsOn: row.starts_on, endsOn: row.ends_on, status: row.status },
      });
      return toRequest({ ...row, staff_id: cur.staff_id, staff_name: cur.staff_name });
    });
  });
}
