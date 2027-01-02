import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  recommendApplySchema,
  recommendRequestSchema,
  recommendUndoParamsSchema,
  weekStartSchema,
  type DraftPlace,
  type DraftUndoResult,
  type DraftWeek,
  type Recommendation,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { recommendOne, recommendWeek } from '../lib/auto-schedule.ts';
import { editableWeek, findWeek, personMeta } from '../lib/auto-sessions.ts';
import { HttpError } from '../lib/errors.ts';
import { checkDraftPerson, loadWeek } from './draft-weeks.ts';

/** One saved change: enough to put the draft session back, and to see whether somebody changed it since. */
type Saved = { id: string; kind: 'change' | 'add' | 'remove'; before: Slot | null; after: Slot | null };
type Slot = Omit<DraftPlace, 'staffName'>;
const slot = ({ staffName: _, ...p }: DraftPlace): Slot => p;
const sameSlot = (a: Slot, b: Slot) => a.staffId === b.staffId && a.date === b.date && a.start === b.start && a.minutes === b.minutes && a.location === b.location && a.room === b.room;

/**
 * Auto scheduling on a week's draft: look at the options, apply one, undo it. It changes draft sessions
 * only, never Clockify or a recurring session. `schedule.plan`, as the draft itself.
 */
export async function autoScheduleRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const plan = requirePermission(db, 'schedule.plan');
  const ws = config.clockify.workspaceIds;
  const audit = (req: FastifyRequest, tx: DbClient, action: Parameters<typeof writeAudit>[1]['action'], weekId: string, metadata: Record<string, unknown>) =>
    writeAudit(tx, { ...auditContext(req), action, outcome: 'success', entityType: 'schedule_weeks', entityId: weekId, metadata });

  /** The week, locked, when its draft can change and isn't being published right now. */
  async function lockWeek(tx: DbClient, weekStart: string) {
    const week = await editableWeek(tx, weekStart);
    const { rowCount } = await tx.query(`SELECT 1 FROM schedule_weeks WHERE id = $1 AND publishing_at > now() - interval '10 minutes'`, [week.id]);
    if (rowCount) throw new HttpError(409, 'publish_running', 'This week is being published. Wait a moment, then reload.');
    return week;
  }

  app.post('/api/schedule/weeks/:weekStart/recommend', { preHandler: plan }, async (req): Promise<Recommendation> => {
    const { weekStart } = z.object({ weekStart: weekStartSchema }).parse(req.params);
    const { person } = recommendRequestSchema.parse(req.body ?? {});
    return withTransaction(db, async (tx) => {
      const week = await findWeek(tx, weekStart);
      if (!week) throw new HttpError(404, 'no_week', 'There’s no draft for this week. Reload the page.');
      if (week.status === 'ready') throw new HttpError(409, 'week_ready', 'This week is marked ready. Move it back to draft to change it.');
      await checkDraftPerson(tx, ws, person);
      const r = await recommendWeek(tx, config, { week: { id: week.id, weekStart }, person });
      await audit(req, tx, 'schedule.recommendation_viewed', week.id, { weekStart, problems: r.problems, options: r.options.length, ...personMeta(person) });
      return r;
    });
  });

  /** Apply one option. It's worked out again: if the draft or anything it depends on changed since, it's refused. */
  app.post('/api/schedule/weeks/:weekStart/recommend/apply', { preHandler: plan }, async (req): Promise<DraftWeek> => {
    const { weekStart } = z.object({ weekStart: weekStartSchema }).parse(req.params);
    const { person, strategy, signature } = recommendApplySchema.parse(req.body);
    const userId = req.auth!.user.id;
    return withTransaction(db, async (tx) => {
      const week = await lockWeek(tx, weekStart);
      await checkDraftPerson(tx, ws, person);
      const option = await recommendOne(tx, config, strategy, { week: { id: week.id, weekStart }, person });
      if (option.signature !== signature || !option.changes.length) throw new HttpError(409, 'draft_changed', 'The schedule changed since this was worked out. Look at the new options.');
      const saved: Saved[] = [];
      const count = { change: 0, add: 0, remove: 0 };
      for (const c of option.changes) {
        const before = c.before && slot(c.before);
        const after = c.after && slot(c.after);
        let id = c.sessionId;
        if (c.kind === 'remove') await tx.query(`UPDATE draft_sessions SET deleted_at = now(), updated_by = $2 WHERE id = $1`, [id, userId]);
        else if (c.kind === 'change') await moveTo(tx, id!, after!, userId);
        else {
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, created_by, updated_by, standing_session_id)
             VALUES ($1, $2, $3, $4, $5, $6::time, $7, $8, $9, $10, $10, $11) RETURNING id`,
            [week.id, c.clientId, c.serviceId, after!.staffId, after!.date, after!.start, after!.minutes, after!.location, after!.room, userId, c.standingSessionId],
          );
          id = rows[0]!.id;
        }
        count[c.kind]++;
        saved.push({ id: id!, kind: c.kind, before, after });
      }
      const by = { client: person?.kind === 'client' ? person.id : null, staff: person?.kind === 'staff' ? person.id : null };
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO schedule_recommendations (week_id, strategy, client_id, staff_id, changes, created_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6) RETURNING id`,
        [week.id, strategy, by.client, by.staff, JSON.stringify(saved), userId],
      );
      await audit(req, tx, 'schedule.recommendation_applied', week.id, {
        weekStart, recommendationId: rows[0]!.id, strategy, changed: count.change, added: count.add, removed: count.remove, unsolved: option.unsolved.length, ...personMeta(person),
      });
      return (await loadWeek(tx, config, weekStart)).payload;
    });
  });

  const moveTo = (tx: DbClient, id: string, p: Slot, userId: string) =>
    tx.query(`UPDATE draft_sessions SET staff_id = $2, on_date = $3, start_time = $4::time, minutes = $5, location = $6, room = $7, publish_error = NULL, updated_by = $8 WHERE id = $1`, [
      id, p.staffId, p.date, p.start, p.minutes, p.location, p.room, userId,
    ]);

  /**
   * Put back what a recommendation changed. A session somebody changed by hand since, or that is in
   * Clockify now, stays as it is and is counted.
   */
  app.post('/api/schedule/weeks/:weekStart/recommend/:id/undo', { preHandler: plan }, async (req): Promise<DraftUndoResult> => {
    const { weekStart, id } = recommendUndoParamsSchema.parse(req.params);
    const userId = req.auth!.user.id;
    return withTransaction(db, async (tx) => {
      const week = await lockWeek(tx, weekStart);
      const { rows } = await tx.query<{ changes: Saved[]; newer: boolean }>(
        `SELECT r.changes, EXISTS (SELECT 1 FROM schedule_recommendations n WHERE n.week_id = r.week_id AND n.undone_at IS NULL AND n.deleted_at IS NULL AND n.created_at > r.created_at) AS newer
           FROM schedule_recommendations r WHERE r.id = $1 AND r.week_id = $2 AND r.undone_at IS NULL AND r.deleted_at IS NULL FOR UPDATE OF r`,
        [id, week.id],
      );
      const found = rows[0];
      // Undone newest first, so each one goes back to exactly what it changed.
      if (!found || found.newer) throw new HttpError(409, 'nothing_to_undo', 'This recommendation was undone already, or a newer one was used. Reload the page.');
      const { rows: now } = await tx.query<Slot & { id: string; deleted: boolean; published: boolean; again: boolean }>(
        `SELECT id, staff_id AS "staffId", to_char(on_date, 'YYYY-MM-DD') AS date, left(start_time::text, 5) AS start, minutes, location, room, deleted_at IS NOT NULL AS deleted, clockify_entry_id IS NOT NULL AS published,
                -- Its recurring session was added to the week again since: putting this one back would double it.
                EXISTS (SELECT 1 FROM draft_sessions x WHERE x.week_id = draft_sessions.week_id AND x.standing_session_id = draft_sessions.standing_session_id AND x.id <> draft_sessions.id AND x.deleted_at IS NULL) AS again
           FROM draft_sessions WHERE id = ANY($1::uuid[]) AND week_id = $2 FOR UPDATE`,
        [found.changes.map((c) => c.id), week.id],
      );
      let restored = 0;
      for (const c of found.changes) {
        const row = now.find((r) => r.id === c.id);
        const untouched = !!row && !row.published && (c.kind === 'remove' ? row.deleted && !row.again : !row.deleted && sameSlot(row, c.after!));
        if (!untouched) continue;
        if (c.kind === 'change') await moveTo(tx, c.id, c.before!, userId);
        else await tx.query(`UPDATE draft_sessions SET deleted_at = ${c.kind === 'add' ? 'now()' : 'NULL'}, updated_by = $2 WHERE id = $1`, [c.id, userId]);
        restored++;
      }
      await tx.query(`UPDATE schedule_recommendations SET undone_at = now(), undone_by = $2 WHERE id = $1`, [id, userId]);
      const kept = found.changes.length - restored;
      await audit(req, tx, 'schedule.recommendation_undone', week.id, { weekStart, recommendationId: id, restored, kept });
      return { ...(await loadWeek(tx, config, weekStart)).payload, restored, kept };
    });
  });
}
