import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  STAFF_RECENT_DAYS,
  availabilityMinutes,
  availabilityUpdateSchema,
  timeOffInputSchema,
  type Availability,
  type AvailabilityBlock,
  type TimeOff,
  type TimeOffKind,
  type TimeOffList,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { STAFF_SELECT, staffNotFound, toStaffMember, type StaffRow } from './staff.ts';

/**
 * Staff profile (/staff/:id): single staff member, weekly availability, and time off.
 * Workforce scheduling data, not PHI; mutations are audited with ids and counts only.
 */

const idParams = z.object({ id: z.string().uuid() });
const timeOffParams = z.object({ id: z.string().uuid(), timeOffId: z.string().uuid() });
const timeOffNotFound = () => new HttpError(404, 'not_found', 'This time-off entry no longer exists. Reload the page.');

interface TimeOffRow {
  id: string;
  kind: TimeOffKind;
  starts_on: string;
  ends_on: string;
  days: number;
  note: string | null;
  created_at: Date;
  created_by: string | null;
}

const toTimeOff = (r: TimeOffRow): TimeOff => ({
  id: r.id,
  kind: r.kind,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  days: r.days,
  note: r.note,
  createdAt: r.created_at.toISOString(),
  createdBy: r.created_by,
});

async function loadAvailability(db: Db, ws: readonly string[], id: string): Promise<Availability> {
  const { rows: staffRows } = await db.query<{ primary_location: string | null }>(
    `SELECT primary_location FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
    [id, ws],
  );
  if (!staffRows[0]) throw staffNotFound();

  const [blockRes, knownRes] = await Promise.all([
    db.query<AvailabilityBlock>(
      `SELECT location,
              weekday,
              left(start_time::text, 5) AS start,
              left(end_time::text, 5) AS "end"
         FROM staff_availability
        WHERE staff_id = $1
        ORDER BY lower(location) NULLS FIRST, location, weekday, start_time`,
      [id],
    ),
    db.query<{ location: string }>(
      `SELECT DISTINCT btrim(location) AS location
         FROM clockify_time_entries
        WHERE workspace_id = ANY($1::text[])
          AND deleted_in_source_at IS NULL
          AND start_at >= now() - interval '365 days'
          AND location IS NOT NULL
          AND btrim(location) <> ''`,
      [ws],
    ),
  ]);

  const known = new Set<string>(knownRes.rows.map((r) => r.location));
  for (const b of blockRes.rows) if (b.location !== null) known.add(b.location);
  const knownLocations = [...known].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()) || a.localeCompare(b));

  return {
    blocks: blockRes.rows,
    primaryLocation: staffRows[0].primary_location,
    knownLocations,
  };
}

export async function staffProfileRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;

  app.get('/api/staff/:id', { preHandler: requirePermission(db, 'staff.read') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { rows } = await db.query<StaffRow>(`${STAFF_SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    if (!rows[0]) throw staffNotFound();
    return toStaffMember(rows[0]);
  });

  app.get('/api/staff/:id/availability', { preHandler: requirePermission(db, 'staff.read') }, async (req) => {
    const { id } = idParams.parse(req.params);
    return loadAvailability(db, ws, id);
  });

  /** Replace all availability blocks and primary location for one staff member. */
  app.put('/api/staff/:id/availability', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { blocks, primaryLocation } = availabilityUpdateSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(
        `SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      if (!rowCount) throw staffNotFound();

      await tx.query(`DELETE FROM staff_availability WHERE staff_id = $1`, [id]);
      if (blocks.length > 0) {
        await tx.query(
          `INSERT INTO staff_availability (staff_id, location, weekday, start_time, end_time, created_by)
           SELECT $1, u.location, u.weekday, u.start_time::time, u.end_time::time, $6
             FROM unnest($2::text[], $3::smallint[], $4::text[], $5::text[])
               AS u(location, weekday, start_time, end_time)`,
          [
            id,
            blocks.map((b) => b.location),
            blocks.map((b) => b.weekday),
            blocks.map((b) => `${b.start}:00`),
            blocks.map((b) => `${b.end}:00`),
            req.auth!.user.id,
          ],
        );
      }
      await tx.query(`UPDATE staff SET primary_location = $2 WHERE id = $1`, [id, primaryLocation]);

      const locations = new Set(blocks.map((b) => b.location).filter((l): l is string => l !== null)).size;
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.availability_updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { blocks: blocks.length, locations, minutesPerWeek: availabilityMinutes(blocks) },
      });
    });
    return loadAvailability(db, ws, id);
  });

  app.get('/api/staff/:id/time-off', { preHandler: requirePermission(db, 'staff.read') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { rowCount } = await db.query(
      `SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
      [id, ws],
    );
    if (!rowCount) throw staffNotFound();

    const { rows } = await db.query<TimeOffRow>(
      `SELECT t.id, t.kind,
              to_char(t.starts_on, 'YYYY-MM-DD') AS starts_on,
              to_char(t.ends_on, 'YYYY-MM-DD') AS ends_on,
              (t.ends_on - t.starts_on + 1)::int AS days,
              t.note, t.created_at, u.name AS created_by
         FROM staff_time_off t
         LEFT JOIN users u ON u.id = t.created_by
        WHERE t.staff_id = $1 AND t.deleted_at IS NULL
        ORDER BY t.starts_on DESC, t.ends_on DESC, t.created_at DESC, t.id`,
      [id],
    );
    const body: TimeOffList = { timeOff: rows.map(toTimeOff) };
    return body;
  });

  app.post('/api/staff/:id/time-off', { preHandler: requirePermission(db, 'staff.edit') }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const input = timeOffInputSchema.parse(req.body);
    const note = input.note ? input.note : null;

    const item = await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(
        `SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR SHARE`,
        [id, ws],
      );
      if (!rowCount) throw staffNotFound();

      const { rows } = await tx.query<Omit<TimeOffRow, 'created_by'>>(
        `INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on, note, created_by)
         VALUES ($1, $2, $3::date, $4::date, $5, $6)
         RETURNING id, kind,
                   to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
                   to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
                   (ends_on - starts_on + 1)::int AS days,
                   note, created_at`,
        [id, input.kind, input.startsOn, input.endsOn, note, req.auth!.user.id],
      );
      const created = rows[0]!;
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.time_off_created',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { timeOffId: created.id, kind: created.kind, days: created.days },
      });
      return toTimeOff({ ...created, created_by: req.auth!.user.name });
    });

    return reply.code(201).send(item);
  });

  app.put('/api/staff/:id/time-off/:timeOffId', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id, timeOffId } = timeOffParams.parse(req.params);
    const input = timeOffInputSchema.parse(req.body);
    const note = input.note ? input.note : null;

    return withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(
        `SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR SHARE`,
        [id, ws],
      );
      if (!rowCount) throw staffNotFound();

      const { rows } = await tx.query<TimeOffRow>(
        `SELECT t.id, t.kind,
                to_char(t.starts_on, 'YYYY-MM-DD') AS starts_on,
                to_char(t.ends_on, 'YYYY-MM-DD') AS ends_on,
                (t.ends_on - t.starts_on + 1)::int AS days,
                t.note, t.created_at, u.name AS created_by
           FROM staff_time_off t
           LEFT JOIN users u ON u.id = t.created_by
          WHERE t.id = $1 AND t.staff_id = $2 AND t.deleted_at IS NULL
          FOR UPDATE OF t`,
        [timeOffId, id],
      );
      const cur = rows[0];
      if (!cur) throw timeOffNotFound();

      const changed = [
        ...(input.kind !== cur.kind ? ['kind'] : []),
        ...(input.startsOn !== cur.starts_on ? ['startsOn'] : []),
        ...(input.endsOn !== cur.ends_on ? ['endsOn'] : []),
        ...(note !== cur.note ? ['note'] : []),
      ];
      if (!changed.length) return toTimeOff(cur);

      const { rows: updated } = await tx.query<Omit<TimeOffRow, 'created_by'>>(
        `UPDATE staff_time_off
            SET kind = $2, starts_on = $3::date, ends_on = $4::date, note = $5
          WHERE id = $1
         RETURNING id, kind,
                   to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
                   to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
                   (ends_on - starts_on + 1)::int AS days,
                   note, created_at`,
        [timeOffId, input.kind, input.startsOn, input.endsOn, note],
      );
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.time_off_updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { timeOffId, changed },
      });
      return toTimeOff({ ...updated[0]!, created_by: cur.created_by });
    });
  });

  app.delete('/api/staff/:id/time-off/:timeOffId', { preHandler: requirePermission(db, 'staff.edit') }, async (req, reply) => {
    const { id, timeOffId } = timeOffParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const { rowCount: staffExists } = await tx.query(
        `SELECT 1 FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR SHARE`,
        [id, ws],
      );
      if (!staffExists) throw staffNotFound();

      const { rowCount } = await tx.query(
        `UPDATE staff_time_off SET deleted_at = now() WHERE id = $1 AND staff_id = $2 AND deleted_at IS NULL`,
        [timeOffId, id],
      );
      if (!rowCount) throw timeOffNotFound();

      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.time_off_deleted',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { timeOffId },
      });
    });
    return reply.code(204).send();
  });
}
