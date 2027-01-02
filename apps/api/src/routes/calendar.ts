import type { FastifyInstance } from 'fastify';
import {
  APPOINTMENT_READ_PERMISSIONS,
  calendarQuerySchema,
  can,
  CALENDAR_SESSION_LIMIT,
  sessionSetting,
  type CalendarClient,
  type CalendarFilterValues,
  type CalendarResponse,
  type CalendarStaff,
  type CareStatus,
  type FacetBucket,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { ownSessionsSql, ownSessionsUserId, seesBillable } from '../auth/scope.ts';
import { loadScheduleHours, timeOffHoursSql } from './staff-profile.ts';
import { loadNameRules, workSettingsSql } from '../lib/clinic-settings.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { excludedSql } from '../lib/exclusions.ts';
import { genderBlockedSql } from '../lib/gender-rule.ts';
import { seriesKinds } from '../lib/booked-series.ts';
import { loadClosedDays } from '../lib/holidays.ts';
import { loadListedNames, withEvery } from '../lib/filter-values.ts';
import { rowStatus, shownStatusKind, shownStatusSql } from '../lib/session-status.ts';
import { loadTimeOffInfo } from '../lib/time-off-sessions.ts';
import { loadSessionTypes } from '../lib/session-type.ts';

interface SessionRow {
  id: string;
  start_at: Date;
  end_at: Date | null;
  client_id: string | null;
  client_name: string | null;
  task_name: string | null;
  discipline_id: string | null;
  staff_id: string | null;
  staff_name: string | null;
  location: string | null;
  room: string | null;
  session_status: string | null;
  free_cancellation: boolean;
  excluded: boolean;
  gender_rule: boolean;
  locked: boolean;
}

/**
 * Sessions in a date range for the calendar screens, with the staff and client rows they need.
 * Client names are PHI, so every read is audited. Staff-role accounts (appointments.read_own) get
 * only their linked staff's sessions, and only the people in them.
 */
export async function calendarRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;

  app.post('/api/calendar/query', { preHandler: requirePermission(db, APPOINTMENT_READ_PERMISSIONS) }, async (req) => {
    const rules = await loadNameRules(db);
    const q = calendarQuerySchema.parse(req.body);
    const ownUserId = ownSessionsUserId(req);
    const own = ownUserId !== null;
    const granted = req.auth!.user.permissions;
    const billable = seesBillable(req);
    const seesExclusions = granted.includes('staff.read') && granted.includes('clients.read');
    const staffId = q.staffId ?? null;

    const { rows } = await db.query<SessionRow>(
      `SELECT e.id, e.start_at, e.end_at,
              c.id AS client_id, coalesce(c.name, NULLIF(e.project_name, '')) AS client_name,
              NULLIF(e.task_name, '') AS task_name, sv.discipline_id,
              st.id AS staff_id, coalesce(st.name, NULLIF(e.user_name, '')) AS staff_name,
              (st.id IS NOT NULL AND c.id IS NOT NULL AND ${excludedSql('st.id', 'c.id')}) AS excluded,
              (st.id IS NOT NULL AND c.id IS NOT NULL AND ${genderBlockedSql('st.id', 'c.id')}) AS gender_rule,
              e.location, e.room, e.session_status, e.free_cancellation,
              coalesce((e.raw->>'isLocked')::boolean, false) AS locked
         FROM clockify_time_entries e
         LEFT JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
         LEFT JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
         LEFT JOIN services sv ON sv.workspace_id = e.workspace_id AND sv.name = e.task_name
        WHERE e.deleted_in_source_at IS NULL
          AND e.workspace_id = ANY($3::text[])
          AND e.start_at >= $1 AND e.start_at < $2
          AND ${ownSessionsSql(4, 'e')}
          AND ($5::uuid IS NULL OR st.id = $5::uuid)
        ORDER BY e.start_at, e.id
        LIMIT ${CALENDAR_SESSION_LIMIT + 1}`,
      [q.from, q.to, ws, ownUserId, staffId],
    );
    const truncated = rows.length > CALENDAR_SESSION_LIMIT;
    const sessions = truncated ? rows.slice(0, CALENDAR_SESSION_LIMIT) : rows;

    // Part of a standing session or a booked series: the repeat symbol.
    const inSeries = await seriesKinds(db, sessions.map((s) => s.id));
    const types = await loadSessionTypes(db, sessions.map((s) => s.id), rules, config.timeZone);
    const offInfo = await loadTimeOffInfo(db, sessions.map((s) => s.id), rules);

    const seenStaff = [...new Set(sessions.map((s) => s.staff_id).filter((id): id is string => !!id))];
    const seenClients = [...new Set(sessions.map((s) => s.client_id).filter((id): id is string => !!id))];

    // Staff rows: own accounts see only who they are linked to; others the active roster (when
    // they may read staff) plus anyone in the range. When staffId is given, narrow to that row.
    const { rows: staff } = await db.query<CalendarStaff>(
      `SELECT s.id, s.name, s.active, s.min_week_hours::float8 AS "minWeekHours", s.max_week_hours::float8 AS "maxWeekHours"
         FROM staff s
        WHERE s.deleted_at IS NULL AND s.workspace_id = ANY($1::text[])
          AND ($5::uuid IS NULL OR s.id = $5::uuid)
          AND CASE WHEN $2::uuid IS NOT NULL THEN s.user_id = $2::uuid
                   WHEN $5::uuid IS NOT NULL THEN ($3::boolean OR s.id = ANY($4::uuid[]))
                   ELSE (($3::boolean AND s.active) OR s.id = ANY($4::uuid[])) END
        ORDER BY lower(s.name), s.id`,
      [ws, ownUserId, can(granted, 'staff.read'), seenStaff, staffId],
    );

    // Client rows: clients in care (when the account may read clients), anyone whose last day is in
    // the range (they show "Left" after it), plus anyone with a session in the range.
    // Own accounts only ever get clients from their own sessions.
    const rosterClients = !own && can(granted, 'clients.read');
    const { rows: clients } = await db.query<{ id: string; name: string; care_status: CareStatus; clockify_project_id: string; last_day: string | null }>(
      `SELECT c.id, c.name, c.care_status, c.clockify_project_id, to_char(c.last_day, 'YYYY-MM-DD') AS last_day
         FROM clients c
        WHERE c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[])
          AND (($2::boolean AND NOT c.archived AND (c.care_status IN ('new', 'active', 'on_hold')
                 OR c.last_day BETWEEN ($4::timestamptz AT TIME ZONE $6)::date AND ($5::timestamptz AT TIME ZONE $6)::date))
               OR c.id = ANY($3::uuid[]))
        ORDER BY lower(c.name), c.id`,
      [ws, rosterClients, seenClients, q.from, q.to, config.timeZone],
    );

    // Weekly hours (per dated schedule) and time off of the people shown, to mark when they can't work. Only that they're
    // away and whether it's approved: no kind or note.
    const staffIds = [...new Set([...staff.map((s) => s.id), ...seenStaff])];
    const [availability, timeOff, employment, workSettings] = await Promise.all([
      loadScheduleHours(db, staffIds),
      db.query<CalendarResponse['timeOff'][number]>(
        `SELECT t.staff_id AS "staffId", to_char(t.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(t.ends_on, 'YYYY-MM-DD') AS "endsOn",
                ${timeOffHoursSql('t')} AS hours, t.status
           FROM staff_time_off t
          WHERE t.staff_id = ANY($1::uuid[]) AND t.deleted_at IS NULL AND t.status IN ('pending', 'approved')
            AND t.starts_on <= ($3::timestamptz AT TIME ZONE $4)::date AND t.ends_on >= ($2::timestamptz AT TIME ZONE $4)::date
          ORDER BY t.staff_id, t.starts_on`,
        [staffIds, q.from, q.to, config.timeZone],
      ),
      // First and last day, to mark the days before they start and after they leave.
      db.query<CalendarResponse['employment'][number]>(
        `SELECT id AS "staffId", to_char(clinic_start_on, 'YYYY-MM-DD') AS "startsOn", to_char(last_day, 'YYYY-MM-DD') AS "lastDay"
           FROM staff WHERE id = ANY($1::uuid[]) AND (clinic_start_on IS NOT NULL OR last_day IS NOT NULL)`,
        [staffIds],
      ),
      // Settings they work in (Clinic, In-home…), for those who have any: sessions in another are marked.
      db.query<CalendarResponse['workSettings'][number]>(
        `SELECT id AS "staffId", work_settings AS settings FROM staff WHERE id = ANY($1::uuid[]) AND cardinality(${workSettingsSql('work_settings')}) > 0`,
        [staffIds],
      ),
    ]);

    // Client time off of the clients shown: dates and times only (no reason or note), for "Away".
    const { rows: clientAway } = await db.query<CalendarResponse['clientAway'][number]>(
      `SELECT client_id AS "clientId", to_char(starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(ends_on, 'YYYY-MM-DD') AS "endsOn",
              left(start_time::text, 5) AS start, CASE WHEN end_time = '24:00' THEN '24:00' ELSE left(end_time::text, 5) END AS "end"
         FROM client_time_off
        WHERE client_id = ANY($1::uuid[]) AND deleted_at IS NULL
          AND starts_on <= ($3::timestamptz AT TIME ZONE $4)::date AND ends_on >= ($2::timestamptz AT TIME ZONE $4)::date
        ORDER BY client_id, starts_on, start_time NULLS FIRST`,
      [clients.map((c) => c.id), q.from, q.to, config.timeZone],
    );

    const fromDate = clinicToday(config.timeZone, new Date(q.from));
    const toDate = clinicToday(config.timeZone, new Date(Date.parse(q.to) - 1));
    const closed = await loadClosedDays(db, fromDate, toDate);

    const { rows: disciplines } = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM disciplines WHERE deleted_at IS NULL ORDER BY lower(name)`,
    );

    // PHI was read: who, when, how much. Never names.
    await writeAudit(db, {
      ...auditContext(req),
      action: 'calendar.viewed',
      outcome: 'success',
      entityType: 'clockify_time_entries',
      metadata: {
        view: q.view,
        from: q.from,
        to: q.to,
        sessions: sessions.length,
        clients: clients.length,
        clientAway: clientAway.length,
        closed: closed.length,
        staff: staff.length,
        truncated,
        scope: own ? 'own' : 'all',
        ...(staffId ? { staffId } : {}),
      },
    });

    let linkedStaff = 0;
    if (own) {
      const { rows: n } = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM staff WHERE user_id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
        [ownUserId, ws],
      );
      linkedStaff = n[0]!.n;
    }

    const body: CalendarResponse = {
      sessions: sessions.map((s) => ({
        id: s.id,
        startAt: s.start_at.toISOString(),
        endAt: s.end_at?.toISOString() ?? null,
        clientId: s.client_id,
        clientName: s.client_name,
        serviceName: s.task_name,
        disciplineId: s.discipline_id,
        staffId: s.staff_id,
        staffName: s.staff_name,
        location: s.location,
        room: s.room,
        status: rowStatus(s, rules, billable),
        setting: sessionSetting(s.task_name, rules),
        // Clients to avoid: only for those who may see the list (staff.read and clients.read).
        excluded: seesExclusions && s.excluded,
        genderRule: seesExclusions && s.gender_rule,
        ...(inSeries.has(s.id) ? { recurring: inSeries.get(s.id) } : {}),
        type: types.get(s.id)?.type,
        coveringFor: types.get(s.id)?.coveringFor,
        ...offInfo.get(s.id),
        ...(s.locked ? { locked: true as const } : {}),
      })),
      staff,
      clients: clients.map<CalendarClient>((c) => ({ id: c.id, name: c.name, careStatus: c.care_status, projectId: c.clockify_project_id, lastDay: c.last_day })),
      disciplines,
      truncated,
      availability,
      clientAway,
      closed,
      employment: employment.rows,
      workSettings: workSettings.rows,
      timeOff: timeOff.rows,
      ...(own ? { own: { linkedStaff } } : {}),
    };
    return body;
  });
  // Every location, room, service and status a session can be filtered by, whatever the dates. No
  // client or staff names (the calendar itself lists those), so not audited.
  app.get('/api/calendar/filter-values', { preHandler: requirePermission(db, APPOINTMENT_READ_PERMISSIONS) }, async (req) => {
    const ownUserId = ownSessionsUserId(req);
    const rules = await loadNameRules(db);
    const values = async (expr: string): Promise<FacetBucket[]> =>
      (
        await db.query<FacetBucket>(
          `SELECT DISTINCT v.value, 0 AS count
             FROM (SELECT NULLIF(${expr}, '') AS value FROM clockify_time_entries e
                    WHERE e.deleted_in_source_at IS NULL AND e.workspace_id = ANY($1::text[]) AND ${ownSessionsSql(2, 'e')}) v
            WHERE v.value IS NOT NULL`,
          [ws, ownUserId],
        )
      ).rows;
    const [listed, location, room, service, status] = await Promise.all([
      loadListedNames(db, ws, req.auth!.user.permissions, ownUserId !== null),
      values('e.location'),
      values('e.room'),
      values('e.task_name'),
      values(shownStatusSql('e', rules, seesBillable(req))),
    ]);
    const all = (found: FacetBucket[], names: string[]) => withEvery(found, names).map((b) => b.value!);
    const body: CalendarFilterValues = {
      location: all(location, listed.location),
      room: all(room, listed.room),
      service: all(service, listed.service),
      status: all(status, []).map((label) => ({ label, kind: shownStatusKind(label, rules) })),
    };
    return body;
  });
}
