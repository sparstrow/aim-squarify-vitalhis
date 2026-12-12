import type { FastifyInstance } from 'fastify';
import {
  availabilityConflict,
  clientAvailableAt,
  clientAwayAt,
  sessionSetting,
  settingMismatch,
  slotFinderQuerySchema,
  slotGroup,
  type BookingStatus,
  type SlotCandidate,
  type SlotFinderOptions,
  type SlotFinderResult,
  type SlotProblem,
  type TimeOffStatus,
  type WorkSetting,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { addDaysIso, clientTakes } from '../lib/agreed-schedule.ts';
import { loadClientTimeOff } from '../lib/client-time-off.ts';
import { loadClientAvailability } from '../lib/client-availability.ts';
import { workSettingsSql } from '../lib/clinic-settings.ts';
import { excludedSql } from '../lib/exclusions.ts';
import { loadScheduleHours, timeOffHoursSql } from './staff-profile.ts';

/**
 * Slot Finder (scheduling plan step 10): who can take this slot? Read-only. Every active therapist
 * is checked with the booking rules (the shared `availabilityConflict`, setting, booking status,
 * clients to avoid) plus services offered, sessions already booked then and their weekly maximum.
 * Needs schedule.plan. When a client is chosen it reads that client's data, so the search is
 * audited (ids and counts only).
 */

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const isoWeekday = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};
const weekOf = (date: string) => addDaysIso(date, 1 - isoWeekday(date));
const round1 = (n: number) => Math.round(n * 10) / 10;

interface StaffRow {
  id: string;
  name: string;
  job_title: string | null;
  workspace_id: string;
  clockify_user_id: string;
  booking_status: BookingStatus;
  work_settings: WorkSetting[];
  starts_on: string | null;
  last_day: string | null;
  min_week_hours: number | null;
  max_week_hours: number | null;
  offers: boolean;
  excluded: boolean;
  sees_client: boolean;
  preferred: boolean;
}

