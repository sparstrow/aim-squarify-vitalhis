import type { FastifyRequest } from 'fastify';
import type { Caseload, CaseloadRow, CaseloadSwitchPreview, SwitchRefusal, SwitchSessions } from '@vitalhis/shared';
import { BULK_EDIT_MAX } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { addDaysIso } from './agreed-schedule.ts';
import { cancelledSql, loadNameRules, loadStatusBilling } from './clinic-settings.ts';
import { HttpError } from './errors.ts';
import { offeredOnSql, serviceDatesSql } from './staff-offers.ts';
import { excludedSql } from './exclusions.ts';
import { genderBlockedSql } from './gender-rule.ts';
import { changeStandingFrom, dropDraftsFrom, endStandingFrom, followStanding, loadStandingRow } from './standing-scope.ts';

/**
 * A therapist's caseload (the clients they're listed for, per service) and switching clients to
 * someone else from a day. PHI: callers check schedule.plan. Audit holds ids and counts only.
 */

export interface CaseloadStaff {
  id: string;
  name: string;
  workspace_id: string;
  clockify_user_id: string;
  active: boolean;
  last_day: string | null;
}

export interface SwitchItem {
  clientId: string;
  serviceId: string;
  toStaffId: string;
}

/** The therapist's rows not over yet, on clients still with the clinic and services still taken. $1 staff, $2 today. */
const ROWS_FROM = `client_service_staff k
  JOIN clients c ON c.id = k.client_id AND c.deleted_at IS NULL AND NOT c.archived AND c.care_status <> 'discharged'
  JOIN services sv ON sv.id = k.service_id
  JOIN client_services cs ON cs.client_id = k.client_id AND cs.service_id = k.service_id AND cs.deleted_at IS NULL AND (cs.ended_on IS NULL OR cs.ended_on >= $2::date)
 WHERE k.staff_id = $1 AND k.deleted_at IS NULL AND (k.ends_on IS NULL OR k.ends_on >= $2::date)`;

export async function loadCaseload(q: DbClient, staff: CaseloadStaff, today: string): Promise<Caseload> {
  const { rows } = await q.query<CaseloadRow>(
    `SELECT c.id AS "clientId", c.name AS "clientName", c.care_status AS "careStatus", sv.id AS "serviceId", sv.name AS "serviceName", k.keep,
            to_char(k.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(k.ends_on, 'YYYY-MM-DD') AS "endsOn",
            coalesce((SELECT json_agg(json_build_object('staffId', st.id, 'name', st.name, 'startsOn', to_char(n.starts_on, 'YYYY-MM-DD')) ORDER BY n.starts_on, lower(st.name))
                        FROM client_service_staff n JOIN staff st ON st.id = n.staff_id
                       WHERE k.ends_on IS NOT NULL AND n.client_id = k.client_id AND n.service_id = k.service_id AND n.staff_id <> k.staff_id
                         AND n.deleted_at IS NULL AND n.starts_on > k.ends_on), '[]') AS next
       FROM ${ROWS_FROM}
      ORDER BY lower(sv.name), lower(c.name), c.id`,
    [staff.id, today],
  );
  const { rows: others } = await q.query<Caseload['others'][number]>(
    `SELECT st.id, st.name, to_char(st.last_day, 'YYYY-MM-DD') AS "lastDay", array_agg(ss.service_id) AS "serviceIds", ${serviceDatesSql('st.id')} AS "serviceDates"
       FROM staff st JOIN staff_services ss ON ss.staff_id = st.id AND ss.deleted_at IS NULL AND ss.service_id = ANY($1::uuid[]) AND (ss.ends_on IS NULL OR ss.ends_on >= $4::date)
      WHERE st.workspace_id = $2 AND st.id <> $3 AND st.deleted_at IS NULL AND st.active AND st.booking_status <> 'not_bookable'
      GROUP BY st.id ORDER BY lower(st.name), st.id`,
    [[...new Set(rows.map((r) => r.serviceId))], staff.workspace_id, staff.id, today],
  );
  return { staff: { id: staff.id, name: staff.name, active: staff.active, lastDay: staff.last_day }, rows, others };
}

/** How many clients the therapist has with nobody taking over after their last day. */
export async function clientsToHandOver(q: DbClient, staffId: string, today: string): Promise<number> {
  const { rows } = await q.query<{ n: number }>(`SELECT count(DISTINCT k.client_id)::int AS n FROM ${ROWS_FROM} AND k.keep AND k.ends_on IS NULL`, [staffId, today]);
  return rows[0]!.n;
}

