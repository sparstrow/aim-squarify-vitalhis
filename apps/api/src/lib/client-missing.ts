import { CLIENT_MISSING, PLAN_ONLY_MISSING, type ClientMissing } from '@vitalhis/shared';
import { staffRowOnSql } from './client-flags.ts';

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

export const hasGoalSql = (today: string) => `EXISTS (SELECT 1 FROM client_goals cg WHERE cg.client_id = c.id AND ${currentSql('cg', today)})`;
export const hasStandingSql = (today: string) => `EXISTS (SELECT 1 FROM standing_sessions ss WHERE ss.client_id = c.id AND ${currentSql('ss', today)})`;
export const hasAvailabilitySql = (today: string) => `EXISTS (SELECT 1 FROM client_availability ca WHERE ca.client_id = c.id AND ${currentSql('ca', today)})`;

/** Services they still take: not ended. */
const takes = (today: string, extra = '') =>
  `EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.deleted_at IS NULL AND (cs.ended_on IS NULL OR cs.ended_on >= ${day(today)})${extra})`;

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

function missingOne(key: ClientMissing, today: string): string {
  switch (key) {
    case 'services':
      return `NOT ${takes(today)}`;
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
    case 'serviceLocation':
      return `(c.per_service_locations AND ${takes(today, ' AND cs.location_id IS NULL')})`;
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
export const anyMissingSql = (keys: readonly ClientMissing[], today: string) =>
  `(${NEEDS_INFO} AND (${keys.map((k) => missingOne(k, today)).join(' OR ')}))`;

/** The missing keys as a text[], in the order of CLIENT_MISSING. */
export const missingListSql = (keys: readonly ClientMissing[], today: string) =>
  `(CASE WHEN ${NEEDS_INFO} THEN array_remove(ARRAY[${keys.map((k) => `CASE WHEN ${missingOne(k, today)} THEN '${k}' END`).join(', ')}]::text[], NULL) ELSE '{}'::text[] END)`;
