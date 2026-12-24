import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { WARNINGS_MAX_WEEKS, draftToCheck, isWarningNote, sessionWarningsQuerySchema, upcomingWarningsQuerySchema, type SessionWarnings, type SessionWarningsList, type UpcomingWarnings } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { addDaysIso } from '../lib/agreed-schedule.ts';
import { loadClinicSettings } from '../lib/clinic-settings.ts';
import { sessionWarnings } from '../lib/session-warnings.ts';

/**
 * Problems with sessions already in Clockify (time off, double booking, a closed day...), found by the
 * same checks as draft sessions. Scheduling information: `schedule.plan` only, so therapists never see it.
 * Audit metadata holds counts and the date range only.
 */

const idParams = z.object({ id: z.string().uuid() });
const DAY_MS = 86_400_000;
const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;
const validDate = (iso: string) => !Number.isNaN(dayNumber(iso)) && new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso;

export async function sessionWarningRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const plan = requirePermission(db, 'schedule.plan');
  const ws = config.clockify.workspaceIds;

  app.get('/api/appointments/warnings', { preHandler: plan }, async (req): Promise<SessionWarningsList> => {
    const { from, to } = sessionWarningsQuerySchema.parse(req.query);
    if (!validDate(from) || !validDate(to)) throw new HttpError(400, 'bad_range', 'Pick valid dates.');
    if (from < clinicToday(config.timeZone)) throw new HttpError(400, 'from_in_past', 'Warnings are listed for today and later.');
    if (to < from) throw new HttpError(400, 'bad_range', 'The end date is before the start date.');
    if (dayNumber(to) - dayNumber(from) + 1 > WARNINGS_MAX_WEEKS * 7) {
      throw new HttpError(400, 'range_too_long', `Pick at most ${WARNINGS_MAX_WEEKS} weeks.`);
    }
    const found = await sessionWarnings(db, ws, config.timeZone, { from, to });
    const ids: string[] = [];
    const kinds: Record<string, number> = {};
    for (const [id, list] of found) {
      // Notes (no hours set, a dyad pairing) aren't problems to fix.
      if (!draftToCheck(list)) continue;
      ids.push(id);
      for (const kind of new Set(list.filter((w) => !isWarningNote(w)).map((w) => w.kind))) kinds[kind] = (kinds[kind] ?? 0) + 1;
    }
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointment.warnings_listed',
      outcome: 'success',
      entityType: 'clockify_time_entries',
      entityId: null,
      metadata: { from, to, checked: found.size, count: ids.length },
    });
    return { from, to, ids, kinds };
  });

  /**
   * A profile's Overview: one client's or one therapist's sessions from now, as many weeks ahead as
   * the clinic set (`warningWeeks`), that have something to check. A read sent as POST, so the id
   * stays out of the URL.
   */
  app.post('/api/appointments/warnings/upcoming', { preHandler: plan }, async (req): Promise<UpcomingWarnings> => {
    const q = upcomingWarningsQuerySchema.parse(req.body);
    const [table, id] = 'clientId' in q ? (['clients', q.clientId] as const) : (['staff', q.staffId] as const);
    const { rowCount } = await db.query(`SELECT 1 FROM ${table} WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`, [id, ws]);
    if (!rowCount) throw new HttpError(404, 'not_found', 'This profile no longer exists. Reload the page.');
    const weeks = (await loadClinicSettings(db)).warningWeeks;
    const to = addDaysIso(clinicToday(config.timeZone), weeks * 7 - 1);
    const { rows } = await db.query<{ id: string; start_at: Date; end_at: Date; client_id: string; client_name: string; staff_id: string; staff_name: string; service_name: string; location: string | null }>(
      `SELECT e.id, e.start_at, e.end_at, c.id AS client_id, c.name AS client_name, st.id AS staff_id, st.name AS staff_name, e.task_name AS service_name, NULLIF(e.location, '') AS location
         FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
         JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
        WHERE ${table === 'clients' ? 'c' : 'st'}.id = $1 AND e.workspace_id = ANY($2::text[]) AND e.deleted_in_source_at IS NULL
          AND e.end_at > now() AND e.start_at < (($3::date) + 1)::timestamp AT TIME ZONE $4
        ORDER BY e.start_at, e.id`,
      [id, ws, to, config.timeZone],
    );
    const found = rows.length ? await sessionWarnings(db, ws, config.timeZone, { ids: rows.map((r) => r.id) }) : new Map<string, never[]>();
    const sessions = rows.flatMap((r) => {
      const warnings = (found.get(r.id) ?? []).filter((w) => !isWarningNote(w));
      if (!warnings.length) return [];
      return [{ id: r.id, startAt: r.start_at.toISOString(), endAt: r.end_at.toISOString(), clientId: r.client_id, clientName: r.client_name, staffId: r.staff_id, staffName: r.staff_name, serviceName: r.service_name, location: r.location, warnings }];
    });
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointment.warnings_listed',
      outcome: 'success',
      entityType: table,
      entityId: id,
      metadata: { to, weeks, checked: found.size, count: sessions.length },
    });
    return { weeks, to, checked: found.size, sessions };
  });

  app.get('/api/appointments/:id/warnings', { preHandler: plan }, async (req): Promise<SessionWarnings> => {
    const { id } = idParams.parse(req.params);
    const { rows } = await db.query(`SELECT 1 FROM clockify_time_entries WHERE id = $1 AND workspace_id = ANY($2::text[]) AND deleted_in_source_at IS NULL`, [id, ws]);
    if (!rows.length) throw new HttpError(404, 'not_found', 'Session not found.');
    const warnings = (await sessionWarnings(db, ws, config.timeZone, { ids: [id] })).get(id) ?? [];
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointment.warnings_viewed',
      outcome: 'success',
      entityType: 'clockify_time_entries',
      entityId: id,
      metadata: { count: warnings.length },
    });
    return { warnings };
  });
}
