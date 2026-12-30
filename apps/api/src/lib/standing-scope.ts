import type { FastifyRequest } from 'fastify';
import { isCancelledSession, nextRepeat, type RepeatWeeks, type MadeSession, type NameRules } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { addDaysIso, repeatsOf } from './agreed-schedule.ts';
import { onWeekSql, repeatColumns } from './repeat.ts';
import { localSpan } from './clinic-time.ts';

/**
 * Sessions made from a standing session (by the "Make sessions ahead" job or a published draft week) are
 * `draft_sessions` rows with a `standing_session_id` and a `clockify_entry_id`. This is the database side
 * of changing such a session "and following": splitting the standing session the way the draft's
 * "From now on" does, keeping the rows linked so the job's top-up never adds the new standing session
 * next to sessions that already exist, and finding the sessions already made.
 *
 * PHI: every audit event here carries ids and field names only.
 */

/** ISO weekday (1 = Monday) of a YYYY-MM-DD date. */
export const isoWeekday = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const clockOf = hhmm;

/** The fields of a standing session a change can reach. A field left out stays as it is. */
export interface StandingPatch {
  serviceId?: string;
  staffId?: string;
  weekday?: number;
  start?: string;
  minutes?: number;
  location?: string | null;
  room?: string | null;
}

const PATCH_NAMES = { serviceId: 'service', staffId: 'staff', weekday: 'weekday', start: 'start', minutes: 'minutes', location: 'location', room: 'room' } as const;
export const patchedFields = (p: StandingPatch) => (Object.keys(PATCH_NAMES) as (keyof StandingPatch)[]).filter((k) => p[k] !== undefined).map((k) => PATCH_NAMES[k]);

export interface StandingRow {
  id: string;
  client_id: string;
  service_id: string;
  service_name: string;
  staff_id: string;
  staff_name: string;
  staff_user_id: string;
  weekday: number;
  every_weeks: RepeatWeeks;
  anchor_week: string | null;
  start: string;
  minutes: number;
  location: string | null;
  room: string | null;
  starts_on: string;
  ends_on: string | null;
  /** The first date it falls on. One whose first date is on or after a change has no earlier weeks to keep. */
  first: string;
  deleted: boolean;
}

/** One standing session (a removed one too), locked when `lock`. */
export async function loadStandingRow(q: DbClient, id: string, lock = false): Promise<StandingRow | null> {
  const { rows } = await q.query<Omit<StandingRow, 'first' | 'deleted'> & { deleted_at: Date | null }>(
    `SELECT ss.id, ss.client_id, ss.service_id, sv.name AS service_name, ss.staff_id, st.name AS staff_name, st.clockify_user_id AS staff_user_id, ss.weekday, ${repeatColumns('ss')}, left(ss.start_time::text, 5) AS start, ss.minutes,
            ss.location, ss.room, to_char(ss.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ss.ends_on, 'YYYY-MM-DD') AS ends_on, ss.deleted_at
       FROM standing_sessions ss JOIN services sv ON sv.id = ss.service_id JOIN staff st ON st.id = ss.staff_id
      WHERE ss.id = $1${lock ? ' FOR UPDATE OF ss' : ''}`,
    [id],
  );
  const r = rows[0];
  if (!r) return null;
  const { deleted_at, ...rest } = r;
  return { ...rest, first: nextRepeat(repeatsOf(r), r.weekday, r.starts_on), deleted: deleted_at !== null };
}

/** The `services` row (a client service) with this Clockify task name, or null. */
export async function serviceByName(q: DbClient, workspaceId: string, name: string): Promise<string | null> {
  const { rows } = await q.query<{ id: string }>(`SELECT id FROM services WHERE workspace_id = $1 AND name = $2 AND kind = 'client'`, [workspaceId, name]);
  return rows[0]?.id ?? null;
}

type StandingAuditAction = 'client.standing_session_created' | 'client.standing_session_updated' | 'client.standing_session_deleted';
const audit = (req: FastifyRequest, tx: DbClient, action: StandingAuditAction, clientId: string, metadata: Record<string, unknown>) =>
  writeAudit(tx, { ...auditContext(req), action, outcome: 'success', entityType: 'clients', entityId: clientId, metadata });

