import { CLIENT_MISSING, PLAN_ONLY_MISSING, isAssistantService, isFeeService, sessionSetting, type AgreedMissing, type ClientMissing } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { staffRowOnSql } from './client-flags.ts';
import { loadNameRules } from './clinic-settings.ts';
import { nextRepeatSql } from './repeat.ts';

/**
 * What scheduling needs and a client doesn't have yet (packages/shared/src/client-missing.ts), as SQL
 * over `clients c`. `today` is the clinic's date, from clinicToday (never from a request).
 */
const day = (today: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('client-missing: not a date');
  return `'${today}'::date`;
};

/** Not ended: running now or starting later. */
export const currentSql = (alias: string, today: string) => `${alias}.deleted_at IS NULL AND (${alias}.ends_on IS NULL OR ${alias}.ends_on >= ${day(today)})`;

/** A recurring session with a date still to come: the same rule as `checkedOn` (agreed-schedule.ts). */
export const currentStandingSql = (alias: string, today: string) => {
  const from = `GREATEST(${alias}.starts_on, ${day(today)})`;
  return `${alias}.deleted_at IS NULL AND (${alias}.ends_on IS NULL OR ${alias}.ends_on >= ${nextRepeatSql(alias, from)})`;
};

export const hasGoalSql = (today: string) => `EXISTS (SELECT 1 FROM client_goals cg WHERE cg.client_id = c.id AND ${currentSql('cg', today)})`;
export const hasStandingSql = (today: string) => `EXISTS (SELECT 1 FROM standing_sessions ss WHERE ss.client_id = c.id AND ${currentStandingSql('ss', today)})`;
export const hasAvailabilitySql = (today: string) => `EXISTS (SELECT 1 FROM client_availability ca WHERE ca.client_id = c.id AND ${currentSql('ca', today)})`;

/** What the checks need besides the client: the clinic's date, and services that need no therapist or no place. */
export interface MissingOn {
  today: string;
  /** Services with no therapist of their own to pick: the assistant's, fees, and staff-only ones. */
  noTherapist: string[];
  /** Those, and services given away from the clinic (in-home, online, community, school). */
  noPlace: string[];
}

/** Read from the services' names with the clinic's name rules. */
export async function loadMissingOn(q: DbClient, today: string): Promise<MissingOn> {
  const rules = await loadNameRules(q);
  const { rows } = await q.query<{ id: string; name: string; kind: string }>(`SELECT id, name, kind FROM services`);
  const none = (s: (typeof rows)[number]) => s.kind !== 'client' || isAssistantService(s.name, rules) || isFeeService(s.name, rules);
  const away = (s: (typeof rows)[number]) => !['clinic', null].includes(sessionSetting(s.name, [], rules));
  return { today, noTherapist: rows.filter(none).map((s) => s.id), noPlace: rows.filter((s) => none(s) || away(s)).map((s) => s.id) };
}

const uuids = (ids: readonly string[]) => {
  if (!ids.every((x) => /^[0-9a-f-]{36}$/i.test(x))) throw new Error('client-missing: not an id');
  return `'{${ids.join(',')}}'::uuid[]`;
};

/** Services they still take: not ended. */
const takes = (today: string) =>
  `EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.deleted_at IS NULL AND (cs.ended_on IS NULL OR cs.ended_on >= ${day(today)}))`;

/**
 * Services whose kept therapist ("Only them") has left, inactive or past their last day, with nobody
 * else kept who is still here, now or from a later day. A FROM ... WHERE over `clients c`, with the
 * row as `k`, the therapist as `st` and the service as `sv`.
 */
const here = (alias: string, today: string) => `${alias}.deleted_at IS NULL AND ${alias}.active AND (${alias}.last_day IS NULL OR ${alias}.last_day >= ${day(today)})`;
export const therapistLeftFrom = (today: string) => `client_service_staff k
    JOIN staff st ON st.id = k.staff_id
    JOIN services sv ON sv.id = k.service_id
    JOIN client_services cs ON cs.client_id = k.client_id AND cs.service_id = k.service_id AND cs.deleted_at IS NULL AND (cs.ended_on IS NULL OR cs.ended_on >= ${day(today)})
   WHERE k.client_id = c.id AND k.deleted_at IS NULL AND k.keep AND ${staffRowOnSql('k', day(today))} AND NOT (${here('st', today)})
     AND NOT EXISTS (SELECT 1 FROM client_service_staff o JOIN staff os ON os.id = o.staff_id
                      WHERE o.client_id = k.client_id AND o.service_id = k.service_id AND o.deleted_at IS NULL AND o.keep
                        AND (o.ends_on IS NULL OR o.ends_on >= ${day(today)}) AND ${here('os', today)})`;

/** Services they take with no therapist picked who is still here. A kept one who left is `therapistLeft`. */
const serviceTherapistFrom = (on: MissingOn) => `client_services cs
   WHERE cs.client_id = c.id AND cs.deleted_at IS NULL AND (cs.ended_on IS NULL OR cs.ended_on >= ${day(on.today)}) AND cs.service_id <> ALL(${uuids(on.noTherapist)})
     AND NOT EXISTS (SELECT 1 FROM client_service_staff k JOIN staff st ON st.id = k.staff_id
                      WHERE k.client_id = cs.client_id AND k.service_id = cs.service_id AND ${currentSql('k', on.today)} AND (k.keep OR (${here('st', on.today)})))`;

