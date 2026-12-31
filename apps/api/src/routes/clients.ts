import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CARE_STATUS_LABELS,
  CARE_STATUSES,
  CLIENT_TABS,
  EXPORT_MAX_ROWS,
  clientBulkUpdateSchema,
  clientCareStatusUpdateSchema,
  clientDyadUpdateSchema,
  clientFlagsUpdateSchema,
  clientSessionDaysUpdateSchema,
  clientSiblingInputSchema,
  CLIENT_SIBLINGS_MAX,
  GENDER_FILTER_VALUES,
  GENDER_LABELS,
  GENDER_NOT_SET,
  genderImpactTotal,
  type Gender,
  type ClientGrouping,
  type SiblingOptions,
  type ClientFlags,
  clientLastDayUpdateSchema,
  clientStartDateUpdateSchema,
  clientDateOfBirthUpdateSchema,
  ageText,
  clientPriceGroupUpdateSchema,
  clientServicesUpdateSchema,
  clientsExportSchema,
  clientsFacetsQuerySchema,
  clientsOrderQuerySchema,
  clientsQuerySchema,
  countFilterConditions,
  filterFieldNames,
  RATE_MATCHES,
  type AssignSuggestedResult,
  type ClientBulkResult,
  type ClientExportColumn,
  type CareStatus,
  type DyadSetting,
  DYAD_LABELS,
  DYAD_SETTINGS,
  SESSION_DAYS,
  SESSION_DAYS_LABELS,
  type SessionDays,
  CLIENT_MISSING_LABELS,
  CLIENT_PLAN_FIELDS,
  CLIENT_SET_VALUES,
  PLAN_ONLY_MISSING,
  type ClientListRow,
  type ClientNamesResponse,
  goalShort,
  WEEKDAYS_SHORT,
  type ClientMissing,
  isFilterGroup,
  type ClientDetail,
  type ClientFacetOption,
  type ClientFilterField,
  type ClientGroupBy,
  type ClientGroupSummary,
  type ClientSort,
  type ClientTab,
  type ClientsTabCounts,
  type ClientsFacetsResponse,
  type ClientsOrderResponse,
  type ClientsResponse,
  type PriceGroupRef,
  type RateMatch,
  type LinkedService,
  type Service,
  type ServicesResponse,
  serviceReviewActionSchema,
  servicePauseResumeSchema,
  servicePauseSaveSchema,
  serviceEndSchema,
  serviceEndPreviewRequestSchema,
  serviceHoldPreviewRequestSchema,
  can,
  recurringCountText,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { seesMoney } from '../auth/scope.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { cancelledSql, loadClinicSettings, loadNameRules } from '../lib/clinic-settings.ts';
import { HttpError } from '../lib/errors.ts';
import { isExcluded } from '../lib/exclusions.ts';
import { anyMissingSql, currentSql, currentStandingSql, hasAvailabilitySql, hasGoalSql, hasStandingSql, loadMissingOn, missingKeys, missingListSql, needsInfoSql, therapistLeftFrom, type MissingOn } from '../lib/client-missing.ts';
import { genderPairs } from '../lib/gender-rule.ts';
import { processClientDepartures } from '../lib/client-departures.ts';
import { linkedServicesJson, reviewServiceLink } from '../lib/linked-services.ts';
import { staffRowOnSql } from '../lib/client-flags.ts';
import { therapistOffSql } from '../lib/time-off-sessions.ts';
import { endService, pauseService, previewServicePlans, resumeService, servicesRemoved, type PlanWindow } from '../lib/service-hold.ts';
import { refreshServiceState } from '../clockify/service-usage.ts';
import { compileFilterTree, invalidFilter, type SqlFieldDef, type SqlFieldMap } from '../lib/filter-sql.ts';
import { buildWorkbook, dateCell, sendXlsx, textCell, type XlsxColumn } from '../lib/xlsx.ts';

/**
 * Clients (synced from Clockify projects) and the services each one takes (ours).
 * Client names, and which services a client takes, are PHI: every read and change is audited.
 */

interface ClientRow {
  id: string;
  workspace_id: string;
  name: string;
  archived: boolean;
  care_status: CareStatus;
  last_day: string | null;
  start_date: string | null;
  date_of_birth: string | null;
  gender: Gender | null;
  services: LinkedService[];
  price_group: PriceGroupRef | null;
  rate_match: RateMatch;
  suggested_price_group: PriceGroupRef | null;
  last_session_at: Date | null;
  next_session_at: Date | null;
  dyad: DyadSetting | null;
  session_days: SessionDays | null;
  missing: ClientMissing[];
}

/** The weekly goals, standing sessions and availability (schedule.plan). */
interface PlanColumns {
  goals: NonNullable<ClientListRow['plan']>['goals'];
  standing_count: number;
  standing_two: number;
  available_days: number[];
}
type ExportRow = ClientRow & Partial<PlanColumns>;

/** The list adds each client's first parent or contact (PHI: the route needs clients.read, as contacts do). */
interface ClientListDbRow extends ClientRow, Partial<PlanColumns> {
  contact_name: string | null;
  contact_email: string | null;
  contact_count: number;
}

const CONTACT_LATERAL = `
  LEFT JOIN LATERAL (
    SELECT cc.name, cc.email, count(*) OVER ()::int AS total
      FROM client_contacts cc
     WHERE cc.client_id = c.id AND cc.deleted_at IS NULL
     ORDER BY cc.created_at, cc.id
     LIMIT 1
  ) contact ON true`;

const likePattern = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const idParams = z.object({ id: z.string().uuid() });
const siblingParams = z.object({ id: z.uuid(), siblingId: z.uuid() });
const linkParams = z.object({ id: z.string().uuid(), serviceId: z.string().uuid() });
const pauseParams = z.object({ pauseId: z.string().uuid() });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PRICE_CHECK_REVIEW_SQL =
  '(c.price_group_id IS NULL OR c.price_group_id IS DISTINCT FROM coalesce(c.suggested_price_group_id, c.price_group_id))';

/** A service on the client that sessions added and no session uses any more. */
const SERVICE_CHECK_REVIEW_SQL = `EXISTS (SELECT 1 FROM client_services cs
  WHERE cs.client_id = c.id AND cs.deleted_at IS NULL AND cs.source = 'sessions' AND cs.session_count = 0)`;

const RATE_MATCH_LABELS: Record<RateMatch, string> = {
  template: 'Matches template',
  custom: 'Custom rates',
  ambiguous: 'Multiple templates',
  none: 'No comparable rates',
};

function parseUuids(values: string[], field: string): { ids: string[]; hasEmpty: boolean } {
  let hasEmpty = false;
  const ids: string[] = [];
  for (const v of values) {
    if (v === '') {
      hasEmpty = true;
    } else if (UUID_RE.test(v)) {
      ids.push(v);
    } else {
      throw invalidFilter(field);
    }
  }
  return { ids, hasEmpty };
}

/** Filter on a text column holding one of `allowed`. */
function enumField(column: string, allowed: readonly string[]): SqlFieldDef {
  return {
    kind: 'custom',
    build(op, values, bind, field) {
      if (op === 'is_empty' || op === 'is_not_empty') throw invalidFilter(field);
      if (values.length === 0) return null;
      const parsed = values.map((v) => {
        const low = v.trim().toLowerCase();
        if (!allowed.includes(low)) throw invalidFilter(field);
        return low;
      });
      if (op === 'is') return `${column} = ANY(${bind(parsed)}::text[])`;
      if (op === 'is_not') return `NOT (${column} = ANY(${bind(parsed)}::text[]))`;
      throw invalidFilter(field);
    },
  };
}

/** A text filter on any of the client's parents, like the search box. "Is not" means no parent matches. */
function contactFilter(column: 'name' | 'email'): SqlFieldDef {
  return {
    kind: 'custom',
    build(op, values, bind, field) {
      const any = (cond: string) => `EXISTS (SELECT 1 FROM client_contacts cc WHERE cc.client_id = c.id AND cc.deleted_at IS NULL AND ${cond})`;
      const filled = any(`coalesce(cc.${column}, '') <> ''`);
      if (op === 'is_empty') return `(NOT ${filled})`;
      if (op === 'is_not_empty') return filled;
      const wanted = values.filter((v) => v !== '');
      if (wanted.length === 0) return null;
      if (op === 'is' || op === 'is_not') {
        const match = any(`lower(cc.${column}) = ANY(${bind(wanted.map((v) => v.toLowerCase()))}::text[])`);
        return op === 'is' ? match : `(NOT ${match})`;
      }
      if (op === 'contains' || op === 'not_contains') {
        const match = any(`cc.${column} ILIKE ANY(${bind(wanted.map(likePattern))}::text[])`);
        return op === 'contains' ? match : `(NOT ${match})`;
      }
      throw invalidFilter(field);
    },
  };
}

/** Filter on whether something is filled in: "set" or "not_set". */
function setField(has: string): SqlFieldDef {
  return enumField(`(CASE WHEN ${has} THEN 'set' ELSE 'not_set' END)`, CLIENT_SET_VALUES);
}

/** Missing information: any of the picked things; "is empty" means nothing is missing. */
function missingField(keys: readonly ClientMissing[], on: MissingOn): SqlFieldDef {
  return {
    kind: 'custom',
    build(op, values, _bind, field) {
      if (op === 'is_not_empty') return anyMissingSql(keys, on);
      if (op === 'is_empty') return `(NOT ${anyMissingSql(keys, on)})`;
      if (op !== 'is' && op !== 'is_not') throw invalidFilter(field);
      if (values.length === 0) return null;
      const wanted = values.map((v) => {
        const key = keys.find((k) => k === v);
        if (!key) throw invalidFilter(field);
        return key;
      });
      return op === 'is' ? anyMissingSql(wanted, on) : `(NOT ${anyMissingSql(wanted, on)})`;
    },
  };
}