/**
 * Change a standing session from `from` on, as the draft's "From now on" does: one that starts on or after
 * `from` is changed in place; an earlier one ends the day before and a new one takes over from `from`,
 * copying every field the change leaves alone. Drafts and made sessions of it on or after `from` follow
 * (see `followStanding`). Returns the standing session they follow now.
 */
export async function changeStandingFrom(
  tx: DbClient,
  req: FastifyRequest,
  standing: StandingRow,
  from: string,
  patch: StandingPatch,
  extra: Record<string, unknown> = {},
): Promise<{ standingId: string; kind: 'updated' | 'split' }> {
  const userId = req.auth!.user.id;
  const next = {
    serviceId: patch.serviceId ?? standing.service_id,
    staffId: patch.staffId ?? standing.staff_id,
    weekday: patch.weekday ?? standing.weekday,
    start: patch.start ?? standing.start,
    minutes: patch.minutes ?? standing.minutes,
    location: patch.location !== undefined ? patch.location : standing.location,
    room: patch.room !== undefined ? patch.room : standing.room,
  };
  const changed = patchedFields(patch);
  if (standing.first >= from) {
    await tx.query(
      `UPDATE standing_sessions SET service_id = $2, weekday = $3, start_time = $4::time, minutes = $5, location = $6, room = $7, updated_by = $8, staff_id = $9 WHERE id = $1`,
      [standing.id, next.serviceId, next.weekday, next.start, next.minutes, next.location, next.room, userId, next.staffId],
    );
    await audit(req, tx, 'client.standing_session_updated', standing.client_id, { standingSessionId: standing.id, changed, from, ...extra });
    return { standingId: standing.id, kind: 'updated' };
  }
  await tx.query(`UPDATE standing_sessions SET ends_on = $2, updated_by = $3 WHERE id = $1`, [standing.id, addDaysIso(from, -1), userId]);
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, room, starts_on, ends_on, created_by, updated_by, every_weeks, anchor_week)
     VALUES ($1, $2, $3, $4, $5::time, $6, $7, $8, $9, $10, $11, $11, $12, $13) RETURNING id`,
    [
      standing.client_id,
      next.serviceId,
      next.staffId,
      next.weekday,
      next.start,
      next.minutes,
      next.location,
      next.room,
      from,
      standing.ends_on && standing.ends_on >= from ? standing.ends_on : null,
      userId,
      // On the same weeks as before.
      standing.every_weeks,
      standing.anchor_week,
    ],
  );
  const newId = rows[0]!.id;
  await audit(req, tx, 'client.standing_session_updated', standing.client_id, { standingSessionId: standing.id, changed: ['endsOn'], from, ...extra });
  await audit(req, tx, 'client.standing_session_created', standing.client_id, {
    standingSessionId: newId,
    replacesStandingSessionId: standing.id,
    serviceId: next.serviceId,
    staffId: next.staffId,
    ...extra,
  });
  return { standingId: newId, kind: 'split' };
}

/** Stop a standing session from `date`: removed when it starts on or after it, else it ends the day before. */
export async function endStandingFrom(tx: DbClient, req: FastifyRequest, standing: StandingRow, date: string, extra: Record<string, unknown> = {}): Promise<'removed' | 'ended'> {
  const userId = req.auth!.user.id;
  if (standing.first >= date) {
    await tx.query(`UPDATE standing_sessions SET deleted_at = now(), updated_by = $2 WHERE id = $1`, [standing.id, userId]);
    await audit(req, tx, 'client.standing_session_deleted', standing.client_id, { standingSessionId: standing.id, from: date, ...extra });
    return 'removed';
  }
  await tx.query(`UPDATE standing_sessions SET ends_on = $2, updated_by = $3 WHERE id = $1`, [standing.id, addDaysIso(date, -1), userId]);
  await audit(req, tx, 'client.standing_session_updated', standing.client_id, { standingSessionId: standing.id, changed: ['endsOn'], from: date, ...extra });
  return 'ended';
}

/**
 * After a standing session changed from `from`: the rows of the old one on or after that date follow it.
 * Drafts not in Clockify yet take the new values and move to the new standing session; rows already in
 * Clockify (and removed ones) are only re-pointed, so the job's top-up sees a row for the week and never
 * adds the new standing session beside them. Their values follow when each session is changed in Clockify.
 */
export async function followStanding(tx: DbClient, userId: string, oldId: string, newId: string, from: string, patch: StandingPatch): Promise<void> {
  await tx.query(
    `UPDATE draft_sessions SET
            on_date = CASE WHEN $3::int IS NULL THEN on_date ELSE on_date + ($3::int - extract(isodow FROM on_date)::int) END,
            start_time = COALESCE($4::time, start_time), minutes = COALESCE($5::int, minutes), service_id = COALESCE($6::uuid, service_id),
            location = CASE WHEN $7::boolean THEN $8 ELSE location END, room = CASE WHEN $9::boolean THEN $10 ELSE room END,
            standing_session_id = $2::uuid, updated_by = $11, staff_id = COALESCE($13::uuid, staff_id)
      WHERE standing_session_id = $1 AND on_date >= $12::date AND clockify_entry_id IS NULL AND deleted_at IS NULL`,
    [
      oldId,
      newId,
      patch.weekday ?? null,
      patch.start ?? null,
      patch.minutes ?? null,
      patch.serviceId ?? null,
      patch.location !== undefined,
      patch.location ?? null,
      patch.room !== undefined,
      patch.room ?? null,
      userId,
      from,
      patch.staffId ?? null,
    ],
  );
  if (oldId !== newId) {
    await tx.query(`UPDATE draft_sessions SET standing_session_id = $2, updated_by = $3 WHERE standing_session_id = $1 AND on_date >= $4::date`, [oldId, newId, userId, from]);
  }
}

/** A standing session stopped from `from`: its drafts not in Clockify yet are dropped, so the job never publishes them. */
export async function dropDraftsFrom(tx: DbClient, userId: string, standingId: string, from: string): Promise<number> {
  const { rowCount } = await tx.query(
    `UPDATE draft_sessions SET deleted_at = now(), updated_by = $3 WHERE standing_session_id = $1 AND on_date >= $2::date AND clockify_entry_id IS NULL AND deleted_at IS NULL`,
    [standingId, from, userId],
  );
  return rowCount ?? 0;
}

/**
 * Drafts (not in Clockify yet) of a standing session in weeks it's off, from a date. They're removed and let go of it, so
 * a later change back to every week makes those weeks again.
 */
export async function dropOffWeekDrafts(tx: DbClient, userId: string, standingId: string, from: string): Promise<number> {
  const { rowCount } = await tx.query(
    `UPDATE draft_sessions d SET deleted_at = now(), updated_by = $3, standing_session_id = NULL FROM standing_sessions ss
      WHERE ss.id = $1 AND d.standing_session_id = ss.id AND d.on_date >= $2::date AND d.clockify_entry_id IS NULL AND d.deleted_at IS NULL AND NOT ${onWeekSql('ss', 'd.on_date')}`,
    [standingId, from, userId],
  );
  return rowCount ?? 0;
}

/** A session deleted in Clockify in a week its standing session is off lets go of it, for the same reason. */
export async function letGoOffWeek(q: DbClient, userId: string, clockifyId: string): Promise<void> {
  await q.query(
    `UPDATE draft_sessions d SET standing_session_id = NULL, updated_by = $2 FROM standing_sessions ss
      WHERE d.clockify_entry_id = $1 AND ss.id = d.standing_session_id AND NOT ${onWeekSql('ss', 'd.on_date')}`,
    [clockifyId, userId],
  );
}

/** The draft row of a session in Clockify takes the values it now has there. */
export async function syncMadeRow(
  q: DbClient,
  clockifyId: string,
  v: { date: string; start: string; minutes: number; location: string | null; room: string | null; serviceId?: string },
  userId: string,
): Promise<void> {
  await q.query(
    `UPDATE draft_sessions SET on_date = $2::date, start_time = $3::time, minutes = $4, location = $5, room = $6, service_id = COALESCE($7::uuid, service_id), updated_by = $8
      WHERE clockify_entry_id = $1 AND deleted_at IS NULL`,
    [clockifyId, v.date, v.start, v.minutes, v.location, v.room, v.serviceId ?? null, userId],
  );
}

/** The instant a clinic-local date and "HH:MM" is. */
export async function localInstant(q: DbClient, timeZone: string, date: string, start: string): Promise<Date> {
  const { rows } = await q.query<{ t: Date }>(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS t`, [date, start, timeZone]);
  return rows[0]!.t;
}

