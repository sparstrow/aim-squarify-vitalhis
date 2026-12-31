import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import {
  isCancelledSession,
  isOnWeek,
  mondayOfWeek,
  standingSessionInputSchema,
  type Repeats,
  type RepeatWeeks,
  type AddStandingPreview,
  type AddStandingResult,
  type AppointmentCreate,
  type BookingStatus,
  type WorkSetting,
} from '@vitalhis/shared';
import type { z } from 'zod';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { loadJobSettings } from '../jobs/settings.ts';
import { createStandingSession, deleteStandingSession } from '../routes/standing-sessions.ts';
import { addDaysIso, clientTakes, findClient, loadStanding, repeatsOf } from './agreed-schedule.ts';
import { nextMonday } from './auto-sessions.ts';
import { loadClinicSettings, workSettingsSql } from './clinic-settings.ts';
import { clinicToday, localSpan } from './clinic-time.ts';
import { checkDrafts, type DraftToCheck } from './draft-checks.ts';
import { HttpError } from './errors.ts';
import { onWeekSql } from './repeat.ts';
import { clockOf, isoWeekday, serviceByName } from './standing-scope.ts';

/**
 * Standing sessions are the clinic's recurring sessions. Two ways to get one besides the standing sessions
 * form: "Add to standing sessions" on an appointment that isn't part of one, and "Repeats weekly" when
 * booking. Either way the appointments already in Clockify are joined to it with a `draft_sessions` row
 * (their Clockify entry and no week), so they change together, and the "Make sessions ahead" job
 * makes only the weeks that are missing.
 *
 * PHI: callers check `schedule.plan`; audit metadata holds ids and counts only.
 */

type Input = z.output<typeof standingSessionInputSchema>;
/** Standing sessions use 5-minute steps; a time typed in Clockify may not. */
const STEP = 5;

export const autoSessionsOn = async (q: DbClient) => (await loadJobSettings(q)).some((j) => j.job === 'auto_sessions' && j.enabled);

/** Joins a session in Clockify to a standing session. A row it already has (a week planned by hand) is reused; one already part of another standing session stays there. */
export async function joinStanding(
  q: DbClient,
  userId: string,
  standingId: string,
  clientId: string,
  s: Pick<Input, 'serviceId' | 'staffId' | 'start' | 'minutes' | 'location' | 'room'> & { date: string; clockifyId: string },
): Promise<void> {
  await q.query(
    `INSERT INTO draft_sessions (standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, clockify_entry_id, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5::date, $6::time, $7, $8, $9, $10, $11, $11)
     ON CONFLICT (clockify_entry_id) WHERE clockify_entry_id IS NOT NULL
     DO UPDATE SET standing_session_id = EXCLUDED.standing_session_id, updated_by = EXCLUDED.updated_by, deleted_at = NULL,
                   week_id = CASE WHEN draft_sessions.deleted_at IS NULL THEN draft_sessions.week_id END
     WHERE draft_sessions.deleted_at IS NOT NULL
        OR NOT EXISTS (SELECT 1 FROM standing_sessions o WHERE o.id = draft_sessions.standing_session_id AND o.deleted_at IS NULL)`,
    [standingId, clientId, s.serviceId, s.staffId, s.date, s.start, s.minutes, s.location, s.room, s.clockifyId, userId],
  );
  // A draft of the same standing session that day would be published beside it.
  await q.query(
    `UPDATE draft_sessions SET deleted_at = now(), updated_by = $3 WHERE standing_session_id = $1 AND on_date = $2::date AND clockify_entry_id IS NULL AND deleted_at IS NULL`,
    [standingId, s.date, userId],
  );
}

/** The client's standing session at this weekly time (same service and therapist) with weeks and dates in common with from–to, or null. */
async function sameStanding(q: DbClient, clientId: string, i: Pick<Input, 'serviceId' | 'staffId' | 'weekday' | 'start' | 'everyWeeks' | 'anchorWeek'>, from: string, to: string | null) {
  const { rows } = await q.query<{ id: string; starts_on: string; ends_on: string | null; every_weeks: RepeatWeeks; anchor_week: string | null }>(
    `SELECT id, every_weeks, to_char(anchor_week, 'YYYY-MM-DD') AS anchor_week, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on FROM standing_sessions
      WHERE client_id = $1 AND service_id = $2 AND staff_id = $3 AND weekday = $4 AND start_time = $5::time AND deleted_at IS NULL
        AND coalesce(ends_on, 'infinity'::date) >= $6::date AND starts_on <= coalesce($7::date, 'infinity'::date)
        AND ($8::int = 1 OR every_weeks = 1 OR ((anchor_week - $9::date) / 7) % 2 = 0)
      ORDER BY starts_on LIMIT 1`,
    [clientId, i.serviceId, i.staffId, i.weekday, i.start, from, to, i.everyWeeks, i.anchorWeek],
  );
  return rows[0] ?? null;
}