function clientFieldMap(timeZone: string, on: MissingOn, canPlan: boolean): SqlFieldMap<ClientFilterField> {
  const { today } = on;
  return {
    name: { kind: 'text', expr: 'c.name' },
    missing: missingField(missingKeys(canPlan), on),
    dyad: enumField("coalesce(c.dyad, 'not_set')", [...DYAD_SETTINGS, 'not_set']),
    sessionDays: enumField("coalesce(c.session_days, 'not_set')", [...SESSION_DAYS, 'not_set']),
    startDate: { kind: 'date', expr: 'c.start_date' },
    dateOfBirth: { kind: 'date', expr: 'c.date_of_birth' },
    goal: setField(hasGoalSql(today)),
    standing: setField(hasStandingSql(today)),
    availability: setField(hasAvailabilitySql(today)),
    parentName: contactFilter('name'),
    parentEmail: contactFilter('email'),
    careStatus: enumField('c.care_status', CARE_STATUSES),
    gender: enumField("coalesce(c.gender, 'not_set')", GENDER_FILTER_VALUES),
    service: {
      kind: 'custom',
      build(op, values, bind, field) {
        const hasAny = 'EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.deleted_at IS NULL)';
        if (op === 'is_empty') return `(NOT ${hasAny})`;
        if (op === 'is_not_empty') return hasAny;
        if (values.length === 0) return null;
        const { ids, hasEmpty } = parseUuids(values, field);
        if (op === 'is') {
          if (ids.length > 0 && hasEmpty) {
            return `(EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.service_id = ANY(${bind(ids)}::uuid[]) AND cs.deleted_at IS NULL) OR NOT ${hasAny})`;
          }
          if (ids.length > 0) {
            return `EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.service_id = ANY(${bind(ids)}::uuid[]) AND cs.deleted_at IS NULL)`;
          }
          return `(NOT ${hasAny})`;
        }
        if (op === 'is_not') {
          if (ids.length > 0 && hasEmpty) {
            return `(${hasAny} AND NOT EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.service_id = ANY(${bind(ids)}::uuid[]) AND cs.deleted_at IS NULL))`;
          }
          if (ids.length > 0) {
            return `NOT EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.service_id = ANY(${bind(ids)}::uuid[]) AND cs.deleted_at IS NULL)`;
          }
          return hasAny;
        }
        throw invalidFilter(field);
      },
    },
    priceGroup: {
      kind: 'custom',
      build(op, values, bind, field) {
        if (op === 'is_empty') return '(c.price_group_id IS NULL)';
        if (op === 'is_not_empty') return '(c.price_group_id IS NOT NULL)';
        if (values.length === 0) return null;
        const { ids, hasEmpty } = parseUuids(values, field);
        if (op === 'is') {
          if (ids.length > 0 && hasEmpty) {
            return `(c.price_group_id = ANY(${bind(ids)}::uuid[]) OR c.price_group_id IS NULL)`;
          }
          if (ids.length > 0) {
            return `c.price_group_id = ANY(${bind(ids)}::uuid[])`;
          }
          return '(c.price_group_id IS NULL)';
        }
        if (op === 'is_not') {
          if (ids.length > 0 && hasEmpty) {
            return `(c.price_group_id IS NOT NULL AND NOT (c.price_group_id = ANY(${bind(ids)}::uuid[])))`;
          }
          if (ids.length > 0) {
            return `(c.price_group_id IS NULL OR NOT (c.price_group_id = ANY(${bind(ids)}::uuid[])))`;
          }
          return '(c.price_group_id IS NOT NULL)';
        }
        throw invalidFilter(field);
      },
    },
    rateMatch: {
      kind: 'custom',
      build(op, values, bind, field) {
        if (op === 'is_empty') return "(c.rate_match IS NULL OR c.rate_match = '')";
        if (op === 'is_not_empty') return "(c.rate_match IS NOT NULL AND c.rate_match <> '')";
        if (values.length === 0) return null;
        const parsed = values.map((v) => {
          const low = v.trim().toLowerCase();
          if (!(RATE_MATCHES as readonly string[]).includes(low)) throw invalidFilter(field);
          return low;
        });
        if (op === 'is') return `c.rate_match = ANY(${bind(parsed)}::text[])`;
        if (op === 'is_not') return `NOT (c.rate_match = ANY(${bind(parsed)}::text[]))`;
        throw invalidFilter(field);
      },
    },
    priceCheck: {
      kind: 'custom',
      build(op, values, _bind, field) {
        if (values.length === 0) return null;
        for (const v of values) {
          if (v !== 'needs_review') throw invalidFilter(field);
        }
        if (op === 'is') return PRICE_CHECK_REVIEW_SQL;
        if (op === 'is_not') return `(NOT ${PRICE_CHECK_REVIEW_SQL})`;
        throw invalidFilter(field);
      },
    },
    serviceCheck: {
      kind: 'custom',
      build(op, values, _bind, field) {
        if (values.length === 0) return null;
        for (const v of values) {
          if (v !== 'needs_review') throw invalidFilter(field);
        }
        if (op === 'is') return SERVICE_CHECK_REVIEW_SQL;
        if (op === 'is_not') return `(NOT ${SERVICE_CHECK_REVIEW_SQL})`;
        throw invalidFilter(field);
      },
    },
    lastSession: { kind: 'date', expr: (bind) => `(sess.last_session_at AT TIME ZONE ${bind(timeZone)})::date` },
    nextSession: { kind: 'date', expr: (bind) => `(sess.next_session_at AT TIME ZONE ${bind(timeZone)})::date` },
  };
}

function groupSql(groupBy: Exclude<ClientGroupBy, 'none'>): { keyExpr: string; orderExpr: string; needsPgJoin: boolean } {
  switch (groupBy) {
    case 'careStatus':
      return {
        keyExpr: 'c.care_status',
        orderExpr: "CASE c.care_status WHEN 'new' THEN 0 WHEN 'active' THEN 1 WHEN 'on_hold' THEN 2 ELSE 3 END",
        needsPgJoin: false,
      };
    case 'priceGroup':
      return {
        keyExpr: 'pg.name',
        orderExpr: 'lower(pg.name) ASC NULLS LAST, pg.name ASC NULLS LAST',
        needsPgJoin: true,
      };
    case 'rateMatch':
      return {
        keyExpr: 'c.rate_match',
        orderExpr: "CASE c.rate_match WHEN 'template' THEN 1 WHEN 'custom' THEN 2 WHEN 'ambiguous' THEN 3 ELSE 4 END, c.rate_match ASC",
        needsPgJoin: false,
      };
    case 'archived':
      return {
        keyExpr: "CASE WHEN c.archived THEN 'true' ELSE 'false' END",
        orderExpr: "CASE WHEN c.archived THEN 'true' ELSE 'false' END ASC",
        needsPgJoin: false,
      };
  }
}

/** The parent the table shows (CONTACT_LATERAL's first), as a sort value. */
const shownContact = (column: 'name' | 'email') =>
  `(SELECT lower(NULLIF(cc.${column}, '')) FROM client_contacts cc WHERE cc.client_id = c.id AND cc.deleted_at IS NULL ORDER BY cc.created_at, cc.id LIMIT 1)`;

function sortSql(sort: ClientSort | undefined, canPlan: boolean, on: MissingOn): string {
  const { today } = on;
  if (!sort) return 'lower(c.name) ASC, c.id ASC';
  const dir = sort.dir === 'asc' ? 'ASC' : 'DESC';
  switch (sort.key) {
    case 'name':
      return `lower(c.name) ${dir}, c.id ${dir}`;
    case 'parentName':
      return `${shownContact('name')} ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC`;
    case 'parentEmail':
      return `${shownContact('email')} ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC`;
    case 'careStatus':
      // In the order a client moves through them, like grouping by status.
      return `CASE c.care_status WHEN 'new' THEN 0 WHEN 'active' THEN 1 WHEN 'on_hold' THEN 2 ELSE 3 END ${dir}, lower(c.name) ASC, c.id ASC`;
    case 'priceGroup':
      return `(SELECT lower(g.name) FROM price_groups g WHERE g.id = c.price_group_id) ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC`;
    case 'services':
      return `(SELECT string_agg(lower(sv.name), ', ' ORDER BY lower(sv.name)) FROM client_services cs JOIN services sv ON sv.id = cs.service_id
                WHERE cs.client_id = c.id AND cs.deleted_at IS NULL) ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC`;
    case 'missing':
      return `cardinality(${missingListSql(missingKeys(canPlan), on)}) ${dir}, lower(c.name) ASC, c.id ASC`;
    case 'gender':
      return `c.gender ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC`;
    case 'dateOfBirth':
      return `c.date_of_birth ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC`;
    case 'age':
      // The youngest was born last.
      return `c.date_of_birth ${dir === 'ASC' ? 'DESC' : 'ASC'} NULLS LAST, lower(c.name) ASC, c.id ASC`;
    case 'startDate':
      return `c.start_date ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC`;
    case 'goal':
      return `(SELECT string_agg(lower(coalesce(d.name, sv.name)), ', ' ORDER BY lower(coalesce(d.name, sv.name))) FROM client_goals cg LEFT JOIN services sv ON sv.id = cg.service_id LEFT JOIN disciplines d ON d.id = cg.discipline_id
                WHERE cg.client_id = c.id AND ${currentSql('cg', today)}) ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC`;
    case 'standing':
      return `(SELECT NULLIF(count(*), 0) FROM standing_sessions ss WHERE ss.client_id = c.id AND ${currentStandingSql('ss', today)}) ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC`;
    case 'lastSession':
      return `sess.last_session_at ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC`;
    case 'nextSession':
      return `sess.next_session_at ${dir} NULLS LAST, lower(c.name) ASC, c.id ASC`;
  }
}

const SESS_LATERAL = `
  LEFT JOIN LATERAL (
    SELECT max(e.start_at) FILTER (WHERE e.start_at <= now()) AS last_session_at,
           min(e.start_at) FILTER (WHERE e.start_at > now()) AS next_session_at
      FROM clockify_time_entries e
     WHERE e.workspace_id = c.workspace_id
       AND e.clockify_project_id = c.clockify_project_id
       AND e.deleted_in_source_at IS NULL
  ) sess ON true`;

