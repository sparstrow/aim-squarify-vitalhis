import {
  billedSeconds,
  cancelledStatusNames,
  customerNameKey,
  freeLeft,
  INVOICE_PROBLEMS,
  invoiceDate,
  isReviewReason,
  normName,
  startsWithAny,
  type ClinicSettings,
  type Invoice,
  type InvoiceKind,
  type InvoiceLine,
  type InvoiceProblem,
  type InvoiceStatus,
  type InvoiceWeek,
  type LeftOffReason,
  type ProposedInvoice,
  type SquareEnvironment,
} from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { serviceName } from '../clockify/sync.ts';
import type { SquareCustomer, SquareInvoice } from '../square/client.ts';
import { addDaysIso } from './agreed-schedule.ts';
import { loadClinicSettings, startsWithAnySql } from './clinic-settings.ts';
import { clinicMidnight, clinicToday } from './clinic-time.ts';
import { isLate } from './pricing.ts';
import { clinicMonthOf } from './status-billing.ts';

/**
 * The weekly billing run: which invoices a week's sessions make. Worked out from the sessions each
 * time, so a fixed session is right straight away; only making an invoice saves anything.
 *
 * Hours are rounded on the invoice only: the session keeps its real time. The price is the one on
 * the session (Clockify's, or ours until the sync has read it).
 *
 * The Session Status decides what is billed (`billedAs`). Tags only count for a session without one.
 *
 * A cancelled session never becomes a therapy line. Late cancellations and no-shows go on an
 * invoice of their own (kind late_fees) that calls them a fee.
 */

const FEE_LINE = 'Late cancellation or no-show fee';
const FEE_DESCRIPTION = 'Fees for sessions that were cancelled late or missed. No therapy was provided at these times.';

interface Row {
  id: string;
  client_id: string | null;
  client_name: string | null;
  invoiced: boolean | null;
  internal: boolean;
  task_name: string | null;
  user_name: string | null;
  start_at: Date;
  end_at: Date;
  duration_seconds: number;
  billable: boolean;
  rate_cents: string | null;
  currency: string | null;
  tags: string[];
  session_status: string | null;
}

/** What an invoice_sessions row keeps of each session. */
export interface BilledSession {
  id: string;
  startAt: Date;
  durationSeconds: number;
  serviceName: string | null;
  rateCents: number | null;
  cancelled: boolean;
}
export interface Proposal extends ProposedInvoice {
  description: string;
  billed: BilledSession[];
}

export interface WeekScope {
  workspaceIds: readonly string[];
  timeZone: string;
  defaultCurrency: string;
  environment: SquareEnvironment | null;
}

type Built = Pick<InvoiceWeek, 'leftOff' | 'notInvoiced'> & { proposed: Proposal[] };

/** Which invoice a session belongs on, or why none. */
type BilledAs = { kind: InvoiceKind } | { off: LeftOffReason; tag?: string };

/**
 * What a session's status means for its invoice. Without a status, its tags say (how it was done
 * before the field existed). A status that its tag or service contradicts is held back: billing it
 * either way could be wrong.
 */
export function billedAs(r: Pick<Row, 'task_name' | 'tags' | 'session_status'>, { nameRules, statusBilling, invoicing }: Pick<ClinicSettings, 'nameRules' | 'statusBilling' | 'invoicing'>): BilledAs {
  const service = r.task_name ? serviceName(r.task_name) : null;
  const fee = statusBilling.fees.some((f) => normName(f.fee) === normName(service)) || startsWithAny(service, nameRules.cancellationServices);
  const skipTag = r.tags.find((t) => invoicing.skipTags.some((s) => normName(s) === normName(t)));
  const cancelTag = r.tags.find((t) => startsWithAny(t, nameRules.cancellationTags));
  const status = r.session_status;

  if (!status) {
    if (skipTag) return { off: 'tag', tag: skipTag };
    if (fee || isLate(r, statusBilling)) return { kind: 'late_fees' };
    if (cancelTag) return { off: 'tag', tag: cancelTag };
    const open = r.tags.find((t) => startsWithAny(t, nameRules.unconfirmedStatuses));
    return open ? { off: 'unconfirmed', tag: open } : { kind: 'sessions' };
  }
  if (normName(status) === normName(statusBilling.freeStatus) || startsWithAny(status, statusBilling.notBilled)) return { off: 'status' };
  if (isLate(r, statusBilling)) return skipTag ? { off: 'mismatch', tag: skipTag } : { kind: 'late_fees' };
  if (startsWithAny(status, cancelledStatusNames(nameRules))) return { off: 'status' };
  if (startsWithAny(status, nameRules.unconfirmedStatuses)) return { off: 'unconfirmed' };
  if (normName(status) !== normName(nameRules.completedStatus)) return { off: 'unknown_status' };
  const tag = skipTag ?? cancelTag;
  return tag ? { off: 'mismatch', tag } : fee ? { off: 'mismatch' } : { kind: 'sessions' };
}