/** Each item is on the therapist's caseload from that day, and the one taking over is active and offers the service. */
async function checkItems(q: DbClient, staff: CaseloadStaff, from: string, today: string, items: readonly SwitchItem[]) {
  if (from < today) throw new HttpError(400, 'bad_date', 'Pick a day from today on.');
  if (items.some((i) => i.toStaffId === staff.id)) throw new HttpError(400, 'same_therapist', 'Pick someone else to take over.');
  const { rows } = await q.query<{ i: number; listed: boolean; offers: boolean; excluded: boolean; gender: boolean; leaves: boolean }>(
    `SELECT u.i::int AS i,
            EXISTS (SELECT 1 FROM ${ROWS_FROM} AND k.client_id = u.client AND k.service_id = u.service AND (k.ends_on IS NULL OR k.ends_on >= $3::date)) AS listed,
            EXISTS (SELECT 1 FROM staff st JOIN staff_services ss ON ss.staff_id = st.id AND ss.service_id = u.service AND ${offeredOnSql('ss', '$3::date')}
                     WHERE st.id = u.staff AND st.workspace_id = $4 AND st.active AND st.deleted_at IS NULL) AS offers,
            ${excludedSql('u.staff', 'u.client')} AS excluded, ${genderBlockedSql('u.staff', 'u.client')} AS gender,
            EXISTS (SELECT 1 FROM staff st WHERE st.id = u.staff AND st.last_day < $3::date) AS leaves
       FROM unnest($5::uuid[], $6::uuid[], $7::uuid[]) WITH ORDINALITY AS u(client, service, staff, i)
      ORDER BY u.i`,
    [staff.id, today, from, staff.workspace_id, items.map((i) => i.clientId), items.map((i) => i.serviceId), items.map((i) => i.toStaffId)],
  );
  if (rows.some((r) => !r.listed)) throw new HttpError(409, 'not_on_caseload', 'Some of these clients are no longer with this therapist then. Reload the page.');
  if (rows.some((r) => !r.offers)) throw new HttpError(400, 'bad_choice', 'Pick active therapists who offer that service then.');
  return rows.map((r): SwitchRefusal | null => (r.excluded ? 'client_excluded' : r.gender ? 'gender_rule' : r.leaves ? 'leaves_before' : null));
}

/** What the old therapist still has planned with each client from that day. */
export async function previewSwitch(
  q: DbClient,
  opts: { timeZone: string; today: string; canDeleteBooked: boolean },
  staff: CaseloadStaff,
  from: string,
  items: readonly SwitchItem[],
): Promise<CaseloadSwitchPreview> {
  const refusals = await checkItems(q, staff, from, opts.today, items);
  const rules = await loadNameRules(q);
  const { noticeHours } = await loadStatusBilling(q);
  const pairs = [items.map((i) => i.clientId), items.map((i) => i.serviceId)];
  const { rows: planned } = await q.query<{ i: number; drafts: number; standing: number }>(
    `SELECT u.i::int AS i,
            (SELECT count(*)::int FROM draft_sessions d JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL AND w.status <> 'published'
              WHERE d.client_id = u.client AND d.service_id = u.service AND d.staff_id = $1 AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL AND d.on_date >= $2::date) AS drafts,
            (SELECT count(*)::int FROM standing_sessions s
              WHERE s.client_id = u.client AND s.service_id = u.service AND s.staff_id = $1 AND s.deleted_at IS NULL AND (s.ends_on IS NULL OR s.ends_on >= $2::date)) AS standing
       FROM unnest($3::uuid[], $4::uuid[]) WITH ORDINALITY AS u(client, service, i)`,
    [staff.id, from, ...pairs],
  );
  const { rows: booked } = await q.query<{ i: number; id: string; late: boolean }>(
    `SELECT u.i::int AS i, e.id, e.start_at < now() + make_interval(hours => $3::int) AS late
       FROM unnest($4::uuid[], $5::uuid[]) WITH ORDINALITY AS u(client, service, i)
       JOIN clients c ON c.id = u.client JOIN services sv ON sv.id = u.service
       JOIN clockify_time_entries e ON e.workspace_id = c.workspace_id AND e.clockify_project_id = c.clockify_project_id AND e.task_name = sv.name
      WHERE e.clockify_user_id = $1 AND e.deleted_in_source_at IS NULL AND NOT ${cancelledSql('e', rules)}
        AND e.start_at >= greatest(now(), $2::date::timestamp AT TIME ZONE $6)
      ORDER BY e.start_at, e.id`,
    [staff.clockify_user_id, from, noticeHours, ...pairs, opts.timeZone],
  );
  return {
    items: items.map((item, n) => {
      const mine = booked.filter((b) => b.i === n + 1);
      const p = planned.find((r) => r.i === n + 1);
      return {
        clientId: item.clientId,
        serviceId: item.serviceId,
        booked: mine.length,
        bookedLate: mine.filter((b) => b.late).length,
        drafts: p?.drafts ?? 0,
        standing: p?.standing ?? 0,
        refusal: refusals[n] ?? null,
      };
    }),
    bookedIds: opts.canDeleteBooked ? booked.slice(0, BULK_EDIT_MAX).map((b) => b.id) : [],
    canDeleteBooked: opts.canDeleteBooked,
    noticeHours,
  };
}

