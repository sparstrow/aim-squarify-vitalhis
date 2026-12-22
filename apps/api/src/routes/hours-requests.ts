import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { TIME_OFF_DECIDED_DAYS, availabilityMinutes, myHoursInputSchema, timeOffDecisionSchema, type AvailabilitySchedule, type HoursRequests, type MyHours } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { loadClinicSettings } from '../lib/clinic-settings.ts';
import { loadHoursRequests } from '../lib/hours-requests.ts';

/**
 * New hours (scheduling plan step 9): a therapist sends a new weekly schedule from a date, the same
 * way they ask for time off (time_off.request, for the staff members their account is linked to).
 * It waits until the scheduling team (time_off.approve) approves it; only then does it count, and
 * it replaces their approved hours from its first day (to its last, if it has one). It must start
 * at least the clinic's notice days ahead, and not inside hours the clinic locked. Workforce data,
 * not PHI; audited with ids and counts only.
 */

const idParams = z.object({ id: z.string().uuid() });
const notFound = () => new HttpError(404, 'not_found', 'These new hours no longer exist. Reload the page.');

const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Approved schedules of these staff, with hours, earliest first. */
async function approvedSchedules(q: DbClient, staffIds: string[]): Promise<(AvailabilitySchedule & { staffId: string })[]> {
  if (!staffIds.length) return [];
  const { rows } = await q.query<{ id: string; staff_id: string; label: string | null; starts_on: string | null; ends_on: string | null; locked_until: string | null; blocks: AvailabilitySchedule['blocks'] }>(
    `SELECT s.id, s.staff_id, s.label, to_char(s.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(s.ends_on, 'YYYY-MM-DD') AS ends_on,
            to_char(s.locked_until, 'YYYY-MM-DD') AS locked_until,
            coalesce((SELECT json_agg(json_build_object('location', a.location, 'weekday', a.weekday, 'start', left(a.start_time::text, 5), 'end', left(a.end_time::text, 5))
                                      ORDER BY a.location NULLS FIRST, a.weekday, a.start_time)
                        FROM staff_availability a WHERE a.schedule_id = s.id), '[]'::json) AS blocks
       FROM staff_availability_schedules s
      WHERE s.staff_id = ANY($1::uuid[]) AND s.status = 'approved'
      ORDER BY s.starts_on NULLS FIRST, s.created_at`,
    [staffIds],
  );
  return rows.map((r) => ({ id: r.id, staffId: r.staff_id, label: r.label, startsOn: r.starts_on, endsOn: r.ends_on, lockedUntil: r.locked_until, blocks: r.blocks }));
}

/** The latest lock that hasn't ended on schedules overlapping [from, to]. */
const lockOn = (schedules: AvailabilitySchedule[], from: string, to: string | null) =>
  schedules
    .filter((s) => s.lockedUntil && s.lockedUntil >= from && (s.endsOn === null || s.endsOn >= from) && (to === null || s.startsOn === null || s.startsOn <= to))
    .map((s) => s.lockedUntil!)
    .sort()
    .at(-1) ?? null;

