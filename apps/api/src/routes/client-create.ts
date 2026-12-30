import type { FastifyInstance } from 'fastify';
import { clientCreateSchema, plainClientName, type CareStatus, type ClientCreateResult, type ClientTemplates } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { ClockifyError, type ClockifyClient } from '../clockify/client.ts';
import { templateName } from '../clockify/sync.ts';
import { safeClockifyError } from '../lib/clockify-entry.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { recordPrices } from '../lib/pricing.ts';

/**
 * Add a client: a name and a price group. Clockify makes the project from the group's template (its
 * services, prices and team), and the client is saved here at once instead of waiting for the sync.
 * It takes clients.create, not billing access: the template is picked by name, and no price is sent back.
 * Changing the price group afterwards still takes billing.edit.
 */
export async function clientCreateRoutes(app: FastifyInstance, { config, db, clockify }: { config: Config; db: Db; clockify: ClockifyClient | null }) {
  const preHandler = [requirePermission(db, 'clients.read'), requirePermission(db, 'clients.create')];

  // Price group names: not PHI, so not audited.
  app.get('/api/clients/templates', { preHandler }, async (): Promise<ClientTemplates> => {
    const { rows } = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM price_groups
        WHERE workspace_id = ANY($1::text[]) AND kind = 'template' AND for_new_clients AND deleted_at IS NULL ORDER BY lower(name)`,
      [config.clockify.workspaceIds],
    );
    return { templates: rows };
  });

  app.post('/api/clients', { preHandler }, async (req, reply): Promise<ClientCreateResult> => {
    const { name, priceGroupId, confirmSimilar } = clientCreateSchema.parse(req.body);
    if (!clockify) throw new HttpError(409, 'not_configured', 'Clockify isn’t connected, so clients can’t be added.');
    // The sync would read it as a price list, not a client.
    if (templateName(name)) throw new HttpError(400, 'bad_name', 'A client’s name can’t start with “Project Template”.');
    const { rows: groups } = await db.query<{ workspace_id: string; clockify_project_id: string }>(
      `SELECT workspace_id, clockify_project_id FROM price_groups
        WHERE id = $1 AND workspace_id = ANY($2::text[]) AND kind = 'template' AND for_new_clients AND deleted_at IS NULL`,
      [priceGroupId, config.clockify.workspaceIds],
    );
    const group = groups[0];
    if (!group) throw new HttpError(400, 'bad_choice', 'Pick a template from the list.');
    const ws = group.workspace_id;

    const { rows: clients } = await db.query<{ id: string; name: string; archived: boolean; careStatus: CareStatus }>(
      `SELECT id, name, archived, care_status AS "careStatus" FROM clients WHERE workspace_id = $1 AND deleted_at IS NULL ORDER BY lower(name)`,
      [ws],
    );
    const taken = () => new HttpError(409, 'name_taken', 'There’s already a client with this exact name. Look under All on Clients, or add something to the name to tell them apart.');
    if (clients.some((c) => c.name.replace(/\s+/g, ' ').trim().toLowerCase() === name.toLowerCase())) throw taken();
    const plain = plainClientName(name);
    const similar = clients.filter((c) => plainClientName(c.name) === plain);
    if (similar.length && !confirmSimilar) {
      await writeAudit(db, { ...auditContext(req), action: 'clients.viewed', outcome: 'success', entityType: 'clients', metadata: { view: 'similar_names', count: similar.length } });
      return { created: false, similar };
    }

    let projectId: string;
    try {
      projectId = (await clockify.createProjectFromTemplate(ws, name, group.clockify_project_id)).id;
    } catch (err) {
      const code = err instanceof ClockifyError ? err.code : null;
      await writeAudit(db, { ...auditContext(req), action: 'client.created', outcome: 'failure', entityType: 'clients', metadata: { reason: code ?? 'clockify_failed' } });
      if (code === 'name_taken') throw taken();
      if (code === 'unknown_outcome') throw new HttpError(502, 'unconfirmed', (err as ClockifyError).message);
      return safeClockifyError(err);
    }

    let id: string;
    try {
      id = await withTransaction(db, async (tx) => {
        // A sync may have brought the project in already.
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO clients (workspace_id, clockify_project_id, name, price_group_id, rate_match, suggested_price_group_id)
           VALUES ($1, $2, $3, $4, 'template', $4)
           ON CONFLICT (workspace_id, clockify_project_id) DO UPDATE
             SET price_group_id = EXCLUDED.price_group_id, rate_match = EXCLUDED.rate_match, suggested_price_group_id = EXCLUDED.suggested_price_group_id, deleted_at = NULL
           RETURNING id`,
          [ws, projectId, name, priceGroupId],
        );
        const clientId = rows[0]!.id;
        // The project's prices are the template's; the next sync reads them back from Clockify.
        await tx.query(
          `INSERT INTO client_rates (client_id, service_id, rate_cents, currency)
           SELECT $1, service_id, rate_cents, currency FROM price_group_rates WHERE price_group_id = $2 AND deleted_at IS NULL
           ON CONFLICT (client_id, service_id) DO NOTHING`,
          [clientId, priceGroupId],
        );
        await recordPrices(tx, ws, clinicToday(config.timeZone));
        await writeAudit(tx, { ...auditContext(req), action: 'client.created', outcome: 'success', entityType: 'clients', entityId: clientId, metadata: { similarNames: similar.length } });
        return clientId;
      });
    } catch (err) {
      req.log.error({ err: { message: (err as Error).message } }, 'client made in Clockify but not saved here');
      throw new HttpError(500, 'not_saved_here', 'The client was added in Clockify but couldn’t be saved here yet. They appear after the next sync; pick their price group then.');
    }
    reply.code(201);
    return { created: true, client: { id, name } };
  });
}
