import type { ProposalSession } from './schedule-proposals.ts';
import { WEEKDAY_NAMES } from './jobs.ts';

/**
 * The schedule to send a family (Schedule Proposals, Summary to send): one table, shown on the page, copied
 * into an email and printed. Therapists' first names only.
 */
export const PROPOSAL_SUMMARY_TITLE = 'Proposed weekly schedule';
export const PROPOSAL_SUMMARY_COLUMNS = ['Day and time', 'Service', 'Therapist', 'Monthly sessions (hours)'] as const;
/** A month is counted as 4 weeks, so a family sees one number: some months have a session more. */
const MONTH_WEEKS = 4;
export const PROPOSAL_SUMMARY_NOTE = `A month is counted as ${MONTH_WEEKS} weeks. Some months have an extra session.`;

type SummarySession = Pick<ProposalSession, 'weekday' | 'everyWeeks' | 'start' | 'end' | 'serviceName' | 'staffName'>;

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const clock = (t: string) => {
  const m = toMin(t) % (24 * 60);
  const mm = m % 60;
  return `${Math.floor(m / 60) % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${m < 12 * 60 ? 'AM' : 'PM'}`;
};

/** A row per session, in week order, with a cell per column. */
export function proposalSummaryRows(sessions: readonly SummarySession[]): string[][] {
  return [...sessions]
    .sort((a, b) => a.weekday - b.weekday || toMin(a.start) - toMin(b.start))
    .map((s) => {
      const times = MONTH_WEEKS / s.everyWeeks;
      const hours = +((times * (toMin(s.end) - toMin(s.start))) / 60).toFixed(2);
      return [
        `${WEEKDAY_NAMES[s.weekday - 1]} ${clock(s.start)}–${clock(s.end)}${s.everyWeeks === 2 ? ', every 2 weeks' : ''}`,
        s.serviceName,
        s.staffName?.trim().split(/\s+/)[0] || 'To be confirmed',
        `${times} (${hours} h)`,
      ];
    });
}

/** For an email or a page that takes plain text only. */
export function proposalSummaryText(sessions: readonly SummarySession[]): string {
  const lines = proposalSummaryRows(sessions).map(([when, service, who, month]) => `${when}: ${service}, ${who}, ${month} a month`);
  return [PROPOSAL_SUMMARY_TITLE, '', ...lines, '', PROPOSAL_SUMMARY_NOTE].join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The table for an email: styles on each cell, because email programs drop stylesheets. */
export function proposalSummaryHtml(sessions: readonly SummarySession[]): string {
  const font = 'font-family:Arial,Helvetica,sans-serif;color:#1f2937;';
  const cell = `${font}font-size:14px;line-height:1.4;text-align:left;vertical-align:top;padding:8px 12px;border:1px solid #cbd5e1;`;
  const head = PROPOSAL_SUMMARY_COLUMNS.map((c) => `<th style="${cell}font-weight:bold;background-color:#e8f4fb;">${esc(c)}</th>`).join('');
  const body = proposalSummaryRows(sessions)
    .map((r) => `<tr>${r.map((c) => `<td style="${cell}background-color:#ffffff;">${esc(c)}</td>`).join('')}</tr>`)
    .join('');
  return (
    `<p style="${font}font-size:16px;font-weight:bold;margin:0 0 8px;">${PROPOSAL_SUMMARY_TITLE}</p>` +
    `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>` +
    `<p style="${font}font-size:12px;margin:8px 0 0;">${PROPOSAL_SUMMARY_NOTE}</p>`
  );
}
