import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, caseloadSwitchPreviewRequestSchema, caseloadSwitchSchema, type Caseload, type CaseloadSwitchPreview } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { applySwitch, loadCaseload, previewSwitch, type CaseloadStaff } from '../lib/caseload.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';

/** A therapist's clients per service, and switching them to someone else. PHI: `schedule.plan`, every read and change audited (ids and counts). */

const idParams = z.object({ id: z.uuid() });

export async function caseloadRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const plan = requirePermission(db, 'schedule.plan');
  const find = async (q: DbClient, id: string): Promise<CaseloadStaff> => {
    const { rows } = await q.query<CaseloadStaff>(
      `SELECT id, name, workspace_id, clockify_user_id, active, to_char(last_day, 'YYYY-MM-DD') AS last_day FROM staff
        WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
      [id, config.clockify.workspaceIds],
    );
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This staff member no longer exists. Reload the page.');
    return rows[0];
  };

  app.get('/api/staff/:id/caseload', { preHandler: plan }, async (req): Promise<Caseload> => {
    const { id } = idParams.parse(req.params);
    const body = await loadCaseload(db, await find(db, id), clinicToday(config.timeZone), config.timeZone);
    await writeAudit(db, { ...auditContext(req), action: 'staff.caseload_viewed', outcome: 'success', entityType: 'staff', entityId: id, metadata: { count: body.rows.length } });
    return body;
  });

  /** What is still planned with the old therapist from that day, and who can't go to the one picked. */
  app.post('/api/staff/:id/caseload/switch-preview', { preHandler: plan }, async (req): Promise<CaseloadSwitchPreview> => {
    const { id } = idParams.parse(req.params);
    const { from, items } = caseloadSwitchPreviewRequestSchema.parse(req.body);
    const opts = { timeZone: config.timeZone, today: clinicToday(config.timeZone), canDeleteBooked: can(req.auth!.user.permissions, 'appointments.delete') };
    const body = await previewSwitch(db, opts, await find(db, id), from, items);
    await writeAudit(db, {
      ...auditContext(req),
      action: 'staff.caseload_viewed',
      outcome: 'success',
      entityType: 'staff',
      entityId: id,
      metadata: { preview: true, from, count: items.length, booked: body.items.reduce((n, i) => n + i.booked, 0) },
    });
    return body;
  });

  app.post('/api/staff/:id/caseload/switch', { preHandler: plan }, async (req): Promise<Caseload> => {
    const { id } = idParams.parse(req.params);
    const { from, items, sessions } = caseloadSwitchSchema.parse(req.body);
    const today = clinicToday(config.timeZone);
    return withTransaction(db, async (tx) => {
      const staff = await find(tx, id);
      await applySwitch(tx, req, staff, today, from, items, sessions);
      return loadCaseload(tx, staff, today, config.timeZone);
    });
  });
}
