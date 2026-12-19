import { CANCELLED_LABEL, normName, SCHEDULED_LABEL, shownStatus, type NameRules, type SessionStatusKind } from '@vitalhis/shared';
import type { ClockifyClient } from '../clockify/client.ts';
import { cancelledSql, nameLiteral, normNameSql } from './clinic-settings.ts';
import { tagWithoutBilling } from './billing-tags.ts';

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
export const statusFor = (name: string, billable: boolean): string => (billable ? name : (tagWithoutBilling(name) ?? name.replace(/\s*\(?\s*(?:non[\s-]*|un)?billable\s*\)?/gi, '').trim()));

/** A clockify_time_entries row's status as this person sees it. */
export function rowStatus(
  r: { session_status: string | null; task_name: string | null; tags: string[] | null; end_at: Date | null },
  rules: NameRules,
  billable: boolean,
): { label: string; kind: SessionStatusKind } | null {
  const s = shownStatus({ status: r.session_status, serviceName: r.task_name, tags: r.tags ?? [], ended: !!r.end_at && r.end_at.getTime() <= Date.now() }, rules);
  return s && { label: statusFor(s.label, billable), kind: s.kind };
}

/** SQL text: the label `rowStatus` shows, for filters, sorting, grouping and counts. */
export function shownStatusSql(alias: string, rules: NameRules, billable: boolean): string {
  const saved = `${alias}.session_status`;
  const words = billable ? saved : `btrim(regexp_replace(${saved}, '\\s*\\(?\\s*\\m(non[\\s-]*|un)?billable\\M\\s*\\)?', '', 'gi'))`;
  const completed = `(${saved} IS NULL OR ${normNameSql(saved)} = ${nameLiteral(rules.completedStatus)})`;
  const completedText = `'${rules.completedStatus.replaceAll("'", "''")}'`;
  return `(CASE WHEN NOT ${completed} THEN ${words}
                WHEN ${saved} IS NULL AND ${cancelledSql(alias, rules)} THEN '${CANCELLED_LABEL}'
                WHEN ${alias}.end_at IS NULL OR ${alias}.end_at > now() THEN '${SCHEDULED_LABEL}'
                WHEN ${saved} IS NULL AND cardinality(${alias}.tags) > 0 THEN NULL
                ELSE coalesce(${words}, ${completedText}) END)`;
}

/** The option (full Clockify name) a person picked, from the names they were shown; null if it isn't one, or could be two. */
export function pickStatus(options: readonly string[], picked: string, billable: boolean): string | null {
  const hits = options.filter((o) => o === picked || normName(statusFor(o, billable)) === normName(picked));
  return hits.length === 1 ? hits[0]! : (hits.find((o) => o === picked) ?? null);
}
