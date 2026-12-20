import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  closedAt,
  HOLIDAY_SESSIONS_MAX,
  HOLIDAYS_MAX,
  holidayInputSchema,
  type Holiday,
  type HolidayList,
  type HolidaySessions,
  type NameRules,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { ClockifyClient } from '../clockify/client.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAllPermissions, requirePermission } from '../auth/plugin.ts';
import { addDaysIso } from '../lib/agreed-schedule.ts';
import { cancelledSql, loadNameRules } from '../lib/clinic-settings.ts';
import { clinicMidnight, clinicToday, localSpan } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { loadHolidayRows, nextHolidayDate, toClosedDay, type HolidayDbRow } from '../lib/holidays.ts';
import { fetchStatusOptions, pickStatus } from '../lib/session-status.ts';

/**
 * Clinic holidays (Settings -> Holidays): days, or part of a day, the whole clinic or one location
 * is closed. Not PHI. Reads need locations.read or locations.edit; changes need locations.edit and
 * are audited with ids, dates and flags only (no holiday name).
 */

const idParams = z.object({ id: z.uuid() });
const notFound = () => new HttpError(404, 'not_found', 'This holiday no longer exists. Reload the page.');

function rethrowDuplicate(err: unknown): never {
  const e = err as { code?: string; constraint?: string };
  if (e.code === '23505' && e.constraint === 'clinic_holidays_day_key') {
    throw new HttpError(409, 'holiday_exists', 'There is already a holiday on this date. Change that one instead.');
  }
  throw err;
}

const pgTime = (t: string | null) => (t === null ? null : `${t}:00`);

