import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  nextMonday,
  proposalCreateSchema,
  proposalAcceptSchema,
  proposalReplySchema,
  proposalSessionInputSchema,
  proposalProposeSchema,
  proposalSpotSchema,
  sessionSetting,
  type ClientProposalResponse,
  type ProposalAccepted,
  type ProposalProposeCheck,
  type ProposalSpotCheck,
  type ProposalStatus,
  type ProposalList,
  type ProposalListStatus,
  type ScheduleProposal,
  mondayOfWeek,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { addDaysIso, clientTakes, findClient, nextWeekday, type AgreedClient } from '../lib/agreed-schedule.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { loadClinicSettings, loadNameRules } from '../lib/clinic-settings.ts';
import { clientExcluded, isExcluded } from '../lib/exclusions.ts';
import { genderBlocked, isGenderBlocked } from '../lib/gender-rule.ts';
import { checkSpot, findOpenProposal, findProposal, heldForOthers, loadProposalView, recommend } from '../lib/schedule-proposals.ts';
import { isoWeekday, toMin } from '../lib/slot-finder.ts';

/**
 * Schedule Proposals (scheduling plan step 11b): a weekly schedule for a new client, recommended
 * and adjusted while drafting. Ours only. PHI: `schedule.plan` on every route; every read and
 * change audited with ids and counts only. Each returns `{ proposal }`.
 */

const idParams = z.object({ id: z.string().uuid() });
const sessionParams = z.object({ id: z.string().uuid(), sessionId: z.string().uuid() });

type ProposalAction =
  | 'proposal.viewed'
  | 'proposal.created'
  | 'proposal.recommended'
  | 'proposal.session_changed'
  | 'proposal.spot_checked'
  | 'proposal.proposed'
  | 'proposal.holds_checked'
  | 'proposal.reply_recorded'
  | 'proposal.version_created'
  | 'proposal.withdrawn'
  | 'proposal.deleted'
  | 'proposal.accepted';

/** How many other clients a proposal names: whose sessions are in a therapist's way. */
const othersNamed = (p: ScheduleProposal) => {
  const n = new Set(p.sessions.flatMap((s) => s.inTheWay.flatMap((x) => x.clientId ?? []))).size;
  return n ? { clients: n } : {};
};

