import { closedAt, type ProgramWeekly } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import type { ClockifyClient } from '../clockify/client.ts';
import { addDaysIso } from './agreed-schedule.ts';
import { nextMonday, type AuditCtx } from './auto-sessions.ts';
import { loadClinicSettings } from './clinic-settings.ts';
import { clinicDateTimeParts, clinicToday } from './clinic-time.ts';
import { deleteSession } from './clockify-entry.ts';
import { HttpError } from './errors.ts';
import { loadClosedDays } from './holidays.ts';
import { bookProgram, isBookedSql, LIVE_BOOKING_CLAIM_SQL, programNotFound } from './program-booking.ts';
import { moveSessionRecords } from './session-records.ts';
import { isoWeekday } from './standing-scope.ts';

/**
 * Programs that repeat every week (a skills group every Monday). The pattern (weekday, time, lead
 * therapist) is on `programs` and what each client starts with on `program_clients`; the dates are
 * ordinary `program_days`, added a few weeks ahead (setting "Weeks of sessions ahead") by the job, when
 * the program is made and when its pattern changes. A changed pattern reaches the coming dates that
 * still follow it: a date somebody changed by hand keeps that change.
 *
 * PHI: every change writes its audit event in the same transaction, with ids and counts only.
 */

export interface WeeklyPattern {
  weekday: number;
  /** "HH:MM". */
  start: string;
  minutes: number;
  startsOn: string;
  endsOn: string | null;
  leadStaffId: string;
  location: string | null;
  room: string | null;
}

export interface WeeklyProgram extends WeeklyPattern {
  id: string;
  version: string;
  bookWeekly: boolean;
  bookingRunning: boolean;
}