export async function holidayRoutes(
  app: FastifyInstance,
  { config, db, clockify = null }: { config: Config; db: Db; clockify?: ClockifyClient | null },
) {
  const ws = config.clockify.workspaceIds;
  const tz = config.timeZone;
  const read = requirePermission(db, ['locations.read', 'locations.edit']);
  const edit = requireAllPermissions(db, ['locations.edit', 'settings.access']);

  async function resolveHolidayStatus(name: string): Promise<Pick<HolidayList, 'holidayStatus' | 'holidayStatusProblem'>> {
    const none = (holidayStatusProblem: NonNullable<HolidayList['holidayStatusProblem']>) => ({ holidayStatus: null, holidayStatusProblem });
    if (!clockify || !config.clockify.statusFieldId || !ws.length) return none('not_set_up');
    let unreadable = false;
    let fieldFound = false;
    for (const w of ws) {
      try {
        const { values } = await fetchStatusOptions(clockify, w, config.clockify.statusFieldId);
        if (values.length) fieldFound = true;
        const hit = pickStatus(values, name, true) ?? pickStatus(values, name, false);
        if (hit) return { holidayStatus: hit, holidayStatusProblem: null };
      } catch {
        // Never fail the list if Clockify can't be read.
        unreadable = true;
      }
    }
    return none(unreadable ? 'unreadable' : fieldFound ? 'no_match' : 'not_set_up');
  }

  /** Non-deleted, non-cancelled sessions starting on any of `dates` (clinic-local), in one query. */
  async function loadSessionsOnDates(q: DbClient, dates: readonly string[], rules: NameRules) {
    if (!dates.length) return [];
    const sorted = [...new Set(dates)].sort();
    const from = clinicMidnight(tz, sorted[0]!);
    const to = clinicMidnight(tz, addDaysIso(sorted[sorted.length - 1]!, 1));
    const { rows } = await q.query<{ id: string; start_at: Date; end_at: Date | null; location: string | null }>(
      `SELECT e.id, e.start_at, e.end_at, e.location
         FROM clockify_time_entries e
        WHERE e.workspace_id = ANY($1::text[])
          AND e.deleted_in_source_at IS NULL
          AND NOT ${cancelledSql('e', rules)}
          AND e.start_at >= $2 AND e.start_at < $3
          AND (e.start_at AT TIME ZONE $4)::date = ANY($5::date[])
        ORDER BY e.start_at, e.id`,
      [ws, from, to, tz, sorted],
    );
    return rows.map((e) => ({
      id: e.id,
      location: e.location,
      span: localSpan(e.start_at, e.end_at ?? new Date(e.start_at.getTime() + 60_000), tz),
    }));
  }

  async function loadHolidayList(q: DbClient): Promise<HolidayList> {
    const today = clinicToday(tz);
    const [rows, locsRes, rules] = await Promise.all([
      loadHolidayRows(q),
      q.query<{ id: string; name: string }>(`SELECT id, name FROM locations WHERE deleted_at IS NULL ORDER BY lower(name), id`),
      loadNameRules(q),
    ]);
    const withNext = rows.map((r) => ({ row: r, next: nextHolidayDate({ date: r.date, repeatsYearly: r.repeats_yearly }, today) }));
    const nextDates = withNext.map((x) => x.next).filter((d): d is string => d !== null);
    const [sessions, status] = await Promise.all([loadSessionsOnDates(q, nextDates, rules), resolveHolidayStatus(rules.holidayStatus)]);

    const byDate = new Map<string, typeof sessions>();
    for (const s of sessions) {
      const list = byDate.get(s.span.date) ?? [];
      list.push(s);
      byDate.set(s.span.date, list);
    }

    const holidays: Holiday[] = withNext.map(({ row: r, next }) => {
      let booked = 0;
      if (next) {
        const day = toClosedDay(r, next);
        for (const s of byDate.get(next) ?? []) {
          if (closedAt([day], s.span, s.location)) booked++;
        }
      }
      return {
        id: r.id,
        name: r.name,
        date: r.date,
        repeatsYearly: r.repeats_yearly,
        locationId: r.location_id,
        start: r.start,
        end: r.end,
        next,
        booked,
      };
    });

    // Upcoming by next day (soonest first), then past ones (latest first).
    holidays.sort((a, b) => {
      if (a.next !== null && b.next !== null) {
        return a.next.localeCompare(b.next) || Number(a.locationId !== null) - Number(b.locationId !== null) || (a.start ?? '').localeCompare(b.start ?? '') || a.name.localeCompare(b.name);
      }
      if (a.next !== null) return -1;
      if (b.next !== null) return 1;
      return b.date.localeCompare(a.date) || Number(a.locationId !== null) - Number(b.locationId !== null) || (a.start ?? '').localeCompare(b.start ?? '') || a.name.localeCompare(b.name);
    });

    return { holidays, locations: locsRes.rows, ...status };
  }

  async function checkLocation(tx: DbClient, locationId: string | null) {
    if (!locationId) return;
    const { rowCount } = await tx.query(`SELECT 1 FROM locations WHERE id = $1 AND deleted_at IS NULL`, [locationId]);
    if (!rowCount) throw new HttpError(400, 'invalid_location', 'That location no longer exists. Reload the page.');
  }

  app.get('/api/holidays', { preHandler: read }, async () => loadHolidayList(db));

  app.post('/api/holidays', { preHandler: edit }, async (req, reply) => {
    const input = holidayInputSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      await checkLocation(tx, input.locationId);
      const { rows: count } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM clinic_holidays WHERE deleted_at IS NULL`);
      if (count[0]!.n >= HOLIDAYS_MAX) throw new HttpError(400, 'too_many_holidays', `You can have up to ${HOLIDAYS_MAX} holidays.`);
      const { rows } = await tx
        .query<{ id: string }>(
          `INSERT INTO clinic_holidays (name, on_date, location_id, repeats_yearly, start_time, end_time, created_by)
           VALUES ($1, $2::date, $3, $4, $5::time, $6::time, $7) RETURNING id`,
          [input.name, input.date, input.locationId, input.repeatsYearly, pgTime(input.start), pgTime(input.end), req.auth!.user.id],
        )
        .catch(rethrowDuplicate);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'holiday.created',
        outcome: 'success',
        entityType: 'clinic_holidays',
        entityId: rows[0]!.id,
        metadata: {
          date: input.date,
          repeatsYearly: input.repeatsYearly,
          locationId: input.locationId,
          partDay: input.start !== null,
        },
      });
    });
    return reply.code(201).send(await loadHolidayList(db));
  });

  app.put('/api/holidays/:id', { preHandler: edit }, async (req) => {
    const { id } = idParams.parse(req.params);
    const input = holidayInputSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<Pick<HolidayDbRow, 'id' | 'name' | 'date' | 'repeats_yearly' | 'location_id' | 'start' | 'end'>>(
        `SELECT h.id, h.name, to_char(h.on_date, 'YYYY-MM-DD') AS date, h.repeats_yearly, h.location_id,
                left(h.start_time::text, 5) AS start,
                CASE WHEN h.end_time = '24:00' THEN '24:00' ELSE left(h.end_time::text, 5) END AS "end"
           FROM clinic_holidays h
           LEFT JOIN locations l ON l.id = h.location_id
          WHERE h.id = $1 AND h.deleted_at IS NULL AND (h.location_id IS NULL OR l.deleted_at IS NULL)
          FOR UPDATE OF h`,
        [id],
      );
      const cur = rows[0];
      if (!cur) throw notFound();
      await checkLocation(tx, input.locationId);
      const changed = [
        ...(cur.name !== input.name ? ['name'] : []),
        ...(cur.date !== input.date ? ['date'] : []),
        ...(cur.repeats_yearly !== input.repeatsYearly ? ['repeatsYearly'] : []),
        ...(cur.location_id !== input.locationId ? ['locationId'] : []),
        ...(cur.start !== input.start ? ['start'] : []),
        ...(cur.end !== input.end ? ['end'] : []),
      ];
      if (!changed.length) return;
      await tx
        .query(
          `UPDATE clinic_holidays
              SET name = $2, on_date = $3::date, location_id = $4, repeats_yearly = $5, start_time = $6::time, end_time = $7::time
            WHERE id = $1`,
          [id, input.name, input.date, input.locationId, input.repeatsYearly, pgTime(input.start), pgTime(input.end)],
        )
        .catch(rethrowDuplicate);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'holiday.updated',
        outcome: 'success',
        entityType: 'clinic_holidays',
        entityId: id,
        metadata: {
          date: input.date,
          repeatsYearly: input.repeatsYearly,
          locationId: input.locationId,
          partDay: input.start !== null,
          changed,
        },
      });
    });
    return loadHolidayList(db);
  });

  app.delete('/api/holidays/:id', { preHandler: edit }, async (req) => {
    const { id } = idParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<Pick<HolidayDbRow, 'id' | 'date' | 'repeats_yearly' | 'location_id' | 'start'>>(
        `SELECT h.id, to_char(h.on_date, 'YYYY-MM-DD') AS date, h.repeats_yearly, h.location_id,
                left(h.start_time::text, 5) AS start
           FROM clinic_holidays h
           LEFT JOIN locations l ON l.id = h.location_id
          WHERE h.id = $1 AND h.deleted_at IS NULL AND (h.location_id IS NULL OR l.deleted_at IS NULL)
          FOR UPDATE OF h`,
        [id],
      );
      const cur = rows[0];
      if (!cur) throw notFound();
      await tx.query(`UPDATE clinic_holidays SET deleted_at = now() WHERE id = $1`, [id]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'holiday.deleted',
        outcome: 'success',
        entityType: 'clinic_holidays',
        entityId: id,
        metadata: {
          date: cur.date,
          repeatsYearly: cur.repeats_yearly,
          locationId: cur.location_id,
          partDay: cur.start !== null,
        },
      });
    });
    return loadHolidayList(db);
  });

  app.get('/api/holidays/:id/sessions', { preHandler: requireAllPermissions(db, ['appointments.edit', 'settings.access']) }, async (req): Promise<HolidaySessions> => {
    const { id } = idParams.parse(req.params);
    const { rows } = await db.query<HolidayDbRow>(
      `SELECT h.id, h.name, to_char(h.on_date, 'YYYY-MM-DD') AS date, h.repeats_yearly, h.location_id,
              l.clockify_value AS location_value, l.name AS location_name,
              left(h.start_time::text, 5) AS start,
              CASE WHEN h.end_time = '24:00' THEN '24:00' ELSE left(h.end_time::text, 5) END AS "end"
         FROM clinic_holidays h
         LEFT JOIN locations l ON l.id = h.location_id
        WHERE h.id = $1 AND h.deleted_at IS NULL AND (h.location_id IS NULL OR l.deleted_at IS NULL)`,
      [id],
    );
    const row = rows[0];
    if (!row) throw notFound();
    const next = nextHolidayDate({ date: row.date, repeatsYearly: row.repeats_yearly }, clinicToday(tz));
    let ids: string[] = [];
    if (next) {
      const rules = await loadNameRules(db);
      const sessions = await loadSessionsOnDates(db, [next], rules);
      const day = toClosedDay(row, next);
      ids = sessions
        .filter((s) => closedAt([day], s.span, s.location))
        .slice(0, HOLIDAY_SESSIONS_MAX)
        .map((s) => s.id);
    }
    await writeAudit(db, {
      ...auditContext(req),
      action: 'holiday.sessions_viewed',
      outcome: 'success',
      entityType: 'clinic_holidays',
      entityId: id,
      metadata: { date: next, count: ids.length },
    });
    return { date: next, ids };
  });
}