/** Per client: its services, and its last and next session (sessions match on the Clockify project id). */
const clientColumns = (canPlan: boolean, on: MissingOn) => `
  c.id, c.workspace_id, c.name, c.archived, c.care_status, to_char(c.last_day, 'YYYY-MM-DD') AS last_day,
  to_char(c.start_date, 'YYYY-MM-DD') AS start_date, to_char(c.date_of_birth, 'YYYY-MM-DD') AS date_of_birth, c.gender,
  ${linkedServicesJson('client', 'c.id')} AS services,
  (SELECT json_build_object('id', g.id, 'name', g.name, 'kind', g.kind) FROM price_groups g WHERE g.id = c.price_group_id) AS price_group,
  c.rate_match,
  (SELECT json_build_object('id', g.id, 'name', g.name, 'kind', g.kind) FROM price_groups g
    WHERE g.id = c.suggested_price_group_id AND g.deleted_at IS NULL) AS suggested_price_group,
  sess.last_session_at,
  sess.next_session_at,
  c.dyad, c.session_days,
  ${missingListSql(missingKeys(canPlan), on)} AS missing`;

/** Weekly goals, standing sessions and the days they can come: for schedule.plan only. */
const planColumns = (canPlan: boolean, today: string) =>
  canPlan
    ? `,
  coalesce((SELECT json_agg(json_build_object('name', coalesce(d.name, sv.name), 'unit', cg.unit, 'amount', cg.amount, 'everyWeeks', cg.every_weeks) ORDER BY lower(coalesce(d.name, sv.name)), cg.starts_on)
     FROM client_goals cg LEFT JOIN services sv ON sv.id = cg.service_id LEFT JOIN disciplines d ON d.id = cg.discipline_id WHERE cg.client_id = c.id AND ${currentSql('cg', today)}), '[]') AS goals,
  (SELECT count(*)::int FROM standing_sessions ss WHERE ss.client_id = c.id AND ${currentStandingSql('ss', today)}) AS standing_count,
  (SELECT count(*)::int FROM standing_sessions ss WHERE ss.client_id = c.id AND ss.every_weeks = 2 AND ${currentStandingSql('ss', today)}) AS standing_two,
  coalesce((SELECT json_agg(d.weekday ORDER BY d.weekday) FROM (SELECT DISTINCT ca.weekday FROM client_availability ca WHERE ca.client_id = c.id AND ${currentSql('ca', today)}) d), '[]') AS available_days`
    : '';

const toClient = (r: ClientRow) => ({
  id: r.id,
  workspaceId: r.workspace_id,
  name: r.name,
  archived: r.archived,
  careStatus: r.care_status,
  lastDay: r.last_day,
  startDate: r.start_date,
  dateOfBirth: r.date_of_birth,
  gender: r.gender,
  services: r.services,
  priceGroup: r.price_group,
  rateMatch: r.rate_match,
  suggestedPriceGroup: r.suggested_price_group,
  lastSessionAt: r.last_session_at?.toISOString() ?? null,
  nextSessionAt: r.next_session_at?.toISOString() ?? null,
  dyad: r.dyad,
  missing: r.missing,
});

/** What a client looks like to someone without billing.read: no price group or rate match. */
const NO_MONEY = { priceGroup: null, rateMatch: 'none', suggestedPriceGroup: null } as const;
const billingOnly = () => new HttpError(403, 'billing_only', 'Price groups and rates need billing access.');

/** Whether a client list request filters or groups by price group, rate match or price check. */
function usesPricing(q: z.output<typeof clientsQuerySchema>): boolean {
  const fields = filterFieldNames(q.filter);
  return (
    q.priceGroup !== undefined ||
    q.groupBy === 'priceGroup' ||
    q.groupBy === 'rateMatch' ||
    q.sort?.key === 'priceGroup' ||
    fields.includes('priceGroup') ||
    fields.includes('rateMatch') ||
    fields.includes('priceCheck')
  );
}

const plans = (req: FastifyRequest) => can(req.auth!.user.permissions, 'schedule.plan');
const planOnly = () => new HttpError(403, 'plan_only', 'Weekly goals, recurring sessions and availability need schedule planning access.');
const PLAN_FIELDS: ReadonlySet<string> = new Set(CLIENT_PLAN_FIELDS);

/** Whether a request filters or sorts by what only schedule.plan may see. */
function usesPlan(q: z.output<typeof clientsQuerySchema>): boolean {
  if (q.sort && PLAN_FIELDS.has(q.sort.key)) return true;
  return (q.filter?.items ?? [])
    .flatMap((it) => (isFilterGroup(it) ? it.conditions : [it]))
    .some((c) => PLAN_FIELDS.has(c.field) || (c.field === 'missing' && c.values.some((v) => (PLAN_ONLY_MISSING as readonly string[]).includes(v))));
}

/** What each tab keeps (CLIENT_TABS). Fixed SQL: no input goes into it. */
const TAB_SQL: Record<ClientTab, string> = {
  active: "AND NOT c.archived AND c.care_status = 'active'",
  new: "AND NOT c.archived AND c.care_status = 'new'",
  on_hold: "AND NOT c.archived AND c.care_status = 'on_hold'",
  discharged: "AND NOT c.archived AND c.care_status = 'discharged'",
  archived: 'AND c.archived',
  all: '',
};

/** Most ids /api/clients/order returns. */
const ORDER_MAX_IDS = 10_000;

/** Shared WHERE / ORDER BY builder for /api/clients/query, /api/clients/order and /api/clients/export ('all'). */
function buildClientsQuery(q: z.output<typeof clientsQuerySchema>, config: Config, canPlan: boolean, on: MissingOn) {
  const effectiveTab = q.tab ?? q.status ?? 'active';
  const groupId = q.priceGroup && q.priceGroup !== 'none' && q.priceGroup !== 'review' ? q.priceGroup : null;
  const baseParams: unknown[] = [
    config.clockify.workspaceIds,
    q.search ? likePattern(q.search) : null,
    q.service && q.service !== 'none' ? q.service : null,
    q.service === 'none',
    groupId,
    q.priceGroup === 'none' || q.priceGroup === 'review' ? q.priceGroup : null,
  ];
  const compiled = compileFilterTree(q.filter, clientFieldMap(config.timeZone, on, canPlan), baseParams.length + 1);
  const filterParams = [...baseParams, ...compiled.params];
  const filterFields = filterFieldNames(q.filter);
  const needsSessInWhere = filterFields.includes('lastSession') || filterFields.includes('nextSession');

  const baseWhere = `c.deleted_at IS NULL
        AND c.workspace_id = ANY($1::text[])
        AND ($2::text IS NULL OR c.name ILIKE $2
             OR EXISTS (SELECT 1 FROM client_contacts cc WHERE cc.client_id = c.id AND cc.deleted_at IS NULL AND (cc.name ILIKE $2 OR cc.email ILIKE $2)))
        AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.service_id = $3 AND cs.deleted_at IS NULL))
        AND (NOT $4::boolean OR NOT EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.deleted_at IS NULL))
        AND ($5::uuid IS NULL OR c.price_group_id = $5)
        AND ($6::text IS NULL
             OR ($6 = 'none' AND c.price_group_id IS NULL)
             OR ($6 = 'review' AND ${PRICE_CHECK_REVIEW_SQL}))${compiled.sql ? `\n        AND ${compiled.sql}` : ''}`;

  const tabWhere = `${baseWhere}\n        ${TAB_SQL[effectiveTab]}`;

  const groupDef = q.groupBy !== 'none' ? groupSql(q.groupBy) : null;
  const pgJoin = groupDef?.needsPgJoin ? '\n        LEFT JOIN price_groups pg ON pg.id = c.price_group_id' : '';
  const sorted = sortSql(q.sort, canPlan, on);
  const orderBy = groupDef ? `${groupDef.orderExpr}, ${sorted}` : sorted;

  return { effectiveTab, groupId, filterParams, filterFields, needsSessInWhere, baseWhere, tabWhere, groupDef, pgJoin, orderBy };
}

const NOT_SET = 'Not set';

function clientExportColumns(keys: readonly ClientExportColumn[], hasArchived: boolean, timeZone: string): XlsxColumn<ExportRow>[] {
  const cols: XlsxColumn<ExportRow>[] = [];
  for (const key of keys) {
    switch (key) {
      case 'name':
        cols.push({ header: 'Client', width: 30, cell: (r) => textCell(r.name) });
        if (hasArchived) {
          cols.push({ header: 'Archived in Clockify', width: 20, cell: (r) => textCell(r.archived ? 'Yes' : 'No') });
        }
        break;
      case 'careStatus':
        cols.push({ header: 'Status', width: 14, cell: (r) => textCell(CARE_STATUS_LABELS[r.care_status]) });
        break;
      case 'priceGroup':
        cols.push({ header: 'Price group', width: 22, cell: (r) => textCell(r.price_group?.name ?? 'Not assigned') });
        break;
      case 'services':
        cols.push({ header: 'Services', width: 36, cell: (r) => textCell(r.services.map((s) => s.name).join(', ')) });
        break;
      case 'missing':
        cols.push({ header: 'Missing information', width: 44, cell: (r) => textCell(r.missing.map((k) => CLIENT_MISSING_LABELS[k]).join(', ')) });
        break;
      case 'dyad':
        cols.push({ header: 'Dyad', width: 22, cell: (r) => textCell(r.dyad ? DYAD_LABELS[r.dyad] : NOT_SET) });
        break;
      case 'goal':
        cols.push({ header: 'Goal', width: 36, cell: (r) => textCell(r.goals?.map((g) => goalShort(g)).join(', ') || NOT_SET) });
        break;
      case 'standing':
        cols.push({ header: 'Recurring sessions', width: 18, cell: (r) => textCell(r.standing_count ? recurringCountText(r.standing_count, r.standing_two ?? 0) : NOT_SET) });
        break;
      case 'gender':
        cols.push({ header: 'Gender', width: 12, cell: (r) => textCell(r.gender ? GENDER_LABELS[r.gender] : NOT_SET) });
        break;
      case 'dateOfBirth':
        cols.push({ header: 'Date of birth', width: 14, cell: (r) => textCell(r.date_of_birth ?? NOT_SET) });
        break;
      case 'age':
        cols.push({ header: 'Age', width: 12, cell: (r) => textCell(ageText(r.date_of_birth, clinicToday(timeZone)) ?? NOT_SET) });
        break;
      case 'startDate':
        cols.push({ header: 'Start date', width: 14, cell: (r) => textCell(r.start_date ?? NOT_SET) });
        break;
      case 'availability':
        cols.push({ header: 'Client availability', width: 26, cell: (r) => textCell(r.available_days?.map((d) => WEEKDAYS_SHORT[d - 1]).join(', ') || NOT_SET) });
        break;
      case 'sessionDays':
        cols.push({ header: 'Session days', width: 34, cell: (r) => textCell(r.session_days ? SESSION_DAYS_LABELS[r.session_days] : NOT_SET) });
        break;
      case 'lastSession':
        cols.push({ header: 'Last session', width: 14, cell: (r) => dateCell(r.last_session_at, timeZone) });
        break;
      case 'nextSession':
        cols.push({ header: 'Next session', width: 14, cell: (r) => dateCell(r.next_session_at, timeZone) });
        break;
    }
  }
  return cols;
}

