import type { FastifyInstance } from 'fastify';
import { clientAvailableAt, clientAwayAt, closedAt, goTogether, isAssistantService, isSupervisionService, sessionSetting, slotFinderQuerySchema, type SlotFinderOptions, type SlotFinderResult } from '@vitalhis/shared';
import { loadNameRules } from '../lib/clinic-settings.ts';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { addDaysIso, clientTakes } from '../lib/agreed-schedule.ts';
import { loadClientTimeOff } from '../lib/client-time-off.ts';
import { loadClientAvailability } from '../lib/client-availability.ts';
import { clinicInstant } from '../lib/clinic-time.ts';
import { slotGrouping } from '../lib/draft-checks.ts';
import { loadClosedDays } from '../lib/holidays.ts';
import { noRoomFree } from './locations.ts';
import { evaluateSlot, isoWeekday, toMin, type SlotClient } from '../lib/slot-finder.ts';

/**
 * Slot Finder (scheduling plan step 10): who can take this slot? Read-only. Every active therapist
 * is checked with the booking rules (the shared `availabilityConflict`, setting, booking status,
 * clients to avoid) plus services offered, sessions already booked then and their weekly maximum.
 * Needs schedule.plan. When a client is chosen it reads that client's data, so the search is
 * audited (ids and counts only); that includes dyad offers, which name the other client.
 */