function parseInput(input: z.input<typeof standingSessionInputSchema>): Input {
  const r = standingSessionInputSchema.safeParse(input);
  // The issue messages are fixed texts, never the values.
  if (!r.success) throw new HttpError(400, 'cant_repeat', 'This can’t be a recurring session: it must start and end on the same day, in 5-minute steps, and end after it starts.');
  return r.data;
}

// ─── "Add to standing sessions" ───

interface Entry {
  id: string;
  clockify_id: string;
  start_at: Date;
  end_at: Date;
  task_name: string | null;
  session_status: string | null;
  tags: string[] | null;
}

const roundStep = (n: number) => Math.round(n / STEP) * STEP;

/** What adding this appointment does (inside a transaction): the standing session, and the appointments that join it. */
async function plan(tx: DbClient, config: Config, entryId: string, endsOn: string | null, everyWeeks: RepeatWeeks) {
  const tz = config.timeZone;
  const { rows } = await tx.query<
    Entry & { client_id: string | null; staff_id: string | null; staff_name: string | null; workspace_id: string; clockify_project_id: string | null; clockify_user_id: string; location: string | null; room: string | null; linked: boolean }
  >(
    `SELECT e.id, e.clockify_id, e.start_at, e.end_at, e.task_name, e.session_status, e.tags, e.workspace_id, e.clockify_project_id, e.clockify_user_id,
            NULLIF(e.location, '') AS location, NULLIF(e.room, '') AS room, c.id AS client_id, st.id AS staff_id, st.name AS staff_name,
            EXISTS (SELECT 1 FROM draft_sessions d JOIN standing_sessions s ON s.id = d.standing_session_id AND s.deleted_at IS NULL
                     WHERE d.clockify_entry_id = e.clockify_id AND d.deleted_at IS NULL) AS linked
       FROM clockify_time_entries e
       LEFT JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
       LEFT JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
      WHERE e.id = $1 AND e.workspace_id = ANY($2::text[]) AND e.deleted_in_source_at IS NULL`,
    [entryId, config.clockify.workspaceIds],
  );
  const e = rows[0];
  if (!e) throw new HttpError(404, 'not_found', 'This session no longer exists. Reload the list.');
  if (!e.end_at) throw new HttpError(409, 'running', 'This session is still running in Clockify.');
  if (!e.client_id || !e.staff_id || !e.task_name) throw new HttpError(400, 'not_client_session', 'Only a session with a client, a therapist and a service can repeat.');
  const settings = await loadClinicSettings(tx);
  const cancelled = (r: Entry) => isCancelledSession(r.task_name, r.tags ?? [], settings.nameRules, r.session_status);
  if (cancelled(e)) throw new HttpError(409, 'cancelled', 'This session is cancelled, so it can’t become a recurring session.');

  // The client's row is locked: two people adding the same session make one standing session.
  const client = await findClient(tx, config, e.client_id, true);
  if (e.linked) throw new HttpError(409, 'already_standing', 'This session is already part of a recurring session. Reload the page.');
  const serviceId = await serviceByName(tx, e.workspace_id, e.task_name);
  if (!serviceId || !(await clientTakes(tx, client.id, serviceId))) {
    throw new HttpError(400, 'service_not_taken', 'This service isn’t one the client takes. Add it to the client’s services first.');
  }

  const span = localSpan(e.start_at, e.end_at, tz);
  const start = roundStep(span.startMin);
  const minutes = Math.max(STEP, roundStep((e.end_at.getTime() - e.start_at.getTime()) / 60_000));
  const today = clinicToday(tz);
  // Every 2 weeks: counted from this appointment's week.
  const repeats = { everyWeeks, anchorWeek: everyWeeks === 2 ? mondayOfWeek(span.date) : null };

  // Every upcoming appointment of the same client, therapist and service at this weekly time.
  const { rows: near } = await tx.query<Entry>(
    `SELECT e.id, e.clockify_id, e.start_at, e.end_at, e.task_name, e.session_status, e.tags
       FROM clockify_time_entries e
      WHERE e.workspace_id = $1 AND e.clockify_project_id = $2 AND e.clockify_user_id = $3 AND e.task_name = $4
        AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL AND (e.start_at > now() OR e.id = $5)
        AND NOT EXISTS (SELECT 1 FROM draft_sessions d JOIN standing_sessions s ON s.id = d.standing_session_id AND s.deleted_at IS NULL
                         WHERE d.clockify_entry_id = e.clockify_id AND d.deleted_at IS NULL)
      ORDER BY e.start_at, e.id`,
    [e.workspace_id, e.clockify_project_id, e.clockify_user_id, e.task_name, e.id],
  );
  const sameSlot = near
    .map((r) => ({ r, s: localSpan(r.start_at, r.end_at, tz) }))
    .filter(
      ({ r, s }) =>
        r.id === e.id ||
        (s.weekday === span.weekday &&
          isOnWeek(repeats, s.date) &&
          roundStep(s.startMin) === start &&
          Math.max(STEP, roundStep((r.end_at.getTime() - r.start_at.getTime()) / 60_000)) === minutes &&
          !cancelled(r)),
    );
  const firstDate = sameSlot.map(({ s }) => s.date).filter((d) => d >= today).sort()[0] ?? today;
  if (endsOn && endsOn < firstDate) throw new HttpError(400, 'ends_before_start', 'The last date is before the first session.');

  const slot = { serviceId, staffId: e.staff_id, weekday: span.weekday, start: clockOf(start), minutes, location: e.location, room: e.location ? e.room : null, ...repeats };
  const existing = await sameStanding(tx, client.id, slot, firstDate, endsOn);
  // The one they have already may come on other weeks.
  const kept = existing ? repeatsOf(existing) : repeats;
  const input = parseInput({ ...slot, ...kept, startsOn: existing?.starts_on ?? firstDate, endsOn: existing ? existing.ends_on : endsOn });
  const joined = sameSlot.filter(({ r, s }) => r.id === e.id || ((!input.endsOn || s.date <= input.endsOn) && s.date >= input.startsOn && isOnWeek(kept, s.date)));
  // One appointment per day: a second at the same time is a duplicate, not part of the series.
  const days = new Set<string>([span.date]);
  const list = joined.filter(({ r, s }) => r.id === e.id || (!days.has(s.date) && !!days.add(s.date)));
  return { e, client, input, existing, joined: list, settings };
}

