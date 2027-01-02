import { CANCELLED_LABEL, normName, SCHEDULED_LABEL, shownStatus, type NameRules, type SessionStatusKind } from '@vitalhis/shared';
import type { ClockifyClient } from '../clockify/client.ts';
import { cancelledSql, nameLiteral, normNameSql } from './clinic-settings.ts';
import { withoutBillingWords } from './billing-words.ts';

export interface StatusFieldOptions {
  values: string[];
  defaultValue: string | null;
}

/** Allowed values and default of the clinic's Session Status field in Clockify. */
export async function fetchStatusOptions(
  clockify: Pick<ClockifyClient, 'listCustomFields'>,
  workspaceId: string,
  statusFieldId: string | null,
): Promise<StatusFieldOptions> {
  if (!statusFieldId) return { values: [], defaultValue: null };
  const field = (await clockify.listCustomFields(workspaceId)).find((f) => f.id === statusFieldId);
  return field ? { values: field.allowedValues, defaultValue: field.defaultValue } : { values: [], defaultValue: null };
}

/** "(Billable)" / "(Non-Billable)" in a status name is for people with billing.status only. */
export const statusFor = (name: string, billable: boolean): string => (billable ? name : (withoutBillingWords(name) ?? name.replace(/\s*\(?\s*(?:non[\s-]*|un)?billable\s*\)?/gi, '').trim()));

/** After the status of a late cancellation or no-show that used the client's free one. */
const FREE_SUFFIX = ' (Free)';

/** A clockify_time_entries row's status as this person sees it. A free one never says "(Billable)". */
export function rowStatus(
  r: { session_status: string | null; task_name: string | null; end_at: Date | null; free_cancellation: boolean },
  rules: NameRules,
  billable: boolean,
): { label: string; kind: SessionStatusKind } {
  const s = shownStatus({ status: r.session_status, serviceName: r.task_name, ended: !!r.end_at && r.end_at.getTime() <= Date.now() }, rules);
  return { label: r.free_cancellation ? statusFor(s.label, false) + FREE_SUFFIX : statusFor(s.label, billable), kind: s.kind };
}

/** What a label `rowStatus` shows stands for, when there is only the label. */
export const shownStatusKind = (label: string, rules: NameRules): SessionStatusKind =>
  label === SCHEDULED_LABEL ? 'scheduled' : label === CANCELLED_LABEL ? 'cancelled' : shownStatus({ status: label, serviceName: null, ended: true }, rules).kind;

/** SQL text: the label `rowStatus` shows, for filters, sorting, grouping and counts. */
export function shownStatusSql(alias: string, rules: NameRules, billable: boolean): string {
  const saved = `${alias}.session_status`;
  const plain = `btrim(regexp_replace(${saved}, '\\s*\\(?\\s*\\m(non[\\s-]*|un)?billable\\M\\s*\\)?', '', 'gi'))`;
  const words = billable ? saved : plain;
  const completed = `(${saved} IS NULL OR ${normNameSql(saved)} = ${nameLiteral(rules.completedStatus)})`;
  const completedText = `'${rules.completedStatus.replaceAll("'", "''")}'`;
  return `(CASE WHEN ${alias}.free_cancellation THEN ${plain} || '${FREE_SUFFIX}'
                WHEN NOT ${completed} THEN ${words}
                WHEN ${saved} IS NULL AND ${cancelledSql(alias, rules)} THEN '${CANCELLED_LABEL}'
                WHEN ${alias}.end_at IS NULL OR ${alias}.end_at > now() THEN '${SCHEDULED_LABEL}'
                ELSE coalesce(${words}, ${completedText}) END)`;
}

/** The option (full Clockify name) a person picked, from the names they were shown; null if it isn't one, or could be two. */
export function pickStatus(options: readonly string[], picked: string, billable: boolean): string | null {
  const hits = options.filter((o) => o === picked || normName(statusFor(o, billable)) === normName(picked));
  return hits.length === 1 ? hits[0]! : (hits.find((o) => o === picked) ?? null);
}