/** What the week's billable sessions that aren't on an invoice yet would make. */
export async function buildWeek(db: DbClient, scope: WeekScope, monday: string, clientId?: string): Promise<Built> {
  const settings = await loadClinicSettings(db);
  const { invoicing, nameRules, statusBilling } = settings;
  // A late one that isn't billable is read too, to say that no fee is charged.
  const { rows } = await db.query<Row>(
    `SELECT e.id, c.id AS client_id, coalesce(c.name, e.project_name) AS client_name, c.invoiced, coalesce(s.kind = 'internal', false) AS internal,
            e.task_name, e.user_name, e.start_at, e.end_at, e.duration_seconds, e.billable, e.rate_cents, e.currency, e.tags, e.session_status
       FROM clockify_time_entries e
       LEFT JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id
       LEFT JOIN services s ON s.workspace_id = e.workspace_id AND s.name = regexp_replace(btrim(e.task_name), '\\s+', ' ', 'g')
      WHERE e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND (e.billable OR ${startsWithAnySql('e.session_status', statusBilling.lateFee)}) AND e.end_at IS NOT NULL AND e.duration_seconds IS NOT NULL
        AND e.start_at >= $2 AND e.start_at < $3 AND ($4::uuid IS NULL OR c.id = $4)
        AND NOT EXISTS (SELECT 1 FROM invoice_sessions x WHERE x.entry_id = e.id AND x.released_at IS NULL AND x.environment = $5)
      ORDER BY e.start_at, e.id`,
    [scope.workspaceIds, clinicMidnight(scope.timeZone, monday), clinicMidnight(scope.timeZone, addDaysIso(monday, 7)), clientId ?? null, scope.environment],
  );

  const labels = new Map(invoicing.groups.flatMap((g) => g.services.map((s) => [normName(s.service), { group: g, label: s.label }] as const)));
  const fees = new Set(statusBilling.fees.map((f) => normName(f.fee)));
  const skipServices = new Set(invoicing.skipServices.map(normName));

  const leftOff: InvoiceWeek['leftOff'] = [];
  const notInvoiced = new Map<string, string>();
  const groups = new Map<string, { p: Proposal; items: { row: Row; line: string; seconds: number; rate: number; problems: Set<InvoiceProblem> }[] }>();

  // The days each client used a free late cancellation, per month: once per client and month.
  const usedFree = new Map<string, Promise<string[]>>();
  const hasFree = async (client: string, at: Date) => {
    if (statusBilling.freePerMonth === 0) return false;
    const month = clinicMonthOf(scope.timeZone, at);
    const key = `${client}|${month.monthKey}`;
    const used = usedFree.get(key) ?? freeDays(db, client, month, statusBilling.freeStatus, scope.timeZone);
    usedFree.set(key, used);
    return freeLeft(await used, month.day, statusBilling);
  };

  for (const r of rows) {
    if (r.internal) continue;
    const service = r.task_name ? serviceName(r.task_name) : null;
    const leave = (reason: LeftOffReason, tag: string | null = null) =>
      leftOff.push({ id: r.id, clientId: r.client_id, clientName: r.client_name, startAt: r.start_at.toISOString(), serviceName: r.task_name, staffName: r.user_name, durationSeconds: r.duration_seconds, status: r.session_status, reason, tag });
    if (!r.client_id) { leave('no_client'); continue; }
    if (!r.invoiced) {
      if (r.billable) notInvoiced.set(r.client_id, r.client_name!);
      continue;
    }
    if (skipServices.has(normName(service))) { leave('service'); continue; }
    const as = billedAs(r, settings);
    const ended = r.end_at <= new Date();
    if ('off' in as && (ended || !isReviewReason(as.off))) { leave(as.off, as.tag); continue; }
    if (!ended) { leave('upcoming'); continue; }
    if ('off' in as) continue; // Said above.
    if (!r.billable) { leave('late_not_billable'); continue; }
    const late = as.kind === 'late_fees';
    const feeService = fees.has(normName(service)) || startsWithAny(service, nameRules.cancellationServices);
    const seconds = billedSeconds(r.duration_seconds, invoicing.roundMinutes);
    if (seconds === 0) { leave('too_short'); continue; }

    const known = labels.get(normName(service));
    const day = clinicToday(scope.timeZone, r.start_at);
    const kind = as.kind;
    const group = late ? '' : (known?.group.name ?? null);
    const key = `${r.client_id}|${kind}|${group}`;
    const g = groups.get(key) ?? {
      p: {
        clientId: r.client_id,
        clientName: r.client_name!,
        kind,
        group,
        // Filled in by function, so a name with "$" in it stays as it is.
        title: (late ? invoicing.feeTitle : invoicing.title).replace('{group}', () => group ?? '?').replace('{date}', () => invoiceDate(monday)),
        description: late ? FEE_DESCRIPTION : (known?.group.description ?? ''),
        hours: 0,
        totalCents: 0,
        currency: r.currency ?? scope.defaultCurrency,
        lines: [],
        sessions: [],
        problems: [],
        billed: [],
      },
      items: [],
    };
    groups.set(key, g);

    const problems = new Set<InvoiceProblem>();
    // A fee service already costs what a late cancellation costs; a normal service costs a part of its price.
    const rate = Math.round((Number(r.rate_cents ?? 0) * (late && !feeService ? statusBilling.latePercent : 100)) / 100);
    if (rate <= 0) problems.add('no_price');
    if (!late && !known) problems.add('no_group');
    if (late && (await hasFree(r.client_id, r.start_at))) problems.add('free_left');
    const what = known?.label ?? service ?? 'No service';
    const line = late && !/cancel|no.?show/i.test(what) ? `${FEE_LINE} - ${what}` : what;
    g.items.push({ row: r, line: `${line} - ${invoiceDate(day, true)}`, seconds, rate, problems });
    g.p.billed.push({ id: r.id, startAt: r.start_at, durationSeconds: r.duration_seconds, serviceName: r.task_name, rateCents: r.rate_cents === null ? null : Number(r.rate_cents), cancelled: late });
  }

  const clients = [...new Set([...groups.values()].map((g) => g.p.clientId))];
  const linked = new Set(
    scope.environment === null
      ? clients
      : (await db.query<{ client_id: string }>(`SELECT client_id FROM client_square_customers WHERE environment = $1 AND client_id = ANY($2::uuid[]) AND deleted_at IS NULL`, [scope.environment, clients])).rows.map((r) => r.client_id),
  );
  const already = new Set(
    (
      await db.query<{ key: string }>(
        `SELECT client_id || '|' || kind || '|' || group_name AS key FROM invoices WHERE environment = $1 AND week = $2 AND client_id = ANY($3::uuid[]) AND deleted_at IS NULL AND status <> 'cancelled'`,
        [scope.environment, monday, clients],
      )
    ).rows.map((r) => r.key),
  );

  const proposed = [...groups.entries()].map(([key, { p, items }]) => {
    for (const a of items) for (const b of items) if (a !== b && normName(a.row.task_name) === normName(b.row.task_name) && a.row.start_at < b.row.end_at && b.row.start_at < a.row.end_at) a.problems.add('duplicate');
    p.lines = toLines(items.map((i) => ({ name: i.line, day: clinicToday(scope.timeZone, i.row.start_at), seconds: i.seconds, rate: i.rate })), p.kind);
    p.totalCents = p.lines.reduce((n, l) => n + l.amountCents, 0);
    p.hours = items.reduce((n, i) => n + i.seconds, 0) / 3600;
    p.sessions = items.map((i) => ({
      id: i.row.id,
      startAt: i.row.start_at.toISOString(),
      serviceName: i.row.task_name,
      staffName: i.row.user_name,
      durationSeconds: i.row.duration_seconds,
      billedSeconds: i.seconds,
      problems: INVOICE_PROBLEMS.filter((x) => i.problems.has(x)),
    }));
    const all = new Set(items.flatMap((i) => [...i.problems]));
    if (!linked.has(p.clientId)) all.add('no_customer');
    if (already.has(key)) all.add('second_invoice');
    p.problems = INVOICE_PROBLEMS.filter((x) => all.has(x));
    return p;
  });
  proposed.sort((a, b) => a.clientName.localeCompare(b.clientName) || a.kind.localeCompare(b.kind) * -1 || (a.group ?? '').localeCompare(b.group ?? ''));
  return { proposed, leftOff, notInvoiced: [...notInvoiced].map(([id, clientName]) => ({ clientId: id, clientName })).sort((a, b) => a.clientName.localeCompare(b.clientName)) };
}

