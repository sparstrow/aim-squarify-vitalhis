import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { clientContactInputSchema, type AuditAction, type ClientContactsResponse } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { findClient } from '../lib/agreed-schedule.ts';

/**
 * Parents and guardians of a client (name, relationship, email, phone). PHI: clients.read to see them,
 * clients.edit to change them; every read and write audited with ids only, never names, emails or numbers.
 * The Clients search matches their names and emails (routes/clients.ts).
 */

const idParams = z.object({ id: z.string().uuid() });
const contactParams = z.object({ id: z.string().uuid(), contactId: z.string().uuid() });
const gone = () => new HttpError(404, 'not_found', 'This contact no longer exists. Reload the page.');

async function loadContacts(q: DbClient, clientId: string): Promise<ClientContactsResponse> {
  const { rows } = await q.query<{ id: string; name: string; relationship: string | null; email: string | null; phone: string | null }>(
    `SELECT id, name, relationship, email, phone FROM client_contacts WHERE client_id = $1 AND deleted_at IS NULL ORDER BY created_at, id`,
    [clientId],
  );
  return { contacts: rows };
}

export async function clientContactRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const read = requirePermission(db, 'clients.read');
  const edit = requirePermission(db, 'clients.edit');
  const audit = (req: FastifyRequest, q: DbClient, action: AuditAction, clientId: string, metadata: Record<string, unknown>) =>
    writeAudit(q, { ...auditContext(req), action, outcome: 'success', entityType: 'clients', entityId: clientId, metadata });

  app.get('/api/clients/:id/contacts', { preHandler: read }, async (req) => {
    const { id } = idParams.parse(req.params);
    await findClient(db, config, id);
    const body = await loadContacts(db, id);
    await audit(req, db, 'client.contacts_viewed', id, { count: body.contacts.length });
    return body;
  });

  app.post('/api/clients/:id/contacts', { preHandler: edit }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const c = clientContactInputSchema.parse(req.body);
    const body = await withTransaction(db, async (tx) => {
      await findClient(tx, config, id, true);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO client_contacts (client_id, name, relationship, email, phone, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
        [id, c.name, c.relationship, c.email, c.phone, req.auth!.user.id],
      );
      await audit(req, tx, 'client.contact_created', id, { contactId: rows[0]!.id, hasEmail: c.email !== null, hasPhone: c.phone !== null });
      return loadContacts(tx, id);
    });
    return reply.code(201).send(body);
  });

  app.put('/api/clients/:id/contacts/:contactId', { preHandler: edit }, async (req) => {
    const { id, contactId } = contactParams.parse(req.params);
    const c = clientContactInputSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      await findClient(tx, config, id, true);
      const { rows } = await tx.query<{ name: string; relationship: string | null; email: string | null; phone: string | null }>(
        `SELECT name, relationship, email, phone FROM client_contacts WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [contactId, id],
      );
      const b = rows[0];
      if (!b) throw gone();
      const changed = (['name', 'relationship', 'email', 'phone'] as const).filter((k) => b[k] !== c[k]);
      if (changed.length) {
        await tx.query(`UPDATE client_contacts SET name = $2, relationship = $3, email = $4, phone = $5, updated_by = $6 WHERE id = $1`, [
          contactId,
          c.name,
          c.relationship,
          c.email,
          c.phone,
          req.auth!.user.id,
        ]);
        await audit(req, tx, 'client.contact_updated', id, { contactId, changed });
      }
      return loadContacts(tx, id);
    });
  });

  /** Remove a contact (soft delete: it stays for the audit log). */
  app.delete('/api/clients/:id/contacts/:contactId', { preHandler: edit }, async (req) => {
    const { id, contactId } = contactParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      await findClient(tx, config, id, true);
      const { rowCount } = await tx.query(
        `UPDATE client_contacts SET deleted_at = now(), updated_by = $3 WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL`,
        [contactId, id, req.auth!.user.id],
      );
      if (!rowCount) throw gone();
      await audit(req, tx, 'client.contact_deleted', id, { contactId });
      return loadContacts(tx, id);
    });
  });
}
