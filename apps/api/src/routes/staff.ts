import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  STAFF_PANE_RECENT,
  STAFF_PANE_UPCOMING,
  STAFF_RECENT_DAYS,
  staffBulkUpdateSchema,
  staffExportSchema,
  staffUpdateSchema,
  staffServicesUpdateSchema,
  staffUserLinkSchema,
  serviceReviewActionSchema,
  notOfferedActionSchema,
  can,
  notEnded,
  HOURS_OUTSIDE_LISTED,
  BOOKING_STATUS_LABELS,
  GENDER_LABELS,
  hoursNowOrNext,
  STAFF_MISSING_LABELS,
  staffMissing,
  WEEKDAYS_SHORT,
  weekHoursLabel,
  WORK_SETTING_LABELS,
  type LinkedService,
  type ServicesPreview,
  type StaffBulkResult,
  type StaffExportColumn,
  type StaffLinkableUsersResponse,
  type StaffListResponse,
  type BookingStatus,
  type Gender,
  type Role,
  type StaffMember,
  type StaffSession,
  type StaffSessionsResponse,
  type WorkSetting,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAllPermissions, requirePermission } from '../auth/plugin.ts';
import { loadClinicSettings } from '../lib/clinic-settings.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { needAccount } from '../users/invites.ts';
import { linkedServicesJson, reviewServiceLink } from '../lib/linked-services.ts';
import { countOutside } from '../lib/planned-sessions.ts';
import { loadOffers, sessionsNotOffered } from '../lib/staff-offers.ts';
import { refreshServiceState } from '../clockify/service-usage.ts';
import { buildWorkbook, dateCell, numberCell, sendXlsx, textCell, type XlsxColumn } from '../lib/xlsx.ts';

/**
 * Staff, found from Clockify time entries (see clockify/staff.ts). Names and session counts are
 * workforce data, not PHI: no client is named, so reads aren't audited. Changes are.
 */

interface Row {
  id: string;
  workspace_id: string;
  clockify_user_id: string;
  name: string;
  active: boolean;
  first_session_at: Date | null;
  last_session_at: Date | null;
  next_session_at: Date | null;
  recent_sessions: number;
  recent_seconds: number;
  user_id: string | null;
  user_name: string | null;
  services: LinkedService[];
  full_name: string | null;
  job_title: string | null;
  clinic_start_on: string | null;
  career_start_year: number | null;
  career_start_month: number | null;
  last_day: string | null;
  booking_status: BookingStatus;
  status_note: string | null;
  min_week_hours: number | null;
  max_week_hours: number | null;
  work_settings: WorkSetting[];
  gender: Gender | null;
  hours_schedules: StaffMember['hoursSchedules'];
}

const idParams = z.object({ id: z.string().uuid() });
const previewQuery = z.object({ preview: z.stringbool().default(false) });
const linkParams = z.object({ id: z.string().uuid(), serviceId: z.string().uuid() });
const notFound = () => new HttpError(404, 'not_found', 'This staff member no longer exists. Reload the list.');