/** The days in a month a client's free late cancellations were used: counted as when a status is saved. */
async function freeDays(db: DbClient, clientId: string, month: { from: Date; to: Date }, freeStatus: string, timeZone: string): Promise<string[]> {
  const { rows } = await db.query<{ start_at: Date }>(
    `SELECT e.start_at FROM clockify_time_entries e JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id
      WHERE c.id = $1 AND e.deleted_in_source_at IS NULL AND e.start_at >= $2 AND e.start_at < $3
        AND (${startsWithAnySql('e.session_status', [freeStatus])} OR EXISTS (SELECT 1 FROM unnest(e.tags) AS tg(name) WHERE ${startsWithAnySql('tg.name', [freeStatus])}))`,
    [clientId, month.from, month.to],
  );
  return rows.map((r) => clinicToday(timeZone, r.start_at));
}

/** One line per service, day and price. A fee is one thing with one price, not hours of therapy. */
function toLines(items: { name: string; day: string; seconds: number; rate: number }[], kind: InvoiceKind): InvoiceLine[] {
  if (kind === 'late_fees') {
    return items.map((i) => {
      const cents = Math.round((i.rate * i.seconds) / 3600);
      return { name: i.name, day: i.day, quantity: 1, rateCents: cents, amountCents: cents };
    });
  }
  const by = new Map<string, { name: string; day: string; seconds: number; rate: number }>();
  for (const i of items) {
    const key = `${i.day}|${i.name}|${i.rate}`;
    const line = by.get(key);
    if (line) line.seconds += i.seconds;
    else by.set(key, { ...i });
  }
  return [...by.values()].map((l) => ({ name: l.name, day: l.day, quantity: l.seconds / 3600, rateCents: l.rate, amountCents: Math.round((l.rate * l.seconds) / 3600) }));
}

