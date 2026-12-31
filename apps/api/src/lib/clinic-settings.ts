import {
  DEFAULT_GOAL_TOLERANCE,
  DEFAULT_INVOICING,
  DEFAULT_IDLE_SIGN_OUT,
  DEFAULT_IN_HOME_TRAVEL,
  DEFAULT_NAME_RULES,
  DEFAULT_TRAVEL_GAP,
  DEFAULT_STATUS_BILLING,
  DEFAULT_SUPERVISION_HOURS,
  cancelledStatusNames,
  invoicingSchema,
  nameRulesSchema,
  normName,
  statusBillingSchema,
  supervisionHoursSchema,
  type AssistantCoverage,
  type ClinicSettings,
  type Invoicing,
  type NameRules,
  type StatusBilling,
  type SupervisionHours,
} from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

/** Stored name rules, or the defaults if the row is missing or doesn't parse (never fails a request). */
const parseNameRules = (v: unknown): NameRules => {
  const r = nameRulesSchema.safeParse(v);
  return r.success ? r.data : DEFAULT_NAME_RULES;
};

/** Stored cancellation policy, or the defaults if the row is missing or doesn't parse (never fails a request). */
const parseStatusBilling = (v: unknown): StatusBilling => {
  const r = statusBillingSchema.safeParse(v);
  return r.success ? r.data : DEFAULT_STATUS_BILLING;
};

/** Stored invoice settings, or the defaults if they don't parse (never fails a request). */
const parseInvoicing = (v: unknown): Invoicing => {
  const r = invoicingSchema.safeParse(v);
  return r.success ? r.data : DEFAULT_INVOICING;
};

/** Stored supervision hours, or the defaults if they don't parse (never fails a request). */
const parseSupervisionHours = (v: unknown): SupervisionHours => {
  const r = supervisionHoursSchema.safeParse(v);
  return r.success ? r.data : DEFAULT_SUPERVISION_HOURS;
};

/** The clinic's feature switches (one row, made by migration 0032). */
export async function loadClinicSettings(q: DbClient): Promise<ClinicSettings> {
  const { rows } = await q.query<{
    where_they_work: boolean;
    notice_days: number;
    proposal_hold_days: number;
    auto_session_weeks: number;
    travel_gap_minutes: number;
    in_home_travel_minutes: number;
    check_hours: boolean;
    check_work_location: boolean;
    check_pending_time_off: boolean;
    check_client_availability: boolean;
    warning_weeks: number;
    goal_tolerance_minutes: number;
    proposal_check_weeks: number;
    resume_reminder_days: number;
    leaving_soon_days: number;
    hours_end_soon_days: number;
    assistant_coverage: AssistantCoverage;
    siblings_together: boolean;
    ai_chat: boolean;
    gender_rule: boolean;
    regular_weeks: number;
    mark_time_off_sessions: boolean;
    mark_client_away_sessions: boolean;
    group_staff_ids: string[];
    idle_sign_out_minutes: number;
    name_rules: unknown;
    status_billing: unknown;
    invoicing: unknown;
    supervision_hours: unknown;
  }>(
    `SELECT where_they_work, notice_days, proposal_hold_days, auto_session_weeks, travel_gap_minutes, in_home_travel_minutes, check_hours, check_work_location, check_pending_time_off, check_client_availability, warning_weeks, goal_tolerance_minutes, proposal_check_weeks, resume_reminder_days, leaving_soon_days, hours_end_soon_days, regular_weeks, mark_time_off_sessions, mark_client_away_sessions, group_staff_ids, idle_sign_out_minutes, assistant_coverage, siblings_together, ai_chat, gender_rule, name_rules, status_billing, invoicing, supervision_hours FROM clinic_settings WHERE id`,
  );
  return {
    whereTheyWork: rows[0]?.where_they_work ?? false,
    noticeDays: rows[0]?.notice_days ?? 14,
    proposalHoldDays: rows[0]?.proposal_hold_days ?? 14,
    autoSessionWeeks: rows[0]?.auto_session_weeks ?? 5,
    travelGapMinutes: rows[0]?.travel_gap_minutes ?? DEFAULT_TRAVEL_GAP,
    inHomeTravelMinutes: rows[0]?.in_home_travel_minutes ?? DEFAULT_IN_HOME_TRAVEL,
    checkHours: rows[0]?.check_hours ?? true,
    checkWorkLocation: rows[0]?.check_work_location ?? true,
    checkPendingTimeOff: rows[0]?.check_pending_time_off ?? true,
    checkClientAvailability: rows[0]?.check_client_availability ?? true,
    warningWeeks: rows[0]?.warning_weeks ?? 4,
    goalToleranceMinutes: rows[0]?.goal_tolerance_minutes ?? DEFAULT_GOAL_TOLERANCE,
    proposalCheckWeeks: rows[0]?.proposal_check_weeks ?? 4,
    resumeReminderDays: rows[0]?.resume_reminder_days ?? 7,
    leavingSoonDays: rows[0]?.leaving_soon_days ?? 30,
    hoursEndSoonDays: rows[0]?.hours_end_soon_days ?? 21,
    regularWeeks: rows[0]?.regular_weeks ?? 0,
    markTimeOffSessions: rows[0]?.mark_time_off_sessions ?? true,
    markClientAwaySessions: rows[0]?.mark_client_away_sessions ?? true,
    groupStaffIds: rows[0]?.group_staff_ids ?? [],
    idleSignOutMinutes: rows[0]?.idle_sign_out_minutes ?? DEFAULT_IDLE_SIGN_OUT,
    assistantCoverage: rows[0]?.assistant_coverage ?? 'whole',
    siblingsTogether: rows[0]?.siblings_together ?? true,
    aiChat: rows[0]?.ai_chat ?? false,
    genderRule: rows[0]?.gender_rule ?? true,
    nameRules: parseNameRules(rows[0]?.name_rules),
    statusBilling: parseStatusBilling(rows[0]?.status_billing),
    invoicing: parseInvoicing(rows[0]?.invoicing),
    supervisionHours: parseSupervisionHours(rows[0]?.supervision_hours),
  };
}