const SELECT = `
  SELECT s.id, s.workspace_id, s.clockify_user_id, s.name, s.active, u.id AS user_id, u.name AS user_name,
         s.full_name, s.job_title, to_char(s.clinic_start_on, 'YYYY-MM-DD') AS clinic_start_on, s.career_start_year, s.career_start_month,
         to_char(s.last_day, 'YYYY-MM-DD') AS last_day, s.booking_status, s.status_note,
         s.min_week_hours::float8 AS min_week_hours, s.max_week_hours::float8 AS max_week_hours, s.work_settings, s.gender,
         ${linkedServicesJson('staff', 's.id')} AS services,
         coalesce((SELECT json_agg(json_build_object('startsOn', to_char(h.starts_on, 'YYYY-MM-DD'), 'endsOn', to_char(h.ends_on, 'YYYY-MM-DD'),
                                                     'days', (SELECT json_agg(DISTINCT a.weekday ORDER BY a.weekday) FROM staff_availability a WHERE a.schedule_id = h.id))
                                   ORDER BY h.starts_on NULLS FIRST)
                     FROM staff_availability_schedules h
                    WHERE h.staff_id = s.id AND h.status = 'approved' AND EXISTS (SELECT 1 FROM staff_availability a WHERE a.schedule_id = h.id)), '[]') AS hours_schedules,
         w.first_session_at, w.next_session_at,
         -- Staff found only in older history (staff:discover) have no stored sessions: their newest
         -- sighting (name_seen_at) is still their last session.
         greatest(w.last_session_at, CASE WHEN s.name_seen_at <= now() THEN s.name_seen_at END) AS last_session_at,
         coalesce(w.recent_sessions, 0)::int AS recent_sessions,
         coalesce(w.recent_seconds, 0)::int AS recent_seconds
    FROM staff s
    LEFT JOIN LATERAL (
      SELECT min(e.start_at) AS first_session_at,
             max(e.start_at) FILTER (WHERE e.start_at <= now()) AS last_session_at,
             min(e.start_at) FILTER (WHERE e.start_at > now()) AS next_session_at,
             count(*) FILTER (WHERE e.start_at <= now() AND e.start_at > now() - make_interval(days => $2)) AS recent_sessions,
             sum(e.duration_seconds) FILTER (WHERE e.start_at <= now() AND e.start_at > now() - make_interval(days => $2)) AS recent_seconds
        FROM clockify_time_entries e
       WHERE e.workspace_id = s.workspace_id AND e.clockify_user_id = s.clockify_user_id AND e.deleted_in_source_at IS NULL
    ) w ON true
    LEFT JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL
   WHERE s.deleted_at IS NULL AND s.workspace_id = ANY($1::text[])`;

const toMember = (r: Row): StaffMember => ({
  id: r.id,
  clockifyUserId: r.clockify_user_id,
  name: r.name,
  fullName: r.full_name,
  active: r.active,
  firstSessionAt: r.first_session_at?.toISOString() ?? null,
  lastSessionAt: r.last_session_at?.toISOString() ?? null,
  nextSessionAt: r.next_session_at?.toISOString() ?? null,
  recentSessions: r.recent_sessions,
  recentSeconds: r.recent_seconds,
  user: r.user_id ? { id: r.user_id, name: r.user_name! } : null,
  services: r.services,
  jobTitle: r.job_title,
  clinicStartOn: r.clinic_start_on,
  careerStart: r.career_start_year === null ? null : { year: r.career_start_year, month: r.career_start_month },
  lastDay: r.last_day,
  bookingStatus: r.booking_status,
  statusNote: r.status_note,
  minWeekHours: r.min_week_hours,
  maxWeekHours: r.max_week_hours,
  workSettings: r.work_settings,
  gender: r.gender,
  hoursSchedules: r.hours_schedules,
});

export { SELECT as STAFF_SELECT, toMember as toStaffMember, notFound as staffNotFound };
export type { Row as StaffRow };

const NOT_SET = 'Not set';