export async function slotFinderRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;

  const plan = requirePermission(db, 'schedule.plan');

  /** The pickers. Client names are PHI: audited with counts only. */
  app.get('/api/slot-finder/options', { preHandler: plan }, async (req): Promise<SlotFinderOptions> => {
    const { rows: services } = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM services WHERE workspace_id = ANY($1::text[]) AND kind = 'client' AND active ORDER BY lower(name)`,
      [ws],
    );
    const { rows: clients } = await db.query<{ id: string; name: string; projectId: string }>(
      `SELECT id, name, clockify_project_id AS "projectId" FROM clients
        WHERE workspace_id = ANY($1::text[]) AND deleted_at IS NULL AND NOT archived ORDER BY lower(name)`,
      [ws],
    );
    const { rows: locations } = await db.query<{ name: string; value: string }>(
      `SELECT name, clockify_value AS value FROM locations WHERE deleted_at IS NULL ORDER BY lower(name)`,
    );
    const { rows: weeks } = await db.query<{ w: string }>(
      `SELECT to_char(week_start, 'YYYY-MM-DD') AS w FROM schedule_weeks WHERE status = 'draft' AND deleted_at IS NULL ORDER BY week_start`,
    );
    await writeAudit(db, {
      ...auditContext(req),
      action: 'slot_finder.options_viewed',
      outcome: 'success',
      entityType: 'clockify_workspace',
      entityId: ws[0] ?? null,
      metadata: { clients: clients.length, services: services.length },
    });
    return { services, clients, locations, draftWeeks: weeks.map((r) => r.w) };
  });

  app.post('/api/slot-finder', { preHandler: plan }, async (req): Promise<SlotFinderResult> => {
    const rules = await loadNameRules(db);
    const q = slotFinderQuerySchema.parse(req.body);
    const allDates = Array.from({ length: q.weeks }, (_, i) => addDaysIso(q.date, 7 * i));
    const startMin = toMin(q.start);
    const endMin = toMin(q.end);

    const closedDays = await loadClosedDays(db, allDates[0]!, allDates[allDates.length - 1]!);
    const dates: string[] = [];
    const closed: SlotFinderResult['closed'] = [];
    for (const d of allDates) {
      const hit = closedAt(closedDays, { date: d, startMin, endMin }, q.location);
      if (hit) closed.push({ date: d, name: hit.name });
      else dates.push(d);
    }

    let client: (SlotClient & { name: string }) | undefined;
    if (q.clientId) {
      ({
        rows: [client],
      } = await db.query(`SELECT id, name, workspace_id, clockify_project_id FROM clients WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`, [
        q.clientId,
        ws,
      ]));
      if (!client) throw new HttpError(404, 'not_found', 'This client no longer exists. Pick another.');
    }

    if (!dates.length) {
      const {
        rows: [service],
      } = await db.query<{ id: string; name: string }>(`SELECT id, name FROM services WHERE id = $1 AND workspace_id = ANY($2::text[])`, [q.serviceId, ws]);
      if (!service) throw new HttpError(404, 'not_found', 'This service no longer exists. Pick another.');
      const setting = sessionSetting(service.name, [], rules);
      let clientNotes: SlotFinderResult['client'] = null;
      if (client) {
        clientNotes = {
          id: client.id,
          name: client.name,
          takesService: await clientTakes(db, client.id, service.id),
          away: [],
          outside: [],
          booked: [],
          grouping: [],
        };
        await writeAudit(db, {
          ...auditContext(req),
          action: 'slot_finder.searched',
          outcome: 'success',
          entityType: 'client',
          entityId: client.id,
          metadata: { days: 0, closed: closed.length, fits: 0, almost: 0, dyads: 0 },
        });
      }
      return { dates: [], closed, service: { id: service.id, name: service.name, setting }, client: clientNotes, noRoom: [], candidates: [] };
    }

    const evaluated = await evaluateSlot(db, config, { dates, start: q.start, end: q.end, serviceId: q.serviceId, location: q.location, client });
    const { service, setting, busy, pairs } = evaluated;
    // Who could take them as a dyad: the other client's name goes only with the therapist booked then.
    const candidates = evaluated.candidates.map((c) => {
      const p = pairs.get(c.staffId);
      return p ? { ...c, dyadWith: { clientName: p.clientName, start: p.start, end: p.end } } : c;
    });

    let clientNotes: SlotFinderResult['client'] = null;
    if (client) {
      const away = await loadClientTimeOff(db, [client.id], dates[0]!, dates[dates.length - 1]!);
      const windows = await loadClientAvailability(db, [client.id]);
      clientNotes = {
        id: client.id,
        name: client.name,
        takesService: await clientTakes(db, client.id, service.id),
        away: dates.flatMap((d) => {
          const hit = clientAwayAt(away, d, startMin, endMin);
          return hit ? [{ date: d, reason: hit.reason }] : [];
        }),
        outside: dates.filter((d) => clientAvailableAt(windows, d, isoWeekday(d), startMin, endMin) === false),
        booked: dates.filter((d) =>
          busy.some(
            (b) =>
              b.d === d &&
              b.workspace_id === client!.workspace_id &&
              b.clockify_project_id === client!.clockify_project_id &&
              !goTogether(b.task_name, service.name, rules),
          ),
        ),
        grouping: await slotGrouping(db, ws, config.timeZone, {
          clientId: client.id,
          serviceName: service.name,
          discipline: (await db.query<{ name: string }>(`SELECT d.name FROM services s JOIN disciplines d ON d.id = s.discipline_id AND d.deleted_at IS NULL WHERE s.id = $1`, [service.id])).rows[0]?.name ?? null,
          start: q.start,
          minutes: endMin - startMin,
          location: q.location,
          dates,
        }),
      };
      await writeAudit(db, {
        ...auditContext(req),
        action: 'slot_finder.searched',
        outcome: 'success',
        entityType: 'client',
        entityId: client.id,
        metadata: {
          days: dates.length,
          ...(closed.length ? { closed: closed.length } : {}),
          fits: candidates.filter((c) => c.group === 'fits').length,
          almost: candidates.filter((c) => c.group === 'almost').length,
          dyads: pairs.size,
        },
      });
    }

    // An assistant or supervisor shares the room of the session they join, known only with the client.
    const noRoom: string[] = [];
    if (q.location && (client || !(isAssistantService(service.name, rules) || isSupervisionService(service.name, rules))))
      for (const d of dates) {
        const slot = { serviceId: service.id, client: client?.clockify_project_id ?? null, start: clinicInstant(config.timeZone, d, startMin), end: clinicInstant(config.timeZone, d, endMin), location: q.location };
        if (await noRoomFree(db, ws, slot)) noRoom.push(d);
      }

    return { dates, closed, service: { id: service.id, name: service.name, setting }, client: clientNotes, noRoom, candidates };
  });
}
