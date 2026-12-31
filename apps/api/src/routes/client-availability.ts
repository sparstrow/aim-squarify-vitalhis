import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { can, clientAssistantServicesInputSchema, clientAvailabilityInputSchema, clientAvailabilityScheduleInputSchema, clientPlaceKey, clientPreferredStaffInputSchema, clientServiceLocationsInputSchema, clientServiceStaffInputSchema, isAssistantService, serviceLocationPreviewInputSchema, HOURS_OUTSIDE_LISTED, rangesOverlap, type AgreedSchedule, type ClientAvailabilityPreview, type HoursOutside } from '@vitalhis/shared';
import { loadNameRules } from '../lib/clinic-settings.ts';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { findClient, loadSchedule } from '../lib/agreed-schedule.ts';
import { clientSessionsOutside, loadClientAvailability } from '../lib/client-availability.ts';
import { countOutside } from '../lib/planned-sessions.ts';
import { moveToServiceLocation, previewServiceLocation } from '../lib/service-locations.ts';
import { isExcluded } from '../lib/exclusions.ts';
import { genderBlocked, isGenderBlocked } from '../lib/gender-rule.ts';

/**
 * Scheduling plan step 11a: when a client can come (weekly windows) and the therapists the family
 * prefers, on the agreed schedule. Ours only. PHI: `schedule.plan` on every route, every change
 * audited with ids and counts only (never a note). Each returns the whole agreed schedule.
 */

const idParams = z.object({ id: z.string().uuid() });
const windowParams = z.object({ id: z.string().uuid(), windowId: z.string().uuid() });
const staffParams = z.object({ id: z.string().uuid(), staffId: z.string().uuid() });

const scheduleQuery = z.object({ preview: z.stringbool().default(false) });