function staffExportColumns(keys: readonly StaffExportColumn[], timeZone: string, whereTheyWork: boolean): XlsxColumn<Row>[] {
  const cols: XlsxColumn<Row>[] = [];
  const today = clinicToday(timeZone);
  for (const key of keys) {
    switch (key) {
      case 'name':
        cols.push({ header: 'Name', width: 24, cell: (r) => textCell(r.name) });
        cols.push({ header: 'Full name', width: 26, cell: (r) => textCell(r.full_name) });
        break;
      case 'status':
        cols.push({ header: 'Status', width: 12, cell: (r) => textCell(r.active ? 'Active' : 'Inactive') });
        break;
      case 'services':
        cols.push({ header: 'Services offered', width: 36, cell: (r) => textCell(notEnded(r.services, today).map((s) => s.name).join(', ')) });
        break;
      case 'missing':
        cols.push({ header: 'Missing information', width: 40, cell: (r) => textCell(staffMissing(toMember(r), { today, whereTheyWork }).map((k) => STAFF_MISSING_LABELS[k]).join(', ')) });
        break;
      case 'availability':
        cols.push({ header: 'Availability', width: 26, cell: (r) => textCell(hoursNowOrNext(r.hours_schedules, today)?.days.map((d) => WEEKDAYS_SHORT[d - 1]).join(', ') || NOT_SET) });
        break;
      case 'weekHours':
        cols.push({ header: 'Weekly hours goal', width: 18, cell: (r) => textCell(weekHoursLabel(r.min_week_hours, r.max_week_hours) ?? NOT_SET) });
        break;
      case 'booking':
        cols.push({ header: 'Booking', width: 16, cell: (r) => textCell(BOOKING_STATUS_LABELS[r.booking_status]) });
        break;
      case 'gender':
        cols.push({ header: 'Gender', width: 12, cell: (r) => textCell(r.gender ? GENDER_LABELS[r.gender] : NOT_SET) });
        break;
      case 'workSettings':
        cols.push({ header: 'Where they work', width: 26, cell: (r) => textCell(r.work_settings.map((w) => WORK_SETTING_LABELS[w]).join(', ') || NOT_SET) });
        break;
      case 'jobTitle':
        cols.push({ header: 'Job title', width: 28, cell: (r) => textCell(r.job_title ?? NOT_SET) });
        break;
      case 'joined':
        cols.push({ header: 'Joined the clinic', width: 18, cell: (r) => textCell(r.clinic_start_on ?? NOT_SET) });
        break;
      case 'lastDay':
        cols.push({ header: 'Last day', width: 14, cell: (r) => textCell(r.last_day) });
        break;
      case 'account':
        cols.push({ header: 'App account', width: 24, cell: (r) => textCell(r.user_name) });
        break;
      case 'lastSession':
        cols.push({ header: 'Last session', width: 14, cell: (r) => dateCell(r.last_session_at, timeZone) });
        break;
      case 'nextSession':
        cols.push({ header: 'Next session', width: 14, cell: (r) => dateCell(r.next_session_at, timeZone) });
        break;
      case 'sessions':
        cols.push({ header: `Sessions (${STAFF_RECENT_DAYS} d)`, width: 16, cell: (r) => numberCell(r.recent_sessions) });
        break;
      case 'hours':
        cols.push({
          header: `Hours (${STAFF_RECENT_DAYS} d)`,
          width: 15,
          cell: (r) => numberCell(Math.round((r.recent_seconds / 3600) * 10) / 10, '0.0'),
        });
        break;
    }
  }
  return cols;
}