/**
 * Switch clients to other therapists from a day, all or none (inside a transaction): the old one's row
 * ends the day before, the new one's starts that day and keeps "Only them". Standing and draft sessions
 * from that day move to the new therapist, are removed, or stay (and are flagged).
 */
export async function applySwitch(tx: DbClient, req: FastifyRequest, staff: CaseloadStaff, today: string, from: string, items: readonly SwitchItem[], sessions: SwitchSessions): Promise<void> {
  const userId = req.auth!.user.id;
  // One change to a client at a time, in a fixed order so two switches can't lock each other out.
  await tx.query(`SELECT id FROM clients WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [items.map((i) => i.clientId)]);
  if ((await checkItems(tx, staff, from, today, items)).some((r) => r)) {
    throw new HttpError(409, 'switch_refused', 'Some of these clients can’t go to the therapist picked. Check the list and pick someone else for them.');
  }
  const until = addDaysIso(from, -1);
  for (const item of items) {
    const { rows: old } = await tx.query<{ keep: boolean }>(
      `UPDATE client_service_staff
          SET deleted_at = CASE WHEN starts_on >= $4::date THEN now() END,
              ends_on = CASE WHEN starts_on >= $4::date THEN ends_on ELSE $5::date END
        WHERE client_id = $1 AND service_id = $2 AND staff_id = $3 AND deleted_at IS NULL
        RETURNING keep`,
      [item.clientId, item.serviceId, staff.id, from, until],
    );
    const keep = old[0]!.keep;
    // Listed already: carry on from there rather than add a second row. A stretch that ended with a gap
    // before the switch is over: a new row starts.
    const target = [item.clientId, item.serviceId, item.toStaffId];
    await tx.query(`UPDATE client_service_staff SET deleted_at = now() WHERE client_id = $1 AND service_id = $2 AND staff_id = $3 AND deleted_at IS NULL AND ends_on < $4::date`, [...target, until]);
    const { rowCount: listed } = await tx.query(
      `UPDATE client_service_staff SET keep = $4, ends_on = NULL, starts_on = CASE WHEN starts_on > $5::date THEN $5::date ELSE starts_on END
        WHERE client_id = $1 AND service_id = $2 AND staff_id = $3 AND deleted_at IS NULL`,
      [...target, keep, from],
    );
    if (!listed)
      await tx.query(`INSERT INTO client_service_staff (client_id, service_id, staff_id, keep, starts_on, created_by) VALUES ($1, $2, $3, $4, $5, $6)`, [...target, keep, from, userId]);

    let standing = 0;
    let drafts = 0;
    if (sessions !== 'keep') {
      const { rowCount } = await tx.query(
        `UPDATE draft_sessions d SET ${sessions === 'move' ? 'staff_id = $6::uuid' : 'deleted_at = now()'}, updated_by = $5
           FROM schedule_weeks w
          WHERE w.id = d.week_id AND w.deleted_at IS NULL AND w.status <> 'published' AND d.clockify_entry_id IS NULL AND d.deleted_at IS NULL
            AND d.client_id = $1 AND d.service_id = $2 AND d.staff_id = $3 AND d.on_date >= $4::date`,
        [item.clientId, item.serviceId, staff.id, from, userId, ...(sessions === 'move' ? [item.toStaffId] : [])],
      );
      drafts = rowCount ?? 0;
      const { rows: running } = await tx.query<{ id: string }>(
        `SELECT id FROM standing_sessions WHERE client_id = $1 AND service_id = $2 AND staff_id = $3 AND deleted_at IS NULL AND (ends_on IS NULL OR ends_on >= $4::date) ORDER BY id`,
        [item.clientId, item.serviceId, staff.id, from],
      );
      standing = running.length;
      const extra = { via: 'therapist_switch' };
      for (const { id } of running) {
        const row = (await loadStandingRow(tx, id, true))!;
        if (sessions === 'move') {
          const patch = { staffId: item.toStaffId };
          const { standingId } = await changeStandingFrom(tx, req, row, from, patch, extra);
          // Sessions already booked are linked to the new one, so the job never makes them twice.
          await followStanding(tx, userId, row.id, standingId, from, patch);
        } else {
          await endStandingFrom(tx, req, row, from, extra);
          await dropDraftsFrom(tx, userId, row.id, from);
        }
      }
    }
    await writeAudit(tx, {
      ...auditContext(req),
      action: 'client.therapist_switched',
      outcome: 'success',
      entityType: 'clients',
      entityId: item.clientId,
      metadata: { serviceId: item.serviceId, fromStaffId: staff.id, toStaffId: item.toStaffId, from, sessions, standing, drafts },
    });
  }
}