/** The standing session of a session in Clockify, with the made row's id; null when it wasn't made from one. */
export async function standingOfEntry(q: DbClient, clockifyId: string): Promise<{ draftId: string; standingId: string } | null> {
  const { rows } = await q.query<{ id: string; standing_session_id: string }>(
    `SELECT id, standing_session_id FROM draft_sessions WHERE clockify_entry_id = $1 AND deleted_at IS NULL AND standing_session_id IS NOT NULL`,
    [clockifyId],
  );
  return rows[0] ? { draftId: rows[0].id, standingId: rows[0].standing_session_id } : null;
}

export interface MadeRow {
  id: string;
  clockify_id: string;
  workspace_id: string;
  /** Null for a session of a booked series (`lib/booked-series.ts`). */
  standing_session_id: string | null;
  client_name: string | null;
  task_name: string | null;
  user_name: string | null;
  clockify_user_id: string | null;
  session_status: string | null;
  tags: string[] | null;
  location: string | null;
  room: string | null;
  start_at: Date;
  end_at: Date;
  /** Locked in Clockify (approved, or in a locked period). */
  locked: boolean;
}

/** The MadeRow columns of an entry `e` (with `standing` the standing session id expression). */
export const madeColumns = (standing: string, clientNames?: boolean) =>
  `e.id, e.clockify_id, e.workspace_id, ${standing} AS standing_session_id, ${clientNames ? 'e.project_name' : 'NULL::text'} AS client_name,
   e.task_name, e.user_name, e.clockify_user_id, e.session_status, e.tags, e.location, e.room, e.start_at, e.end_at,
   coalesce((e.raw->>'isLocked')::boolean, false) AS locked`;