export async function hoursRequestRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;
  const tz = config.timeZone;

  const linkedStaff = async (userId: string) =>
    (
      await db.query<{ id: string; name: string }>(
        `SELECT id, name FROM staff WHERE user_id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) ORDER BY lower(name), id`,
        [userId, ws],
      )
    ).rows;

  // ─── One's own ───

  app.get('/api/hours/mine', { preHandler: requirePermission(db, 'time_off.request') }, async (req) => {
    const staff = await linkedStaff(req.auth!.user.id);
    const ids = staff.map((s) => s.id);
    const [schedules, settings, requests, known] = await Promise.all([
      approvedSchedules(db, ids),
      loadClinicSettings(db),
      loadHoursRequests(db, tz, `h.staff_id = ANY($2::uuid[]) AND (h.status = 'pending' OR h.decided_at > now() - make_interval(days => $3))`, [ws, ids, TIME_OFF_DECIDED_DAYS], 'h.created_at DESC, h.id'),
      db.query<{ location: string }>(
        `SELECT DISTINCT location FROM (
           SELECT btrim(a.location) AS location FROM staff_availability a WHERE a.staff_id = ANY($1::uuid[]) AND a.location IS NOT NULL
           UNION SELECT name FROM locations WHERE deleted_at IS NULL) x
          WHERE location <> '' ORDER BY 1`,
        [ids],
      ),
    ]);
    const today = clinicToday(tz);
    const body: MyHours = {
      staff: staff.map((s) => {
        const own = schedules.filter((x) => x.staffId === s.id).map(({ staffId: _s, ...rest }) => rest);
        return { ...s, schedules: own, lockedUntil: lockOn(own, today, null) };
      }),
      noticeDays: settings.noticeDays,
      earliestStart: addDays(today, settings.noticeDays),
      requests,
      knownLocations: known.rows.map((r) => r.location),
    };
    return body;
  });

  app.post('/api/hours/mine', { preHandler: requirePermission(db, 'time_off.request') }, async (req, reply) => {
    const input = myHoursInputSchema.parse(req.body);
    const staff = await linkedStaff(req.auth!.user.id);
    if (!staff.length) throw new HttpError(409, 'not_linked', 'Your account isn’t linked to a staff member yet. Ask a clinic owner or admin to link it.');
    const target = input.staffId ? staff.find((s) => s.id === input.staffId) : staff.length === 1 ? staff[0] : undefined;
    if (!target) throw new HttpError(400, 'staff_required', 'Choose which staff member these hours are for.');

    const id = await withTransaction(db, async (tx) => {
      await tx.query(`SELECT 1 FROM staff WHERE id = $1 FOR UPDATE`, [target.id]);
      const { noticeDays } = await loadClinicSettings(tx);
      const earliest = addDays(clinicToday(tz), noticeDays);
      if (input.startsOn < earliest) {
        throw new HttpError(400, 'short_notice', `New hours need ${noticeDays} days’ notice. Start them on ${fmt(earliest)} or later.`);
      }
      const lock = lockOn(await approvedSchedules(tx, [target.id]), input.startsOn, input.endsOn);
      if (lock) throw new HttpError(409, 'hours_locked', `Your hours are locked until ${fmt(lock)}. New hours can start on ${fmt(addDays(lock, 1))} at the earliest.`);
      const { rowCount: waiting } = await tx.query(`SELECT 1 FROM staff_availability_schedules WHERE staff_id = $1 AND status = 'pending'`, [target.id]);
      if (waiting) throw new HttpError(409, 'already_waiting', 'You already have new hours waiting for approval. Withdraw them first to send different ones.');

      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO staff_availability_schedules (staff_id, label, starts_on, ends_on, note, status, created_by)
         VALUES ($1, $2, $3::date, $4::date, $5, 'pending', $6) RETURNING id`,
        [target.id, input.label, input.startsOn, input.endsOn, input.note, req.auth!.user.id],
      );
      const sid = rows[0]!.id;
      await insertBlocks(tx, target.id, sid, input.blocks, req.auth!.user.id);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.hours_requested',
        outcome: 'success',
        entityType: 'staff',
        entityId: target.id,
        metadata: { scheduleId: sid, blocks: input.blocks.length, minutesPerWeek: availabilityMinutes(input.blocks) },
      });
      return sid;
    });
    const [created] = await loadHoursRequests(db, tz, `h.id = $2`, [ws, id]);
    return reply.code(201).send(created);
  });

  /** Withdraw one's own new hours while they wait. */
  app.delete('/api/hours/mine/:id', { preHandler: requirePermission(db, 'time_off.request') }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ staff_id: string; status: string }>(
        `SELECT h.staff_id, h.status FROM staff_availability_schedules h
           JOIN staff s ON s.id = h.staff_id AND s.deleted_at IS NULL AND s.workspace_id = ANY($2::text[])
          WHERE h.id = $1 AND s.user_id = $3 FOR UPDATE OF h`,
        [id, ws, req.auth!.user.id],
      );
      const cur = rows[0];
      if (!cur) throw notFound();
      if (cur.status !== 'pending') throw new HttpError(409, 'already_decided', 'These hours were already decided. Ask the scheduling team to change them.');
      await tx.query(`DELETE FROM staff_availability WHERE schedule_id = $1`, [id]);
      await tx.query(`DELETE FROM staff_availability_schedules WHERE id = $1`, [id]);
      await writeAudit(tx, { ...auditContext(req), action: 'staff.hours_withdrawn', outcome: 'success', entityType: 'staff', entityId: cur.staff_id, metadata: { scheduleId: id } });
    });
    return reply.code(204).send();
  });

  // ─── The scheduling team ───

  app.get('/api/hours/requests', { preHandler: requirePermission(db, ['time_off.approve', 'time_off.read']) }, async () => {
    const [pending, decided] = await Promise.all([
      loadHoursRequests(db, tz, `h.status = 'pending'`, [ws]),
      loadHoursRequests(db, tz, `h.status <> 'pending' AND h.decided_at > now() - make_interval(days => $2)`, [ws, TIME_OFF_DECIDED_DAYS], 'h.decided_at DESC, h.id LIMIT 200'),
    ]);
    const body: HoursRequests = { pending, decided };
    return body;
  });

  /**
   * Approve: the new hours replace the person's approved hours from their first day (to their last,
   * if set). Schedules before are cut short, ones inside are removed, one spanning it is split.
   */
  app.post('/api/hours/:id/decision', { preHandler: requirePermission(db, 'time_off.approve') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { decision } = timeOffDecisionSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ staff_id: string; status: string; starts_on: string; ends_on: string | null }>(
        `SELECT h.staff_id, h.status, to_char(h.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(h.ends_on, 'YYYY-MM-DD') AS ends_on
           FROM staff_availability_schedules h
           JOIN staff s ON s.id = h.staff_id AND s.deleted_at IS NULL AND s.workspace_id = ANY($2::text[])
          WHERE h.id = $1 AND h.starts_on IS NOT NULL`,
        [id, ws],
      );
      const cur = rows[0];
      if (!cur) throw notFound();
      await tx.query(`SELECT 1 FROM staff WHERE id = $1 FOR UPDATE`, [cur.staff_id]);
      const { rows: again } = await tx.query<{ status: string }>(`SELECT status FROM staff_availability_schedules WHERE id = $1`, [id]);
      if (again[0]?.status !== 'pending') throw new HttpError(409, 'already_decided', 'Someone already decided these hours. Reload the page.');

      const changes = { shortened: 0, removed: 0, split: 0 };
      if (decision === 'approved') {
        const S = cur.starts_on;
        const E = cur.ends_on;
        const overlapping = (await approvedSchedules(tx, [cur.staff_id])).filter(
          (o) => (o.endsOn === null || o.endsOn >= S) && (E === null || o.startsOn === null || o.startsOn <= E),
        );
        for (const o of overlapping) {
          const before = o.startsOn === null || o.startsOn < S;
          const after = E !== null && (o.endsOn === null || o.endsOn > E);
          if (before && after) {
            const { rows: copy } = await tx.query<{ id: string }>(
              `INSERT INTO staff_availability_schedules (staff_id, label, starts_on, ends_on, locked_until, created_by)
               SELECT staff_id, label, $2::date, ends_on, locked_until, $3 FROM staff_availability_schedules WHERE id = $1 RETURNING id`,
              [o.id, addDays(E!, 1), req.auth!.user.id],
            );
            await tx.query(
              `INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time, created_by)
               SELECT staff_id, $2, location, weekday, start_time, end_time, $3 FROM staff_availability WHERE schedule_id = $1`,
              [o.id, copy[0]!.id, req.auth!.user.id],
            );
            await tx.query(`UPDATE staff_availability_schedules SET ends_on = $2::date WHERE id = $1`, [o.id, addDays(S, -1)]);
            changes.split++;
          } else if (before) {
            await tx.query(`UPDATE staff_availability_schedules SET ends_on = $2::date WHERE id = $1`, [o.id, addDays(S, -1)]);
            changes.shortened++;
          } else if (after) {
            await tx.query(`UPDATE staff_availability_schedules SET starts_on = $2::date WHERE id = $1`, [o.id, addDays(E!, 1)]);
            changes.shortened++;
          } else {
            await tx.query(`DELETE FROM staff_availability WHERE schedule_id = $1`, [o.id]);
            await tx.query(`DELETE FROM staff_availability_schedules WHERE id = $1`, [o.id]);
            changes.removed++;
          }
        }
      }
      await tx.query(`UPDATE staff_availability_schedules SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [id, decision, req.auth!.user.id]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: decision === 'approved' ? 'staff.hours_approved' : 'staff.hours_declined',
        outcome: 'success',
        entityType: 'staff',
        entityId: cur.staff_id,
        metadata: decision === 'approved' ? { scheduleId: id, ...changes } : { scheduleId: id },
      });
    });
    const [decided] = await loadHoursRequests(db, tz, `h.id = $2`, [ws, id]);
    return decided;
  });
}

async function insertBlocks(tx: DbClient, staffId: string, scheduleId: string, blocks: AvailabilitySchedule['blocks'], userId: string) {
  if (!blocks.length) return;
  await tx.query(
    `INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time, created_by)
     SELECT $1, $2, u.location, u.weekday, u.start_time::time, u.end_time::time, $3
       FROM unnest($4::text[], $5::smallint[], $6::text[], $7::text[]) AS u(location, weekday, start_time, end_time)`,
    [staffId, scheduleId, userId, blocks.map((b) => b.location), blocks.map((b) => b.weekday), blocks.map((b) => `${b.start}:00`), blocks.map((b) => `${b.end}:00`)],
  );
}