export async function staffRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;

  app.get('/api/staff', { preHandler: requirePermission(db, 'staff.read') }, async () => {
    const { rows } = await db.query<Row>(`${SELECT} ORDER BY lower(s.name), s.id`, [ws, STAFF_RECENT_DAYS]);
    const body: StaffListResponse = { staff: rows.map(toMember) };
    return body;
  });

  app.post(
    '/api/staff/export',
    { preHandler: [requirePermission(db, 'staff.read'), requirePermission(db, 'data.export')] },
    async (req, reply) => {
      const body = staffExportSchema.parse(req.body);
      const uniqueIds = [...new Set(body.ids)];
      const { rows } = await db.query<Row>(`${SELECT} AND s.id = ANY($3::uuid[])`, [ws, STAFF_RECENT_DAYS, uniqueIds]);
      const byId = new Map(rows.map((r) => [r.id, r]));
      const ordered = uniqueIds.map((id) => byId.get(id)).filter((r): r is Row => r !== undefined);

      const columns = staffExportColumns(body.columns, config.timeZone, (await loadClinicSettings(db)).whereTheyWork);
      const buffer = await buildWorkbook('Staff', columns, ordered);

      await writeAudit(db, {
        ...auditContext(req),
        action: 'staff.exported',
        outcome: 'success',
        entityType: 'staff',
        metadata: {
          count: ordered.length,
          scope: body.scope,
          columns: body.columns,
        },
      });

      return sendXlsx(reply, `staff-${clinicToday(config.timeZone)}.xlsx`, buffer);
    },
  );

  /** Recent and upcoming sessions for the details pane. Lists client names (PHI), so it is audited. */
  app.get('/api/staff/:id/sessions', { preHandler: requirePermission(db, 'staff.read') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { rows: found } = await db.query<{ workspace_id: string; clockify_user_id: string }>(
      `SELECT workspace_id, clockify_user_id FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
      [id, ws],
    );
    if (!found[0]) throw notFound();
    type SessionRow = { id: string; start_at: Date; end_at: Date | null; duration_seconds: number | null; project_name: string | null; task_name: string | null };
    const sessions = async (upcoming: boolean, limit: number) =>
      (
        await db.query<SessionRow>(
          `SELECT id, start_at, end_at, duration_seconds, project_name, task_name
             FROM clockify_time_entries
            WHERE workspace_id = $1 AND clockify_user_id = $2 AND deleted_in_source_at IS NULL
              AND ${upcoming ? 'start_at > now()' : 'start_at <= now()'}
            ORDER BY start_at ${upcoming ? 'ASC' : 'DESC'}, id
            LIMIT $3`,
          [found[0]!.workspace_id, found[0]!.clockify_user_id, limit],
        )
      ).rows.map(
        (r): StaffSession => ({
          id: r.id,
          startAt: r.start_at.toISOString(),
          endAt: r.end_at?.toISOString() ?? null,
          durationSeconds: r.duration_seconds,
          clientName: r.project_name,
          serviceName: r.task_name,
        }),
      );
    const body: StaffSessionsResponse = { recent: await sessions(false, STAFF_PANE_RECENT), upcoming: await sessions(true, STAFF_PANE_UPCOMING) };
    await writeAudit(db, {
      ...auditContext(req),
      action: 'staff.sessions_viewed',
      outcome: 'success',
      entityType: 'staff',
      entityId: id,
      metadata: { recent: body.recent.length, upcoming: body.upcoming.length },
    });
    return body;
  });

  /** Mark one staff member active or inactive. */
  app.patch('/api/staff/:id', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { active } = staffUpdateSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ active: boolean }>(
        `SELECT active FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      if (!rows[0]) throw notFound();
      if (rows[0].active === active) return;
      await tx.query(`UPDATE staff SET active = $2 WHERE id = $1`, [id, active]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { changed: ['active'], active },
      });
    });
    const { rows } = await db.query<Row>(`${SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    return toMember(rows[0]!);
  });

  /**
   * Replace the services a staff member offers, with their dates. New picks must be active client
   * services; one already there may stay. Sessions ahead it leaves out never stop the save: they're
   * flagged wherever they show. `?preview=true` lists them and saves nothing.
   */
  app.put('/api/staff/:id/services', { preHandler: requirePermission(db, ['staff.edit', 'staff.scheduling']) }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { preview } = previewQuery.parse(req.query);
    const { services } = staffServicesUpdateSchema.parse(req.body);
    const wanted = services.map((s) => s.id);
    const listed = await withTransaction(db, async (tx): Promise<ServicesPreview | null> => {
      const { rows: found } = await tx.query<{ workspace_id: string }>(
        `SELECT workspace_id FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      if (!found[0]) throw notFound();
      const current = (await loadOffers(tx, [id])).get(id);
      const had = new Map((current ?? []).map((o) => [o.serviceId, o]));
      const { rows: valid } = await tx.query<{ id: string; ok: boolean }>(
        `SELECT id, (active AND kind = 'client') AS ok FROM services WHERE id = ANY($1::uuid[]) AND workspace_id = $2`,
        [wanted, found[0].workspace_id],
      );
      const byId = new Map(valid.map((s) => [s.id, s.ok]));
      if (wanted.some((s) => !byId.has(s) || (!byId.get(s) && !had.has(s)))) throw new HttpError(400, 'bad_choice', 'Pick services from the list.');
      const added = wanted.filter((s) => !had.has(s));
      const removed = [...had.keys()].filter((s) => !wanted.includes(s));
      const dated = services.filter((s) => had.has(s.id) && (had.get(s.id)!.startsOn !== s.startsOn || had.get(s.id)!.endsOn !== s.endsOn));
      if (preview) {
        const after = services.map((s) => ({ serviceId: s.id, startsOn: s.startsOn, endsOn: s.endsOn }));
        const sessions = await sessionsNotOffered(tx, config, id, clinicToday(config.timeZone), current, after);
        const counts = countOutside(sessions);
        const { permissions } = req.auth!.user;
        const seen = sessions.filter((s) => can(permissions, s.kind === 'booked' ? 'appointments.read' : 'schedule.plan')).slice(0, HOURS_OUTSIDE_LISTED);
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'staff.services_previewed',
          outcome: 'success',
          entityType: 'staff',
          entityId: id,
          metadata: { ...counts, listed: seen.length },
        });
        return { ...counts, sessions: seen };
      }
      if (!added.length && !removed.length && !dated.length) return null;
      if (removed.length) {
        await tx.query(`UPDATE staff_services SET deleted_at = now(), reviewed_at = now() WHERE staff_id = $1 AND service_id = ANY($2::uuid[]) AND deleted_at IS NULL`, [id, removed]);
      }
      if (added.length) {
        await tx.query(
          `INSERT INTO staff_services (staff_id, service_id, created_by, source, reviewed_at)
           SELECT $1, unnest($2::uuid[]), $3, 'user', now()
           ON CONFLICT (staff_id, service_id) DO UPDATE SET deleted_at = NULL, created_by = EXCLUDED.created_by, source = 'user', reviewed_at = now()`,
          [id, added, req.auth!.user.id],
        );
      }
      const dates = services.filter((s) => added.includes(s.id) || dated.includes(s));
      if (dates.length) {
        // Someone who sets dates has confirmed they offer it.
        await tx.query(
          `UPDATE staff_services ss SET starts_on = u.starts_on, ends_on = u.ends_on, reviewed_at = now(), source = 'user',
                  created_by = CASE WHEN ss.source = 'user' THEN ss.created_by ELSE $5 END
             FROM unnest($2::uuid[], $3::date[], $4::date[]) AS u(service_id, starts_on, ends_on)
            WHERE ss.staff_id = $1 AND ss.service_id = u.service_id`,
          [id, dates.map((s) => s.id), dates.map((s) => s.startsOn), dates.map((s) => s.endsOn), req.auth!.user.id],
        );
      }
      await refreshServiceState(tx, found[0].workspace_id, config.timeZone);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { changed: ['services'], added: added.length, removed: removed.length, ...(dated.length ? { dates: dated.length } : {}) },
      });
      return null;
    });
    if (listed) return listed;
    const { rows } = await db.query<Row>(`${SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    return toMember(rows[0]!);
  });

  /**
   * From a "not on their services" notification: add the service to their list with no dates (back to
   * no dates when it had ended), or ignore those sessions as a one-off. A later one notifies again.
   */
  app.post('/api/staff/:id/services/:serviceId/not-offered', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id, serviceId } = linkParams.parse(req.params);
    const { action } = notOfferedActionSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows: found } = await tx.query<{ workspace_id: string }>(
        `SELECT workspace_id FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      if (!found[0]) throw notFound();
      const userId = req.auth!.user.id;
      const { rows: closed } = await tx.query<{ id: string }>(
        `UPDATE notifications SET resolved_at = now(), resolution = $3, resolved_by = $4
          WHERE kind = 'service_not_offered' AND subject_type = 'staff' AND subject_id = $1 AND service_id = $2 AND resolved_at IS NULL
          RETURNING id`,
        [id, serviceId, action === 'add' ? 'added' : 'ignored', userId],
      );
      if (!closed[0]) throw new HttpError(404, 'not_found', 'Someone already dealt with this. Reload the page.');
      if (action === 'add') {
        await tx.query(
          `INSERT INTO staff_services (staff_id, service_id, created_by, source, reviewed_at) VALUES ($1, $2, $3, 'user', now())
           ON CONFLICT (staff_id, service_id) DO UPDATE SET deleted_at = NULL, starts_on = NULL, ends_on = NULL, created_by = EXCLUDED.created_by, source = 'user', reviewed_at = now()`,
          [id, serviceId, userId],
        );
        await refreshServiceState(tx, found[0].workspace_id, config.timeZone);
      }
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { changed: action === 'add' ? ['services'] : [], via: 'not_offered', review: action, serviceId, added: action === 'add' ? 1 : 0, removed: 0, notificationId: closed[0].id },
      });
    });
    const { rows } = await db.query<Row>(`${SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    return toMember(rows[0]!);
  });

  /** From a review: remove a service sessions added, or keep it as the user's. */
  app.post('/api/staff/:id/services/:serviceId/review', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id, serviceId } = linkParams.parse(req.params);
    const { action } = serviceReviewActionSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows: found } = await tx.query<{ workspace_id: string }>(
        `SELECT workspace_id FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      if (!found[0]) throw notFound();
      await reviewServiceLink(tx, req, 'staff', id, serviceId, action);
      await refreshServiceState(tx, found[0].workspace_id, config.timeZone);
    });
    const { rows } = await db.query<Row>(`${SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    return toMember(rows[0]!);
  });

  // Linking decides whose sessions an account sees, and which account a last day turns off.
  const linkAccounts = requireAllPermissions(db, ['staff.edit', 'users.manage']);

  /** App accounts that can be linked to staff (Staff page picker). */
  app.get('/api/staff/linkable-users', { preHandler: linkAccounts }, async () => {
    const { rows } = await db.query<{ id: string; name: string; email: string; role: Role }>(
      `SELECT id, name, email, role FROM users WHERE deleted_at IS NULL AND is_active ORDER BY lower(name), id`,
    );
    const body: StaffLinkableUsersResponse = { users: rows };
    return body;
  });

  /**
   * Link a staff member to an app account (or unlink with null). A Staff-role account then sees
   * that staff member's sessions. Takes effect on the account's next request. Both the account
   * linked now and the new one must be ones this person may change.
   */
  app.put('/api/staff/:id/user', { preHandler: linkAccounts }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { userId } = staffUserLinkSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ user_id: string | null; role: Role | null }>(
        `SELECT s.user_id, u.role FROM staff s LEFT JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL
          WHERE s.id = $1 AND s.deleted_at IS NULL AND s.workspace_id = ANY($2::text[]) FOR UPDATE OF s`,
        [id, ws],
      );
      if (!rows[0]) throw notFound();
      if (rows[0].user_id === userId) return;
      if (userId) {
        const { rows: users } = await tx.query<{ role: Role }>(`SELECT role FROM users WHERE id = $1 AND deleted_at IS NULL AND is_active`, [userId]);
        if (!users[0]) throw new HttpError(404, 'not_found', 'That account no longer exists or is turned off. Reload the list.');
        await needAccount(db, req, users[0].role);
      }
      if (rows[0].role) await needAccount(db, req, rows[0].role);
      await tx.query(`UPDATE staff SET user_id = $2 WHERE id = $1`, [id, userId]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { changed: ['user'], userId, previousUserId: rows[0].user_id },
      });
    });
    const { rows } = await db.query<Row>(`${SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    return toMember(rows[0]!);
  });

  /** Mark many staff active or inactive. One transaction; a missing id changes nothing. */
  app.post('/api/staff/bulk-update', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { ids: rawIds, active } = staffBulkUpdateSchema.parse(req.body);
    const ids = [...new Set(rawIds)];
    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ id: string; active: boolean }>(
        `SELECT id, active FROM staff WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) ORDER BY id FOR UPDATE`,
        [ids, ws],
      );
      if (rows.length !== ids.length) throw new HttpError(404, 'not_found', 'Some of these staff no longer exist. Reload the list.');
      const change = rows.filter((r) => r.active !== active).map((r) => r.id);
      if (change.length) await tx.query(`UPDATE staff SET active = $2 WHERE id = ANY($1::uuid[])`, [change, active]);
      for (const id of change) {
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'staff.updated',
          outcome: 'success',
          entityType: 'staff',
          entityId: id,
          metadata: { changed: ['active'], active, via: 'bulk' },
        });
      }
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.bulk_updated',
        outcome: 'success',
        entityType: 'staff',
        metadata: { requested: ids.length, updated: change.length, active },
      });
      const body: StaffBulkResult = { updated: change.length, unchanged: ids.length - change.length };
      return body;
    });
  });
}