/**
 * Sessions made from these standing sessions (a removed one too): in Clockify, not deleted there, finished
 * or running no longer (they have an end). `clientNames` adds the client's name (the standing sessions page).
 */
export async function loadMade(q: DbClient, standingIds: readonly string[], workspaceIds: readonly string[], opts: { clientNames?: boolean } = {}): Promise<MadeRow[]> {
  const { rows } = await q.query<MadeRow>(
    `SELECT ${madeColumns('d.standing_session_id', opts.clientNames)}
       FROM draft_sessions d
       JOIN clockify_time_entries e ON e.clockify_id = d.clockify_entry_id AND e.workspace_id = ANY($2::text[])
      WHERE d.standing_session_id = ANY($1::uuid[]) AND d.deleted_at IS NULL AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL
      ORDER BY e.start_at, e.id`,
    [standingIds, workspaceIds],
  );
  return rows;
}

/** A made session as the lists show it. */
export function toMadeSession(r: MadeRow, timeZone: string, status: string | null, isThis?: boolean, late?: boolean): MadeSession {
  const span = localSpan(r.start_at, r.end_at, timeZone);
  return {
    id: r.id,
    standingSessionId: r.standing_session_id,
    ...(r.client_name !== null ? { clientName: r.client_name } : {}),
    date: span.date,
    start: hhmm(span.startMin),
    minutes: Math.round((r.end_at.getTime() - r.start_at.getTime()) / 60_000),
    staffName: r.user_name,
    status,
    ...(isThis ? { isThis: true } : {}),
    ...(r.locked ? { locked: true } : {}),
    ...(late ? { late: true } : {}),
  };
}

/** Cancelled in Clockify, by status, service or tag as the clinic's name rules say. */
export const madeCancelled = (r: MadeRow, rules: NameRules) => isCancelledSession(r.task_name, r.tags ?? [], rules, r.session_status);