export const withoutBilled = ({ billed: _b, description: _d, ...p }: Proposal): ProposedInvoice => p;

// ─── Invoices made here ───

interface InvoiceRow {
  id: string;
  client_id: string;
  client_name: string;
  kind: InvoiceKind;
  group_name: string;
  week: string;
  title: string;
  square_number: string | null;
  status: InvoiceStatus;
  due_date: string;
  total_cents: number;
  paid_cents: number;
  currency: string;
  created_at: Date;
  sent_at: Date | null;
  checked_at: Date | null;
}

export async function loadInvoices(db: DbClient, scope: WeekScope, where: { week?: string; ids?: string[]; open?: boolean }, limit = 500): Promise<Invoice[]> {
  const { rows } = await db.query<InvoiceRow>(
    `SELECT i.id, i.client_id, c.name AS client_name, i.kind, i.group_name, to_char(i.week, 'YYYY-MM-DD') AS week, i.title, i.square_number, i.status, to_char(i.due_date, 'YYYY-MM-DD') AS due_date,
            i.total_cents, i.paid_cents, i.currency, i.created_at, i.sent_at, i.checked_at
       FROM invoices i JOIN clients c ON c.id = i.client_id
      WHERE i.environment = $1 AND i.deleted_at IS NULL AND c.workspace_id = ANY($2::text[])
        AND ($3::date IS NULL OR i.week = $3) AND ($4::uuid[] IS NULL OR i.id = ANY($4))
        AND ($5::boolean IS NOT TRUE OR i.status IN ('creating', 'draft', 'sent', 'part_paid'))
      ORDER BY i.week DESC, lower(c.name), i.kind DESC, i.group_name, i.created_at
      LIMIT $6`,
    [scope.environment, scope.workspaceIds, where.week ?? null, where.ids ?? null, where.open ?? false, limit],
  );
  const ids = rows.map((r) => r.id);
  const lines = await db.query<{ invoice_id: string; name: string; day: string; quantity: string; rate_cents: number; amount_cents: number }>(
    `SELECT invoice_id, name, to_char(on_date, 'YYYY-MM-DD') AS day, quantity, rate_cents, amount_cents FROM invoice_lines WHERE invoice_id = ANY($1::uuid[]) ORDER BY position`,
    [ids],
  );
  const changed = await changedSessions(db, ids);
  const today = clinicToday(scope.timeZone);
  return rows.map((r) => {
    const own = lines.rows.filter((l) => l.invoice_id === r.id).map((l) => ({ name: l.name, day: l.day, quantity: Number(l.quantity), rateCents: l.rate_cents, amountCents: l.amount_cents }));
    return {
      id: r.id,
      clientId: r.client_id,
      clientName: r.client_name,
      kind: r.kind,
      group: r.group_name,
      week: r.week,
      title: r.title,
      number: r.square_number,
      status: r.status,
      dueDate: r.due_date,
      overdue: (r.status === 'sent' || r.status === 'part_paid') && r.due_date < today,
      hours: r.kind === 'late_fees' ? 0 : own.reduce((n, l) => n + l.quantity, 0),
      totalCents: r.total_cents,
      paidCents: r.paid_cents,
      currency: r.currency,
      lines: own,
      changedSessions: changed.get(r.id) ?? 0,
      createdAt: r.created_at.toISOString(),
      sentAt: r.sent_at?.toISOString() ?? null,
      checkedAt: r.checked_at?.toISOString() ?? null,
    };
  });
}