/** Services they take at the clinic with no answer to where; a location that was removed is no answer. */
const serviceLocationFrom = (on: MissingOn) => `client_services cs
   WHERE cs.client_id = c.id AND cs.deleted_at IS NULL AND (cs.ended_on IS NULL OR cs.ended_on >= ${day(on.today)}) AND cs.service_id <> ALL(${uuids(on.noPlace)})
     AND NOT cs.no_fixed_location AND NOT EXISTS (SELECT 1 FROM locations l WHERE l.id = cs.location_id AND l.deleted_at IS NULL)`;

/** Recurring sessions at the clinic with no location. */
const standingLocationFrom = (on: MissingOn) =>
  `standing_sessions ss WHERE ss.client_id = c.id AND ${currentStandingSql('ss', on.today)} AND ss.service_id <> ALL(${uuids(on.noPlace)}) AND ss.location IS NULL`;

/** The same with no room, unless their location has no rooms to pick from. */
const standingRoomFrom = (on: MissingOn) =>
  `standing_sessions ss WHERE ss.client_id = c.id AND ${currentStandingSql('ss', on.today)} AND ss.service_id <> ALL(${uuids(on.noPlace)}) AND ss.room IS NULL
     AND (ss.location IS NULL OR EXISTS (SELECT 1 FROM rooms r JOIN locations l ON l.id = r.location_id AND l.deleted_at IS NULL
                                          WHERE r.deleted_at IS NULL AND lower(l.clockify_value) = lower(ss.location)))`;

function missingOne(key: ClientMissing, on: MissingOn): string {
  const { today } = on;
  switch (key) {
    case 'services':
      return `NOT ${takes(today)}`;
    case 'serviceTherapist':
      return `EXISTS (SELECT 1 FROM ${serviceTherapistFrom(on)})`;
    case 'therapistLeft':
      return `EXISTS (SELECT 1 FROM ${therapistLeftFrom(today)})`;
    case 'contact':
      return `NOT EXISTS (SELECT 1 FROM client_contacts cc WHERE cc.client_id = c.id AND cc.deleted_at IS NULL AND coalesce(cc.email, '') <> '')`;
    case 'gender':
      return 'c.gender IS NULL';
    case 'startDate':
      // Only before their first session: after that the date changes nothing.
      return `(c.start_date IS NULL AND NOT EXISTS (SELECT 1 FROM clockify_time_entries e
                WHERE e.workspace_id = c.workspace_id AND e.clockify_project_id = c.clockify_project_id AND e.deleted_in_source_at IS NULL AND e.start_at <= now()))`;
    case 'goal':
      return `NOT ${hasGoalSql(today)}`;
    case 'standing':
      return `NOT ${hasStandingSql(today)}`;
    case 'standingLocation':
      return `EXISTS (SELECT 1 FROM ${standingLocationFrom(on)})`;
    case 'standingRoom':
      return `EXISTS (SELECT 1 FROM ${standingRoomFrom(on)})`;
    case 'serviceLocation':
      return `EXISTS (SELECT 1 FROM ${serviceLocationFrom(on)})`;
    case 'availability':
      return `NOT ${hasAvailabilitySql(today)}`;
    case 'dyad':
      return 'c.dyad IS NULL';
    case 'sessionDays':
      return 'c.session_days IS NULL';
  }
}

/** The shared needsClientInfo, in SQL. */
const NEEDS_INFO = "(NOT c.archived AND c.care_status <> 'discharged')";

export const needsInfoSql = NEEDS_INFO;

/** What this account may be told is missing. */
export const missingKeys = (canPlan: boolean): ClientMissing[] => CLIENT_MISSING.filter((k) => canPlan || !PLAN_ONLY_MISSING.includes(k));

/** True when any of these is missing. */
export const anyMissingSql = (keys: readonly ClientMissing[], on: MissingOn) =>
  `(${NEEDS_INFO} AND (${keys.map((k) => missingOne(k, on)).join(' OR ')}))`;

/** The missing keys as a text[], in the order of CLIENT_MISSING. */
export const missingListSql = (keys: readonly ClientMissing[], on: MissingOn) =>
  `(CASE WHEN ${NEEDS_INFO} THEN array_remove(ARRAY[${keys.map((k) => `CASE WHEN ${missingOne(k, on)} THEN '${k}' END`).join(', ')}]::text[], NULL) ELSE '{}'::text[] END)`;

/** Which services have no therapist or no location, and which recurring sessions no location or room: the same rules, for one client. */
export async function loadAgreedMissing(q: DbClient, clientId: string, today: string): Promise<AgreedMissing> {
  const on = await loadMissingOn(q, today);
  const ids = (column: string, from: string) => `ARRAY(SELECT ${column} FROM ${from})`;
  const { rows } = await q.query<AgreedMissing>(
    `SELECT ${ids('cs.service_id', serviceTherapistFrom(on))} AS "therapistServiceIds",
            ${ids('cs.service_id', serviceLocationFrom(on))} AS "locationServiceIds",
            ${ids('ss.id', standingLocationFrom(on))} AS "locationStandingIds",
            ${ids('ss.id', standingRoomFrom(on))} AS "roomStandingIds"
       FROM clients c WHERE c.id = $1 AND ${NEEDS_INFO}`,
    [clientId],
  );
  return rows[0] ?? { therapistServiceIds: [], locationServiceIds: [], locationStandingIds: [], roomStandingIds: [] };
}
