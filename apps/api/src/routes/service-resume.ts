import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, resumeSessionsSchema, servicePauseResumeSchema, type PublishError, type ResumePreview, type ResumeSessionsResult } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import type { ClockifyClient } from '../clockify/client.ts';
import type { Jobs } from '../jobs/index.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAllPermissions, requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { publishWeek } from '../lib/auto-sessions.ts';
import { findAnyPause, missingAfterPause, type MissingSession } from '../lib/service-resume.ts';
import { fetchStatusOptions } from '../lib/session-status.ts';

/**
 * Resuming a paused service: which sessions are missing (before saving), and making them (after).
 * The cancelled ones get their usual status back through the bulk edit, like the pause cancelled them.
 */

const params = z.object({ id: z.uuid(), serviceId: z.uuid(), pauseId: z.uuid() });

export async function serviceResumeRoutes(
  app: FastifyInstance,
  { config, db, jobs = null, clockify = null }: { config: Config; db: Db; jobs?: Pick<Jobs, 'requestClockifySync'> | null; clockify?: ClockifyClient | null },
) {
  const base = '/api/clients/:id/services/:serviceId/pauses/:pauseId';

  /** The client, in one of our workspaces. */
  async function findClient(id: string) {
    const { rows } = await db.query<{ workspace_id: string }>(`SELECT workspace_id FROM clients WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`, [id, config.clockify.workspaceIds]);
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This client no longer exists.');
    return rows[0];
  }

  app.post(`${base}/resume-preview`, { preHandler: requirePermission(db, 'clients.edit') }, async (req): Promise<ResumePreview> => {
    const { id, serviceId, pauseId } = params.parse(req.params);
    const { on } = servicePauseResumeSchema.parse(req.body);
    const client = await findClient(id);
    const { sessions, through } = await missingAfterPause(db, config, id, serviceId, pauseId, on);
    const granted = req.auth!.user.permissions;
    // Clockify not answering only means the cancelled ones have to be put back by hand.
    const usual = clockify && config.clockify.statusFieldId && sessions.some((s) => s.how === 'restore')
      ? await fetchStatusOptions(clockify, client.workspace_id, config.clockify.statusFieldId).then((o) => o.defaultValue, () => null)
      : null;
    await writeAudit(db, {
      ...auditContext(req),
      action: 'client.resume_previewed',
      outcome: 'success',
      entityType: 'clients',
      entityId: id,
      metadata: { serviceId, pauseId, sessions: sessions.length },
    });
    return {
      sessions: sessions.map(({ weekId: _week, minutes: _minutes, start: _start, room: _room, ...s }) => s),
      through,
      canMake: !!clockify && can(granted, 'schedule.plan') && can(granted, 'schedule.publish'),
      canRestore: !!usual && can(granted, 'appointments.edit'),
      restoreStatus: usual,
    };
  });

  /** Make the missing recurring sessions that were ticked: in Clockify for a published week, else in its draft. */
  app.post(`${base}/sessions`, { preHandler: requireAllPermissions(db, ['clients.edit', 'schedule.plan', 'schedule.publish']) }, async (req): Promise<ResumeSessionsResult> => {
    const { id, serviceId, pauseId } = params.parse(req.params);
    const { sessions: asked } = resumeSessionsSchema.parse(req.body);
    if (!clockify) throw new HttpError(409, 'not_configured', 'Clockify isn’t connected, so the sessions can’t be made.');
    await findClient(id);
    const userId = req.auth!.user.id;

    const weeks = await withTransaction(db, async (tx) => {
      // One at a time per client, so pressing it twice makes nothing twice.
      await tx.query(`SELECT 1 FROM clients WHERE id = $1 FOR UPDATE`, [id]);
      const pause = await findAnyPause(tx, id, serviceId, pauseId);
      if (!pause.back || pause.service_ended) throw new HttpError(409, 'still_paused', 'This service is still paused. Resume it first.');
      // Looked up again: only what is still missing, from the first day back.
      const { sessions } = await missingAfterPause(tx, config, id, serviceId, pauseId, pause.back);
      const wanted = new Set(asked.map((s) => `standing:${s.standingSessionId}:${s.date}`));
      const out = new Map<string, { weekStart: string; draftIds: string[]; toDraft: boolean }>();
      const insert = async (s: MissingSession) => {
        const { rows } = await tx.query<{ id: string; week_start: string }>(
          `INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7::time, $8, $9, $10, $11, $11)
           RETURNING id, (SELECT to_char(week_start, 'YYYY-MM-DD') FROM schedule_weeks WHERE id = $1) AS week_start`,
          [s.weekId, s.standingSessionId, id, serviceId, s.staffId, s.date, s.start, s.minutes, s.location, s.room, userId],
        );
        const week = out.get(s.weekId!) ?? { weekStart: rows[0]!.week_start, draftIds: [], toDraft: s.toDraft };
        week.draftIds.push(rows[0]!.id);
        out.set(s.weekId!, week);
      };
      for (const s of sessions) if (s.how === 'make' && !s.blocked && wanted.has(s.key)) await insert(s);
      return [...out.values()];
    });

    let created = 0;
    let failed = 0;
    let drafted = 0;
    const errors = new Set<PublishError | 'publish_running'>();
    for (const w of weeks) {
      if (w.toDraft) {
        drafted += w.draftIds.length;
        continue;
      }
      try {
        const r = await publishWeek(db, config, clockify, w.weekStart, auditContext(req), { allowed: ['published'], ids: w.draftIds });
        created += r.created + r.matched;
        failed += r.failed;
        for (const code of r.errors.keys()) errors.add(code);
      } catch (err) {
        // The week is being published right now: they stay in it, to publish after.
        if (!(err instanceof HttpError)) throw err;
        failed += w.draftIds.length;
        errors.add('publish_running');
      }
    }
    await writeAudit(db, {
      ...auditContext(req),
      action: 'client.resume_sessions_made',
      outcome: failed && !created && !drafted ? 'failure' : 'success',
      entityType: 'clients',
      entityId: id,
      metadata: { serviceId, pauseId, asked: asked.length, created, drafted, failed, ...(errors.size ? { reasons: [...errors] } : {}) },
    });
    if (created && jobs) {
      await jobs.requestClockifySync(userId, { delaySeconds: 20 }).catch((err: Error) => req.log.warn({ err: { message: err.message } }, 'clockify: could not queue a sync after resuming a service'));
    }
    return { created, drafted, failed };
  });
}