/** Creates (or finds) the standing session and joins the appointments (inside the transaction). */
async function carryOut(tx: DbClient, req: FastifyRequest, p: Awaited<ReturnType<typeof plan>>): Promise<string> {
  const userId = req.auth!.user.id;
  const standingId = p.existing?.id ?? (await createStandingSession(tx, req, p.client, p.input, { via: 'appointment', joined: p.joined.length }));
  for (const { r, s } of p.joined) await joinStanding(tx, userId, standingId, p.client.id, { ...p.input, date: s.date, clockifyId: r.clockify_id });
  return standingId;
}

/** Undoes a transaction on purpose, handing out what it worked out. */
class RolledBack<T> extends Error {
  value: T;
  constructor(value: T) {
    super('rolled back');
    this.value = value;
  }
}

/** What "Add to standing sessions" would do, with its warnings. Tried for real and rolled back, so the checks see it. */
export async function previewAddStanding(db: Db, config: Config, req: FastifyRequest, entryId: string, { endsOn, everyWeeks }: { endsOn: string | null; everyWeeks: RepeatWeeks }): Promise<AddStandingPreview> {
  let body: AddStandingPreview;
  try {
    body = await withTransaction<AddStandingPreview>(db, async (tx) => {
      const p = await plan(tx, config, entryId, endsOn, everyWeeks);
      const standingId = await carryOut(tx, req, p);
      const saved = (await loadStanding(tx, config, [p.client])).find((s) => s.id === standingId)!;
      throw new RolledBack<AddStandingPreview>({
        serviceName: saved.serviceName,
        staffName: saved.staffName,
        weekday: saved.weekday,
        everyWeeks: saved.everyWeeks,
        start: saved.start,
        minutes: saved.minutes,
        location: saved.location,
        room: saved.room,
        startsOn: saved.startsOn,
        endsOn: saved.endsOn,
        existing: !!p.existing,
        joined: p.joined.map(({ r, s }) => ({ id: r.id, date: s.date, isThis: r.id === entryId })),
        warnings: saved.warnings,
        upcoming: await upcomingDates(tx, config, standingId, p.settings.autoSessionWeeks),
        autoSessionsOn: await autoSessionsOn(tx),
      });
    });
  } catch (err) {
    if (!(err instanceof RolledBack)) throw err;
    body = err.value as AddStandingPreview;
  }
  await writeAudit(db, {
    ...auditContext(req),
    action: 'appointment.standing_previewed',
    outcome: 'success',
    entityType: 'clockify_time_entries',
    entityId: entryId,
    metadata: { existing: body.existing, joined: body.joined.length, upcoming: body.upcoming.length, withWarnings: body.upcoming.filter((u) => u.warnings.length).length },
  });
  return body;
}

