import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  can,
  genderForClientRequestSchema,
  genderPreviewRequestSchema,
  genderUpdateSchema,
  type Gender,
  type GenderForClient,
  type GenderPreview,
  type GenderSaved,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAllPermissions, requirePermission } from '../auth/plugin.ts';
import { loadClinicSettings } from '../lib/clinic-settings.ts';
import { HttpError } from '../lib/errors.ts';
import { genderBlockedStaff, genderPairs, NO_GENDER_IMPACT, type GenderScope } from '../lib/gender-rule.ts';

/**
 * The gender rule (Settings: "Male therapists and female clients"): gender on staff and client
 * profiles, what a change would flag before it's saved, and the therapists the booking form greys
 * out. A client's gender is PHI: audit events hold ids and counts, never the gender.
 */
const idParams = z.object({ id: z.string().uuid() });

export async function genderRuleRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;
  const needed = {
    setting: requireAllPermissions(db, ['users.manage', 'settings.access']),
    staff: requirePermission(db, 'staff.edit'),
    clients: requirePermission(db, 'clients.edit'),
  };

  /** Sessions ahead the change would flag. Who they are only goes to someone who may see staff and clients. */
  app.post('/api/gender-rule/preview', { preHandler: requirePermission(db, ['users.manage', 'staff.edit', 'clients.edit']) }, async (req): Promise<GenderPreview> => {
    const body = genderPreviewRequestSchema.parse(req.body);
    await needed[body.change](req);
    const { genderRule } = await loadClinicSettings(db);
    const scope: GenderScope = body.change === 'setting' ? { kind: 'all' } : body.change === 'staff' ? { kind: 'staff', id: body.id } : { kind: 'clients', ids: body.ids };
    const found = await genderPairs(db, config.timeZone, ws, scope);
    const counts = body.change === 'setting' || genderRule;
    const impact = counts ? found.impact : NO_GENDER_IMPACT;
    const granted = req.auth!.user.permissions;
    const pairs = can(granted, 'staff.read') && can(granted, 'clients.read') ? (counts ? found.pairs : []) : null;
    const { rows } = await db.query<{ staff: number; clients: number }>(
      `SELECT (SELECT count(*)::int FROM staff WHERE deleted_at IS NULL AND active AND gender IS NULL AND workspace_id = ANY($1::text[])) AS staff,
              (SELECT count(*)::int FROM clients WHERE deleted_at IS NULL AND NOT archived AND gender IS NULL AND workspace_id = ANY($1::text[])) AS clients`,
      [ws],
    );
    await writeAudit(db, {
      ...auditContext(req),
      action: 'gender_rule.previewed',
      outcome: 'success',
      entityType: body.change === 'setting' ? 'clinic_settings' : body.change,
      entityId: body.change === 'staff' ? body.id : body.change === 'clients' && body.ids.length === 1 ? body.ids[0]! : null,
      metadata: { change: body.change, ...impact, pairs: pairs?.length ?? 0 },
    });
    return { ...impact, ruleOn: genderRule, noticeHours: found.noticeHours, pairs, bookedIds: counts && can(granted, 'appointments.delete') ? found.bookedIds : [], notSet: rows[0]! };
  });

  /** Booking form: therapists this client isn't booked with. Ids only. */
  app.post('/api/gender-rule/for-client', { preHandler: requirePermission(db, ['appointments.create', 'appointments.edit']) }, async (req): Promise<GenderForClient> => {
    const { projectId } = genderForClientRequestSchema.parse(req.body);
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM clients WHERE clockify_project_id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
      [projectId, ws],
    );
    const blockedStaffIds = rows[0] ? await genderBlockedStaff(db, rows[0].id) : [];
    await writeAudit(db, {
      ...auditContext(req),
      action: 'gender_rule.checked',
      outcome: 'success',
      entityType: 'clients',
      entityId: rows[0]?.id ?? null,
      metadata: { blocked: blockedStaffIds.length },
    });
    return { blockedStaffIds };
  });

  /** Set or clear a profile's gender. Sessions they already have stay; the answer counts the ones flagged now. */
  for (const kind of ['staff', 'clients'] as const) {
    app.put(`/api/${kind}/:id/gender`, { preHandler: needed[kind] }, async (req): Promise<GenderSaved> => {
      const { id } = idParams.parse(req.params);
      const { gender } = genderUpdateSchema.parse(req.body);
      return withTransaction(db, async (tx) => {
        const { rows } = await tx.query<{ gender: Gender | null }>(
          `SELECT gender FROM ${kind} WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
          [id, ws],
        );
        if (!rows[0]) throw new HttpError(404, 'not_found', `This ${kind === 'staff' ? 'staff member' : 'client'} no longer exists. Reload the list.`);
        const risky = gender === (kind === 'staff' ? 'male' : 'female') && (await loadClinicSettings(tx)).genderRule;
        const scope: GenderScope = kind === 'staff' ? { kind, id } : { kind, ids: [id] };
        const flagged = risky ? (await genderPairs(tx, config.timeZone, ws, scope)).impact : NO_GENDER_IMPACT;
        if (rows[0].gender !== gender) {
          await tx.query(`UPDATE ${kind} SET gender = $2 WHERE id = $1`, [id, gender]);
          await writeAudit(tx, {
            ...auditContext(req),
            action: kind === 'staff' ? 'staff.details_updated' : 'client.updated',
            outcome: 'success',
            entityType: kind,
            entityId: id,
            metadata: { changed: ['gender'], flagged },
          });
        }
        return { gender, flagged };
      });
    });
  }
}
