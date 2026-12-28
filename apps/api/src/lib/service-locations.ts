import { BULK_EDIT_MAX, availabilityChecks, availabilityConflict, isAssistantService, type AgreedServiceLocations, type ServiceLocationPlans, type UsualLocation } from '@vitalhis/shared';
import { loadScheduleHours } from '../routes/staff-profile.ts';
import { cancelledSql, loadClinicSettings, loadNameRules } from './clinic-settings.ts';
import { currentStandingSql } from './client-missing.ts';
import { clinicToday } from './clinic-time.ts';
import type { DbClient } from '../db/pool.ts';

/** Where a client has each service. Callers check permissions and audit. */

export async function loadServiceLocations(q: DbClient, clientId: string, today: string): Promise<AgreedServiceLocations> {
  // One query at a time: q may be a transaction's client.
  const rules = await loadNameRules(q);
  // An answer whose location was removed counts as none.
  const { rows } = await q.query<{ serviceId: string; locationId: string | null; answered: boolean; suggested: string | null; name: string }>(
    `SELECT cs.service_id AS "serviceId", l.id AS "locationId", (l.id IS NOT NULL OR cs.no_fixed_location) AS answered, s.name,
            (SELECT CASE WHEN count(DISTINCT lower(coalesce(ss.location, ''))) = 1 THEN min(sl.id::text) END
               FROM standing_sessions ss LEFT JOIN locations sl ON lower(sl.clockify_value) = lower(ss.location) AND sl.deleted_at IS NULL
              WHERE ss.client_id = cs.client_id AND ss.service_id = cs.service_id AND ${currentStandingSql('ss', today)}) AS suggested
       FROM client_services cs
       JOIN services s ON s.id = cs.service_id AND s.kind = 'client'
       LEFT JOIN locations l ON l.id = cs.location_id AND l.deleted_at IS NULL
      WHERE cs.client_id = $1 AND cs.deleted_at IS NULL
      ORDER BY lower(s.name)`,
    [clientId],
  );
  const options = await q.query<{ id: string; name: string; clockifyValue: string }>(
    `SELECT id, name, clockify_value AS "clockifyValue" FROM locations WHERE deleted_at IS NULL ORDER BY lower(name)`,
  );
  const own = rows.filter((r) => !isAssistantService(r.name, rules));
  return {
    services: own.filter((r) => r.answered).map((r) => ({ serviceId: r.serviceId, locationId: r.locationId })),
    suggested: own.flatMap((r) => (!r.answered && r.suggested ? [{ serviceId: r.serviceId, locationId: r.suggested }] : [])),
    options: options.rows,
  };
}

/** `clientId|serviceId` → where these clients usually have a service. No fixed location, or no answer: not in it. */
export async function loadUsualLocations(q: DbClient, clientIds: readonly string[]): Promise<Map<string, UsualLocation>> {
  if (!clientIds.length) return new Map();
  const rules = await loadNameRules(q);
  const { rows } = await q.query<{ k: string; service: string; name: string; value: string }>(
    `SELECT cs.client_id || '|' || cs.service_id AS k, s.name AS service, l.name, l.clockify_value AS value
       FROM client_services cs
       JOIN services s ON s.id = cs.service_id AND s.kind = 'client'
       JOIN locations l ON l.id = cs.location_id AND l.deleted_at IS NULL
      WHERE cs.client_id = ANY($1::uuid[]) AND cs.deleted_at IS NULL`,
    [clientIds],
  );
  return new Map(rows.filter((r) => !isAssistantService(r.service, rules)).map((r) => [r.k, { name: r.name, value: r.value }]));
}

/**
 * Lower-cased service name → the client's answer (null = no fixed location), for a client given by its
 * Clockify project. A service with no answer isn't in it.
 */
export async function usualLocationsByService(
  q: DbClient,
  workspaceId: string,
  projectId: string,
): Promise<{ clientId: string | null; byService: Map<string, UsualLocation | null> }> {
  const rules = await loadNameRules(q);
  const { rows } = await q.query<{ clientId: string; service: string; name: string | null; value: string | null }>(
    `SELECT c.id AS "clientId", s.name AS service, l.name, l.clockify_value AS value
       FROM clients c
       JOIN client_services cs ON cs.client_id = c.id AND cs.deleted_at IS NULL
       JOIN services s ON s.id = cs.service_id AND s.kind = 'client'
       LEFT JOIN locations l ON l.id = cs.location_id AND l.deleted_at IS NULL
      WHERE c.workspace_id = $1 AND c.clockify_project_id = $2 AND c.deleted_at IS NULL AND (l.id IS NOT NULL OR cs.no_fixed_location)`,
    [workspaceId, projectId],
  );
  return {
    clientId: rows[0]?.clientId ?? null,
    byService: new Map(rows.filter((r) => !isAssistantService(r.service, rules)).map((r) => [r.service.trim().toLowerCase(), r.name !== null && r.value !== null ? { name: r.name, value: r.value } : null])),
  };
}

const elsewhere = (column: string, value: string) => `lower(btrim(coalesce(${column}, ''))) <> lower(btrim(${value}))`;