/** Only the name rules (how Clockify service, status and type names are read). */
export async function loadNameRules(q: DbClient): Promise<NameRules> {
  const { rows } = await q.query<{ name_rules: unknown }>(`SELECT name_rules FROM clinic_settings WHERE id`);
  return parseNameRules(rows[0]?.name_rules);
}

/** Only the cancellation policy (how Session Status changes billing). */
export async function loadStatusBilling(q: DbClient): Promise<StatusBilling> {
  const { rows } = await q.query<{ status_billing: unknown }>(`SELECT status_billing FROM clinic_settings WHERE id`);
  return parseStatusBilling(rows[0]?.status_billing);
}

/**
 * SQL for a name as the rules compare it (same as `normName`). `[^[:alnum:]]` is Postgres'
 * "not a letter or digit".
 */
export const normNameSql = (expr: string) => `btrim(regexp_replace(lower(${expr}), '[^[:alnum:]]+', ' ', 'g'))`;

/**
 * A SQL string literal of a normalised name. normName leaves only letters, digits and single
 * spaces, so there is nothing to escape (no quotes, no LIKE wildcards); the check is a guard.
 */
export function nameLiteral(name: string): string | null {
  const n = normName(name);
  if (!n) return null;
  if (!/^[\p{L}\p{N} ]+$/u.test(n)) throw new Error('Unexpected character in a name rule.');
  return `'${n}'`;
}

/** SQL: does `expr` start with any of these names (as the rules compare them)? */
export function startsWithAnySql(expr: string, prefixes: readonly string[]): string {
  const lits = prefixes.map(nameLiteral).filter((l): l is string => l !== null);
  if (!lits.length) return 'false';
  return `(${lits.map((l) => `${normNameSql(`coalesce(${expr}, '')`)} LIKE ${l.slice(0, -1)}%'`).join(' OR ')})`;
}

/** SQL: is this Clockify entry a cancelled session? Same rule as `isCancelledSession`. */
export const cancelledSql = (alias: string, rules: NameRules) =>
  `(${startsWithAnySql(`${alias}.session_status`, cancelledStatusNames(rules))} OR ${startsWithAnySql(`${alias}.task_name`, rules.cancellationServices)})`;

/**
 * Therapist work settings as the checks see them: none while "Where they work" is
 * turned off on the Settings page, so nothing is flagged. Their saved settings are kept.
 */
export const workSettingsSql = (column: string) =>
  `(CASE WHEN (SELECT where_they_work FROM clinic_settings WHERE id) THEN ${column} ELSE '{}'::text[] END)`;
