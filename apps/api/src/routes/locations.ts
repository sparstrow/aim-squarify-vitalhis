import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import {
  LOCATION_ROOMS_MAX,
  countConcurrent,
  locationHoursUpdateSchema,
  locationInputSchema,
  locationUsageQuerySchema,
  roomAvailabilityQuerySchema,
  roomInputSchema,
  roomsCapacity,
  roomsExportSchema,
  unitInputSchema,
  type ClockifyValue,
  type Location,
  type LocationUsage,
  type LocationUsageResponse,
  type LocationsResponse,
  type Room,
  type RoomAvailability,
  type TimedEntry,
  type Unit,
  type UsageCounts,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { cancelledSql, loadNameRules } from '../lib/clinic-settings.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { buildWorkbook, numberCell, sendXlsx, textCell, type XlsxColumn } from '../lib/xlsx.ts';

/**
 * Locations, units and rooms, with opening hours (see packages/shared/src/locations.ts).
 * Settings, not PHI: reads of them aren't audited, changes are. Usage counts sessions from synced
 * entries; it returns counts only, and the read is audited.
 */

const idParams = z.object({ id: z.uuid() });
const unitParams = z.object({ id: z.uuid(), unitId: z.uuid() });
const roomParams = z.object({ id: z.uuid(), roomId: z.uuid() });

const notFound = () => new HttpError(404, 'not_found', 'This location no longer exists. Reload the page.');
const unitNotFound = () => new HttpError(404, 'not_found', 'This unit no longer exists. Reload the page.');
const roomNotFound = () => new HttpError(404, 'not_found', 'This room no longer exists. Reload the page.');

/** Unique violations, by index, as messages that don't echo the input. */
const DUPLICATES: Record<string, [string, string]> = {
  locations_name_key: ['duplicate_name', 'Another location already has this name.'],
  locations_clockify_value_key: ['duplicate_value', 'Another location already uses this Clockify value.'],
  location_units_name_key: ['duplicate_name', 'This location already has a unit with this name.'],
  rooms_clockify_value_key: ['duplicate_value', 'Another room at this location already uses this Clockify value.'],
};
function rethrowDuplicate(err: unknown): never {
  const e = err as { code?: string; constraint?: string };
  const hit = e.code === '23505' && e.constraint ? DUPLICATES[e.constraint] : undefined;
  if (hit) throw new HttpError(409, hit[0], hit[1]);
  throw err;
}

/** How Clockify values are compared: case and spacing don't matter. */
export const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Synced entries that are sessions: not deleted in Clockify, finished, and not an internal (non-client) task. */
const SESSION_WHERE = `
      e.workspace_id = ANY($1::text[])
  AND e.deleted_in_source_at IS NULL
  AND e.end_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM services s WHERE s.workspace_id = e.workspace_id AND s.name = e.task_name AND s.kind = 'internal')`;

interface RoomRow {
  id: string;
  location_id: string;
  unit_id: string | null;
  name: string;
  clockify_value: string;
  capacity: number;
  discipline_ids: string[];
}
const toRoom = (r: RoomRow): Room => ({
  id: r.id,
  locationId: r.location_id,
  unitId: r.unit_id,
  name: r.name,
  clockifyValue: r.clockify_value,
  capacity: r.capacity,
  disciplineIds: r.discipline_ids,
});
const ROOM_COLUMNS = 'id, location_id, unit_id, name, clockify_value, capacity, discipline_ids';

/** Every location that isn't deleted (or just one), with its units, rooms and hours. */
export async function loadLocations(db: DbClient, onlyId?: string): Promise<Location[]> {
  const id = onlyId ?? null;
  const [locs, units, rooms, hours] = await Promise.all([
    db.query<{ id: string; name: string; clockify_value: string; address: string | null }>(
      `SELECT id, name, clockify_value, address FROM locations
        WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR id = $1) ORDER BY lower(name), id`,
      [id],
    ),
    db.query<{ id: string; location_id: string; name: string }>(
      `SELECT id, location_id, name FROM location_units
        WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR location_id = $1) ORDER BY lower(name), id`,
      [id],
    ),
    db.query<RoomRow & { unit_name: string | null }>(
      `SELECT r.id, r.location_id, r.unit_id, r.name, r.clockify_value, r.capacity, r.discipline_ids
         FROM rooms r LEFT JOIN location_units u ON u.id = r.unit_id
        WHERE r.deleted_at IS NULL AND ($1::uuid IS NULL OR r.location_id = $1)
        ORDER BY lower(u.name) NULLS FIRST, lower(r.name), r.name, r.id`,
      [id],
    ),
    db.query<{ location_id: string; weekday: number; opens: string; closes: string }>(
      `SELECT location_id, weekday, left(opens::text, 5) AS opens, left(closes::text, 5) AS closes
         FROM location_hours WHERE ($1::uuid IS NULL OR location_id = $1) ORDER BY weekday`,
      [id],
    ),
  ]);
  return locs.rows.map((l) => ({
    id: l.id,
    name: l.name,
    clockifyValue: l.clockify_value,
    address: l.address,
    units: units.rows.filter((u) => u.location_id === l.id).map<Unit>((u) => ({ id: u.id, locationId: u.location_id, name: u.name })),
    rooms: rooms.rows.filter((r) => r.location_id === l.id).map(toRoom),
    hours: hours.rows.filter((h) => h.location_id === l.id).map(({ weekday, opens, closes }) => ({ weekday, opens, closes })),
  }));
}

async function loadLocation(db: DbClient, id: string): Promise<Location> {
  const [loc] = await loadLocations(db, id);
  if (!loc) throw notFound();
  return loc;
}

/** Lock a live location row, or 404. */
async function lockLocation(tx: pg.PoolClient, id: string) {
  const { rowCount } = await tx.query(`SELECT 1 FROM locations WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
  if (!rowCount) throw notFound();
}

/** 400 unless the unit belongs to this location and every discipline exists. */
async function checkRoomRefs(tx: pg.PoolClient, locationId: string, unitId: string | null, disciplineIds: string[]) {
  if (unitId) {
    const { rowCount } = await tx.query(`SELECT 1 FROM location_units WHERE id = $1 AND location_id = $2 AND deleted_at IS NULL`, [unitId, locationId]);
    if (!rowCount) throw new HttpError(400, 'invalid_unit', 'That unit no longer exists. Reload the page.');
  }
  if (disciplineIds.length) {
    const { rows } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM disciplines WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`, [disciplineIds]);
    if (rows[0]!.n !== disciplineIds.length) throw new HttpError(400, 'invalid_discipline', 'A discipline no longer exists. Reload the page.');
  }
}