/** Unpublished drafts of the service from today on, not at the location. $1 client, $2 service, $3 location value, $4 today. */
const DRAFTS_ELSEWHERE = `draft_sessions d JOIN schedule_weeks w ON w.id = d.week_id
  WHERE d.client_id = $1 AND d.service_id = $2 AND d.deleted_at IS NULL AND w.deleted_at IS NULL AND w.status <> 'published'
    AND d.clockify_entry_id IS NULL AND d.on_date >= $4::date AND ${elsewhere('d.location', '$3')}`;
const standingElsewhere = (today: string) => `standing_sessions ss
  WHERE ss.client_id = $1 AND ss.service_id = $2 AND ${currentStandingSql('ss', today)} AND ${elsewhere('ss.location', '$3')}`;

/** Sessions of this service still to come that aren't at `value` (a Location value). */
export async function previewServiceLocation(
  q: DbClient,
  timeZone: string,
  clientId: string,
  serviceId: string,
  value: string,
  canEditBooked: boolean,
): Promise<ServiceLocationPlans> {
  const settings = await loadClinicSettings(q);
  const today = clinicToday(timeZone);
  const { noticeHours } = settings.statusBilling;
  type Row = { staff_id: string | null; date: string; weekday: number; start: number; minutes: number };
  const span = (date: string, start: string, minutes: string) =>
    `to_char(${date}, 'YYYY-MM-DD') AS date, extract(isodow FROM ${date})::int AS weekday, (extract(epoch FROM ${start}) / 60)::int AS start, ${minutes} AS minutes`;
  const from = `GREATEST(ss.starts_on, $4::date)`;
  const next = `(${from} + (ss.weekday - extract(isodow FROM ${from})::int + 7) % 7)`;
  const standing = await q.query<Row>(`SELECT ss.staff_id, ${span(next, 'ss.start_time', 'ss.minutes')} FROM ${standingElsewhere(today)}`, [clientId, serviceId, value, today]);
  const drafts = await q.query<Row>(`SELECT d.staff_id, ${span('d.on_date', 'd.start_time', 'd.minutes')} FROM ${DRAFTS_ELSEWHERE}`, [clientId, serviceId, value, today]);
  const local = `(e.start_at AT TIME ZONE $5)`;
  const booked = await q.query<Row & { id: string; soon: boolean }>(
    `SELECT e.id, e.start_at < now() + make_interval(hours => $4::int) AS soon, st.id AS staff_id,
            ${span(`${local}::date`, `${local}::time`, `(extract(epoch FROM coalesce(e.end_at, e.start_at) - e.start_at) / 60)::int`)}
       FROM clockify_time_entries e
       JOIN clients c ON c.id = $1 JOIN services sv ON sv.id = $2
       LEFT JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
      WHERE e.deleted_in_source_at IS NULL AND e.workspace_id = c.workspace_id AND e.clockify_project_id = c.clockify_project_id
        AND lower(btrim(e.task_name)) = lower(btrim(sv.name)) AND NOT ${cancelledSql('e', settings.nameRules)}
        AND e.start_at >= now() AND ${elsewhere('e.location', '$3')}
      ORDER BY e.start_at, e.id`,
    [clientId, serviceId, value, noticeHours, timeZone],
  );
  const all = [...standing.rows, ...drafts.rows, ...booked.rows];
  const hours = await loadScheduleHours(q, [...new Set(all.flatMap((r) => (r.staff_id ? [r.staff_id] : [])))]);
  const checks = availabilityChecks(settings);
  const works = (r: Row) =>
    availabilityConflict(hours.filter((h) => h.staffId === r.staff_id), [], { date: r.date, weekday: r.weekday, startMin: r.start, endMin: r.start + r.minutes }, value, null, checks)?.kind !== 'wrong_location';
  return {
    standing: standing.rows.length,
    drafts: drafts.rows.length,
    booked: booked.rows.length,
    bookedSoon: booked.rows.filter((r) => r.soon).length,
    noticeHours,
    therapistElsewhere: all.filter((r) => !works(r)).length,
    bookedIds: canEditBooked ? booked.rows.slice(0, BULK_EDIT_MAX).map((r) => r.id) : [],
    canEditBooked,
  };
}

/** Move the recurring and draft sessions of the service to `value`. Their room was in the other building, so it's cleared. */
export async function moveToServiceLocation(tx: DbClient, timeZone: string, clientId: string, serviceId: string, value: string, userId: string) {
  const today = clinicToday(timeZone);
  const standing = await tx.query(
    `UPDATE standing_sessions SET location = $3, room = NULL, updated_by = $4 WHERE id IN (SELECT ss.id FROM ${standingElsewhere(today)})`,
    [clientId, serviceId, value, userId],
  );
  const drafts = await tx.query(
    `UPDATE draft_sessions SET location = $3, room = NULL, updated_by = $5 WHERE id IN (SELECT d.id FROM ${DRAFTS_ELSEWHERE})`,
    [clientId, serviceId, value, today, userId],
  );
  return { standing: standing.rowCount ?? 0, drafts: drafts.rowCount ?? 0 };
}