export async function addStanding(db: Db, config: Config, req: FastifyRequest, entryId: string, { endsOn, everyWeeks }: { endsOn: string | null; everyWeeks: RepeatWeeks }): Promise<AddStandingResult> {
  return withTransaction(db, async (tx) => {
    const p = await plan(tx, config, entryId, endsOn, everyWeeks);
    const standingSessionId = await carryOut(tx, req, p);
    await writeAudit(tx, {
      ...auditContext(req),
      action: 'client.standing_session_linked',
      outcome: 'success',
      entityType: 'clients',
      entityId: p.client.id,
      metadata: { standingSessionId, appointmentId: entryId, joined: p.joined.length, existing: !!p.existing },
    });
    return { standingSessionId, existing: !!p.existing, joined: p.joined.length };
  });
}

/** The dates of a standing session in the weeks the job looks at that have no session yet, checked like draft sessions. */
async function upcomingDates(q: DbClient, config: Config, standingId: string, weeks: number): Promise<AddStandingPreview['upcoming']> {
  const from = nextMonday(clinicToday(config.timeZone));
  const to = addDaysIso(from, weeks * 7 - 1);
  const { rows } = await q.query<{
    date: string;
    start: string;
    minutes: number;
    start_at: Date;
    end_at: Date;
    location: string | null;
    room: string | null;
    client_id: string;
    service_id: string;
    service_name: string;
    discipline: string | null;
    staff_id: string;
    workspace_id: string;
    project_id: string;
    clockify_user_id: string;
    staff_starts_on: string | null;
    last_day: string | null;
    booking_status: BookingStatus;
    work_settings: WorkSetting[];
  }>(
    `SELECT to_char(x.d, 'YYYY-MM-DD') AS date, left(ss.start_time::text, 5) AS start, ss.minutes,
            (x.d + ss.start_time) AT TIME ZONE $4 AS start_at, ((x.d + ss.start_time) AT TIME ZONE $4) + make_interval(mins => ss.minutes) AS end_at,
            ss.location, ss.room, ss.client_id, ss.service_id, sv.name AS service_name, dp.name AS discipline, ss.staff_id,
            c.workspace_id, c.clockify_project_id AS project_id, st.clockify_user_id,
            to_char(st.clinic_start_on, 'YYYY-MM-DD') AS staff_starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day, st.booking_status,
            ${workSettingsSql('st.work_settings')} AS work_settings
       FROM standing_sessions ss
       CROSS JOIN LATERAL (SELECT g::date AS d FROM generate_series($2::date, $3::date, interval '1 day') g WHERE extract(isodow FROM g) = ss.weekday) x
       JOIN clients c ON c.id = ss.client_id
       JOIN services sv ON sv.id = ss.service_id
       LEFT JOIN disciplines dp ON dp.id = sv.discipline_id AND dp.deleted_at IS NULL
       JOIN staff st ON st.id = ss.staff_id
      WHERE ss.id = $1 AND x.d >= ss.starts_on AND (ss.ends_on IS NULL OR x.d <= ss.ends_on) AND ${onWeekSql('ss', 'x.d')}
        AND (c.start_date IS NULL OR c.start_date <= x.d) AND (c.last_day IS NULL OR c.last_day >= x.d)
        AND NOT EXISTS (SELECT 1 FROM draft_sessions d WHERE d.standing_session_id = ss.id AND d.on_date BETWEEN x.d - (ss.weekday - 1) AND x.d + (7 - ss.weekday))
      ORDER BY x.d`,
    [standingId, from, to, config.timeZone],
  );
  const drafts = rows.map(
    (r): DraftToCheck => ({
      id: randomUUID(),
      clientId: r.client_id,
      serviceId: r.service_id,
      projectId: r.project_id,
      staffId: r.staff_id,
      workspaceId: r.workspace_id,
      clockifyUserId: r.clockify_user_id,
      staffStartsOn: r.staff_starts_on,
      lastDay: r.last_day,
      bookingStatus: r.booking_status,
      serviceName: r.service_name,
      discipline: r.discipline,
      workSettings: r.work_settings,
      // An avoided pair is refused before this point.
      excluded: false,
      date: r.date,
      start: r.start,
      minutes: r.minutes,
      startAt: r.start_at,
      endAt: r.end_at,
      location: r.location,
      room: r.room,
      recurring: true,
    }),
  );
  const warnings = await checkDrafts(q, config.clockify.workspaceIds, config.timeZone, drafts);
  return drafts.map((d) => ({ date: d.date, warnings: warnings.get(d.id) ?? [] }));
}

