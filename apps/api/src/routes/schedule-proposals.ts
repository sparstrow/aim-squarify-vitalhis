import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { nextMonday, proposalCreateSchema, proposalSessionInputSchema, sessionSetting, type ClientProposalResponse } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { addDaysIso, clientTakes, findClient, type AgreedClient } from '../lib/agreed-schedule.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { findOpenProposal, findProposal, loadProposalView, recommend } from '../lib/schedule-proposals.ts';

/**
 * Schedule Proposals (scheduling plan step 11b): a weekly schedule for a new client, recommended
 * and adjusted while drafting. Ours only. PHI: `schedule.plan` on every route; every read and
 * change audited with ids and counts only. Each returns `{ proposal }`.
 */

const idParams = z.object({ id: z.string().uuid() });
const sessionParams = z.object({ id: z.string().uuid(), sessionId: z.string().uuid() });

type ProposalAction = 'proposal.viewed' | 'proposal.created' | 'proposal.recommended' | 'proposal.session_changed';

export async function scheduleProposalRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const plan = requirePermission(db, 'schedule.plan');
  const audit = (req: FastifyRequest, tx: DbClient, action: ProposalAction, proposalId: string, metadata: Record<string, unknown>) =>
    writeAudit(tx, { ...auditContext(req), action, outcome: 'success', entityType: 'schedule_proposals', entityId: proposalId, metadata });

  /** Only a drafting version can change (proposed ones are frozen; 11c). */
  const drafting = (p: { version_status: string }) => {
    if (p.version_status !== 'drafting') throw new HttpError(409, 'not_drafting', 'This version was already proposed. Make a new version to change it.');
  };

  /** The service must be one the client takes; the therapist, active here. */
  const checkSession = async (tx: DbClient, client: AgreedClient, s: z.infer<typeof proposalSessionInputSchema>) => {
    const { rows } = await tx.query<{ name: string }>(`SELECT name FROM services WHERE id = $1 AND workspace_id = $2`, [s.serviceId, client.workspace_id]);
    if (!rows[0] || !(await clientTakes(tx, client.id, s.serviceId))) throw new HttpError(400, 'service_not_taken', 'The client doesn’t take this service. Add it to their services first.');
    if (s.staffId) {
      const { rowCount } = await tx.query(`SELECT 1 FROM staff WHERE id = $1 AND workspace_id = $2 AND active AND deleted_at IS NULL`, [s.staffId, client.workspace_id]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'This therapist is no longer active. Pick another.');
    }
    return sessionSetting(rows[0].name);
  };

  app.get('/api/clients/:id/proposal', { preHandler: plan }, async (req): Promise<ClientProposalResponse> => {
    const { id } = idParams.parse(req.params);
    const client = await findClient(db, config, id);
    const p = await findOpenProposal(db, id);
    if (!p) return { proposal: null };
    const proposal = await loadProposalView(db, config, client, p);
    await audit(req, db, 'proposal.viewed', p.id, { version: p.number, sessions: proposal.sessions.length });
    return { proposal };
  });

  app.post('/api/clients/:id/proposal', { preHandler: plan }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const body = proposalCreateSchema.parse(req.body ?? {});
    const weekOf = nextMonday(body.weekOf ?? addDaysIso(clinicToday(config.timeZone), 1));
    const result = await withTransaction(db, async (tx) => {
      const client = await findClient(tx, config, id, true);
      if (await findOpenProposal(tx, id)) throw new HttpError(409, 'proposal_open', 'This client already has a proposal in progress.');
      const {
        rows: [p],
      } = await tx.query<{ id: string }>(`INSERT INTO schedule_proposals (client_id, created_by, updated_by) VALUES ($1, $2, $2) RETURNING id`, [id, req.auth!.user.id]);
      await tx.query(`INSERT INTO schedule_proposal_versions (proposal_id, number, week_of, created_by) VALUES ($1, 1, $2, $3)`, [p!.id, weekOf, req.auth!.user.id]);
      await audit(req, tx, 'proposal.created', p!.id, { version: 1 });
      return { proposal: await loadProposalView(tx, config, client, (await findOpenProposal(tx, id))!) };
    });
    return reply.code(201).send(result);
  });

  /** Replace the drafting version's sessions with a recommended week. */
  app.post('/api/proposals/:id/recommend', { preHandler: plan }, async (req): Promise<ClientProposalResponse> => {
    const { id } = idParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const { proposal: p, client } = await findProposal(tx, config, id, true);
      drafting(p);
      const { sessions, notes } = await recommend(tx, config, client, p.week_of);
      await tx.query(`UPDATE schedule_proposal_sessions SET deleted_at = now() WHERE version_id = $1 AND deleted_at IS NULL`, [p.version_id]);
      for (const s of sessions) {
        await tx.query(
          `INSERT INTO schedule_proposal_sessions (version_id, weekday, start_time, end_time, service_id, staff_id, setting, location)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [p.version_id, s.weekday, s.start, s.end, s.serviceId, s.staffId, s.setting, s.location],
        );
      }
      await tx.query(`UPDATE schedule_proposal_versions SET notes = $2 WHERE id = $1`, [p.version_id, JSON.stringify(notes)]);
      const proposal = await loadProposalView(tx, config, client, { ...p, notes });
      await audit(req, tx, 'proposal.recommended', p.id, {
        version: p.number,
        sessions: sessions.length,
        goals: proposal.goals.length,
        goalsMet: proposal.goals.filter((g) => g.met).length,
      });
      return { proposal };
    });
  });

  app.post('/api/proposals/:id/sessions', { preHandler: plan }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const s = proposalSessionInputSchema.parse(req.body);
    const result = await withTransaction(db, async (tx) => {
      const { proposal: p, client } = await findProposal(tx, config, id, true);
      drafting(p);
      const setting = await checkSession(tx, client, s);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO schedule_proposal_sessions (version_id, weekday, start_time, end_time, service_id, staff_id, setting, location)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [p.version_id, s.weekday, s.start, s.end, s.serviceId, s.staffId, setting, s.location],
      );
      await audit(req, tx, 'proposal.session_changed', p.id, { change: 'added', sessionId: rows[0]!.id });
      return { proposal: await loadProposalView(tx, config, client, p) };
    });
    return reply.code(201).send(result);
  });

  app.put('/api/proposals/:id/sessions/:sessionId', { preHandler: plan }, async (req): Promise<ClientProposalResponse> => {
    const { id, sessionId } = sessionParams.parse(req.params);
    const s = proposalSessionInputSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const { proposal: p, client } = await findProposal(tx, config, id, true);
      drafting(p);
      const setting = await checkSession(tx, client, s);
      const { rowCount } = await tx.query(
        `UPDATE schedule_proposal_sessions SET weekday = $3, start_time = $4, end_time = $5, service_id = $6, staff_id = $7, setting = $8, location = $9
          WHERE id = $1 AND version_id = $2 AND deleted_at IS NULL`,
        [sessionId, p.version_id, s.weekday, s.start, s.end, s.serviceId, s.staffId, setting, s.location],
      );
      if (!rowCount) throw new HttpError(404, 'not_found', 'This session is no longer in the proposal. Reload the page.');
      await audit(req, tx, 'proposal.session_changed', p.id, { change: 'updated', sessionId });
      return { proposal: await loadProposalView(tx, config, client, p) };
    });
  });

  app.delete('/api/proposals/:id/sessions/:sessionId', { preHandler: plan }, async (req): Promise<ClientProposalResponse> => {
    const { id, sessionId } = sessionParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const { proposal: p, client } = await findProposal(tx, config, id, true);
      drafting(p);
      const { rowCount } = await tx.query(`UPDATE schedule_proposal_sessions SET deleted_at = now() WHERE id = $1 AND version_id = $2 AND deleted_at IS NULL`, [
        sessionId,
        p.version_id,
      ]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'This session is no longer in the proposal. Reload the page.');
      await audit(req, tx, 'proposal.session_changed', p.id, { change: 'removed', sessionId });
      return { proposal: await loadProposalView(tx, config, client, p) };
    });
  });
}