export async function clientAvailabilityRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const plan = requirePermission(db, 'schedule.plan');
  const audit = (
    req: FastifyRequest,
    tx: DbClient,
    action:
      | 'client.availability_updated'
      | 'client.availability_previewed'
      | 'client.service_staff_updated'
      | 'client.assistant_services_updated'
      | 'client.preferred_assistant_added'
      | 'client.preferred_assistant_removed'
      | 'client.service_locations_updated'
      | 'client.service_locations_checked',
    clientId: string,
    metadata: Record<string, unknown>,
  ) => writeAudit(tx, { ...auditContext(req), action, outcome: 'success', entityType: 'clients', entityId: clientId, metadata });

  /** The same day, times, place and dates can't be listed twice (`except` = the one being changed). */
  const refuseRepeat = async (tx: DbClient, clientId: string, w: z.output<typeof clientAvailabilityInputSchema>, except: string | null) => {
    const { rowCount } = await tx.query(
      `SELECT 1 FROM client_availability
        WHERE client_id = $1 AND deleted_at IS NULL AND id IS DISTINCT FROM $2::uuid
          AND weekday = $3 AND start_time = $4 AND end_time = $5 AND setting IS NOT DISTINCT FROM $6
          AND lower(location) IS NOT DISTINCT FROM lower($7) AND starts_on IS NOT DISTINCT FROM $8::date AND ends_on IS NOT DISTINCT FROM $9::date`,
      [clientId, except, w.weekday, w.start, w.end, w.setting, w.location, w.startsOn, w.endsOn],
    );
    if (rowCount) throw new HttpError(409, 'already_listed', 'This time is already on the list.');
  };

  app.post('/api/clients/:id/availability', { preHandler: plan }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const w = clientAvailabilityInputSchema.parse(req.body);
    const result = await withTransaction(db, async (tx) => {
      const client = await findClient(tx, config, id, true);
      await refuseRepeat(tx, id, w, null);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO client_availability (client_id, weekday, start_time, end_time, setting, location, starts_on, ends_on, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING id`,
        [id, w.weekday, w.start, w.end, w.setting, w.location, w.startsOn, w.endsOn, req.auth!.user.id],
      );
      await audit(req, tx, 'client.availability_updated', id, { change: 'created', availabilityId: rows[0]!.id });
      return loadSchedule(tx, config, client);
    });
    return reply.code(201).send(result);
  });

  /**
   * One schedule (the times that share the same dates), saved as a whole. Sessions ahead that fitted
   * before and don't now never stop the save: they're counted in `outside`, and flagged wherever they
   * show. `?preview=true` does the same and undoes it, listing those sessions.
   */
  app.put('/api/clients/:id/availability/schedule', { preHandler: plan }, async (req): Promise<(AgreedSchedule & { outside: HoursOutside }) | ClientAvailabilityPreview> => {
    const { id } = idParams.parse(req.params);
    const { preview } = scheduleQuery.parse(req.query);
    const input = clientAvailabilityScheduleInputSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      await tx.query('SAVEPOINT before_save');
      const client = await findClient(tx, config, id, true);
      const before = await loadClientAvailability(tx, [id]);
      const on = (dates: { startsOn: string | null; endsOn: string | null } | null) => (dates ? before.filter((w) => w.startsOn === dates.startsOn && w.endsOn === dates.endsOn) : []);
      const old = on(input.replaces);
      if (input.replaces && !old.length) throw new HttpError(404, 'not_found', 'This schedule no longer exists. Reload the page.');
      const moved = !input.replaces || input.replaces.startsOn !== input.startsOn || input.replaces.endsOn !== input.endsOn;
      // As for a therapist's hours. Ones that already share days (added one time at a time) can still be saved with the dates they have.
      if (moved && before.some((w) => !old.includes(w) && rangesOverlap(w, input))) throw new HttpError(409, 'schedule_overlap', 'These dates overlap another schedule. Change the dates of one of them first.');

      // Times that stay the same keep their row, so the history shows only what changed.
      const key = (w: { weekday: number; start: string; end: string; setting: string | null; location: string | null }) => [w.weekday, w.start, w.end, clientPlaceKey(w)].join('|');
      const wanted = new Map(input.windows.map((w) => [key(w), w]));
      const kept = new Map(old.filter((w) => wanted.has(key(w))).map((w) => [key(w), w.id]));
      const keptIds = [...kept.values()];
      const gone = old.filter((w) => !keptIds.includes(w.id)).map((w) => w.id);
      const added = [...wanted].filter(([k]) => !kept.has(k)).map(([, w]) => w);
      if (gone.length) await tx.query(`UPDATE client_availability SET deleted_at = now(), updated_by = $2 WHERE id = ANY($1::uuid[])`, [gone, req.auth!.user.id]);
      if (moved && keptIds.length)
        await tx.query(`UPDATE client_availability SET starts_on = $2, ends_on = $3, updated_by = $4 WHERE id = ANY($1::uuid[])`, [keptIds, input.startsOn, input.endsOn, req.auth!.user.id]);
      for (const w of added)
        await tx.query(
          `INSERT INTO client_availability (client_id, weekday, start_time, end_time, setting, location, starts_on, ends_on, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
          [id, w.weekday, w.start, w.end, w.setting, w.location, input.startsOn, input.endsOn, req.auth!.user.id],
        );

      const sessions = await clientSessionsOutside(tx, config, id, before, await loadClientAvailability(tx, [id]));
      const outside = countOutside(sessions);
      if (preview) {
        await tx.query('ROLLBACK TO SAVEPOINT before_save');
        const { permissions } = req.auth!.user;
        const seen = sessions.filter((s) => s.kind !== 'booked' || can(permissions, 'appointments.read')).slice(0, HOURS_OUTSIDE_LISTED);
        await audit(req, tx, 'client.availability_previewed', id, { ...outside, listed: seen.length });
        return { ...outside, sessions: seen };
      }
      await audit(req, tx, 'client.availability_updated', id, {
        change: 'schedule',
        added: added.length,
        removed: gone.length,
        kept: keptIds.length,
        datesChanged: moved && !!input.replaces,
        outside: outside.booked + outside.drafts + outside.standing,
      });
      return { ...(await loadSchedule(tx, config, client)), outside };
    });
  });

  app.put('/api/clients/:id/availability/:windowId', { preHandler: plan }, async (req) => {
    const { id, windowId } = windowParams.parse(req.params);
    const w = clientAvailabilityInputSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const client = await findClient(tx, config, id, true);
      await refuseRepeat(tx, id, w, windowId);
      const { rowCount } = await tx.query(
        `UPDATE client_availability
            SET weekday = $3, start_time = $4, end_time = $5, setting = $6, location = $7, starts_on = $8, ends_on = $9, updated_by = $10
          WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL`,
        [windowId, id, w.weekday, w.start, w.end, w.setting, w.location, w.startsOn, w.endsOn, req.auth!.user.id],
      );
      if (!rowCount) throw new HttpError(404, 'not_found', 'This time no longer exists. Reload the page.');
      await audit(req, tx, 'client.availability_updated', id, { change: 'updated', availabilityId: windowId });
      return loadSchedule(tx, config, client);
    });
  });

  app.delete('/api/clients/:id/availability/:windowId', { preHandler: plan }, async (req) => {
    const { id, windowId } = windowParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const client = await findClient(tx, config, id, true);
      const { rowCount } = await tx.query(
        `UPDATE client_availability SET deleted_at = now(), updated_by = $3 WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL`,
        [windowId, id, req.auth!.user.id],
      );
      if (!rowCount) throw new HttpError(404, 'not_found', 'This time no longer exists. Reload the page.');
      await audit(req, tx, 'client.availability_updated', id, { change: 'deleted', availabilityId: windowId });
      return loadSchedule(tx, config, client);
    });
  });

  /**
   * A client's therapists per service, replaced as a whole: each row is a therapist preferred for a
   * service the client takes (keep = nobody else should cover it). A new therapist must be active
   * in the client's workspace, offer the service and not be on the client's avoid list; one already
   * listed may stay.
   */
  app.put('/api/clients/:id/service-staff', { preHandler: plan }, async (req) => {
    const { id } = idParams.parse(req.params);
    const input = clientServiceStaffInputSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const rules = await loadNameRules(tx);
      const client = await findClient(tx, config, id, true);
      const { rows: taken } = await tx.query<{ id: string; name: string }>(
        `SELECT sv.id, sv.name FROM client_services cs JOIN services sv ON sv.id = cs.service_id
          WHERE cs.client_id = $1 AND cs.deleted_at IS NULL AND sv.kind = 'client'`,
        [id],
      );
      const services = new Map(taken.map((s) => [s.id, s]));
      for (const r of input.rows) {
        const service = services.get(r.serviceId);
        if (!service) throw new HttpError(400, 'service_not_taken', 'Pick only services this client takes.');
        if (isAssistantService(service.name, rules)) throw new HttpError(400, 'assistant_service', 'The therapist assistant’s service goes where the session is, so it has no therapist of its own.');
      }
      const { rows: current } = await tx.query<{ id: string; service_id: string; staff_id: string; keep: boolean; note: string | null }>(
        `SELECT id, service_id, staff_id, keep, note FROM client_service_staff WHERE client_id = $1 AND deleted_at IS NULL AND (ends_on IS NULL OR ends_on >= $2::date)`,
        [id, clinicToday(config.timeZone)],
      );
      const have = new Map(current.map((r) => [`${r.service_id}|${r.staff_id}`, r]));
      const want = new Map(input.rows.map((r) => [`${r.serviceId}|${r.staffId}`, r]));
      const removed = current.filter((r) => !want.has(`${r.service_id}|${r.staff_id}`));
      const added = input.rows.filter((r) => !have.has(`${r.serviceId}|${r.staffId}`));
      const changed = input.rows.filter((r) => {
        const h = have.get(`${r.serviceId}|${r.staffId}`);
        return !!h && (h.keep !== r.keep || h.note !== r.note);
      });
      // Only new ones are checked: someone already listed may stay after they leave or stop offering it.
      const staffIds = [...new Set(added.map((r) => r.staffId))];
      if (staffIds.length) {
        const { rows: ok } = await tx.query<{ id: string; service_id: string }>(
          `SELECT st.id, ss.service_id FROM staff st JOIN staff_services ss ON ss.staff_id = st.id AND ss.deleted_at IS NULL AND (ss.ends_on IS NULL OR ss.ends_on >= $3::date)
            WHERE st.id = ANY($1::uuid[]) AND st.workspace_id = $2 AND st.active AND st.deleted_at IS NULL`,
          [staffIds, client.workspace_id, clinicToday(config.timeZone)],
        );
        const offers = new Set(ok.map((r) => `${r.id}|${r.service_id}`));
        if (added.some((r) => !offers.has(`${r.staffId}|${r.serviceId}`))) throw new HttpError(400, 'bad_choice', 'Pick therapists who offer that service.');
      }
      for (const r of added) if (await isExcluded(tx, r.staffId, id)) throw new HttpError(409, 'client_excluded', 'This therapist is on the client’s avoid list.');
      for (const r of added) if (await isGenderBlocked(tx, r.staffId, id)) throw genderBlocked();
      if (removed.length) await tx.query(`UPDATE client_service_staff SET deleted_at = now() WHERE id = ANY($1::uuid[])`, [removed.map((r) => r.id)]);
      // Someone who had the service before and is back: their ended row makes way.
      for (const r of added)
        await tx.query(`UPDATE client_service_staff SET deleted_at = now() WHERE client_id = $1 AND service_id = $2 AND staff_id = $3 AND deleted_at IS NULL`, [id, r.serviceId, r.staffId]);
      for (const r of added)
        await tx.query(`INSERT INTO client_service_staff (client_id, service_id, staff_id, keep, note, created_by) VALUES ($1, $2, $3, $4, $5, $6)`, [
          id,
          r.serviceId,
          r.staffId,
          r.keep,
          r.note,
          req.auth!.user.id,
        ]);
      for (const r of changed)
        await tx.query(`UPDATE client_service_staff SET keep = $4, note = $5 WHERE client_id = $1 AND service_id = $2 AND staff_id = $3 AND deleted_at IS NULL`, [
          id,
          r.serviceId,
          r.staffId,
          r.keep,
          r.note,
        ]);
      if (added.length || removed.length || changed.length) {
        await audit(req, tx, 'client.service_staff_updated', id, {
          added: added.length,
          removed: removed.length,
          changed: changed.length,
          kept: input.rows.filter((r) => r.keep).length,
        });
      }
      return loadSchedule(tx, config, client);
    });
  });

  /** Services (of the client's, never the assistant service) that need a therapist assistant. Soft-deletes unticked; keeps the rest intact. */
  app.put('/api/clients/:id/assistant-services', { preHandler: plan }, async (req) => {
    const { id } = idParams.parse(req.params);
    const input = clientAssistantServicesInputSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const rules = await loadNameRules(tx);
      const client = await findClient(tx, config, id, true);
      if (input.serviceIds.length) {
        const { rows: taken } = await tx.query<{ id: string; name: string }>(
          `SELECT sv.id, sv.name
             FROM client_services cs
             JOIN services sv ON sv.id = cs.service_id
            WHERE cs.client_id = $1 AND cs.deleted_at IS NULL AND sv.kind = 'client' AND sv.id = ANY($2::uuid[])`,
          [id, input.serviceIds],
        );
        if (taken.length !== input.serviceIds.length) {
          throw new HttpError(400, 'service_not_taken', 'Pick only services this client takes.');
        }
        if (taken.some((s) => isAssistantService(s.name, rules))) {
          throw new HttpError(400, 'assistant_service', 'The therapist assistant’s service doesn’t need an assistant of its own.');
        }
      }
      const cur = await tx.query<{ service_id: string }>(
        `SELECT service_id FROM client_assistant_services WHERE client_id = $1 AND deleted_at IS NULL`,
        [id],
      );
      const had = new Set(cur.rows.map((r) => r.service_id));
      const wanted = new Set(input.serviceIds);
      const removed = [...had].filter((s) => !wanted.has(s));
      const added = input.serviceIds.filter((s) => !had.has(s));
      if (removed.length) {
        await tx.query(
          `UPDATE client_assistant_services SET deleted_at = now()
            WHERE client_id = $1 AND deleted_at IS NULL AND service_id = ANY($2::uuid[])`,
          [id, removed],
        );
      }
      if (added.length) {
        await tx.query(
          `INSERT INTO client_assistant_services (client_id, service_id, created_by)
           SELECT $1, s, $3 FROM unnest($2::uuid[]) AS s`,
          [id, added, req.auth!.user.id],
        );
      }
      if (added.length || removed.length) {
        await audit(req, tx, 'client.assistant_services_updated', id, {
          serviceIds: input.serviceIds,
          added: added.length,
          removed: removed.length,
        });
      }
      return loadSchedule(tx, config, client);
    });
  });

  /** Where the client has each service, when they differ (off: saved locations are kept but unused). */
  app.put('/api/clients/:id/service-locations', { preHandler: plan }, async (req) => {
    const { id } = idParams.parse(req.params);
    const input = clientServiceLocationsInputSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const rules = await loadNameRules(tx);
      const client = await findClient(tx, config, id, true);
      const { rows: taken } = await tx.query<{ id: string; name: string; location_id: string | null; no_fixed_location: boolean }>(
        `SELECT sv.id, sv.name, cs.location_id, cs.no_fixed_location
           FROM client_services cs
           JOIN services sv ON sv.id = cs.service_id
          WHERE cs.client_id = $1 AND cs.deleted_at IS NULL AND sv.kind = 'client'`,
        [id],
      );
      const services = new Map(taken.map((s) => [s.id, s]));
      for (const l of input.locations) {
        const service = services.get(l.serviceId);
        if (!service) throw new HttpError(400, 'service_not_taken', 'Pick only services this client takes.');
        if (isAssistantService(service.name, rules)) {
          throw new HttpError(400, 'assistant_service', 'The assistant goes where the session is, so the therapist assistant’s service has no location of its own.');
        }
      }
      const wanted = [...new Set(input.locations.flatMap((l) => (l.locationId ? [l.locationId] : [])))];
      const places = new Map<string, string>();
      if (wanted.length) {
        const { rows } = await tx.query<{ id: string; value: string }>(`SELECT id, clockify_value AS value FROM locations WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`, [wanted]);
        for (const l of rows) places.set(l.id, l.value);
        if (places.size !== wanted.length) throw new HttpError(404, 'not_found', 'This location no longer exists. Reload the page.');
      }
      const changed = input.locations.filter((l) => {
        const was = services.get(l.serviceId)!;
        return was.location_id !== l.locationId || was.no_fixed_location !== (l.locationId === null);
      });
      for (const l of changed) {
        await tx.query(`UPDATE client_services SET location_id = $3::uuid, no_fixed_location = $3::uuid IS NULL WHERE client_id = $1 AND service_id = $2`, [id, l.serviceId, l.locationId]);
      }
      // Looked up again now: a session added since the pop-up was opened moves too.
      const moved = { standing: 0, drafts: 0 };
      for (const l of input.move ? input.locations : []) {
        if (!l.locationId) continue;
        const n = await moveToServiceLocation(tx, config.timeZone, id, l.serviceId, places.get(l.locationId)!, req.auth!.user.id);
        moved.standing += n.standing;
        moved.drafts += n.drafts;
      }
      if (changed.length || moved.standing || moved.drafts) {
        await audit(req, tx, 'client.service_locations_updated', id, { serviceIds: changed.map((l) => l.serviceId), ...(input.move ? { standingMoved: moved.standing, draftsMoved: moved.drafts } : {}) });
      }
      return loadSchedule(tx, config, client);
    });
  });

  /** Before saving a service's location: the sessions still to come that are somewhere else. Counts, and the booked ones' ids for who may move them. */
  app.post('/api/clients/:id/service-locations/preview', { preHandler: plan }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { serviceId, locationId } = serviceLocationPreviewInputSchema.parse(req.body);
    await findClient(db, config, id);
    const { rowCount: takes } = await db.query(`SELECT 1 FROM client_services WHERE client_id = $1 AND service_id = $2 AND deleted_at IS NULL`, [id, serviceId]);
    if (!takes) throw new HttpError(400, 'service_not_taken', 'Pick only services this client takes.');
    const { rows } = await db.query<{ value: string }>(`SELECT clockify_value AS value FROM locations WHERE id = $1 AND deleted_at IS NULL`, [locationId]);
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This location no longer exists. Reload the page.');
    const plans = await previewServiceLocation(db, config.timeZone, id, serviceId, rows[0].value, can(req.auth!.user.permissions, 'appointments.edit') && !!config.clockify.locationFieldId);
    await audit(req, db, 'client.service_locations_checked', id, { serviceId, standing: plans.standing, drafts: plans.drafts, booked: plans.booked });
    return plans;
  });

  /** A therapist assistant the family prefers: active, in the client's workspace, not on their avoid list. */
  app.post('/api/clients/:id/preferred-assistants', { preHandler: plan }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const input = clientPreferredStaffInputSchema.parse(req.body);
    const result = await withTransaction(db, async (tx) => {
      const client = await findClient(tx, config, id, true);
      const { rowCount: found } = await tx.query(`SELECT 1 FROM staff WHERE id = $1 AND workspace_id = $2 AND active AND deleted_at IS NULL`, [
        input.staffId,
        client.workspace_id,
      ]);
      if (!found) throw new HttpError(404, 'not_found', 'This staff member isn’t available. Pick another.');
      if (await isExcluded(tx, input.staffId, id)) throw new HttpError(409, 'client_excluded', 'This staff member is on the client’s avoid list.');
      if (await isGenderBlocked(tx, input.staffId, id)) throw genderBlocked();
      const { rowCount: had } = await tx.query(`SELECT 1 FROM client_preferred_assistants WHERE client_id = $1 AND staff_id = $2 AND deleted_at IS NULL`, [
        id,
        input.staffId,
      ]);
      if (had) throw new HttpError(409, 'already_preferred', 'This assistant is already preferred.');
      await tx.query(`INSERT INTO client_preferred_assistants (client_id, staff_id, note, created_by) VALUES ($1, $2, $3, $4)`, [
        id,
        input.staffId,
        input.note,
        req.auth!.user.id,
      ]);
      await audit(req, tx, 'client.preferred_assistant_added', id, { staffId: input.staffId, note: input.note !== null });
      return loadSchedule(tx, config, client);
    });
    return reply.code(201).send(result);
  });

  app.delete('/api/clients/:id/preferred-assistants/:staffId', { preHandler: plan }, async (req) => {
    const { id, staffId } = staffParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const client = await findClient(tx, config, id, true);
      const { rowCount } = await tx.query(
        `UPDATE client_preferred_assistants SET deleted_at = now() WHERE client_id = $1 AND staff_id = $2 AND deleted_at IS NULL`,
        [id, staffId],
      );
      if (!rowCount) throw new HttpError(404, 'not_found', 'This assistant is no longer preferred. Reload the page.');
      await audit(req, tx, 'client.preferred_assistant_removed', id, { staffId });
      return loadSchedule(tx, config, client);
    });
  });
}