// ─── How full each room is while a session runs ───

export interface RoomOccupancy {
  room: Room;
  unitName: string | null;
  inUse: number;
  joins: boolean;
  full: boolean;
}

/**
 * Rooms at the location with Clockify value `location` (null if no location matches), and how full
 * each is between start and end, leaving out session `excludeId`. The session itself (staff, client)
 * joins one already there if it shares either with it; otherwise it needs a free space.
 */
export async function roomOccupancy(
  db: DbClient,
  ws: readonly string[],
  s: { excludeId: string; staff: string | null; client: string | null; start: Date; end: Date; location: string },
): Promise<{ location: Location; rooms: RoomOccupancy[] } | null> {
  const location = (await loadLocations(db)).find((l) => norm(l.clockifyValue) === norm(s.location));
  if (!location) return null;
  const { rows } = await db.query<{ start_at: Date; end_at: Date; room: string; staff: string | null; client: string | null }>(
    `SELECT e.start_at, e.end_at, e.room, e.clockify_user_id AS staff, e.clockify_project_id AS client
       FROM clockify_time_entries e
      WHERE ${SESSION_WHERE}
        AND NOT ${cancelledSql('e', await loadNameRules(db))}
        AND e.id <> $2
        AND e.room IS NOT NULL
        AND lower(regexp_replace(btrim(e.location), '[[:space:]]+', ' ', 'g')) = $3
        AND e.start_at < $5 AND e.end_at > $4`,
    [ws, s.excludeId, norm(location.clockifyValue), s.start, s.end],
  );
  const from = s.start.getTime();
  const to = s.end.getTime();
  // Only the part of each session inside this one's time counts.
  const clip = (e: (typeof rows)[number]): TimedEntry => ({ start: Math.max(from, e.start_at.getTime()), end: Math.min(to, e.end_at.getTime()), staff: e.staff, client: e.client });
  const me: TimedEntry = { start: from, end: to, staff: s.staff, client: s.client };
  return {
    location,
    rooms: location.rooms.map((room) => {
      const here = rows.filter((e) => norm(e.room) === norm(room.clockifyValue)).map(clip);
      const inUse = countConcurrent(here, Infinity).peak;
      const withMe = countConcurrent([...here, me], Infinity).peak;
      const joins = here.some((e) => (me.staff !== null && e.staff === me.staff) || (me.client !== null && e.client === me.client));
      return { room, unitName: location.units.find((u) => u.id === room.unitId)?.name ?? null, inUse, joins, full: withMe > room.capacity };
    }),
  };
}