// ─── "Repeats weekly" in the booking form ───

export interface BookedStanding {
  /** Joins one booked session (its Clockify entry) to the standing session of its day. */
  join(clockifyId: string, date: string): Promise<void>;
  /** Nothing could be booked: takes the standing sessions back, so trying again starts clean. */
  undo(): Promise<void>;
  ids: string[];
}

/** Makes a standing session per weekday for a weekly booking, before its first weeks are booked. */
export async function startBookedStanding(
  db: Db,
  config: Config,
  req: FastifyRequest,
  c: Pick<AppointmentCreate, 'staffId' | 'projectId' | 'sessions'> & { standing: NonNullable<AppointmentCreate['standing']>; workspaceId: string; serviceName: string; location: string | null; room: string | null },
): Promise<BookedStanding> {
  const tz = config.timeZone;
  const userId = req.auth!.user.id;
  const weekdays = [...new Set(c.standing.weekdays)];
  const spans = c.sessions.map((s) => localSpan(new Date(s.start), new Date(s.end), tz));
  const start = clockOf(spans[0]!.startMin);
  const minutes = Math.round((new Date(c.sessions[0]!.end).getTime() - new Date(c.sessions[0]!.start).getTime()) / 60_000);
  const { startsOn, endsOn, everyWeeks } = c.standing;
  const repeats: Repeats = { everyWeeks: everyWeeks ?? 1, anchorWeek: everyWeeks === 2 ? mondayOfWeek(startsOn) : null };
  const bad = spans.some((s) => clockOf(s.startMin) !== start || !weekdays.includes(s.weekday) || s.date < startsOn || (endsOn && s.date > endsOn) || !isOnWeek(repeats, s.date));
  if (bad) throw new HttpError(400, 'bad_series', 'The sessions don’t match the weekly days and dates. Reload the page and try again.');

  const byDay = new Map<number, string>();
  let input!: Input;
  const clientId = await withTransaction(db, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(`SELECT id FROM clients WHERE workspace_id = $1 AND clockify_project_id = $2 AND deleted_at IS NULL`, [c.workspaceId, c.projectId]);
    const serviceId = await serviceByName(tx, c.workspaceId, c.serviceName);
    if (!rows[0]) throw new HttpError(400, 'not_client_session', 'Only a session with a client can repeat every week.');
    const client = await findClient(tx, config, rows[0].id, true);
    if (!serviceId || !(await clientTakes(tx, client.id, serviceId))) {
      throw new HttpError(400, 'service_not_taken', 'This service isn’t one the client takes. Add it to the client’s services first, or book a single session.');
    }
    for (const weekday of weekdays) {
      input = parseInput({ serviceId, staffId: c.staffId, weekday, start, minutes, location: c.location, room: c.location ? c.room : null, startsOn, endsOn, ...repeats });
      if (await sameStanding(tx, client.id, input, startsOn, endsOn)) {
        throw new HttpError(409, 'already_standing', 'This client already has this recurring session. Change it on Recurring sessions, or book a single session.');
      }
      byDay.set(weekday, await createStandingSession(tx, req, client, input, { via: 'booking' }));
    }
    // Dates left out: remembered as removed, so the job doesn't make them.
    for (const date of new Set(c.standing.skip)) {
      const standingId = byDay.get(isoWeekday(date));
      if (!standingId || date < startsOn || (endsOn && date > endsOn) || !isOnWeek(repeats, date)) continue;
      await tx.query(
        `INSERT INTO draft_sessions (standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, created_by, updated_by, deleted_at)
         VALUES ($1, $2, $3, $4, $5::date, $6::time, $7, $8, $9, $10, $10, now())`,
        [standingId, client.id, serviceId, c.staffId, date, start, minutes, input.location, input.room, userId],
      );
    }
    return client.id;
  });

  return {
    ids: [...byDay.values()],
    join: (clockifyId, date) => joinStanding(db, userId, byDay.get(isoWeekday(date))!, clientId, { ...input, date, clockifyId }),
    undo: () =>
      withTransaction(db, async (tx) => {
        for (const id of byDay.values()) await deleteStandingSession(tx, req, clientId, id, { reason: 'nothing_booked' });
      }),
  };
}
