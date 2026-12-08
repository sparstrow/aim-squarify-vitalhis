import type { FastifyInstance } from 'fastify';
import {
  APPOINTMENT_READ_PERMISSIONS,
  calendarQuerySchema,
  can,
  CALENDAR_SESSION_LIMIT,
  type CalendarClient,
  type CalendarResponse,
  type CalendarStaff,
  type CareStatus,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { ownSessionsSql, ownSessionsUserId } from '../auth/scope.ts';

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
  billable: boolean;
}

/**
 * Sessions in a date range for the calendar screens, with the staff and client rows they need.
 * Client names are PHI, so every read is audited. Staff-role accounts (appointments.read_own) get
 * only their linked staff's sessions, and only the people in them.
 */
export async function calendarRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;

  app.post('/api/calendar/query', { preHandler: requirePermission(db, APPOINTMENT_READ_PERMISSIONS) }, async (req) => {
    const q = calendarQuerySchema.parse(req.body);
    const ownUserId = ownSessionsUserId(req);
    const own = ownUserId !== null;
    const granted = req.auth!.user.permissions;
    const staffId = q.staffId ?? null;

    const { rows } = await db.query<SessionRow>(
      `SELECT e.id, e.start_at, e.end_at,
              c.id AS client_id, coalesce(c.name, NULLIF(e.project_name, '')) AS client_name,
              NULLIF(e.task_name, '') AS task_name, sv.discipline_id,
              st.id AS staff_id, coalesce(st.name, NULLIF(e.user_name, '')) AS staff_name,
              e.location, e.room, e.billable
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

    const seenStaff = [...new Set(sessions.map((s) => s.staff_id).filter((id): id is string => !!id))];
    const seenClients = [...new Set(sessions.map((s) => s.client_id).filter((id): id is string => !!id))];

    // Staff rows: own accounts see only who they are linked to; others the active roster (when
    // they may read staff) plus anyone in the range. When staffId is given, narrow to that row.
    const { rows: staff } = await db.query<CalendarStaff>(
      `SELECT s.id, s.name, s.active
         FROM staff s
        WHERE s.deleted_at IS NULL AND s.workspace_id = ANY($1::text[])
          AND ($5::uuid IS NULL OR s.id = $5::uuid)
          AND CASE WHEN $2::uuid IS NOT NULL THEN s.user_id = $2::uuid
                   WHEN $5::uuid IS NOT NULL THEN ($3::boolean OR s.id = ANY($4::uuid[]))
                   ELSE (($3::boolean AND s.active) OR s.id = ANY($4::uuid[])) END
        ORDER BY lower(s.name), s.id`,
      [ws, ownUserId, can(granted, 'staff.read'), seenStaff, staffId],
    );

    // Client rows: clients in care (when the account may read clients) plus anyone in the range.
    // Own accounts only ever get clients from their own sessions.
    const rosterClients = !own && can(granted, 'clients.read');
    const { rows: clients } = await db.query<{ id: string; name: string; care_status: CareStatus }>(
      `SELECT c.id, c.name, c.care_status
         FROM clients c
        WHERE c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[])
          AND (($2::boolean AND NOT c.archived AND c.care_status IN ('active', 'on_hold')) OR c.id = ANY($3::uuid[]))
        ORDER BY lower(c.name), c.id`,
      [ws, rosterClients, seenClients],
    );

    // Weekly hours and time off of the people shown, to mark when they can't work. Only that they're
    // away and whether it's approved: no kind or note.
    const staffIds = [...new Set([...staff.map((s) => s.id), ...seenStaff])];
    const [availability, timeOff] = await Promise.all([
      db.query<CalendarResponse['availability'][number]>(
        `SELECT staff_id AS "staffId", weekday, left(start_time::text, 5) AS start, left(end_time::text, 5) AS "end"
           FROM staff_availability WHERE staff_id = ANY($1::uuid[])
          ORDER BY staff_id, weekday, start_time`,
        [staffIds],
      ),
      db.query<CalendarResponse['timeOff'][number]>(
        `SELECT staff_id AS "staffId", to_char(starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(ends_on, 'YYYY-MM-DD') AS "endsOn", status
           FROM staff_time_off
          WHERE staff_id = ANY($1::uuid[]) AND deleted_at IS NULL AND status IN ('pending', 'approved')
            AND starts_on <= ($3::timestamptz AT TIME ZONE $4)::date AND ends_on >= ($2::timestamptz AT TIME ZONE $4)::date
          ORDER BY staff_id, starts_on`,
        [staffIds, q.from, q.to, config.timeZone],
      ),
    ]);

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
        billable: s.billable,
      })),
      staff,
      clients: clients.map<CalendarClient>((c) => ({ id: c.id, name: c.name, careStatus: c.care_status })),
      disciplines,
      truncated,
      availability: availability.rows,
      timeOff: timeOff.rows,
      ...(own ? { own: { linkedStaff } } : {}),
    };
    return body;
  });
}