export async function clientRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  app.post('/api/clients/query', { preHandler: requirePermission(db, 'clients.read') }, async (req) => {
    const q = clientsQuerySchema.parse(req.body);
    const money = seesMoney(req);
    if (!money && usesPricing(q)) throw billingOnly();
    const canPlan = plans(req);
    if (!canPlan && usesPlan(q)) throw planOnly();
    const today = clinicToday(config.timeZone);
    const on = await loadMissingOn(db, today);
    const built = buildClientsQuery(q, config, canPlan, on);

    const rowParams = [...built.filterParams, q.pageSize, (q.page - 1) * q.pageSize];
    const limitIdx = rowParams.length - 1;
    const offsetIdx = rowParams.length;

    const { rows } = await db.query<ClientListDbRow>(
      `SELECT ${clientColumns(canPlan, on)}${planColumns(canPlan, today)},
              contact.name AS contact_name, contact.email AS contact_email, coalesce(contact.total, 0) AS contact_count
         FROM clients c${built.pgJoin}${SESS_LATERAL}${CONTACT_LATERAL}
        WHERE ${built.tabWhere}
        ORDER BY ${built.orderBy}
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      rowParams,
    );

    const { rows: tabRows } = await db.query<ClientsTabCounts>(
      `SELECT ${CLIENT_TABS.map((t) => `count(*) FILTER (WHERE true ${TAB_SQL[t]})::int AS "${t}"`).join(',\n              ')}
         FROM clients c${built.needsSessInWhere ? SESS_LATERAL : ''}
        WHERE ${built.baseWhere}`,
      built.filterParams,
    );
    const tabCounts = tabRows[0]!;
    const total = tabCounts[built.effectiveTab];

    let groups: ClientGroupSummary[] | undefined;
    if (built.groupDef) {
      const { rows: groupRows } = await db.query<{ key: string | null; count: number }>(
        `SELECT ${built.groupDef.keyExpr} AS key,
                count(*)::int AS count
           FROM clients c${built.pgJoin}${built.needsSessInWhere ? SESS_LATERAL : ''}
          WHERE ${built.tabWhere}
          GROUP BY ${built.groupDef.keyExpr}
          ORDER BY ${built.groupDef.orderExpr}
          LIMIT 500`,
        built.filterParams,
      );
      groups = groupRows.map((g) => ({ key: g.key, count: g.count }));
    }

    // Never the search text or filter values (they may be client names).
    await writeAudit(db, {
      ...auditContext(req),
      action: 'clients.viewed',
      outcome: 'success',
      entityType: 'clients',
      metadata: {
        count: rows.length,
        page: q.page,
        status: built.effectiveTab,
        tab: built.effectiveTab,
        groupBy: q.groupBy,
        filterFields: built.filterFields,
        conditionCount: countFilterConditions(q.filter),
        searched: !!q.search,
        service: q.service ? (q.service === 'none' ? 'none' : 'one') : 'all',
        priceGroup: q.priceGroup ? (built.groupId ? 'one' : q.priceGroup) : 'all',
      },
    });
    const body: ClientsResponse = {
      clients: rows.map((r) => ({
        ...toClient(r),
        ...(money ? {} : NO_MONEY),
        contact: r.contact_name === null ? null : { name: r.contact_name, email: r.contact_email },
        contactCount: r.contact_count,
        sessionDays: r.session_days,
        plan: canPlan ? { goals: r.goals!, standing: r.standing_count!, standingEveryTwo: r.standing_two!, availability: r.available_days! } : null,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
      tabCounts,
      ...(groups ? { groups } : {}),
    };
    return body;
  });

  // Previous / Next on a client profile: the ids of a list, in its order. No names or other fields.
  app.post('/api/clients/order', { preHandler: requirePermission(db, 'clients.read') }, async (req) => {
    const q = clientsQuerySchema.parse(clientsOrderQuerySchema.parse(req.body));
    if (!seesMoney(req) && usesPricing(q)) throw billingOnly();
    if (!plans(req) && usesPlan(q)) throw planOnly();
    const built = buildClientsQuery(q, config, plans(req), await loadMissingOn(db, clinicToday(config.timeZone)));
    const { rows } = await db.query<{ id: string }>(
      `SELECT c.id
         FROM clients c${built.pgJoin}${SESS_LATERAL}
        WHERE ${built.tabWhere}
        ORDER BY ${built.orderBy}
        LIMIT ${ORDER_MAX_IDS}`,
      built.filterParams,
    );
    await writeAudit(db, {
      ...auditContext(req),
      action: 'clients.viewed',
      outcome: 'success',
      entityType: 'clients',
      metadata: { count: rows.length, idsOnly: true, tab: built.effectiveTab, filterFields: built.filterFields, searched: !!q.search },
    });
    const body: ClientsOrderResponse = { ids: rows.map((r) => r.id) };
    return body;
  });

  // The list behind the name on a client profile, to switch to another client. Names and statuses only.
  app.get('/api/clients/names', { preHandler: requirePermission(db, 'clients.read') }, async (req): Promise<ClientNamesResponse> => {
    const { rows } = await db.query<ClientNamesResponse['clients'][number]>(
      `SELECT id, name, care_status AS "careStatus", archived FROM clients
        WHERE deleted_at IS NULL AND workspace_id = ANY($1::text[])
        ORDER BY lower(name), id`,
      [config.clockify.workspaceIds],
    );
    await writeAudit(db, { ...auditContext(req), action: 'clients.viewed', outcome: 'success', entityType: 'clients', metadata: { view: 'names', count: rows.length } });
    return { clients: rows };
  });

  app.post(
    '/api/clients/export',
    { preHandler: [requirePermission(db, 'clients.read'), requirePermission(db, 'data.export')] },
    async (req, reply) => {
      const body = clientsExportSchema.parse(req.body);
      const money = seesMoney(req);
      if (!money && (body.columns.includes('priceGroup') || (body.scope === 'all' && usesPricing(body.query)))) {
        throw billingOnly();
      }
      const canPlan = plans(req);
      const today = clinicToday(config.timeZone);
      const on = await loadMissingOn(db, today);
      if (!canPlan && (body.columns.some((c) => PLAN_FIELDS.has(c)) || (body.scope === 'all' && usesPlan(body.query)))) throw planOnly();

      let rows: ExportRow[];
      let extraMetadata: Record<string, unknown> = {};

      if (body.scope === 'all') {
        const built = buildClientsQuery(body.query, config, canPlan, on);
        const params = [...built.filterParams, EXPORT_MAX_ROWS + 1];
        const limitIdx = params.length;
        const result = await db.query<ExportRow>(
          `SELECT ${clientColumns(canPlan, on)}${planColumns(canPlan, today)}
             FROM clients c${built.pgJoin}${SESS_LATERAL}
            WHERE ${built.tabWhere}
            ORDER BY ${built.orderBy}
            LIMIT $${limitIdx}`,
          params,
        );
        if (result.rows.length > EXPORT_MAX_ROWS) {
          throw new HttpError(
            400,
            'export_too_large',
            `More than ${EXPORT_MAX_ROWS.toLocaleString()} clients match. Narrow your filters and try again.`,
          );
        }
        rows = result.rows;
        extraMetadata = {
          tab: built.effectiveTab,
          groupBy: body.query.groupBy,
          filterFields: built.filterFields,
          conditionCount: countFilterConditions(body.query.filter),
          searched: !!body.query.search,
          service: body.query.service ? (body.query.service === 'none' ? 'none' : 'one') : 'all',
          priceGroup: body.query.priceGroup ? (built.groupId ? 'one' : body.query.priceGroup) : 'all',
        };
      } else {
        const uniqueIds = [...new Set(body.ids)];
        const result = await db.query<ExportRow>(
          `SELECT ${clientColumns(canPlan, on)}${planColumns(canPlan, today)}
             FROM clients c${SESS_LATERAL}
            WHERE c.id = ANY($1::uuid[]) AND c.deleted_at IS NULL AND c.workspace_id = ANY($2::text[])`,
          [uniqueIds, config.clockify.workspaceIds],
        );
        const byId = new Map(result.rows.map((r) => [r.id, r]));
        rows = uniqueIds.map((id) => byId.get(id)).filter((r): r is ExportRow => r !== undefined);
      }

      const columns = clientExportColumns(
        body.columns,
        rows.some((r) => r.archived),
        config.timeZone,
      );
      const buffer = await buildWorkbook('Clients', columns, rows);

      // Audit before sending (fail closed). Never names, search text or filter values.
      await writeAudit(db, {
        ...auditContext(req),
        action: 'clients.exported',
        outcome: 'success',
        entityType: 'clients',
        metadata: {
          count: rows.length,
          scope: body.scope,
          columns: body.columns,
          ...extraMetadata,
        },
      });

      return sendXlsx(reply, `clients-${clinicToday(config.timeZone)}.xlsx`, buffer);
    },
  );

  // Services, price groups, rate match, and price check counts for the Filter dropdown.
  // No client names returned; still requires clients.read and is audited with counts only.
  app.post('/api/clients/facets', { preHandler: requirePermission(db, 'clients.read') }, async (req) => {
    const q = clientsFacetsQuerySchema.parse(req.body ?? {});
    const tabFilter = TAB_SQL[q.tab];
    const ws = config.clockify.workspaceIds;
    const canPlan = plans(req);
    const today = clinicToday(config.timeZone);
    const on = await loadMissingOn(db, today);
    const keys = missingKeys(canPlan);

    const [serviceRows, noServiceRows, pgRows, noPgRows, rateRows, careRows, infoRows] = await Promise.all([
      db.query<{ id: string; name: string; active: boolean; count: number }>(
        `SELECT s.id, s.name, s.active,
                count(DISTINCT cs.client_id) FILTER (WHERE c.id IS NOT NULL)::int AS count
           FROM services s
           LEFT JOIN client_services cs ON cs.service_id = s.id AND cs.deleted_at IS NULL
           LEFT JOIN clients c ON c.id = cs.client_id AND c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[]) ${tabFilter}
          WHERE s.workspace_id = ANY($1::text[])
          GROUP BY s.id, s.name, s.active, s.kind
         HAVING (s.active AND s.kind = 'client') OR count(DISTINCT cs.client_id) FILTER (WHERE c.id IS NOT NULL) > 0
          ORDER BY count DESC, lower(s.name) ASC`,
        [ws],
      ),
      db.query<{ count: number }>(
        `SELECT count(*)::int AS count
           FROM clients c
          WHERE c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[]) ${tabFilter}
            AND NOT EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.deleted_at IS NULL)`,
        [ws],
      ),
      db.query<{ id: string; name: string; count: number }>(
        `SELECT g.id, g.name, count(c.id)::int AS count
           FROM price_groups g
           LEFT JOIN clients c ON c.price_group_id = g.id AND c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[]) ${tabFilter}
          WHERE g.workspace_id = ANY($1::text[]) AND g.deleted_at IS NULL
          GROUP BY g.id, g.name, g.kind
          ORDER BY g.kind = 'custom', count DESC, lower(g.name) ASC`,
        [ws],
      ),
      db.query<{ count: number }>(
        `SELECT count(*)::int AS count
           FROM clients c
          WHERE c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[]) ${tabFilter}
            AND c.price_group_id IS NULL`,
        [ws],
      ),
      db.query<{ template: number; custom: number; ambiguous: number; none: number; needs_review: number; services_review: number; female: number; male: number; no_gender: number }>(
        `SELECT count(*) FILTER (WHERE c.rate_match = 'template')::int AS template,
                count(*) FILTER (WHERE c.rate_match = 'custom')::int AS custom,
                count(*) FILTER (WHERE c.rate_match = 'ambiguous')::int AS ambiguous,
                count(*) FILTER (WHERE c.rate_match = 'none')::int AS none,
                count(*) FILTER (WHERE ${PRICE_CHECK_REVIEW_SQL})::int AS needs_review,
                count(*) FILTER (WHERE ${SERVICE_CHECK_REVIEW_SQL})::int AS services_review,
                count(*) FILTER (WHERE c.gender = 'female')::int AS female,
                count(*) FILTER (WHERE c.gender = 'male')::int AS male,
                count(*) FILTER (WHERE c.gender IS NULL)::int AS no_gender
           FROM clients c
          WHERE c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[]) ${tabFilter}`,
        [ws],
      ),
      db.query<{ care_status: CareStatus; count: number }>(
        `SELECT c.care_status, count(*)::int AS count
           FROM clients c
          WHERE c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[]) ${tabFilter}
          GROUP BY c.care_status`,
        [ws],
      ),
      // How many have each thing filled in, and how many miss each thing scheduling needs.
      db.query<Record<string, number>>(
        `SELECT count(*)::int AS total,
                ${DYAD_SETTINGS.map((d) => `count(*) FILTER (WHERE c.dyad = '${d}')::int AS "dyad_${d}"`).join(', ')},
                ${SESSION_DAYS.map((d) => `count(*) FILTER (WHERE c.session_days = '${d}')::int AS "days_${d}"`).join(', ')},
                ${keys.map((k) => `count(*) FILTER (WHERE ${anyMissingSql([k], on)})::int AS "missing_${k}"`).join(', ')}${
                  canPlan
                    ? `,
                count(*) FILTER (WHERE ${hasGoalSql(today)})::int AS goal,
                count(*) FILTER (WHERE ${hasStandingSql(today)})::int AS standing,
                count(*) FILTER (WHERE ${hasAvailabilitySql(today)})::int AS availability`
                    : ''
                }
           FROM clients c
          WHERE c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[]) ${tabFilter}`,
        [ws],
      ),
    ]);

    const service: ClientFacetOption[] = [
      ...serviceRows.rows.map((r) => ({ value: r.id, label: r.name, count: r.count, active: r.active })),
      { value: null, label: 'No services', count: noServiceRows.rows[0]!.count },
    ];
    const priceGroup: ClientFacetOption[] = [
      ...pgRows.rows.map((r) => ({ value: r.id, label: r.name, count: r.count })),
      { value: null, label: 'Not assigned', count: noPgRows.rows[0]!.count },
    ];
    const r = rateRows.rows[0]!;
    const rateMatch: ClientFacetOption[] = RATE_MATCHES.map((k) => ({
      value: k,
      label: RATE_MATCH_LABELS[k],
      count: r[k],
    }));
    const careCounts = new Map(careRows.rows.map((x) => [x.care_status, x.count]));
    const careStatus: ClientFacetOption[] = CARE_STATUSES.map((k) => ({
      value: k,
      label: CARE_STATUS_LABELS[k],
      count: careCounts.get(k) ?? 0,
    }));
    const priceCheck: ClientFacetOption[] = [{ value: 'needs_review', label: 'Needs review', count: r.needs_review }];
    const serviceCheck: ClientFacetOption[] = [{ value: 'needs_review', label: 'Needs review', count: r.services_review }];
    const gender: ClientFacetOption[] = [
      { value: 'female', label: GENDER_LABELS.female, count: r.female },
      { value: 'male', label: GENDER_LABELS.male, count: r.male },
      { value: 'not_set', label: GENDER_NOT_SET, count: r.no_gender },
    ];
    const info = infoRows.rows[0]!;
    const rest = (...counts: number[]) => info.total! - counts.reduce((a, b) => a + b, 0);
    const missing: ClientFacetOption[] = keys.map((k) => ({ value: k, label: CLIENT_MISSING_LABELS[k], count: info[`missing_${k}`]! }));
    const dyad: ClientFacetOption[] = [
      ...DYAD_SETTINGS.map((d) => ({ value: d, label: DYAD_LABELS[d], count: info[`dyad_${d}`]! })),
      { value: 'not_set', label: NOT_SET, count: rest(...DYAD_SETTINGS.map((d) => info[`dyad_${d}`]!)) },
    ];
    const sessionDays: ClientFacetOption[] = [
      ...SESSION_DAYS.map((d) => ({ value: d, label: SESSION_DAYS_LABELS[d], count: info[`days_${d}`]! })),
      { value: 'not_set', label: NOT_SET, count: rest(...SESSION_DAYS.map((d) => info[`days_${d}`]!)) },
    ];
    const setOrNot = (key: (typeof CLIENT_PLAN_FIELDS)[number]): ClientFacetOption[] =>
      canPlan
        ? [
            { value: 'set', label: 'Set', count: info[key]! },
            { value: 'not_set', label: NOT_SET, count: rest(info[key]!) },
          ]
        : [];
    const filled = { gender, missing, dyad, sessionDays, goal: setOrNot('goal'), standing: setOrNot('standing'), availability: setOrNot('availability') };

    await writeAudit(db, {
      ...auditContext(req),
      action: 'clients.facets_viewed',
      outcome: 'success',
      entityType: 'clients',
      metadata: { services: service.length, priceGroups: priceGroup.length },
    });

    const body: ClientsFacetsResponse = seesMoney(req)
      ? { careStatus, service, priceGroup, rateMatch, priceCheck, serviceCheck, ...filled }
      : { careStatus, service, priceGroup: [], rateMatch: [], priceCheck: [], serviceCheck, ...filled };
    return body;
  });

  // The catalogue: task names from Clockify. Not PHI, so not audited.
  app.get('/api/services', { preHandler: requirePermission(db, 'clients.read') }, async () => {
    const { rows } = await db.query<Service>(
      `SELECT id, name, active, kind FROM services WHERE workspace_id = ANY($1::text[]) ORDER BY lower(name)`,
      [config.clockify.workspaceIds],
    );
    const body: ServicesResponse = { services: rows };
    return body;
  });

  // Price group names (Clockify template names, Custom rates): not PHI, so not audited.
  app.get('/api/price-groups', { preHandler: requirePermission(db, 'billing.read') }, async () => {
    const { rows } = await db.query<PriceGroupRef>(
      `SELECT id, name, kind FROM price_groups WHERE workspace_id = ANY($1::text[]) AND deleted_at IS NULL ORDER BY kind = 'custom', lower(name)`,
      [config.clockify.workspaceIds],
    );
    return { priceGroups: rows };
  });

  /** One client; price group, rate match and rates only with billing.read. */
  async function loadDetail(id: string, req: FastifyRequest): Promise<ClientDetail> {
    const d = await loadFullDetail(id, plans(req));
    return seesMoney(req) ? d : { ...d, ...NO_MONEY, rates: [] };
  }

  async function loadFullDetail(id: string, canPlan: boolean): Promise<ClientDetail> {
    const today = clinicToday(config.timeZone);
    const on = await loadMissingOn(db, today);
    const onNow = staffRowOnSql('k', `'${today}'::date`);
    const { rows } = await db.query<ClientRow & { clockify_project_id: string; flags: ClientFlags; grouping: ClientGrouping; therapist_left: ClientDetail['therapistLeft'] }>(
      `SELECT ${clientColumns(canPlan, on)}, c.clockify_project_id,
              json_build_object(
                'noticeBeforeChange', c.notice_before_change,
                'keepTherapist', EXISTS (SELECT 1 FROM client_service_staff k JOIN client_services cs ON cs.client_id = k.client_id AND cs.service_id = k.service_id AND cs.deleted_at IS NULL WHERE k.client_id = c.id AND k.deleted_at IS NULL AND k.keep AND ${onNow}),
                'keptStaff', coalesce((
                  SELECT json_agg(json_build_object('id', t.id, 'name', t.name, 'services', t.services) ORDER BY lower(t.name), t.id)
                    FROM (SELECT st.id, st.name, json_agg(sv.name ORDER BY lower(sv.name)) AS services
                            FROM client_service_staff k JOIN staff st ON st.id = k.staff_id AND st.deleted_at IS NULL JOIN services sv ON sv.id = k.service_id
                            JOIN client_services cs ON cs.client_id = k.client_id AND cs.service_id = k.service_id AND cs.deleted_at IS NULL
                           WHERE k.client_id = c.id AND k.deleted_at IS NULL AND k.keep AND ${onNow}
                           GROUP BY st.id, st.name) t), '[]')) AS flags,
              CASE WHEN ${needsInfoSql} THEN coalesce((
                SELECT json_agg(json_build_object('serviceId', sv.id, 'serviceName', sv.name, 'staffId', st.id, 'staffName', st.name, 'lastDay', to_char(st.last_day, 'YYYY-MM-DD')) ORDER BY lower(sv.name), lower(st.name))
                  FROM ${therapistLeftFrom(today)}), '[]') ELSE '[]' END AS therapist_left,
              json_build_object(
                'sessionDays', c.session_days,
                'siblings', coalesce((
                  SELECT json_agg(json_build_object('id', s.id, 'name', s.name) ORDER BY lower(s.name), s.id)
                    FROM clients s WHERE s.sibling_group = c.sibling_group AND s.id <> c.id AND s.deleted_at IS NULL), '[]')) AS grouping
         FROM clients c${SESS_LATERAL}
        WHERE c.id = $1 AND c.deleted_at IS NULL AND c.workspace_id = ANY($2::text[])`,
      [id, config.clockify.workspaceIds],
    );
    const r = rows[0];
    if (!r) throw new HttpError(404, 'not_found', 'This client no longer exists. Reload the list.');
    const scope = `workspace_id = $1 AND clockify_project_id = $2 AND deleted_in_source_at IS NULL`;
    const rules = await loadNameRules(db);
    // Compare with the group they're on if it's a template, else the template their rates match.
    const compareGroup =
      r.price_group?.kind === 'template' ? r.price_group.id : r.suggested_price_group?.kind === 'template' ? r.suggested_price_group.id : null;
    const [recent, year, week, next, rates] = await Promise.all([
      db.query<{ id: string; start_at: Date; end_at: Date | null; duration_seconds: number | null; task_name: string | null; user_name: string | null }>(
        `SELECT id, start_at, end_at, duration_seconds, task_name, user_name FROM clockify_time_entries
          WHERE ${scope} AND start_at <= now() ORDER BY start_at DESC LIMIT 10`,
        [r.workspace_id, r.clockify_project_id],
      ),
      db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM clockify_time_entries WHERE ${scope} AND start_at > now() - interval '1 year' AND start_at <= now()`,
        [r.workspace_id, r.clockify_project_id],
      ),
      db.query<ClientDetail['thisWeek'][number]>(
        `SELECT task_name AS "serviceName", round(extract(epoch FROM end_at - start_at) / 60)::int AS minutes, ${cancelledSql('e', rules)} AS cancelled
           FROM clockify_time_entries e
          WHERE ${scope} AND end_at IS NOT NULL AND NOT ${therapistOffSql('e', rules)}
            AND start_at >= date_trunc('week', $3::date)::timestamp AT TIME ZONE $4
            AND start_at < (date_trunc('week', $3::date) + interval '7 days')::timestamp AT TIME ZONE $4
          ORDER BY start_at, id`,
        [r.workspace_id, r.clockify_project_id, today, config.timeZone],
      ),
      // cancelledSql covers a therapist's time off as well.
      db.query<{ at: Date | null }>(`SELECT min(start_at) AS at FROM clockify_time_entries e WHERE ${scope} AND start_at > now() AND NOT ${cancelledSql('e', rules)}`, [r.workspace_id, r.clockify_project_id]),
      db.query<{ service_id: string; name: string; rate_cents: number; currency: string; group_rate_cents: number | null }>(
        `SELECT cr.service_id, s.name, cr.rate_cents, cr.currency, pr.rate_cents AS group_rate_cents
           FROM client_rates cr
           JOIN services s ON s.id = cr.service_id
           LEFT JOIN price_group_rates pr ON pr.price_group_id = $2 AND pr.service_id = cr.service_id AND pr.deleted_at IS NULL
          WHERE cr.client_id = $1 AND cr.deleted_at IS NULL AND s.kind = 'client'
          ORDER BY lower(s.name)`,
        [id, compareGroup],
      ),
    ]);
    return {
      ...toClient(r),
      flags: r.flags,
      therapistLeft: r.therapist_left,
      grouping: r.grouping,
      sessionsLastYear: year.rows[0]!.n,
      rates: rates.rows.map((x) => ({
        serviceId: x.service_id,
        serviceName: x.name,
        rateCents: x.rate_cents,
        currency: x.currency,
        groupRateCents: x.group_rate_cents,
      })),
      thisWeek: week.rows,
      nextGoingAheadAt: next.rows[0]?.at?.toISOString() ?? null,
      recentSessions: recent.rows.map((s) => ({
        id: s.id,
        startAt: s.start_at.toISOString(),
        endAt: s.end_at?.toISOString() ?? null,
        durationSeconds: s.duration_seconds,
        serviceName: s.task_name,
        staffName: s.user_name,
      })),
    };
  }

  app.get('/api/clients/:id', { preHandler: requirePermission(db, 'clients.read') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const detail = await loadDetail(id, req);
    await writeAudit(db, { ...auditContext(req), action: 'client.viewed', outcome: 'success', entityType: 'clients', entityId: id });
    return detail;
  });

  /** Replaces the client's services. New picks must be active; one already taken may stay even if inactive. */
  app.put('/api/clients/:id/services', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const wanted = [...new Set(clientServicesUpdateSchema.parse(req.body).serviceIds)];
    const current = await loadDetail(id, req);
    const had = new Set(current.services.map((s) => s.id));

    const { rows: valid } = await db.query<{ id: string; active: boolean }>(
      `SELECT id, active FROM services WHERE id = ANY($1::uuid[]) AND workspace_id = $2`,
      [wanted, current.workspaceId],
    );
    const byId = new Map(valid.map((s) => [s.id, s]));
    if (wanted.some((s) => !byId.has(s) || (!byId.get(s)!.active && !had.has(s)))) {
      throw new HttpError(400, 'bad_choice', 'Pick services from the list.');
    }
    const added = wanted.filter((s) => !had.has(s));
    const removed = [...had].filter((s) => !wanted.includes(s));
    if (!added.length && !removed.length) return current;

    await withTransaction(db, async (tx) => {
      if (removed.length) {
        await tx.query(`UPDATE client_services SET deleted_at = now() WHERE client_id = $1 AND service_id = ANY($2::uuid[]) AND deleted_at IS NULL`, [
          id,
          removed,
        ]);
      }
      if (added.length) {
        await tx.query(
          `INSERT INTO client_services (client_id, service_id, created_by, source)
           SELECT $1, unnest($2::uuid[]), $3, 'user'
           ON CONFLICT (client_id, service_id) DO UPDATE SET deleted_at = NULL, created_by = EXCLUDED.created_by, source = 'user'`,
          [id, added, req.auth!.user.id],
        );
      }
      if (removed.length) await servicesRemoved(tx, config.timeZone, id, removed, req.auth!.user.id);
      // Counts for what was added; a review whose service was removed here closes as 'removed'.
      await refreshServiceState(tx, current.workspaceId, config.timeZone);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'client.updated',
        outcome: 'success',
        entityType: 'clients',
        entityId: id,
        metadata: { changed: ['services'], added: added.length, removed: removed.length },
      });
    });
    return loadDetail(id, req);
  });

  /** From a review: remove a service sessions added, or keep it as the user's. */
  app.post('/api/clients/:id/services/:serviceId/review', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id, serviceId } = linkParams.parse(req.params);
    const { action } = serviceReviewActionSchema.parse(req.body);
    const current = await loadDetail(id, req);
    await withTransaction(db, async (tx) => {
      await tx.query(`SELECT 1 FROM clients WHERE id = $1 FOR UPDATE`, [id]);
      await reviewServiceLink(tx, req, 'client', id, serviceId, action);
      await refreshServiceState(tx, current.workspaceId, config.timeZone);
    });
    return loadDetail(id, req);
  });

  /** Pause one service from a day (optionally until a day), or change the dates of one of its pauses. */
  const savePause = async (req: FastifyRequest) => {
    const { id, serviceId } = linkParams.parse(req.params);
    const pauseId = pauseParams.partial().parse(req.params).pauseId ?? null;
    const { cleanup, stoppedIds, ...dates } = servicePauseSaveSchema.parse(req.body);
    if (cleanup && !can(req.auth!.user.permissions, 'schedule.plan')) throw new HttpError(403, 'forbidden', 'You need schedule access to remove planned sessions.');
    await loadDetail(id, req);
    await withTransaction(db, async (tx) => {
      await tx.query(`SELECT 1 FROM clients WHERE id = $1 FOR UPDATE`, [id]);
      await pauseService(tx, req, config.timeZone, id, serviceId, pauseId, dates, { cleanup, stoppedIds });
    });
    return loadDetail(id, req);
  };
  app.post('/api/clients/:id/services/:serviceId/pauses', { preHandler: requirePermission(db, 'clients.edit') }, savePause);
  app.put('/api/clients/:id/services/:serviceId/pauses/:pauseId', { preHandler: requirePermission(db, 'clients.edit') }, savePause);

  /** Confirmed with the family: the paused service's first day back. */
  app.post('/api/clients/:id/services/:serviceId/pauses/:pauseId/resume', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id, serviceId } = linkParams.parse(req.params);
    const { pauseId } = pauseParams.parse(req.params);
    const { on } = servicePauseResumeSchema.parse(req.body);
    await loadDetail(id, req);
    await withTransaction(db, async (tx) => {
      await tx.query(`SELECT 1 FROM clients WHERE id = $1 FOR UPDATE`, [id]);
      await resumeService(tx, req, id, serviceId, pauseId, on);
    });
    return loadDetail(id, req);
  });

  /** End one service on a day (it stays listed as "Ended on"), or bring it back with null. */
  app.put('/api/clients/:id/services/:serviceId/end', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id, serviceId } = linkParams.parse(req.params);
    const { endedOn, cleanup } = serviceEndSchema.parse(req.body);
    if (cleanup && !can(req.auth!.user.permissions, 'schedule.plan')) throw new HttpError(403, 'forbidden', 'You need schedule access to remove planned sessions.');
    await loadDetail(id, req);
    await withTransaction(db, async (tx) => {
      await tx.query(`SELECT 1 FROM clients WHERE id = $1 FOR UPDATE`, [id]);
      await endService(tx, req, config.timeZone, id, serviceId, endedOn, { cleanup });
    });
    return loadDetail(id, req);
  });

  /** Before pausing or ending a service: how many sessions are still planned in that window. Counts only. */
  const planPreview = (window: (req: FastifyRequest) => PlanWindow, action: 'hold' | 'end') =>
    async (req: FastifyRequest) => {
      const { id, serviceId } = linkParams.parse(req.params);
      await loadDetail(id, req);
      const granted = req.auth!.user.permissions;
      const settings = await loadClinicSettings(db);
      return withTransaction(db, async (tx) => {
        const preview = await previewServicePlans(tx, config.timeZone, settings.statusBilling, settings.nameRules, id, serviceId, window(req), {
          canPlan: can(granted, 'schedule.plan'),
          canDeleteBooked: can(granted, 'appointments.delete'),
          canCancelBooked: can(granted, 'appointments.edit') && !!config.clockify.statusFieldId,
        });
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'client.service_plans_previewed',
          outcome: 'success',
          entityType: 'clients',
          entityId: id,
          metadata: { serviceId, via: action, standing: preview.standing, drafts: preview.drafts, booked: preview.booked, late: preview.bookedLate },
        });
        return preview;
      });
    };
  app.post(
    '/api/clients/:id/services/:serviceId/end-preview',
    { preHandler: requirePermission(db, 'clients.edit') },
    planPreview((req) => ({ kind: 'end', endedOn: serviceEndPreviewRequestSchema.parse(req.body).endedOn }), 'end'),
  );
  app.post(
    '/api/clients/:id/services/:serviceId/hold-preview',
    { preHandler: requirePermission(db, 'clients.edit') },
    planPreview((req) => ({ kind: 'hold', ...serviceHoldPreviewRequestSchema.parse(req.body) }), 'hold'),
  );

  /** Put a client on a price group (or clear it). The group must be live and in the client's workspace. */
  app.put('/api/clients/:id/price-group', { preHandler: requirePermission(db, 'billing.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { priceGroupId } = clientPriceGroupUpdateSchema.parse(req.body);
    const current = await loadDetail(id, req);
    if (priceGroupId) {
      const { rowCount } = await db.query(`SELECT 1 FROM price_groups WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`, [
        priceGroupId,
        current.workspaceId,
      ]);
      if (!rowCount) throw new HttpError(400, 'bad_choice', 'Pick a price group from the list.');
    }
    if ((current.priceGroup?.id ?? null) === priceGroupId) return current;
    await withTransaction(db, async (tx) => {
      await tx.query(`UPDATE clients SET price_group_id = $2 WHERE id = $1`, [id, priceGroupId]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'client.updated',
        outcome: 'success',
        entityType: 'clients',
        entityId: id,
        metadata: { changed: ['priceGroup'] },
      });
    });
    return loadDetail(id, req);
  });

  /** Set where the client is with the clinic: active, on hold, or discharged. */
  app.put('/api/clients/:id/care-status', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { careStatus } = clientCareStatusUpdateSchema.parse(req.body);
    const current = await loadDetail(id, req);
    if (current.careStatus === careStatus) return current;
    await withTransaction(db, async (tx) => {
      await tx.query(`UPDATE clients SET care_status = $2 WHERE id = $1`, [id, careStatus]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'client.updated',
        outcome: 'success',
        entityType: 'clients',
        entityId: id,
        metadata: { changed: ['careStatus'] },
      });
    });
    return loadDetail(id, req);
  });

  /** Can this client share a therapist with another at the same time, and if not, who said no. */
  app.put('/api/clients/:id/dyad', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { dyad } = clientDyadUpdateSchema.parse(req.body);
    const current = await loadDetail(id, req);
    if (current.dyad === dyad) return current;
    await withTransaction(db, async (tx) => {
      await tx.query(`UPDATE clients SET dyad = $2 WHERE id = $1`, [id, dyad]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'client.updated',
        outcome: 'success',
        entityType: 'clients',
        entityId: id,
        metadata: { changed: ['dyad'] },
      });
    });
    return loadDetail(id, req);
  });

  /** The client's flags, replaced as a whole (now just "give notice before a change"; keeping a therapist is per service). */
  app.put('/api/clients/:id/flags', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const input = clientFlagsUpdateSchema.parse(req.body);
    const current = await loadDetail(id, req);
    if (current.flags.noticeBeforeChange === input.noticeBeforeChange) return current;

    await withTransaction(db, async (tx) => {
      await tx.query(`SELECT 1 FROM clients WHERE id = $1 FOR UPDATE`, [id]);
      await tx.query(`UPDATE clients SET notice_before_change = $2 WHERE id = $1`, [id, input.noticeBeforeChange]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'client.updated',
        outcome: 'success',
        entityType: 'clients',
        entityId: id,
        metadata: { changed: ['flags'] },
      });
    });
    return loadDetail(id, req);
  });

  /** How the client's therapies should fall across the week. */
  app.put('/api/clients/:id/session-days', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { sessionDays } = clientSessionDaysUpdateSchema.parse(req.body);
    const current = await loadDetail(id, req);
    if (current.grouping.sessionDays === sessionDays) return current;
    await withTransaction(db, async (tx) => {
      await tx.query(`UPDATE clients SET session_days = $2 WHERE id = $1`, [id, sessionDays]);
      await writeAudit(tx, { ...auditContext(req), action: 'client.updated', outcome: 'success', entityType: 'clients', entityId: id, metadata: { changed: ['sessionDays'] } });
    });
    return loadDetail(id, req);
  });

  /** Clients of the same workspace who aren't already this client's siblings. */
  app.get('/api/clients/:id/sibling-options', { preHandler: requirePermission(db, 'clients.edit') }, async (req): Promise<SiblingOptions> => {
    const { id } = idParams.parse(req.params);
    const { rows: clients } = await db.query<{ id: string; name: string }>(
      `SELECT c.id, c.name FROM clients me
         JOIN clients c ON c.workspace_id = me.workspace_id AND c.id <> me.id AND c.deleted_at IS NULL AND NOT c.archived
          AND (me.sibling_group IS NULL OR c.sibling_group IS DISTINCT FROM me.sibling_group)
        WHERE me.id = $1 AND me.deleted_at IS NULL AND me.workspace_id = ANY($2::text[])
        ORDER BY lower(c.name), c.id`,
      [id, config.clockify.workspaceIds],
    );
    await writeAudit(db, { ...auditContext(req), action: 'clients.viewed', outcome: 'success', entityType: 'clients', entityId: id, metadata: { count: clients.length } });
    return { clients };
  });

  /** Make two clients siblings. Anyone already linked to either becomes a sibling of both. */
  app.post('/api/clients/:id/siblings', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { siblingId } = clientSiblingInputSchema.parse(req.body);
    await loadDetail(id, req);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ id: string; sibling_group: string | null; workspace_id: string }>(
        `SELECT id, sibling_group, workspace_id FROM clients WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE`,
        [[id, siblingId]],
      );
      const me = rows.find((r) => r.id === id)!;
      const other = rows.find((r) => r.id === siblingId);
      if (!other || other.id === id || other.workspace_id !== me.workspace_id) throw new HttpError(400, 'bad_choice', 'Pick a client from the list.');
      if (me.sibling_group && me.sibling_group === other.sibling_group) return;
      const groups = [me.sibling_group, other.sibling_group].filter((g): g is string => !!g);
      const group = groups[0] ?? randomUUID();
      const { rows: joined } = await tx.query<{ id: string }>(
        `UPDATE clients SET sibling_group = $1 WHERE (id = ANY($2::uuid[]) OR sibling_group = ANY($3::uuid[])) AND sibling_group IS DISTINCT FROM $1 RETURNING id`,
        [group, [id, siblingId], groups],
      );
      const { rows: size } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM clients WHERE sibling_group = $1 AND deleted_at IS NULL`, [group]);
      if (size[0]!.n > CLIENT_SIBLINGS_MAX) throw new HttpError(409, 'too_many_siblings', `No more than ${CLIENT_SIBLINGS_MAX} siblings can be linked.`);
      for (const c of new Set([id, ...joined.map((j) => j.id)]))
        await writeAudit(tx, { ...auditContext(req), action: 'client.updated', outcome: 'success', entityType: 'clients', entityId: c, metadata: { changed: ['siblings'] } });
    });
    return loadDetail(id, req);
  });

  /** Take one sibling out of this client's family. */
  app.delete('/api/clients/:id/siblings/:siblingId', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id, siblingId } = siblingParams.parse(req.params);
    await loadDetail(id, req);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ group: string }>(
        `UPDATE clients s SET sibling_group = NULL FROM clients me
          WHERE me.id = $1 AND s.id = $2 AND s.id <> me.id AND s.sibling_group = me.sibling_group
          RETURNING me.sibling_group AS group`,
        [id, siblingId],
      );
      if (!rows[0]) throw new HttpError(404, 'not_found', 'They’re no longer linked. Reload the page.');
      // A family of one isn't a family.
      const { rows: alone } = await tx.query<{ id: string }>(
        `UPDATE clients SET sibling_group = NULL WHERE sibling_group = $1 AND (SELECT count(*) FROM clients WHERE sibling_group = $1 AND deleted_at IS NULL) = 1 RETURNING id`,
        [rows[0].group],
      );
      for (const c of new Set([id, siblingId, ...alone.map((a) => a.id)]))
        await writeAudit(tx, { ...auditContext(req), action: 'client.updated', outcome: 'success', entityType: 'clients', entityId: c, metadata: { changed: ['siblings'] } });
    });
    return loadDetail(id, req);
  });

  /**
   * Set or clear the client's last day. The day after it the app sets them to stopped service
   * (lib/client-departures); a last day already passed does that right away.
   */
  app.put('/api/clients/:id/last-day', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { lastDay } = clientLastDayUpdateSchema.parse(req.body);
    const current = await loadDetail(id, req);
    if (current.lastDay === lastDay) return current;
    if (lastDay && current.startDate && lastDay < current.startDate) throw new HttpError(400, 'bad_dates', 'The last day can’t be before the start date.');
    await withTransaction(db, async (tx) => {
      await tx.query(`UPDATE clients SET last_day = $2::date WHERE id = $1`, [id, lastDay]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'client.updated',
        outcome: 'success',
        entityType: 'clients',
        entityId: id,
        metadata: { changed: ['lastDay'] },
      });
      await processClientDepartures(tx, {
        timeZone: config.timeZone,
        workspaceIds: config.clockify.workspaceIds,
        clientId: id,
        actorUserId: req.auth!.user.id,
        via: 'save',
      });
    });
    return loadDetail(id, req);
  });

  /** Set or clear the client's start date: the day they start service. Never after their last day. */
  app.put('/api/clients/:id/start-date', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { startDate } = clientStartDateUpdateSchema.parse(req.body);
    const current = await loadDetail(id, req);
    if (current.startDate === startDate) return current;
    if (startDate && current.lastDay && startDate > current.lastDay) throw new HttpError(400, 'bad_dates', 'The start date can’t be after the last day.');
    await withTransaction(db, async (tx) => {
      await tx.query(`UPDATE clients SET start_date = $2::date WHERE id = $1`, [id, startDate]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'client.updated',
        outcome: 'success',
        entityType: 'clients',
        entityId: id,
        metadata: { changed: ['startDate'] },
      });
    });
    return loadDetail(id, req);
  });

  /** Set or clear the client's date of birth. The age is worked out from it, so it's the only thing kept. */
  app.put('/api/clients/:id/date-of-birth', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { dateOfBirth } = clientDateOfBirthUpdateSchema.parse(req.body);
    const current = await loadDetail(id, req);
    if (current.dateOfBirth === dateOfBirth) return current;
    if (dateOfBirth && dateOfBirth > clinicToday(config.timeZone)) throw new HttpError(400, 'bad_dates', 'The date of birth can’t be in the future.');
    await withTransaction(db, async (tx) => {
      await tx.query(`UPDATE clients SET date_of_birth = $2::date WHERE id = $1`, [id, dateOfBirth]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'client.updated',
        outcome: 'success',
        entityType: 'clients',
        entityId: id,
        metadata: { changed: ['dateOfBirth'] },
      });
    });
    return loadDetail(id, req);
  });

  /**
   * Bulk edit: status, price group, and adding or removing services, for up to CLIENT_BULK_MAX clients.
   * One transaction: a bad choice or a missing client changes nothing. Clients already as asked are left alone.
   */
  app.post('/api/clients/bulk-update', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { ids: rawIds, changes } = clientBulkUpdateSchema.parse(req.body);
    if (changes.priceGroupId !== undefined && !can(req.auth!.user.permissions, 'billing.edit')) throw billingOnly();
    const ids = [...new Set(rawIds)];
    const serviceIds = changes.services ? [...new Set(changes.services.serviceIds)] : [];

    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ id: string; workspace_id: string; care_status: CareStatus; price_group_id: string | null; gender: Gender | null }>(
        `SELECT id, workspace_id, care_status, price_group_id, gender FROM clients
          WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND workspace_id = ANY($2::text[])
          ORDER BY id FOR UPDATE`,
        [ids, config.clockify.workspaceIds],
      );
      if (rows.length !== ids.length) throw new HttpError(404, 'not_found', 'Some of these clients no longer exist. Reload the list.');

      // Check choices once per workspace, so a bad pick fails the whole request.
      for (const ws of new Set(rows.map((r) => r.workspace_id))) {
        if (changes.priceGroupId) {
          const { rowCount } = await tx.query(`SELECT 1 FROM price_groups WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`, [
            changes.priceGroupId,
            ws,
          ]);
          if (!rowCount) throw new HttpError(400, 'bad_choice', 'Pick a price group from the list.');
        }
        if (changes.services?.mode === 'add') {
          const { rows: ok } = await tx.query(
            `SELECT id FROM services WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND active AND kind = 'client'`,
            [serviceIds, ws],
          );
          if (ok.length !== serviceIds.length) throw new HttpError(400, 'bad_choice', 'Pick services from the list.');
        }
      }

      const { rows: current } = await tx.query<{ client_id: string; service_id: string }>(
        `SELECT client_id, service_id FROM client_services
          WHERE client_id = ANY($1::uuid[]) AND service_id = ANY($2::uuid[]) AND deleted_at IS NULL`,
        [ids, serviceIds],
      );
      const has = new Set(current.map((r) => `${r.client_id}:${r.service_id}`));

      let updated = 0;
      const toFemale: string[] = [];
      for (const r of rows) {
        const changed: string[] = [];
        if (changes.careStatus !== undefined && changes.careStatus !== r.care_status) {
          await tx.query(`UPDATE clients SET care_status = $2 WHERE id = $1`, [r.id, changes.careStatus]);
          changed.push('careStatus');
        }
        if (changes.priceGroupId !== undefined && changes.priceGroupId !== r.price_group_id) {
          await tx.query(`UPDATE clients SET price_group_id = $2 WHERE id = $1`, [r.id, changes.priceGroupId]);
          changed.push('priceGroup');
        }
        if (changes.gender !== undefined && changes.gender !== r.gender) {
          await tx.query(`UPDATE clients SET gender = $2 WHERE id = $1`, [r.id, changes.gender]);
          changed.push('gender');
          if (changes.gender === 'female') toFemale.push(r.id);
        }
        let added = 0;
        let removed = 0;
        if (changes.services?.mode === 'add') {
          const missing = serviceIds.filter((s) => !has.has(`${r.id}:${s}`));
          if (missing.length) {
            await tx.query(
              `INSERT INTO client_services (client_id, service_id, created_by, source)
               SELECT $1, unnest($2::uuid[]), $3, 'user'
               ON CONFLICT (client_id, service_id) DO UPDATE SET deleted_at = NULL, created_by = EXCLUDED.created_by, source = 'user'`,
              [r.id, missing, req.auth!.user.id],
            );
            added = missing.length;
          }
        } else if (changes.services?.mode === 'remove') {
          const present = serviceIds.filter((s) => has.has(`${r.id}:${s}`));
          if (present.length) {
            await tx.query(
              `UPDATE client_services SET deleted_at = now() WHERE client_id = $1 AND service_id = ANY($2::uuid[]) AND deleted_at IS NULL`,
              [r.id, present],
            );
            await servicesRemoved(tx, config.timeZone, r.id, present, req.auth!.user.id);
            removed = present.length;
          }
        }
        if (added || removed) changed.push('services');
        if (!changed.length) continue;
        updated++;
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'client.updated',
          outcome: 'success',
          entityType: 'clients',
          entityId: r.id,
          metadata: { changed, via: 'bulk', ...(added || removed ? { added, removed } : {}) },
        });
      }

      if (changes.services) for (const ws of new Set(rows.map((r) => r.workspace_id))) await refreshServiceState(tx, ws, config.timeZone);

      const fields = [
        ...(changes.careStatus !== undefined ? ['careStatus'] : []),
        ...(changes.priceGroupId !== undefined ? ['priceGroup'] : []),
        ...(changes.services ? ['services'] : []),
        ...(changes.gender !== undefined ? ['gender'] : []),
      ];
      // Sessions the gender rule flags from now on, counted at the moment of saving.
      const flagged =
        toFemale.length && (await loadClinicSettings(tx)).genderRule
          ? genderImpactTotal((await genderPairs(tx, config.timeZone, config.clockify.workspaceIds, { kind: 'clients', ids: toFemale })).impact)
          : 0;
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'clients.bulk_updated',
        outcome: 'success',
        entityType: 'clients',
        metadata: { requested: ids.length, updated, fields, ...(changes.gender !== undefined ? { flagged } : {}) },
      });
      const body: ClientBulkResult = { updated, unchanged: ids.length - updated, flagged };
      return body;
    });
  });

  /**
   * Every active client with no price group gets the one their Clockify rates point to (a template, or
   * Custom rates). Clients already on a group, and those with no suggestion, are left alone.
   */
  app.post('/api/clients/price-groups/assign-suggested', { preHandler: requirePermission(db, 'billing.edit') }, async (req) => {
    const assigned = await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `UPDATE clients c SET price_group_id = c.suggested_price_group_id
          WHERE c.deleted_at IS NULL AND NOT c.archived AND c.workspace_id = ANY($1::text[])
            AND c.price_group_id IS NULL AND c.suggested_price_group_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM price_groups g WHERE g.id = c.suggested_price_group_id AND g.deleted_at IS NULL)
          RETURNING c.id`,
        [config.clockify.workspaceIds],
      );
      for (const r of rows) {
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'client.updated',
          outcome: 'success',
          entityType: 'clients',
          entityId: r.id,
          metadata: { changed: ['priceGroup'], via: 'suggested' },
        });
      }
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'clients.price_groups_assigned',
        outcome: 'success',
        entityType: 'clients',
        metadata: { assigned: rows.length },
      });
      return rows.length;
    });
    const body: AssignSuggestedResult = { assigned };
    return body;
  });
}