/** Per invoice, its sessions that are no longer as they were billed. */
async function changedSessions(db: DbClient, invoiceIds: string[]): Promise<Map<string, number>> {
  const settings = await loadClinicSettings(db);
  // Tags like "Paid" are often added once the invoice exists: they don't change what was billed.
  const rules = { ...settings, invoicing: { ...settings.invoicing, skipTags: [] } };
  const { rows } = await db.query<{ invoice_id: string; kind: InvoiceKind; changed: boolean; task_name: string | null; tags: string[]; session_status: string | null }>(
    `SELECT x.invoice_id, i.kind, e.task_name, e.tags, e.session_status,
            (e.deleted_in_source_at IS NOT NULL OR NOT e.billable OR (e.start_at, e.duration_seconds, e.task_name, e.rate_cents) IS DISTINCT FROM (x.start_at, x.duration_seconds, x.service_name, x.rate_cents)) AS changed
       FROM invoice_sessions x JOIN invoices i ON i.id = x.invoice_id JOIN clockify_time_entries e ON e.id = x.entry_id
      WHERE x.invoice_id = ANY($1::uuid[]) AND x.released_at IS NULL`,
    [invoiceIds],
  );
  const out = new Map<string, number>();
  for (const r of rows) {
    const as = billedAs(r, rules);
    if (r.changed || !('kind' in as) || as.kind !== r.kind) out.set(r.invoice_id, (out.get(r.invoice_id) ?? 0) + 1);
  }
  return out;
}