export async function slotFinderRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;
  const tz = config.timeZone;

  const plan = requirePermission(db, 'schedule.plan');

  /** The pickers. Client names are PHI: audited with counts only. */
  app.get('/api/slot-finder/options', { preHandler: plan }, async (req): Promise<SlotFinderOptions> => {
    const { rows: services } = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM services WHERE workspace_id = ANY($1::text[]) AND kind = 'client' AND active ORDER BY lower(name)`,
      [ws],
    );
    const { rows: clients } = await db.query<{ id: string; name: string; projectId: string }>(
      `SELECT id, name, clockify_project_id AS "projectId" FROM clients
        WHERE workspace_id = ANY($1::text[]) AND deleted_at IS NULL AND NOT archived ORDER BY lower(name)`,
      [ws],
    );
    const { rows: locations } = await db.query<{ name: string; value: string }>(
      `SELECT name, clockify_value AS value FROM locations WHERE deleted_at IS NULL ORDER BY lower(name)`,
    );
    const { rows: weeks } = await db.query<{ w: string }>(
      `SELECT to_char(week_start, 'YYYY-MM-DD') AS w FROM schedule_weeks WHERE status = 'draft' AND deleted_at IS NULL ORDER BY week_start`,
    );
    await writeAudit(db, {
      ...auditContext(req),
      action: 'slot_finder.options_viewed',
      outcome: 'success',
      entityType: 'clockify_workspace',
      entityId: ws[0] ?? null,
      metadata: { clients: clients.length, services: services.length },
    });
    return { services, clients, locations, draftWeeks: weeks.map((r) => r.w) };
  });

  app.post('/api/slot-finder', { preHandler: plan }, async (req): Promise<SlotFinderResult> => {
    const q = slotFinderQuerySchema.parse(req.body);
    const dates = Array.from({ length: q.weeks }, (_, i) => addDaysIso(q.date, 7 * i));
    const startMin = toMin(q.start);
    const endMin = toMin(q.end);
    const slotHours = (endMin - startMin) / 60;

    const {
      rows: [service],
    } = await db.query<{ id: string; name: string }>(`SELECT id, name FROM services WHERE id = $1 AND workspace_id = ANY($2::text[])`, [q.serviceId, ws]);
    if (!service) throw new HttpError(404, 'not_found', 'This service no longer exists. Pick another.');
    const setting = sessionSetting(service.name);

    let client: { id: string; name: string; workspace_id: string; clockify_project_id: string } | undefined;
    if (q.clientId) {
      ({
        rows: [client],
      } = await db.query(`SELECT id, name, workspace_id, clockify_project_id FROM clients WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`, [
        q.clientId,
        ws,
      ]));
      if (!client) throw new HttpError(404, 'not_found', 'This client no longer exists. Pick another.');
    }

    const { rows: staff } = await db.query<StaffRow>(
      `SELECT st.id, st.name, st.job_title, st.workspace_id, st.clockify_user_id, st.booking_status,
              ${workSettingsSql('st.work_settings')} AS work_settings,
              to_char(st.clinic_start_on, 'YYYY-MM-DD') AS starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day,
              st.min_week_hours::float8 AS min_week_hours, st.max_week_hours::float8 AS max_week_hours,
              EXISTS (SELECT 1 FROM staff_services ss WHERE ss.staff_id = st.id AND ss.service_id = $2 AND ss.deleted_at IS NULL) AS offers,
              ($3::uuid IS NOT NULL AND ${excludedSql('st.id', '$3::uuid')}) AS excluded,
              ($4::text IS NOT NULL AND EXISTS (
                SELECT 1 FROM clockify_time_entries e
                 WHERE e.workspace_id = st.workspace_id AND e.clockify_user_id = st.clockify_user_id
                   AND e.clockify_project_id = $4 AND e.deleted_in_source_at IS NULL)) AS sees_client,
              ($3::uuid IS NOT NULL AND EXISTS (
                SELECT 1 FROM client_preferred_staff p WHERE p.staff_id = st.id AND p.client_id = $3::uuid AND p.deleted_at IS NULL)) AS preferred
         FROM staff st
        WHERE st.active AND st.deleted_at IS NULL AND st.workspace_id = ANY($1::text[])
        ORDER BY lower(st.name)`,
      [ws, q.serviceId, client?.id ?? null, client?.clockify_project_id ?? null],
    );
    const ids = staff.map((s) => s.id);

    // One query at a time (the pool is shared with the other routes).
    const schedules = await loadScheduleHours(db, ids);
    const { rows: off } = await db.query<{ staff_id: string; starts_on: string; ends_on: string; hours: { start: string; end: string }[]; status: TimeOffStatus }>(
      `SELECT t.staff_id, to_char(t.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(t.ends_on, 'YYYY-MM-DD') AS ends_on,
              ${timeOffHoursSql('t')} AS hours, t.status
         FROM staff_time_off t
        WHERE t.staff_id = ANY($1::uuid[]) AND t.deleted_at IS NULL AND t.status <> 'declined'
          AND t.starts_on <= $3::date AND t.ends_on >= $2::date`,
      [ids, dates[0], dates[dates.length - 1]],
    );
    // Sessions already booked at the slot on each day (any client, any task).
    const { rows: busy } = await db.query<{ workspace_id: string; clockify_user_id: string; clockify_project_id: string | null; d: string }>(
      `SELECT e.workspace_id, e.clockify_user_id, e.clockify_project_id, to_char(s.d, 'YYYY-MM-DD') AS d
         FROM unnest($2::date[]) AS s(d)
         JOIN clockify_time_entries e
           ON e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL
          AND e.start_at < ((s.d + $4::time) AT TIME ZONE $5) AND coalesce(e.end_at, e.start_at) > ((s.d + $3::time) AT TIME ZONE $5)`,
      [ws, dates, q.start, q.end, tz],
    );
    // Booked hours per therapist per week (Monday-start, clinic time).
    const weeks = [...new Set(dates.map(weekOf))];
    const { rows: weekly } = await db.query<{ workspace_id: string; clockify_user_id: string; week: string; hours: number }>(
      `SELECT e.workspace_id, e.clockify_user_id, to_char(date_trunc('week', e.start_at AT TIME ZONE $4), 'YYYY-MM-DD') AS week,
              (sum(extract(epoch FROM e.end_at - e.start_at)) / 3600)::float8 AS hours
         FROM clockify_time_entries e
        WHERE e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL
          AND e.start_at >= ($2::date::timestamp AT TIME ZONE $4) AND e.start_at < (($3::date + 7)::timestamp AT TIME ZONE $4)
        GROUP BY 1, 2, 3`,
      [ws, weeks[0], weeks[weeks.length - 1], tz],
    );
    const weekHours = new Map(weekly.map((w) => [`${w.workspace_id}|${w.clockify_user_id}|${w.week}`, w.hours]));

    const candidates: SlotCandidate[] = staff.map((s) => {
      const mine = schedules.filter((h) => h.staffId === s.id);
      const timeOff = off.filter((t) => t.staff_id === s.id).map((t) => ({ startsOn: t.starts_on, endsOn: t.ends_on, hours: t.hours, status: t.status }));
      const problems = new Map<string, SlotProblem>();
      const add = (p: SlotProblem, date?: string) => {
        const had = problems.get(p.kind);
        if (had) {
          if (date && !had.dates.includes(date)) had.dates.push(date);
        } else problems.set(p.kind, { ...p, dates: date ? [date] : [] });
      };
      if (!s.offers) add({ kind: 'no_service', dates: [] });
      if (s.booking_status === 'not_bookable') add({ kind: 'not_bookable', dates: [] });
      if (client && s.booking_status === 'no_new_clients' && !s.sees_client) add({ kind: 'new_client', dates: [] });
      if (s.excluded) add({ kind: 'excluded', dates: [] });
      const wrong = settingMismatch(setting, s.work_settings);
      if (wrong) add({ kind: 'wrong_setting', dates: [], setting: wrong });

      let fitsDays = 0;
      for (const date of dates) {
        let ok = true;
        const span = { date, weekday: isoWeekday(date), startMin, endMin };
        const c = availabilityConflict(mine, timeOff, span, q.location, { startsOn: s.starts_on, lastDay: s.last_day });
        if (c) {
          ok = false;
          if (c.kind === 'not_employed') add({ kind: 'not_employed', dates: [], when: c.when, date: c.date }, date);
          else if (c.kind === 'time_off') add({ kind: 'time_off', dates: [], date: c.startsOn, status: c.status }, date);
          else if (c.kind === 'outside_hours') add({ kind: 'outside_hours', dates: [], hours: c.hours }, date);
          else add({ kind: 'wrong_location', dates: [], locations: c.locations }, date);
        } else if (!mine.some((h) => (h.startsOn === null || h.startsOn <= date) && (h.endsOn === null || date <= h.endsOn))) {
          ok = false;
          add({ kind: 'no_hours', dates: [] }, date);
        }
        if (busy.some((b) => b.d === date && b.workspace_id === s.workspace_id && b.clockify_user_id === s.clockify_user_id)) {
          ok = false;
          add({ kind: 'booked', dates: [] }, date);
        }
        const booked = weekHours.get(`${s.workspace_id}|${s.clockify_user_id}|${weekOf(date)}`) ?? 0;
        if (s.max_week_hours !== null && booked + slotHours > s.max_week_hours) {
          ok = false;
          const had = problems.get('over_max');
          if (!had) add({ kind: 'over_max', dates: [], weekHours: round1(booked + slotHours), max: s.max_week_hours }, date);
          else add(had, date);
        }
        if (ok) fitsDays++;
      }
      const list = [...problems.values()];
      // Problems about the person (not a day) mean no day fits.
      if (list.some((p) => !p.dates.length)) fitsDays = 0;
      return {
        staffId: s.id,
        name: s.name,
        jobTitle: s.job_title,
        group: slotGroup(list),
        fitsDays,
        problems: list,
        bookingStatus: s.booking_status,
        seesClient: s.sees_client,
        preferred: s.preferred,
        weekHours: round1(weekHours.get(`${s.workspace_id}|${s.clockify_user_id}|${weeks[0]}`) ?? 0),
        minWeekHours: s.min_week_hours,
        maxWeekHours: s.max_week_hours,
      };
    });

    // Best first: sees this client, wants more hours (under their minimum), fits more days, fewest hours booked.
    const wantsMore = (c: SlotCandidate) => (c.minWeekHours !== null && c.weekHours < c.minWeekHours ? 1 : 0);
    const load = (c: SlotCandidate) => (c.maxWeekHours ? c.weekHours / c.maxWeekHours : c.weekHours / 40);
    candidates.sort(
      (a, b) =>
        Number(b.preferred) - Number(a.preferred) ||
        Number(b.seesClient) - Number(a.seesClient) ||
        wantsMore(b) - wantsMore(a) ||
        b.fitsDays - a.fitsDays ||
        a.problems.length - b.problems.length ||
        load(a) - load(b) ||
        a.name.localeCompare(b.name),
    );

    let clientNotes: SlotFinderResult['client'] = null;
    if (client) {
      const away = await loadClientTimeOff(db, [client.id], dates[0]!, dates[dates.length - 1]!);
      const windows = await loadClientAvailability(db, [client.id]);
      clientNotes = {
        id: client.id,
        name: client.name,
        takesService: await clientTakes(db, client.id, service.id),
        away: dates.flatMap((d) => {
          const hit = clientAwayAt(away, d, startMin, endMin);
          return hit ? [{ date: d, reason: hit.reason }] : [];
        }),
        outside: dates.filter((d) => clientAvailableAt(windows, d, isoWeekday(d), startMin, endMin) === false),
        booked: dates.filter((d) => busy.some((b) => b.d === d && b.workspace_id === client!.workspace_id && b.clockify_project_id === client!.clockify_project_id)),
      };
      await writeAudit(db, {
        ...auditContext(req),
        action: 'slot_finder.searched',
        outcome: 'success',
        entityType: 'client',
        entityId: client.id,
        metadata: { days: dates.length, fits: candidates.filter((c) => c.group === 'fits').length, almost: candidates.filter((c) => c.group === 'almost').length },
      });
    }

    return { dates, service: { id: service.id, name: service.name, setting }, client: clientNotes, candidates };
  });
}
