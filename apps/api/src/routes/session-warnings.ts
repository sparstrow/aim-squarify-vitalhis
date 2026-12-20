import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { WARNINGS_MAX_WEEKS, draftToCheck, isWarningNote, sessionWarningsQuerySchema, type SessionWarnings, type SessionWarningsList } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { clinicToday } from '../lib/clinic-time.ts';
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