const SQUARE_STATUS: Record<string, InvoiceStatus> = {
  DRAFT: 'draft',
  SCHEDULED: 'sent',
  UNPAID: 'sent',
  PAYMENT_PENDING: 'sent',
  FAILED: 'sent',
  PARTIALLY_PAID: 'part_paid',
  PAID: 'paid',
  PARTIALLY_REFUNDED: 'refunded',
  REFUNDED: 'refunded',
  CANCELED: 'cancelled',
};
export const isLiveInSquare = (i: SquareInvoice) => SQUARE_STATUS[i.status] !== 'cancelled';

/** Lets an invoice's sessions be billed again. */
const release = (tx: DbClient, id: string) => tx.query(`UPDATE invoice_sessions SET released_at = now() WHERE invoice_id = $1 AND released_at IS NULL`, [id]);

/** Saves what Square says about an invoice. Null: it was deleted there. */
export async function applySquare(tx: DbClient, id: string, s: SquareInvoice | null): Promise<InvoiceStatus> {
  const status = s ? (SQUARE_STATUS[s.status] ?? 'sent') : 'cancelled';
  await tx.query(
    `UPDATE invoices SET status = $2, square_invoice_id = coalesce($3, square_invoice_id), square_number = coalesce($4, square_number), paid_cents = coalesce($5, paid_cents),
            due_date = coalesce($6::date, due_date), checked_at = now(), sent_at = CASE WHEN $2 IN ('sent', 'part_paid', 'paid') THEN coalesce(sent_at, now()) ELSE sent_at END
      WHERE id = $1`,
    [id, status, s?.id ?? null, s?.number ?? null, s?.paidCents ?? null, s?.dueDate ?? null],
  );
  if (status === 'cancelled') await release(tx, id);
  return status;
}

/** Saves a new invoice with its lines and sessions, before Square is asked. */
export async function saveInvoice(tx: DbClient, p: Proposal, a: { environment: SquareEnvironment; week: string; dueDate: string; userId: string }): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO invoices (client_id, environment, kind, group_name, week, title, description, due_date, currency, total_cents, square_customer_id, created_by)
     SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, customer_id, $11 FROM client_square_customers WHERE client_id = $1 AND environment = $2 AND deleted_at IS NULL
     RETURNING id`,
    [p.clientId, a.environment, p.kind, p.group ?? '', a.week, p.title, p.description, a.dueDate, p.currency, p.totalCents, a.userId],
  );
  const id = rows[0]!.id;
  for (const [i, l] of p.lines.entries()) {
    await tx.query(`INSERT INTO invoice_lines (invoice_id, position, name, on_date, quantity, rate_cents, amount_cents) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, i, l.name, l.day, l.quantity, l.rateCents, l.amountCents]);
  }
  for (const s of p.billed) {
    await tx.query(
      `INSERT INTO invoice_sessions (invoice_id, entry_id, environment, start_at, duration_seconds, service_name, rate_cents, cancelled) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, s.id, a.environment, s.startAt, s.durationSeconds, s.serviceName, s.rateCents, s.cancelled],
    );
  }
  return id;
}

/** Square said no: nothing exists there, so the invoice is put away and its sessions are free again. */
export async function discardInvoice(tx: DbClient, id: string): Promise<void> {
  await tx.query(`UPDATE invoices SET deleted_at = now() WHERE id = $1`, [id]);
  await release(tx, id);
}

/** The one customer that is this client: the same name, else the only one with every part of it. */
export function suggestCustomer(clientName: string, customers: readonly SquareCustomer[]): string | null {
  const key = customerNameKey(clientName);
  if (!key) return null;
  const words = key.split(' ');
  const named = customers.map((c) => ({ id: c.id, words: normName(c.name).split(' ') }));
  const same = named.filter((c) => c.words.length === words.length && words.every((w) => c.words.includes(w)));
  const near = same.length ? same : words.length > 1 ? named.filter((c) => words.every((w) => c.words.includes(w))) : [];
  return near.length === 1 ? near[0]!.id : null;
}