/** Is every room at the location that suits the service full then? False when it has no such rooms, or isn't one of ours. */
export async function noRoomFree(db: DbClient, ws: readonly string[], s: { serviceId: string; client: string | null; start: Date; end: Date; location: string }): Promise<boolean> {
  const found = await roomOccupancy(db, ws, { ...s, excludeId: NOBODY, staff: null });
  if (!found) return false;
  const discipline = (await db.query<{ id: string | null }>(`SELECT discipline_id AS id FROM services WHERE id = $1`, [s.serviceId])).rows[0]?.id ?? null;
  const suited = found.rooms.filter((r) => !discipline || !r.room.disciplineIds.length || r.room.disciplineIds.includes(discipline));
  return suited.length > 0 && suited.every((r) => r.full);
}
/** No session has this id: nothing to leave out. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

export async function locationRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;
  const tz = config.timeZone;

  app.get('/api/locations', { preHandler: requirePermission(db, 'locations.read') }, async () => {
    const [locations, disciplines, values] = await Promise.all([
      loadLocations(db),
      db.query<{ id: string; name: string }>(`SELECT id, name FROM disciplines WHERE deleted_at IS NULL ORDER BY lower(name)`),
      // What Clockify's Location and Room no. fields hold, with session counts (no client is named).
      db.query<{ location: string | null; room: string | null; sessions: number }>(
        `SELECT NULLIF(btrim(e.location), '') AS location, NULLIF(btrim(e.room), '') AS room, count(*)::int AS sessions
           FROM clockify_time_entries e
          WHERE ${SESSION_WHERE} AND e.start_at >= now() - interval '365 days'
          GROUP BY 1, 2`,
        [ws],
      ),
    ]);

    const locByValue = new Map(locations.map((l) => [norm(l.clockifyValue), l]));
    const locationValues = new Map<string, ClockifyValue>();
    const roomValues = new Map<string, ClockifyValue>();
    let sessionsWithoutLocation = 0;
    for (const v of values.rows) {
      if (v.location === null) sessionsWithoutLocation += v.sessions;
      const loc = v.location !== null ? locByValue.get(norm(v.location)) : undefined;
      if (v.location !== null) {
        const key = norm(v.location);
        const cur = locationValues.get(key) ?? { value: v.location, sessions: 0, location: null, matchId: loc?.id ?? null };
        cur.sessions += v.sessions;
        locationValues.set(key, cur);
      }
      if (v.room !== null) {
        const key = `${v.location === null ? '' : norm(v.location)}\u0000${norm(v.room)}`;
        const room = loc?.rooms.find((r) => norm(r.clockifyValue) === norm(v.room!));
        const cur = roomValues.get(key) ?? { value: v.room, sessions: 0, location: v.location, matchId: room?.id ?? null };
        cur.sessions += v.sessions;
        roomValues.set(key, cur);
      }
    }
    const bySessions = (a: ClockifyValue, b: ClockifyValue) => b.sessions - a.sessions || a.value.localeCompare(b.value);
    const body: LocationsResponse = {
      locations,
      disciplines: disciplines.rows,
      clockify: {
        locationValues: [...locationValues.values()].sort(bySessions),
        roomValues: [...roomValues.values()].sort(bySessions),
        sessionsWithoutLocation,
      },
    };
    return body;
  });

  app.post('/api/locations', { preHandler: requirePermission(db, 'locations.edit') }, async (req, reply) => {
    const input = locationInputSchema.parse(req.body);
    const id = await withTransaction(db, async (tx) => {
      const { rows } = await tx
        .query<{ id: string }>(
          `INSERT INTO locations (name, clockify_value, address, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
          [input.name, input.clockifyValue, input.address, req.auth!.user.id],
        )
        .catch(rethrowDuplicate);
      const newId = rows[0]!.id;
      await writeAudit(tx, { ...auditContext(req), action: 'location.created', outcome: 'success', entityType: 'location', entityId: newId });
      return newId;
    });
    return reply.code(201).send(await loadLocation(db, id));
  });

  app.put('/api/locations/:id', { preHandler: requirePermission(db, 'locations.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const input = locationInputSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ name: string; clockify_value: string; address: string | null }>(
        `SELECT name, clockify_value, address FROM locations WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [id],
      );
      const cur = rows[0];
      if (!cur) throw notFound();
      const changed = [
        ...(cur.name !== input.name ? ['name'] : []),
        ...(cur.clockify_value !== input.clockifyValue ? ['clockifyValue'] : []),
        ...(cur.address !== input.address ? ['address'] : []),
      ];
      if (!changed.length) return;
      await tx
        .query(`UPDATE locations SET name = $2, clockify_value = $3, address = $4 WHERE id = $1`, [id, input.name, input.clockifyValue, input.address])
        .catch(rethrowDuplicate);
      await writeAudit(tx, { ...auditContext(req), action: 'location.updated', outcome: 'success', entityType: 'location', entityId: id, metadata: { changed } });
    });
    return loadLocation(db, id);
  });

  /** Soft-deletes the location with its units and rooms. Sessions in Clockify keep their values. */
  app.delete('/api/locations/:id', { preHandler: requirePermission(db, 'locations.edit') }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      await lockLocation(tx, id);
      const rooms = await tx.query(`UPDATE rooms SET deleted_at = now() WHERE location_id = $1 AND deleted_at IS NULL`, [id]);
      const units = await tx.query(`UPDATE location_units SET deleted_at = now() WHERE location_id = $1 AND deleted_at IS NULL`, [id]);
      await tx.query(`UPDATE locations SET deleted_at = now() WHERE id = $1`, [id]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'location.deleted',
        outcome: 'success',
        entityType: 'location',
        entityId: id,
        metadata: { rooms: rooms.rowCount ?? 0, units: units.rowCount ?? 0 },
      });
    });
    return reply.code(204).send();
  });

  app.put('/api/locations/:id/hours', { preHandler: requirePermission(db, 'locations.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { hours } = locationHoursUpdateSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      await lockLocation(tx, id);
      await tx.query(`DELETE FROM location_hours WHERE location_id = $1`, [id]);
      await tx.query(
        `INSERT INTO location_hours (location_id, weekday, opens, closes)
         SELECT $1, u.weekday, u.opens::time, u.closes::time FROM unnest($2::smallint[], $3::text[], $4::text[]) AS u(weekday, opens, closes)`,
        [id, hours.map((h) => h.weekday), hours.map((h) => `${h.opens}:00`), hours.map((h) => `${h.closes}:00`)],
      );
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'location.hours_updated',
        outcome: 'success',
        entityType: 'location',
        entityId: id,
        metadata: { openDays: hours.length },
      });
    });
    return loadLocation(db, id);
  });

  // ─── Units ───

  app.post('/api/locations/:id/units', { preHandler: requirePermission(db, 'locations.edit') }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { name } = unitInputSchema.parse(req.body);
    const unit = await withTransaction(db, async (tx) => {
      await lockLocation(tx, id);
      const { rows } = await tx
        .query<{ id: string }>(`INSERT INTO location_units (location_id, name, created_by) VALUES ($1, $2, $3) RETURNING id`, [id, name, req.auth!.user.id])
        .catch(rethrowDuplicate);
      const unitId = rows[0]!.id;
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'location_unit.created',
        outcome: 'success',
        entityType: 'location_unit',
        entityId: unitId,
        metadata: { locationId: id },
      });
      return { id: unitId, locationId: id, name } satisfies Unit;
    });
    return reply.code(201).send(unit);
  });

  app.put('/api/locations/:id/units/:unitId', { preHandler: requirePermission(db, 'locations.edit') }, async (req) => {
    const { id, unitId } = unitParams.parse(req.params);
    const { name } = unitInputSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ name: string }>(
        `SELECT name FROM location_units WHERE id = $1 AND location_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [unitId, id],
      );
      if (!rows[0]) throw unitNotFound();
      if (rows[0].name !== name) {
        await tx.query(`UPDATE location_units SET name = $2 WHERE id = $1`, [unitId, name]).catch(rethrowDuplicate);
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'location_unit.updated',
          outcome: 'success',
          entityType: 'location_unit',
          entityId: unitId,
          metadata: { locationId: id, changed: ['name'] },
        });
      }
      return { id: unitId, locationId: id, name } satisfies Unit;
    });
  });

  /** Soft-deletes the unit; its rooms stay, directly under the location. */
  app.delete('/api/locations/:id/units/:unitId', { preHandler: requirePermission(db, 'locations.edit') }, async (req, reply) => {
    const { id, unitId } = unitParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE location_units SET deleted_at = now() WHERE id = $1 AND location_id = $2 AND deleted_at IS NULL`,
        [unitId, id],
      );
      if (!rowCount) throw unitNotFound();
      const moved = await tx.query(`UPDATE rooms SET unit_id = NULL WHERE unit_id = $1 AND deleted_at IS NULL`, [unitId]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'location_unit.deleted',
        outcome: 'success',
        entityType: 'location_unit',
        entityId: unitId,
        metadata: { locationId: id, roomsMoved: moved.rowCount ?? 0 },
      });
    });
    return reply.code(204).send();
  });

  // ─── Rooms ───

  app.post('/api/locations/:id/rooms', { preHandler: requirePermission(db, 'locations.edit') }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const input = roomInputSchema.parse(req.body);
    const room = await withTransaction(db, async (tx) => {
      await lockLocation(tx, id);
      await checkRoomRefs(tx, id, input.unitId, input.disciplineIds);
      const { rows: count } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM rooms WHERE location_id = $1 AND deleted_at IS NULL`, [id]);
      if (count[0]!.n >= LOCATION_ROOMS_MAX) throw new HttpError(400, 'too_many_rooms', `A location can have up to ${LOCATION_ROOMS_MAX} rooms.`);
      const { rows } = await tx
        .query<RoomRow>(
          `INSERT INTO rooms (location_id, unit_id, name, clockify_value, capacity, discipline_ids, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${ROOM_COLUMNS}`,
          [id, input.unitId, input.name, input.clockifyValue, input.capacity, input.disciplineIds, req.auth!.user.id],
        )
        .catch(rethrowDuplicate);
      const created = rows[0]!;
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'room.created',
        outcome: 'success',
        entityType: 'room',
        entityId: created.id,
        metadata: { locationId: id, capacity: created.capacity },
      });
      return toRoom(created);
    });
    return reply.code(201).send(room);
  });

  app.put('/api/locations/:id/rooms/:roomId', { preHandler: requirePermission(db, 'locations.edit') }, async (req) => {
    const { id, roomId } = roomParams.parse(req.params);
    const input = roomInputSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<RoomRow>(
        `SELECT ${ROOM_COLUMNS} FROM rooms WHERE id = $1 AND location_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [roomId, id],
      );
      const cur = rows[0];
      if (!cur) throw roomNotFound();
      await checkRoomRefs(tx, id, input.unitId, input.disciplineIds);
      const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
      const changed = [
        ...(cur.name !== input.name ? ['name'] : []),
        ...(cur.unit_id !== input.unitId ? ['unit'] : []),
        ...(cur.clockify_value !== input.clockifyValue ? ['clockifyValue'] : []),
        ...(cur.capacity !== input.capacity ? ['capacity'] : []),
        ...(!sameSet(cur.discipline_ids, input.disciplineIds) ? ['disciplines'] : []),
      ];
      if (!changed.length) return toRoom(cur);
      const { rows: saved } = await tx
        .query<RoomRow>(
          `UPDATE rooms SET unit_id = $2, name = $3, clockify_value = $4, capacity = $5, discipline_ids = $6
            WHERE id = $1 RETURNING ${ROOM_COLUMNS}`,
          [roomId, input.unitId, input.name, input.clockifyValue, input.capacity, input.disciplineIds],
        )
        .catch(rethrowDuplicate);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'room.updated',
        outcome: 'success',
        entityType: 'room',
        entityId: roomId,
        metadata: { locationId: id, changed, ...(changed.includes('capacity') ? { capacity: input.capacity } : {}) },
      });
      return toRoom(saved[0]!);
    });
  });

  app.delete('/api/locations/:id/rooms/:roomId', { preHandler: requirePermission(db, 'locations.edit') }, async (req, reply) => {
    const { id, roomId } = roomParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(`UPDATE rooms SET deleted_at = now() WHERE id = $1 AND location_id = $2 AND deleted_at IS NULL`, [roomId, id]);
      if (!rowCount) throw roomNotFound();
      await writeAudit(tx, { ...auditContext(req), action: 'room.deleted', outcome: 'success', entityType: 'room', entityId: roomId, metadata: { locationId: id } });
    });
    return reply.code(204).send();
  });

  // ─── Rooms for a session being edited ───

  // For a session being edited (appointmentId) or a new one being booked for a therapist (staffId).
  app.post('/api/locations/room-availability', { preHandler: requirePermission(db, ['appointments.edit', 'appointments.create']) }, async (req) => {
    const q = roomAvailabilityQuerySchema.parse(req.body);
    const { rows } = q.appointmentId
      ? await db.query<{ workspace_id: string; staff: string | null }>(
          `SELECT workspace_id, clockify_user_id AS staff FROM clockify_time_entries
            WHERE id = $1 AND deleted_in_source_at IS NULL AND workspace_id = ANY($2::text[])`,
          [q.appointmentId, ws],
        )
      : await db.query<{ workspace_id: string; staff: string | null }>(
          `SELECT workspace_id, clockify_user_id AS staff FROM staff
            WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
          [q.staffId, ws],
        );
    const entry = rows[0];
    if (!entry)
      throw new HttpError(404, 'not_found', q.appointmentId ? 'This session no longer exists. Reload the list.' : 'This therapist no longer exists. Reload the list.');
    // A new session matches no existing one.
    const excludeId = q.appointmentId ?? '00000000-0000-0000-0000-000000000000';

    const [occ, disc] = await Promise.all([
      roomOccupancy(db, ws, { excludeId, staff: entry.staff, client: q.projectId, start: new Date(q.start), end: new Date(q.end), location: q.location }),
      q.service
        ? db.query<{ id: string; name: string }>(
            `SELECT d.id, d.name FROM services s JOIN disciplines d ON d.id = s.discipline_id AND d.deleted_at IS NULL
              WHERE s.workspace_id = $1 AND s.name = $2 LIMIT 1`,
            [entry.workspace_id, q.service],
          )
        : null,
    ]);
    const discipline = disc?.rows[0] ?? null;
    await writeAudit(db, {
      ...auditContext(req),
      action: 'rooms.availability_viewed',
      outcome: 'success',
      entityType: q.appointmentId ? 'clockify_time_entries' : 'staff',
      entityId: q.appointmentId ?? q.staffId ?? null,
      metadata: { locationId: occ?.location.id ?? null, rooms: occ?.rooms.length ?? 0, full: occ?.rooms.filter((r) => r.full).length ?? 0 },
    });
    const body: RoomAvailability = {
      locationId: occ?.location.id ?? null,
      discipline,
      rooms: (occ?.rooms ?? []).map((o) => ({
        id: o.room.id,
        name: o.room.name,
        unitName: o.unitName,
        clockifyValue: o.room.clockifyValue,
        capacity: o.room.capacity,
        inUse: o.inUse,
        joins: o.joins,
        full: o.full,
        fitsDiscipline: !discipline || !o.room.disciplineIds.length || o.room.disciplineIds.includes(discipline.id),
      })),
    };
    return body;
  });

  // ─── Usage ───

  async function computeLocationsUsage(
    locations: readonly Location[],
    from: string,
    to: string,
  ): Promise<{ locations: LocationUsage[]; totalSessions: number }> {
    const entries = await db.query<{
      start_at: Date;
      end_at: Date;
      day: string;
      location: string;
      room: string | null;
      staff: string | null;
      client: string | null;
    }>(
      `SELECT e.start_at, e.end_at, to_char((e.start_at AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS day,
              e.location, e.room, e.clockify_user_id AS staff, e.clockify_project_id AS client
         FROM clockify_time_entries e
        WHERE ${SESSION_WHERE} AND NOT ${cancelledSql('e', await loadNameRules(db))}
          AND e.location IS NOT NULL
          AND e.start_at >= ($2::date)::timestamp AT TIME ZONE $4
          AND e.start_at < ($3::date + 1)::timestamp AT TIME ZONE $4`,
      [ws, from, to, tz],
    );

    const days: string[] = [];
    for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));

    type Row = (typeof entries.rows)[number];
    const timed = (rows: Row[]): TimedEntry[] => rows.map((e) => ({ start: e.start_at.getTime(), end: e.end_at.getTime(), staff: e.staff, client: e.client }));
    const counts = (rows: Row[], capacity: number): UsageCounts => {
      const c = countConcurrent(timed(rows), capacity);
      return { sessions: c.sessions, peak: c.peak, peakAt: c.peakAt === null ? null : new Date(c.peakAt).toISOString(), overCapacityMinutes: c.overMinutes };
    };

    let totalSessions = 0;
    const result: LocationUsage[] = locations.map((loc) => {
      const here = entries.rows.filter((e) => norm(e.location) === norm(loc.clockifyValue));
      const inRoom = new Map(loc.rooms.map((r) => [r.id, here.filter((e) => e.room !== null && norm(e.room) === norm(r.clockifyValue))]));
      const roomless = here.filter((e) => !loc.rooms.some((r) => e.room !== null && norm(e.room) === norm(r.clockifyValue)));
      const all = counts(here, roomsCapacity(loc.rooms));
      totalSessions += all.sessions;
      return {
        locationId: loc.id,
        total: all,
        withoutRoom: countConcurrent(timed(roomless), Infinity).sessions,
        rooms: loc.rooms.map((r) => ({ roomId: r.id, ...counts(inRoom.get(r.id)!, r.capacity) })),
        days: days.map((date) => {
          const c = countConcurrent(timed(here.filter((e) => e.day === date)), Infinity);
          return { date, sessions: c.sessions, peak: c.peak };
        }),
      };
    });
    return { locations: result, totalSessions };
  }

  /** Sessions per location, room and day over a date range (clinic time), and how full each got. */
  app.get('/api/locations/usage', { preHandler: requirePermission(db, 'locations.read') }, async (req) => {
    const q = locationUsageQuerySchema.parse(req.query);
    const locations = await loadLocations(db);
    const { locations: result, totalSessions } = await computeLocationsUsage(locations, q.from, q.to);

    await writeAudit(db, {
      ...auditContext(req),
      action: 'locations.usage_viewed',
      outcome: 'success',
      metadata: { from: q.from, to: q.to, locations: result.length, sessions: totalSessions },
    });
    const body: LocationUsageResponse = { from: q.from, to: q.to, locations: result };
    return body;
  });

  app.post(
    '/api/locations/export',
    { preHandler: [requirePermission(db, 'locations.read'), requirePermission(db, 'data.export')] },
    async (req, reply) => {
      const body = roomsExportSchema.parse(req.body);
      const location = await loadLocation(db, body.locationId);
      if (body.unitId !== null && !location.units.some((u) => u.id === body.unitId)) {
        throw unitNotFound();
      }
      const endDate = new Date(`${body.week}T00:00:00Z`);
      endDate.setUTCDate(endDate.getUTCDate() + 6);
      const weekEnd = endDate.toISOString().slice(0, 10);

      const [{ locations: usageList }, disciplinesRes] = await Promise.all([
        computeLocationsUsage([location], body.week, weekEnd),
        db.query<{ id: string; name: string }>(`SELECT id, name FROM disciplines WHERE deleted_at IS NULL`),
      ]);
      const usage = usageList[0];
      const usageByRoom = new Map((usage?.rooms ?? []).map((u) => [u.roomId, u]));
      const unitById = new Map(location.units.map((u) => [u.id, u.name]));
      const discById = new Map(disciplinesRes.rows.map((d) => [d.id, d.name]));

      const rooms = body.unitId ? location.rooms.filter((r) => r.unitId === body.unitId) : location.rooms;
      const showUnit = body.unitId === null && location.units.length > 0;

      const columns: XlsxColumn<Room>[] = [
        { header: 'Room', width: 24, cell: (r) => textCell(r.name) },
        ...(showUnit
          ? [{ header: 'Unit', width: 20, cell: (r: Room) => textCell(r.unitId ? (unitById.get(r.unitId) ?? null) : null) }]
          : []),
        { header: 'Clockify Room no.', width: 20, cell: (r) => textCell(r.clockifyValue) },
        {
          header: 'For',
          width: 26,
          cell: (r) => textCell(r.disciplineIds.length ? r.disciplineIds.map((id) => discById.get(id) ?? 'Removed').join(', ') : 'Any'),
        },
        { header: 'Capacity', width: 12, cell: (r) => numberCell(r.capacity) },
        { header: 'This week', width: 12, cell: (r) => numberCell(usageByRoom.get(r.id)?.sessions ?? 0) },
        { header: 'Busiest', width: 14, cell: (r) => textCell(`${usageByRoom.get(r.id)?.peak ?? 0} / ${r.capacity}`) },
      ];

      const buffer = await buildWorkbook('Rooms', columns, rooms);

      const exportedColumns = ['room', ...(showUnit ? ['unit'] : []), 'clockifyRoom', 'for', 'capacity', 'thisWeek', 'busiest'];
      await writeAudit(db, {
        ...auditContext(req),
        action: 'rooms.exported',
        outcome: 'success',
        entityType: 'location',
        entityId: location.id,
        metadata: {
          count: rooms.length,
          scope: body.unitId ? 'unit' : 'location',
          columns: exportedColumns,
          locationId: location.id,
          ...(body.unitId ? { unitId: body.unitId } : {}),
          week: body.week,
        },
      });

      return sendXlsx(reply, `rooms-${clinicToday(tz)}.xlsx`, buffer);
    },
  );
}