/** SQL text: some version of proposal `p` was marked as proposed, so the family may have it. */
const OFFERED = `EXISTS (SELECT 1 FROM schedule_proposal_versions o WHERE o.proposal_id = p.id AND o.proposed_at IS NOT NULL)`;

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
    const rules = await loadNameRules(tx);
    const { rows } = await tx.query<{ name: string }>(`SELECT name FROM services WHERE id = $1 AND workspace_id = $2`, [s.serviceId, client.workspace_id]);
    if (!rows[0] || !(await clientTakes(tx, client.id, s.serviceId))) throw new HttpError(400, 'service_not_taken', 'The client doesn’t take this service. Add it to their services first.');
    if (s.staffId) {
      const { rowCount } = await tx.query(`SELECT 1 FROM staff WHERE id = $1 AND workspace_id = $2 AND active AND deleted_at IS NULL`, [s.staffId, client.workspace_id]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'This therapist is no longer active. Pick another.');
    }
    return sessionSetting(rows[0].name, [], rules);
  };

  /** With no open proposal: how the client's last one ended. */
  const loadLast = async (q: DbClient, clientId: string): Promise<ClientProposalResponse['last']> => {
    const { rows } = await q.query<{ id: string; status: ProposalStatus; number: number; start_date: string | null; offered: boolean; updated_at: Date }>(
      `SELECT p.id, p.status, v.number, to_char(v.start_date, 'YYYY-MM-DD') AS start_date, p.updated_at, ${OFFERED} AS offered
         FROM schedule_proposals p
         JOIN LATERAL (SELECT number, start_date FROM schedule_proposal_versions WHERE proposal_id = p.id ORDER BY number DESC LIMIT 1) v ON true
        WHERE p.client_id = $1 AND p.deleted_at IS NULL ORDER BY p.created_at DESC LIMIT 1`,
      [clientId],
    );
    const r = rows[0];
    return r ? { id: r.id, canDelete: !r.offered, status: r.status, version: r.number, startDate: r.start_date, at: r.updated_at.toISOString() } : null;
  };

  app.get('/api/clients/:id/proposal', { preHandler: plan }, async (req): Promise<ClientProposalResponse> => {
    const { id } = idParams.parse(req.params);
    const client = await findClient(db, config, id);
    const p = await findOpenProposal(db, id);
    if (!p) {
      const last = await loadLast(db, id);
      if (last) await audit(req, db, 'proposal.viewed', last.id, { version: last.version, sessions: 0 });
      return { proposal: null, last };
    }
    const proposal = await loadProposalView(db, config, client, p);
    await audit(req, db, 'proposal.viewed', p.id, { version: p.number, sessions: proposal.sessions.length, ...othersNamed(proposal) });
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
          `INSERT INTO schedule_proposal_sessions (version_id, weekday, start_time, end_time, service_id, staff_id, setting, location, every_weeks)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [p.version_id, s.weekday, s.start, s.end, s.serviceId, s.staffId, s.setting, s.location, s.everyWeeks],
        );
      }
      await tx.query(`UPDATE schedule_proposal_versions SET notes = $2 WHERE id = $1`, [p.version_id, JSON.stringify(notes)]);
      const proposal = await loadProposalView(tx, config, client, { ...p, notes });
      await audit(req, tx, 'proposal.recommended', p.id, {
        version: p.number,
        sessions: sessions.length,
        goals: proposal.goals.length,
        goalsMet: proposal.goals.filter((g) => g.met).length,
        toSort: proposal.sessions.filter((s) => s.weekly === 'sort').length,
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
        `INSERT INTO schedule_proposal_sessions (version_id, weekday, start_time, end_time, service_id, staff_id, setting, every_weeks)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [p.version_id, s.weekday, s.start, s.end, s.serviceId, s.staffId, setting, s.everyWeeks],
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
        `UPDATE schedule_proposal_sessions SET weekday = $3, start_time = $4, end_time = $5, service_id = $6, staff_id = $7, setting = $8, every_weeks = $9, cant_do = false,
                location = CASE WHEN service_id = $6 THEN location END
          WHERE id = $1 AND version_id = $2 AND deleted_at IS NULL`,
        [sessionId, p.version_id, s.weekday, s.start, s.end, s.serviceId, s.staffId, setting, s.everyWeeks],
      );
      if (!rowCount) throw new HttpError(404, 'not_found', 'This session is no longer in the proposal. Reload the page.');
      await audit(req, tx, 'proposal.session_changed', p.id, { change: 'updated', sessionId });
      return { proposal: await loadProposalView(tx, config, client, p) };
    });
  });

  /** While a session is dragged: what would be in its way there. Other clients aren't named. */
  app.post('/api/proposals/:id/sessions/:sessionId/check', { preHandler: plan }, async (req): Promise<ProposalSpotCheck> => {
    const { id, sessionId } = sessionParams.parse(req.params);
    const spot = proposalSpotSchema.parse(req.body);
    const { proposal: p, client } = await findProposal(db, config, id);
    drafting(p);
    const session = await checkSpot(db, config, client, p, sessionId, spot);
    if (!session) throw new HttpError(404, 'not_found', 'This session is no longer in the proposal. Reload the page.');
    await audit(req, db, 'proposal.spot_checked', p.id, { sessionId });
    return { session: { ...session, inTheWay: session.inTheWay.map((x) => ({ ...x, clientId: null, clientName: null })) } };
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

  // ─── 11c: propose, reply, versions ───

  /** Which of its therapists' times are on hold for another client, to ask about before proposing. */
  app.post('/api/proposals/:id/propose-check', { preHandler: plan }, async (req): Promise<ProposalProposeCheck> => {
    const { id } = idParams.parse(req.params);
    const { proposal: p } = await findProposal(db, config, id);
    drafting(p);
    const held = await heldForOthers(db, config, p);
    await audit(req, db, 'proposal.holds_checked', p.id, { version: p.number, held: held.length, clients: new Set(held.map((h) => h.clientId)).size });
    return { held };
  });

  /** Freeze the drafting version as proposed, and hold its slots for the therapists. */
  app.post('/api/proposals/:id/propose', { preHandler: plan }, async (req): Promise<ClientProposalResponse> => {
    const { id } = idParams.parse(req.params);
    const { anyway } = proposalProposeSchema.parse(req.body ?? {});
    return withTransaction(db, async (tx) => {
      // One at a time: two schedules proposed at the same moment each see the other's holds.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('proposal-holds'))`);
      const { proposal: p, client } = await findProposal(tx, config, id, true);
      drafting(p);
      const { rows } = await tx.query<{ n: number; open: number }>(
        `SELECT count(*)::int AS n, count(*) FILTER (WHERE staff_id IS NULL)::int AS open FROM schedule_proposal_sessions WHERE version_id = $1 AND deleted_at IS NULL`,
        [p.version_id],
      );
      if (!rows[0]!.n) throw new HttpError(409, 'no_sessions', 'Add at least one session before proposing.');
      if (rows[0]!.open) throw new HttpError(409, 'missing_therapist', 'Pick a therapist for every session before proposing.');
      const held = await heldForOthers(tx, config, p);
      if (held.length && !anyway) throw new HttpError(409, 'times_on_hold', 'A therapist’s time in this schedule is on hold for another client.');
      const { proposalHoldDays } = await loadClinicSettings(tx);
      const holdUntil = addDaysIso(clinicToday(config.timeZone), proposalHoldDays);
      await tx.query(`UPDATE schedule_proposal_versions SET status = 'proposed', proposed_at = now(), proposed_by = $2 WHERE id = $1`, [p.version_id, req.auth!.user.id]);
      await tx.query(`UPDATE schedule_proposals SET status = 'proposed', hold_until = $2, updated_by = $3 WHERE id = $1`, [p.id, holdUntil, req.auth!.user.id]);
      await audit(req, tx, 'proposal.proposed', p.id, { version: p.number, sessions: rows[0]!.n, holdDays: proposalHoldDays, ...(held.length ? { held: held.length } : {}) });
      return { proposal: await loadProposalView(tx, config, client, (await findOpenProposal(tx, client.id))!) };
    });
  });

  /** The family's reply: changes requested (with the sessions they can't do) or declined. Ends the hold. */
  app.post('/api/proposals/:id/reply', { preHandler: plan }, async (req): Promise<ClientProposalResponse> => {
    const { id } = idParams.parse(req.params);
    const body = proposalReplySchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const { proposal: p, client } = await findProposal(tx, config, id, true);
      if (p.version_status !== 'proposed') throw new HttpError(409, 'not_proposed', 'This version isn’t waiting for a reply. Reload the page.');
      const marked = body.cantDo.length
        ? (
            await tx.query(`UPDATE schedule_proposal_sessions SET cant_do = true WHERE version_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL`, [
              p.version_id,
              body.cantDo,
            ])
          ).rowCount
        : 0;
      await tx.query(`UPDATE schedule_proposal_versions SET status = $2, reply_at = now(), reply_by = $3, reply_note = $4 WHERE id = $1`, [
        p.version_id,
        body.reply,
        req.auth!.user.id,
        body.note,
      ]);
      await tx.query(`UPDATE schedule_proposals SET status = $2, hold_until = NULL, updated_by = $3 WHERE id = $1`, [p.id, body.reply, req.auth!.user.id]);
      // The note is the family's words: never in the audit log.
      await audit(req, tx, 'proposal.reply_recorded', p.id, { version: p.number, reply: body.reply, sessionsMarked: marked ?? 0, note: !!body.note });
      const open = await findOpenProposal(tx, client.id);
      return { proposal: open ? await loadProposalView(tx, config, client, open) : null };
    });
  });

  /** After changes were requested: a new drafting version, a copy of the last one to adjust. */
  app.post('/api/proposals/:id/versions', { preHandler: plan }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const result = await withTransaction(db, async (tx) => {
      const { proposal: p, client } = await findProposal(tx, config, id, true);
      if (p.status !== 'changes_requested') throw new HttpError(409, 'not_changes_requested', 'A new version can be made once the family asks for changes.');
      const weekOf = nextMonday(addDaysIso(clinicToday(config.timeZone), 1));
      const {
        rows: [v],
      } = await tx.query<{ id: string }>(
        `INSERT INTO schedule_proposal_versions (proposal_id, number, week_of, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
        [p.id, p.number + 1, weekOf, req.auth!.user.id],
      );
      // Sessions they couldn't do keep the flag until they're changed.
      await tx.query(
        `INSERT INTO schedule_proposal_sessions (version_id, weekday, start_time, end_time, service_id, staff_id, setting, location, cant_do, every_weeks)
         SELECT $2, weekday, start_time, end_time, service_id, staff_id, setting, location, cant_do, every_weeks
           FROM schedule_proposal_sessions WHERE version_id = $1 AND deleted_at IS NULL`,
        [p.version_id, v!.id],
      );
      await tx.query(`UPDATE schedule_proposals SET status = 'drafting', updated_by = $2 WHERE id = $1`, [p.id, req.auth!.user.id]);
      await audit(req, tx, 'proposal.version_created', p.id, { version: p.number + 1 });
      return { proposal: await loadProposalView(tx, config, client, (await findOpenProposal(tx, client.id))!) };
    });
    return reply.code(201).send(result);
  });

  app.post('/api/proposals/:id/withdraw', { preHandler: plan }, async (req): Promise<ClientProposalResponse> => {
    const { id } = idParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const { proposal: p } = await findProposal(tx, config, id, true);
      await tx.query(`UPDATE schedule_proposal_versions SET status = 'withdrawn' WHERE id = $1 AND status IN ('drafting', 'proposed')`, [p.version_id]);
      await tx.query(`UPDATE schedule_proposals SET status = 'withdrawn', hold_until = NULL, updated_by = $2 WHERE id = $1`, [p.id, req.auth!.user.id]);
      await audit(req, tx, 'proposal.withdrawn', p.id, { version: p.number });
      return { proposal: null };
    });
  });

  /** Delete one the family never got (soft delete), open or withdrawn. One that was offered stays on record. */
  app.delete('/api/proposals/:id', { preHandler: plan }, async (req): Promise<ClientProposalResponse> => {
    const { id } = idParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ client_id: string }>(
        `SELECT p.client_id FROM schedule_proposals p JOIN clients c ON c.id = p.client_id
          WHERE p.id = $1 AND p.deleted_at IS NULL AND c.deleted_at IS NULL AND c.workspace_id = ANY($2::text[]) FOR UPDATE OF p`,
        [id, config.clockify.workspaceIds],
      );
      if (!rows[0]) throw new HttpError(404, 'not_found', 'This proposal no longer exists. Reload the page.');
      // Read after the lock: it may have been marked as proposed a moment ago.
      const {
        rows: [p],
      } = await tx.query<{ offered: boolean; version: number; sessions: number }>(
        `SELECT ${OFFERED} AS offered, (SELECT max(number)::int FROM schedule_proposal_versions WHERE proposal_id = p.id) AS version,
                (SELECT count(*)::int FROM schedule_proposal_sessions ps JOIN schedule_proposal_versions v ON v.id = ps.version_id
                  WHERE v.proposal_id = p.id AND ps.deleted_at IS NULL) AS sessions
           FROM schedule_proposals p WHERE p.id = $1`,
        [id],
      );
      if (p!.offered) throw new HttpError(409, 'already_proposed', 'This was marked as proposed, so it stays on record. Withdraw it instead. Reload the page.');
      await tx.query(`UPDATE schedule_proposals SET deleted_at = now(), updated_by = $2 WHERE id = $1`, [id, req.auth!.user.id]);
      await audit(req, tx, 'proposal.deleted', id, { version: p!.version, sessions: p!.sessions });
      return { proposal: null, last: await loadLast(tx, rows[0].client_id) };
    });
  });

  /**
   * The proposals page: every client with a proposal (its latest), and active clients waiting for a
   * schedule (a weekly goal that hasn't ended, no standing sessions, no proposal).
   */
  app.get('/api/schedule-proposals', { preHandler: plan }, async (req): Promise<ProposalList> => {
    const ws = config.clockify.workspaceIds;
    const today = clinicToday(config.timeZone);
    const { rows } = await db.query<{
      client_id: string;
      name: string;
      proposal_id: string | null;
      status: string | null;
      number: number | null;
      sessions: number;
      hold_until: string | null;
      updated_at: Date | null;
    }>(
      `SELECT c.id AS client_id, c.name, p.id AS proposal_id, p.status, v.number,
              coalesce((SELECT count(*)::int FROM schedule_proposal_sessions ps WHERE ps.version_id = v.id AND ps.deleted_at IS NULL), 0) AS sessions,
              to_char(p.hold_until, 'YYYY-MM-DD') AS hold_until, p.updated_at
         FROM clients c
         LEFT JOIN LATERAL (
           SELECT * FROM schedule_proposals sp WHERE sp.client_id = c.id AND sp.deleted_at IS NULL ORDER BY sp.created_at DESC LIMIT 1
         ) p ON true
         LEFT JOIN LATERAL (
           SELECT * FROM schedule_proposal_versions sv WHERE sv.proposal_id = p.id ORDER BY sv.number DESC LIMIT 1
         ) v ON true
        WHERE c.workspace_id = ANY($1::text[]) AND c.deleted_at IS NULL
          AND (p.id IS NOT NULL OR (
                c.care_status IN ('new', 'active') AND NOT c.archived
            AND EXISTS (SELECT 1 FROM client_goals g WHERE g.client_id = c.id AND g.deleted_at IS NULL AND (g.ends_on IS NULL OR g.ends_on >= $2::date))
            AND NOT EXISTS (SELECT 1 FROM standing_sessions s WHERE s.client_id = c.id AND s.deleted_at IS NULL AND (s.ends_on IS NULL OR s.ends_on >= $2::date))))
        ORDER BY lower(c.name)`,
      [ws, today],
    );
    const items = rows.map((r) => ({
      clientId: r.client_id,
      clientName: r.name,
      status: (r.status ?? 'needs_schedule') as ProposalListStatus,
      proposalId: r.proposal_id,
      version: r.number,
      sessions: r.sessions,
      holdUntil: r.status === 'proposed' ? r.hold_until : null,
      updatedAt: r.updated_at?.toISOString() ?? null,
    }));
    await writeAudit(db, {
      ...auditContext(req),
      action: 'proposal.list_viewed',
      outcome: 'success',
      entityType: 'clockify_workspace',
      entityId: ws[0] ?? null,
      metadata: { items: items.length },
    });
    return { items };
  });

  // ─── 11d: accept ───

  /** A proposed version, checked again as if it started on this date (nothing is saved). */
  async function acceptable(tx: DbClient, id: string, startDate: string, lock: boolean) {
    const { proposal: p, client } = await findProposal(tx, config, id, lock);
    if (p.version_status !== 'proposed') throw new HttpError(409, 'not_proposed', 'Only a proposed schedule can be accepted. Reload the page.');
    if (startDate < clinicToday(config.timeZone)) throw new HttpError(400, 'start_in_past', 'Pick a start date from today on.');
    const monday = addDaysIso(startDate, 1 - isoWeekday(startDate));
    return { p, client, view: await loadProposalView(tx, config, client, { ...p, week_of: monday }, startDate) };
  }

  /** Re-runs every check from the start date, so the dialog can show what no longer fits. */
  app.post('/api/proposals/:id/accept-check', { preHandler: plan }, async (req): Promise<ClientProposalResponse> => {
    const { id } = idParams.parse(req.params);
    const { startDate } = proposalAcceptSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const { p, view } = await acceptable(tx, id, startDate, false);
      await audit(req, tx, 'proposal.viewed', p.id, { version: p.number, sessions: view.sessions.length, ...othersNamed(view) });
      return { proposal: view };
    });
  });

  /**
   * Accept: in one transaction, a standing session per session from the start date (as if entered on
   * the profile), holds ended, the proposal Accepted. Nothing goes to Clockify here: weekly drafts
   * pick the standing sessions up from the start date.
   */
  app.post('/api/proposals/:id/accept', { preHandler: plan }, async (req): Promise<ProposalAccepted> => {
    const { id } = idParams.parse(req.params);
    const { startDate } = proposalAcceptSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const { p, client, view } = await acceptable(tx, id, startDate, true);
      for (const s of view.sessions) {
        if (!s.staffId) throw new HttpError(409, 'missing_therapist', 'Every session needs a therapist.');
        if (await isExcluded(tx, s.staffId, client.id)) throw clientExcluded();
        if (await isGenderBlocked(tx, s.staffId, client.id)) throw genderBlocked();
      }
      for (const s of view.sessions) {
        const minutes = toMin(s.end) - toMin(s.start);
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on, created_by, updated_by, every_weeks, anchor_week)
           VALUES ($1, $2, $3, $4, $5::time, $6, $7, $8, $9, $9, $10, $11) RETURNING id`,
          [client.id, s.serviceId, s.staffId, s.weekday, s.start, minutes, s.location, startDate, req.auth!.user.id, s.everyWeeks, s.everyWeeks === 2 ? mondayOfWeek(nextWeekday(startDate, s.weekday)) : null],
        );
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'client.standing_session_created',
          outcome: 'success',
          entityType: 'clients',
          entityId: client.id,
          metadata: { standingSessionId: rows[0]!.id, serviceId: s.serviceId, staffId: s.staffId, proposalId: p.id },
        });
      }
      await tx.query(`UPDATE schedule_proposal_versions SET status = 'accepted', reply_at = now(), reply_by = $2, start_date = $3 WHERE id = $1`, [
        p.version_id,
        req.auth!.user.id,
        startDate,
      ]);
      await tx.query(`UPDATE schedule_proposals SET status = 'accepted', hold_until = NULL, updated_by = $2 WHERE id = $1`, [p.id, req.auth!.user.id]);
      await audit(req, tx, 'proposal.accepted', p.id, { version: p.number, standingSessions: view.sessions.length, startDate });
      return { standingSessions: view.sessions.length, startDate };
    });
  });
}