/** A program's weekly pattern, or null when it runs on set dates. 404 when it's gone. */
export async function loadWeekly(q: DbClient, id: string, lock = false): Promise<WeeklyProgram | null> {
  const { rows } = await q.query<WeeklyProgram & { weekday: number | null }>(
    `SELECT id, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version,
            weekday::int AS weekday, left(weekly_start::text, 5) AS start, weekly_minutes AS minutes,
            to_char(weekly_starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(weekly_ends_on, 'YYYY-MM-DD') AS "endsOn",
            lead_staff_id AS "leadStaffId", location, room, book_weekly AS "bookWeekly", ${LIVE_BOOKING_CLAIM_SQL} AS "bookingRunning"
       FROM programs WHERE id = $1 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  if (!rows[0]) throw programNotFound();
  return rows[0].weekday === null ? null : rows[0];
}

/** Now as "YYYY-MM-DDTHH:MM" in clinic time, to compare with a day's date and start. */
const nowLocal = (timeZone: string) => {
  const p = clinicDateTimeParts(timeZone, new Date());
  return `${p.date}T${p.hour}:${p.minute}`;
};
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const mondayOf = (date: string) => addDaysIso(date, 1 - isoWeekday(date));

/** The last date that is made now: the end of the weeks the job covers, and at least the first week of a group that starts later. */
function datesUntil(today: string, weeks: number, startsOn: string): string {
  const covered = addDaysIso(nextMonday(today), weeks * 7 - 1);
  const firstWeek = addDaysIso(startsOn, 6);
  return covered > firstWeek ? covered : firstWeek;
}

interface ComingDate {
  date: string;
  /** new: to be made. */
  state: 'there' | 'new' | 'closed' | 'removed';
  closedName: string | null;
}

/** Every coming date of the pattern up to `until`, and whether it's there, still to be made, or skipped (and why). */
async function comingDates(q: DbClient, config: Config, p: WeeklyProgram): Promise<{ until: string; dates: ComingDate[] }> {
  const today = clinicToday(config.timeZone);
  const now = nowLocal(config.timeZone);
  const { autoSessionWeeks } = await loadClinicSettings(q);
  const until = datesUntil(today, autoSessionWeeks, p.startsOn);
  const dates: string[] = [];
  for (let monday = mondayOf(p.startsOn > today ? p.startsOn : today); monday <= until; monday = addDaysIso(monday, 7)) {
    const date = addDaysIso(monday, p.weekday - 1);
    if (date > until || date < p.startsOn || (p.endsOn !== null && date > p.endsOn) || `${date}T${p.start}` <= now) continue;
    dates.push(date);
  }
  if (!dates.length) return { until, dates: [] };
  const { rows } = await q.query<{ on_date: string; weekly_on: string | null; live: boolean }>(
    `SELECT to_char(on_date, 'YYYY-MM-DD') AS on_date, to_char(weekly_on, 'YYYY-MM-DD') AS weekly_on, deleted_at IS NULL AS live
       FROM program_days WHERE program_id = $1 AND (on_date >= $2::date OR weekly_on >= $2::date) AND (deleted_at IS NULL OR weekly_on IS NOT NULL)`,
    [p.id, mondayOf(dates[0]!)],
  );
  const closedDays = await loadClosedDays(q, dates[0]!, dates[dates.length - 1]!);
  const startMin = toMin(p.start);
  return {
    until,
    dates: dates.map((date) => {
      const week = mondayOf(date);
      const ofWeek = rows.filter((r) => r.weekly_on !== null && mondayOf(r.weekly_on) === week);
      if (ofWeek.some((r) => r.live) || rows.some((r) => r.live && r.on_date === date)) return { date, state: 'there', closedName: null };
      if (ofWeek.length) return { date, state: 'removed', closedName: null };
      const closed = closedAt(closedDays, { date, startMin, endMin: startMin + p.minutes }, p.location);
      return closed ? { date, state: 'closed', closedName: closed.name } : { date, state: 'new', closedName: null };
    }),
  };
}

/** Coming weeks without the group, for its page, and how far ahead dates are made. */
export async function skippedDates(q: DbClient, config: Config, p: WeeklyProgram): Promise<Pick<ProgramWeekly, 'skipped' | 'datesUntil'>> {
  const { until, dates } = await comingDates(q, config, p);
  return {
    datesUntil: until,
    skipped: dates.flatMap((d) => (d.state === 'closed' || d.state === 'removed' ? [{ date: d.date, reason: d.state, name: d.closedName }] : [])),
  };
}

/**
 * Adds the coming dates that aren't there yet, each with the lead and the clients who come that day:
 * not a client in their time off, before their start date, after their last day, on hold, discharged or
 * no longer in the group, nor a regular session of a service that's on hold or ended. A week the clinic
 * is closed is left out and looked at again next time; one somebody removed is never made again.
 */
export async function addComingDates(tx: DbClient, config: Config, p: WeeklyProgram, ctx: AuditCtx, via: 'job' | null = null): Promise<string[]> {
  const { dates } = await comingDates(tx, config, p);
  const fresh = dates.filter((d) => d.state === 'new').map((d) => d.date);
  if (!fresh.length) return [];
  const userId = ctx.actorUserId ?? null;
  const { rows: days } = await tx.query<{ id: string }>(
    `INSERT INTO program_days (program_id, on_date, weekly_on, start_time, minutes, created_by, updated_by)
     SELECT $1, x::date, x::date, $3::time, $4, $5::uuid, $5::uuid FROM unnest($2::text[]) AS x RETURNING id`,
    [p.id, fresh, p.start, p.minutes, userId],
  );
  const dayIds = days.map((d) => d.id);
  await tx.query(
    `INSERT INTO program_day_staff (day_id, staff_id, created_by, updated_by)
     SELECT x, st.id, $3::uuid, $3::uuid FROM unnest($1::uuid[]) AS x JOIN staff st ON st.id = $2 AND st.active AND st.deleted_at IS NULL`,
    [dayIds, p.leadStaffId, userId],
  );
  const { rowCount: clients } = await tx.query(
    `INSERT INTO program_day_clients (day_id, program_client_id, staff_id, service_id, created_by, updated_by)
     SELECT d.id, pc.id, st.id, CASE WHEN pc.billing = 'session' THEN pc.service_id END, $3::uuid, $3::uuid
       FROM program_days d
       JOIN program_clients pc ON pc.program_id = d.program_id AND pc.deleted_at IS NULL AND (pc.left_on IS NULL OR pc.left_on > d.on_date)
       JOIN clients c ON c.id = pc.client_id AND c.deleted_at IS NULL AND NOT c.archived
        AND (c.start_date IS NULL OR c.start_date <= d.on_date) AND (c.last_day IS NULL OR c.last_day >= d.on_date)
        AND c.care_status NOT IN ('on_hold', 'discharged')
       LEFT JOIN staff st ON pc.billing = 'session' AND st.id = coalesce(pc.staff_id, $2::uuid) AND st.active AND st.deleted_at IS NULL
      WHERE d.id = ANY($1::uuid[])
        AND NOT EXISTS (
          SELECT 1 FROM client_time_off t
           WHERE t.client_id = c.id AND t.deleted_at IS NULL AND d.on_date BETWEEN t.starts_on AND t.ends_on
             AND (t.start_time IS NULL OR (t.start_time::interval < d.start_time::interval + make_interval(mins => d.minutes)
                  AND d.start_time::interval < t.end_time::interval)))
        AND NOT EXISTS (
          SELECT 1 FROM client_services h
           WHERE pc.billing = 'session' AND h.client_id = c.id AND h.service_id = pc.service_id AND h.deleted_at IS NULL
             AND (h.on_hold OR d.on_date > h.ended_on))`,
    [dayIds, p.leadStaffId, userId],
  );
  // The page's version: a save based on the dates before these must not remove them.
  await tx.query(`UPDATE programs SET updated_by = $2 WHERE id = $1`, [p.id, userId]);
  await writeAudit(tx, {
    ...ctx,
    action: 'program.dates_added',
    outcome: 'success',
    entityType: 'programs',
    entityId: p.id,
    metadata: { days: dayIds.length, clientAssignments: clients ?? 0, ...(via ? { via } : {}) },
  });
  return fresh;
}

// ─── Changing the group from now on ───

export type WeeklyEdit = { kind: 'pattern'; next: WeeklyPattern } | { kind: 'leave'; clientId: string; from: string | null };

interface DayRow {
  id: string;
  date: string;
  weekly_on: string | null;
  start: string;
  minutes: number;
  start_at: Date;
}

/** A therapist's or client's row on a coming date, with its session in Clockify when it's booked. */
interface SlotRow {
  kind: 'staff' | 'client';
  id: string;
  day_id: string;
  staff_id: string | null;
  client_id: string | null;
  /** Client rows: with whoever leads. */
  with_lead: boolean;
  /** Also when Clockify may have it but didn't confirm: until the next sync says so, it can't be moved. */
  booked: boolean;
  workspace_id: string;
  clockify_id: string | null;
  /** Our copy of the session; null when it hasn't synced. */
  entry_id: string | null;
  raw: Record<string, unknown> | null;
}

export interface DayChange {
  day: DayRow;
  /** null: the date no longer runs (or, for `leave`, the client is no longer on it). */
  to: { date: string; start: string; minutes: number } | null;
  /** Rows that go from the old lead to the new one. */
  swap: SlotRow[];
  /** `leave`: the client's row. */
  remove: SlotRow[];
  /** Booked sessions that no longer fit: deleted in Clockify first, or the date stays as it is. */
  booked: SlotRow[];
}

/** What an edit does to each coming date (those that haven't started). Dates it doesn't touch are left out. */
export async function planWeeklyEdit(q: DbClient, config: Config, p: WeeklyProgram, edit: WeeklyEdit): Promise<DayChange[]> {
  const { rows: days } = await q.query<DayRow>(
    `SELECT d.id, to_char(d.on_date, 'YYYY-MM-DD') AS date, to_char(d.weekly_on, 'YYYY-MM-DD') AS weekly_on, left(d.start_time::text, 5) AS start, d.minutes,
            (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at
       FROM program_days d
      WHERE d.program_id = $1 AND d.deleted_at IS NULL AND (d.on_date + d.start_time) AT TIME ZONE $2 > now()
      ORDER BY d.on_date`,
    [p.id, config.timeZone],
  );
  if (!days.length) return [];
  const { rows: slots } = await q.query<SlotRow>(
    `SELECT s.*, e.id AS entry_id, e.raw
       FROM (
         SELECT 'staff' AS kind, pds.id, pds.day_id, pds.staff_id, NULL::uuid AS client_id, false AS with_lead,
                (${isBookedSql('pds.clockify_entry_id', 'st.workspace_id')} OR pds.book_error IS NOT DISTINCT FROM 'unconfirmed') AS booked, st.workspace_id, pds.clockify_entry_id AS clockify_id
           FROM program_day_staff pds JOIN staff st ON st.id = pds.staff_id
          WHERE pds.day_id = ANY($1::uuid[]) AND pds.deleted_at IS NULL
         UNION ALL
         SELECT 'client', pdc.id, pdc.day_id, pdc.staff_id, pc.client_id, pc.billing IS NOT DISTINCT FROM 'session' AND pc.staff_id IS NULL,
                (${isBookedSql('pdc.clockify_entry_id', 'c.workspace_id')} OR pdc.book_error IS NOT DISTINCT FROM 'unconfirmed'), c.workspace_id, pdc.clockify_entry_id
           FROM program_day_clients pdc
           JOIN program_clients pc ON pc.id = pdc.program_client_id AND pc.deleted_at IS NULL
           JOIN clients c ON c.id = pc.client_id
          WHERE pdc.day_id = ANY($1::uuid[]) AND pdc.deleted_at IS NULL
       ) s
       LEFT JOIN clockify_time_entries e ON e.workspace_id = s.workspace_id AND e.clockify_id = s.clockify_id AND e.deleted_in_source_at IS NULL`,
    [days.map((d) => d.id)],
  );
  const of = (day: DayRow) => slots.filter((s) => s.day_id === day.id);

  if (edit.kind === 'leave') {
    return days.flatMap((day) => {
      const remove = edit.from !== null && day.date >= edit.from ? of(day).filter((s) => s.kind === 'client' && s.client_id === edit.clientId) : [];
      return remove.length ? [{ day, to: null, swap: [], remove, booked: remove.filter((s) => s.booked) }] : [];
    });
  }

  const { next } = edit;
  const now = nowLocal(config.timeZone);
  const placeChanged = next.location !== p.location || next.room !== p.room;
  const changes: DayChange[] = [];
  for (const day of days) {
    let to: DayChange['to'] = { date: day.date, start: day.start, minutes: day.minutes };
    if (day.weekly_on !== null) {
      // A time changed by hand for one date stays; so does a date moved by hand.
      if (day.start === p.start && day.minutes === p.minutes) to = { ...to, start: next.start, minutes: next.minutes };
      if (next.weekday !== p.weekday && day.date === day.weekly_on) {
        const date = addDaysIso(mondayOf(day.weekly_on), next.weekday - 1);
        // This week's new day may be over already, or have a date added by hand: then this week stays where it is.
        if (`${date}T${to.start}` > now && !days.some((o) => o.id !== day.id && o.date === date)) to = { ...to, date };
      }
      if (to.date < next.startsOn || (next.endsOn !== null && to.date > next.endsOn)) to = null;
    }
    const mine = of(day);
    const swap = next.leadStaffId === p.leadStaffId || day.weekly_on === null ? [] : mine.filter((s) => s.staff_id === p.leadStaffId && (s.kind === 'staff' || s.with_lead));
    const moved = to === null || to.date !== day.date || to.start !== day.start || to.minutes !== day.minutes;
    const booked = (moved || placeChanged ? mine : swap).filter((s) => s.booked);
    if (moved || swap.length || booked.length) changes.push({ day, to, swap, remove: [], booked });
  }
  return changes;
}

/**
 * Writes an edit: the pattern (or when a client leaves) and every coming date in `changes`. A date with
 * a booked session that isn't in `cleared` (deleted in Clockify just now) stays exactly as it is.
 */
async function applyWeeklyEdit(tx: DbClient, p: WeeklyProgram, edit: WeeklyEdit, changes: readonly DayChange[], cleared: ReadonlySet<string>, userId: string | null) {
  if (edit.kind === 'pattern') {
    const n = edit.next;
    await tx.query(
      `UPDATE programs SET weekday = $2, weekly_start = $3::time, weekly_minutes = $4, weekly_starts_on = $5, weekly_ends_on = $6, lead_staff_id = $7, location = $8, room = $9, updated_by = $10
        WHERE id = $1`,
      [p.id, n.weekday, n.start, n.minutes, n.startsOn, n.endsOn, n.leadStaffId, n.location, n.room, userId],
    );
  } else {
    await tx.query(`UPDATE program_clients SET left_on = $3::date, updated_by = $4 WHERE program_id = $1 AND client_id = $2 AND deleted_at IS NULL`, [p.id, edit.clientId, edit.from, userId]);
    await tx.query(`UPDATE programs SET updated_by = $2 WHERE id = $1`, [p.id, userId]);
  }

  // Sessions deleted just now: their rows can be booked again (also on a date that stays, when only some could be deleted).
  const ids = [...cleared];
  for (const table of ['program_day_staff', 'program_day_clients']) {
    await tx.query(`UPDATE ${table} SET clockify_entry_id = NULL, book_error = NULL, book_error_at = NULL, updated_by = $2 WHERE id = ANY($1::uuid[])`, [ids, userId]);
  }

  let changed = 0;
  let kept = 0;
  for (const c of changes) {
    if (c.booked.some((s) => !cleared.has(s.id))) {
      kept++;
      continue;
    }
    changed++;
    if (edit.kind === 'leave') {
      await tx.query(`UPDATE program_day_clients SET deleted_at = now(), updated_by = $2 WHERE id = ANY($1::uuid[])`, [c.remove.map((s) => s.id), userId]);
      continue;
    }
    if (c.to === null) {
      for (const table of ['program_day_clients', 'program_day_staff']) await tx.query(`UPDATE ${table} SET deleted_at = now(), updated_by = $2 WHERE day_id = $1 AND deleted_at IS NULL`, [c.day.id, userId]);
      // Taken away by the pattern, not by hand: it can come back when the pattern does.
      await tx.query(`UPDATE program_days SET deleted_at = now(), weekly_on = NULL, updated_by = $2 WHERE id = $1`, [c.day.id, userId]);
      continue;
    }
    if (c.to.date !== c.day.date || c.to.start !== c.day.start || c.to.minutes !== c.day.minutes) {
      await tx.query(
        `UPDATE program_days SET on_date = $2::date, start_time = $3::time, minutes = $4, weekly_on = CASE WHEN $2::date <> on_date THEN $2::date ELSE weekly_on END, updated_by = $5 WHERE id = $1`,
        [c.day.id, c.to.date, c.to.start, c.to.minutes, userId],
      );
    }
    for (const s of c.swap) {
      if (s.kind === 'client') await tx.query(`UPDATE program_day_clients SET staff_id = $2, updated_by = $3 WHERE id = $1`, [s.id, edit.next.leadStaffId, userId]);
      else {
        // Already on that date as a helper: once is enough.
        const { rowCount } = await tx.query(
          `UPDATE program_day_staff x SET staff_id = $2, updated_by = $3
            WHERE x.id = $1 AND NOT EXISTS (SELECT 1 FROM program_day_staff o WHERE o.day_id = x.day_id AND o.staff_id = $2 AND o.deleted_at IS NULL)`,
          [s.id, edit.next.leadStaffId, userId],
        );
        if (!rowCount) await tx.query(`UPDATE program_day_staff SET deleted_at = now(), updated_by = $2 WHERE id = $1`, [s.id, userId]);
      }
    }
  }
  return { changed, kept };
}

/** Runs `fn` in a transaction that is always undone, and gives back what it answered. */
export async function tryOut<T>(db: Db, fn: (tx: DbClient) => Promise<T>): Promise<T> {
  const undo = new Error('undo');
  let result: T;
  try {
    await withTransaction(db, async (tx) => {
      result = await fn(tx);
      throw undo;
    });
  } catch (err) {
    if (err !== undo) throw err;
  }
  return result!;
}

/**
 * The edit as if every booked session in its way were deleted, inside `tx` (for the preview, which is
 * undone). Gives the dates it adds and the Clockify ids that would be gone.
 */
export async function rehearseWeeklyEdit(tx: DbClient, config: Config, p: WeeklyProgram, edit: WeeklyEdit, ctx: AuditCtx) {
  const changes = await planWeeklyEdit(tx, config, p, edit);
  const booked = changes.flatMap((c) => c.booked);
  await applyWeeklyEdit(tx, p, edit, changes, new Set(booked.map((s) => s.id)), ctx.actorUserId ?? null);
  const after = await loadWeekly(tx, p.id);
  const added = edit.kind === 'pattern' && after ? await addComingDates(tx, config, after, ctx) : [];
  return { changes, added, gone: booked.flatMap((s) => (s.clockify_id ? [s.clockify_id] : [])) };
}

export interface WeeklyEditOutcome {
  changed: number;
  kept: number;
  added: number;
  deleted: number;
  rebooked: number;
  failed: number;
  /** Something in Clockify changed, or may have. */
  resync: boolean;
}

const DELETE_CONCURRENCY = 4;

/**
 * Changes the group from now on. `booked` says what happens to booked sessions in the way (see
 * PROGRAM_BOOKED_CHOICES); the dates are worked out again here, because time passes between the preview and the save.
 * `api`: Clockify, when this person may delete and book sessions; otherwise null.
 */
export async function changeWeekly(
  { db, config, api }: { db: Db; config: Config; api: ClockifyClient | null },
  id: string,
  edit: WeeklyEdit,
  ctx: AuditCtx,
  opts: {
    booked?: 'replace' | 'keep';
    /** Checks on the locked program before anything is written (version, choices). */
    check: (tx: DbClient, p: WeeklyProgram) => Promise<void>;
  },
): Promise<WeeklyEditOutcome> {
  const userId = ctx.actorUserId ?? null;
  const lock = async (tx: DbClient) => {
    const p = await loadWeekly(tx, id, true);
    if (!p) throw new HttpError(409, 'not_weekly', 'This program doesn’t repeat every week.');
    return p;
  };
  const finish = async (tx: DbClient, p: WeeklyProgram, changes: readonly DayChange[], cleared: ReadonlySet<string>, deleteFailed: number) => {
    const { changed, kept } = await applyWeeklyEdit(tx, p, edit, changes, cleared, userId);
    await tx.query(`UPDATE programs SET booking_at = NULL WHERE id = $1`, [id]);
    await writeAudit(tx, {
      ...ctx,
      action: edit.kind === 'pattern' ? 'program.weekly_updated' : 'program.client_left',
      outcome: 'success',
      entityType: 'programs',
      entityId: id,
      metadata: {
        ...(edit.kind === 'pattern' ? { fields: changedFields(p, edit.next) } : { clientId: edit.clientId, from: edit.from }),
        daysChanged: changed,
        daysKept: kept,
        sessionsDeleted: cleared.size,
        ...(deleteFailed ? { deleteFailed } : {}),
      },
    });
    const after = await loadWeekly(tx, id);
    const added = edit.kind === 'pattern' && after ? await addComingDates(tx, config, after, ctx) : [];
    return { changed, kept, added: added.length };
  };

  // Nothing booked in the way, or it stays: one transaction.
  const first = await withTransaction(db, async (tx) => {
    const p = await lock(tx);
    if (p.bookingRunning) throw new HttpError(409, 'booking_running', 'This program is being booked already. Wait a moment, then reload.');
    await opts.check(tx, p);
    const changes = await planWeeklyEdit(tx, config, p, edit);
    const booked = changes.flatMap((c) => c.booked);
    if (booked.length && !opts.booked) throw new HttpError(409, 'booked_affected', 'Some of these dates are booked. Choose what happens to them.');
    if (booked.length && opts.booked === 'replace') {
      if (!api) throw new HttpError(403, 'cant_replace', 'You can’t delete and book these sessions. Keep the booked dates, or ask an owner or admin.');
      // Held while the sessions are deleted: nobody else can change or book the program meanwhile.
      await tx.query(`UPDATE programs SET booking_at = now() WHERE id = $1`, [id]);
      return { p, changes, booked };
    }
    return { p, done: await finish(tx, p, changes, new Set(), 0) };
  });

  const cleared = new Set<string>();
  /** The sessions deleted, by their row: the ones booked instead take their notes. */
  const before = new Map<string, string>();
  let deleteFailed = 0;
  let done = 'done' in first ? first.done : undefined;
  if (!done && 'booked' in first) {
    try {
      const queue = [...first.booked!];
      await Promise.all(
        Array.from({ length: Math.min(DELETE_CONCURRENCY, queue.length) }, async () => {
          for (let s = queue.shift(); s !== undefined; s = queue.shift()) {
            // Not synced yet: nothing to check it against, so it stays.
            if (!s.entry_id || !s.raw || !s.clockify_id) {
              deleteFailed++;
              continue;
            }
            try {
              await deleteSession({ db, api: api!, ctx }, { id: s.entry_id, workspace_id: s.workspace_id, clockify_id: s.clockify_id, raw: s.raw }, { programId: id });
              cleared.add(s.id);
              before.set(s.id, s.entry_id);
            } catch (err) {
              if (!(err instanceof HttpError)) throw err;
              deleteFailed++;
            }
          }
        }),
      );
    } finally {
      // Also after an unexpected error: what was deleted is recorded, and the program is free again.
      done = await withTransaction(db, async (tx) => finish(tx, await lock(tx), first.changes!, cleared, deleteFailed));
    }
  }

  let rebooked = 0;
  let bookFailed = 0;
  // Somebody has booked this group before, so what the new pattern changed or added is booked as well.
  if (api && first.p.bookWeekly && edit.kind === 'pattern') {
    const out = await bookProgram({ db, config, api }, id, ctx, { auto: true }).catch((err) => {
      // Someone else started booking it just now: that run, or the job, books what is left.
      if (err instanceof HttpError) return { created: 0, matched: 0, failed: 0 };
      throw err;
    });
    rebooked = out.created + out.matched;
    bookFailed = out.failed;
    if (before.size) {
      await withTransaction(db, async (tx) => {
        const { rows } = await tx.query<{ id: string; entry_id: string }>(
          `SELECT r.id, e.id AS entry_id
             FROM (SELECT x.id, x.clockify_entry_id, st.workspace_id FROM program_day_staff x JOIN staff st ON st.id = x.staff_id WHERE x.id = ANY($1::uuid[]) AND x.deleted_at IS NULL
                   UNION ALL
                   SELECT x.id, x.clockify_entry_id, c.workspace_id FROM program_day_clients x JOIN program_clients pc ON pc.id = x.program_client_id JOIN clients c ON c.id = pc.client_id
                    WHERE x.id = ANY($1::uuid[]) AND x.deleted_at IS NULL) r
             JOIN clockify_time_entries e ON e.workspace_id = r.workspace_id AND e.clockify_id = r.clockify_entry_id`,
          [[...before.keys()]],
        );
        for (const r of rows) await moveSessionRecords(tx, ctx, before.get(r.id)!, r.entry_id);
      });
    }
  }
  return { ...done!, deleted: cleared.size, rebooked, failed: deleteFailed + bookFailed, resync: cleared.size > 0 || rebooked + bookFailed > 0 };
}

const changedFields = (p: WeeklyPattern, n: WeeklyPattern) =>
  (['weekday', 'start', 'minutes', 'startsOn', 'endsOn', 'leadStaffId', 'location', 'room'] as const).filter((k) => p[k] !== n[k]);

/** The job: adds every weekly program's coming dates and books them, for the programs somebody has booked before. */
export async function runWeeklyPrograms({ db, config, clockify }: { db: Db; config: Config; clockify: ClockifyClient | null }, ctx: AuditCtx) {
  const total = { dates: 0, created: 0, matched: 0, failed: 0 };
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM programs WHERE deleted_at IS NULL AND weekday IS NOT NULL AND (weekly_ends_on IS NULL OR weekly_ends_on >= $1::date) ORDER BY id`, [
    clinicToday(config.timeZone),
  ]);
  for (const { id } of rows) {
    try {
      const p = await withTransaction(db, async (tx) => {
        const w = await loadWeekly(tx, id, true);
        if (!w || w.bookingRunning) return null;
        total.dates += (await addComingDates(tx, config, w, ctx, 'job')).length;
        return w;
      });
      if (!p?.bookWeekly || !clockify) continue;
      const out = await bookProgram({ db, config, api: clockify }, id, ctx, { auto: true, via: 'job' });
      total.created += out.created;
      total.matched += out.matched;
      total.failed += out.failed;
    } catch (err) {
      // Deleted or being booked at the same moment: the next run picks it up.
      if (!(err instanceof HttpError)) throw err;
    }
  }
  return total;
}
