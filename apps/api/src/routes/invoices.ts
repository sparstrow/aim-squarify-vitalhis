import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  customerLinkSaveSchema,
  invoiceCreateSchema,
  isAcceptable,
  normName,
  type CustomerLinks,
  type Invoice,
  type InvoiceList,
  type InvoiceStatus,
  type InvoiceWeek,
  type SquareWeek,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { addDaysIso } from '../lib/agreed-schedule.ts';
import { clinicMidnight, clinicToday } from '../lib/clinic-time.ts';
import { loadClinicSettings } from '../lib/clinic-settings.ts';
import { HttpError } from '../lib/errors.ts';
import { isoWeekday } from '../lib/slot-finder.ts';
import { applySquare, buildWeek, discardInvoice, isLiveInSquare, loadInvoices, saveInvoice, suggestCustomer, withoutBilled, type WeekScope } from '../lib/invoicing.ts';
import { SquareError, type SquareClient, type SquareInvoice } from '../square/client.ts';

interface Stored {
  id: string;
  status: InvoiceStatus;
  title: string;
  description: string;
  due_date: string;
  currency: string;
  total_cents: number;
  square_customer_id: string;
  square_order_id: string | null;
  square_invoice_id: string | null;
  kind: string;
}

/** What Square's own error codes mean for the person at the screen. */
function squareMessage(err: SquareError): string {
  if (err.status === 401 || err.status === 403) return 'Square refused the connection. Ask whoever runs the server to check the Square access token.';
  if (err.codes.includes('VERSION_MISMATCH')) return 'This invoice was changed in Square just now. Choose Update from Square, then try again.';
  if (err.codes.some((c) => c === 'NOT_FOUND' || c === 'CUSTOMER_NOT_FOUND')) return 'Square can’t find this customer or invoice. Link the client again, or choose Update from Square.';
  if (err.unknownOutcome) return 'Square didn’t answer. Choose Try again: it can’t be made twice.';
  return `Square refused it${err.codes.length ? ` (${err.codes.join(', ')})` : ''}. Check that the customer in Square has an email address.`;
}

/**
 * Client invoices: the weekly billing run. Nothing reaches a family until someone presses Send;
 * making an invoice only makes a draft in Square. The server works every invoice out again when
 * it's made, so what the browser sends can't change an amount.
 */
export async function invoiceRoutes(app: FastifyInstance, { config, db, square }: { config: Config; db: Db; square: SquareClient | null }) {
  const read = requirePermission(db, 'invoices.read');
  const prepare = requirePermission(db, 'invoices.prepare');
  const send = requirePermission(db, 'invoices.send');
  const scope: WeekScope = { workspaceIds: config.clockify.workspaceIds, timeZone: config.timeZone, defaultCurrency: config.clockify.defaultCurrency, environment: square?.environment ?? null };

  const weekOf = (v: unknown) => {
    const day = z.iso.date().parse(v);
    if (isoWeekday(day) !== 1) throw new HttpError(400, 'not_a_monday', 'A week starts on a Monday.');
    return day;
  };
  const connected = (): SquareClient => {
    if (!square) throw new HttpError(409, 'square_not_connected', 'Square isn’t connected yet. Ask whoever runs the server to add the Square keys.');
    return square;
  };
  const idOf = (req: FastifyRequest) => z.object({ id: z.uuid() }).parse(req.params).id;
  const ask = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      throw err instanceof SquareError ? new HttpError(502, 'square_failed', squareMessage(err)) : err;
    }
  };
  const one = async (id: string): Promise<Invoice> => {
    const found = (await loadInvoices(db, scope, { ids: [id] }))[0];
    if (!found) throw new HttpError(404, 'not_found', 'This invoice no longer exists. Reload the page.');
    return found;
  };
  const stored = async (id: string): Promise<Stored> => {
    const { rows } = await db.query<Stored>(
      `SELECT i.id, i.status, i.title, i.description, to_char(i.due_date, 'YYYY-MM-DD') AS due_date, i.currency, i.total_cents, i.square_customer_id, i.square_order_id, i.square_invoice_id, i.kind
         FROM invoices i JOIN clients c ON c.id = i.client_id
        WHERE i.id = $1 AND i.environment = $2 AND i.deleted_at IS NULL AND c.workspace_id = ANY($3::text[])`,
      [id, scope.environment, scope.workspaceIds],
    );
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This invoice no longer exists. Reload the page.');
    return rows[0];
  };
  const dueDate = async () => addDaysIso(clinicToday(config.timeZone), (await loadClinicSettings(db)).invoicing.dueDays);

  app.get('/api/invoices/weeks/:monday', { preHandler: read }, async (req): Promise<InvoiceWeek> => {
    const from = weekOf((req.params as { monday?: string }).monday);
    const [week, invoices] = await Promise.all([buildWeek(db, scope, from), loadInvoices(db, scope, { week: from })]);
    await writeAudit(db, { ...auditContext(req), action: 'invoices.viewed', outcome: 'success', metadata: { week: from, proposed: week.proposed.length, invoices: invoices.length } });
    return { from, to: addDaysIso(from, 6), square: scope.environment, proposed: week.proposed.map(withoutBilled), invoices, leftOff: week.leftOff, notInvoiced: week.notInvoiced };
  });

  /** Drafts and unpaid invoices of every week, or all of them (newest weeks first). */
  app.get('/api/invoices', { preHandler: read }, async (req): Promise<InvoiceList> => {
    const { show } = z.object({ show: z.enum(['open', 'all']).default('open') }).parse(req.query);
    const invoices = await loadInvoices(db, scope, { open: show === 'open' });
    await writeAudit(db, { ...auditContext(req), action: 'invoices.viewed', outcome: 'success', metadata: { show, invoices: invoices.length } });
    return { invoices, square: scope.environment };
  });

  // ─── Clients and Square customers ───

  app.get('/api/invoices/customers', { preHandler: prepare }, async (req): Promise<CustomerLinks> => {
    const { week } = z.object({ week: z.string() }).parse(req.query);
    const from = weekOf(week);
    const sq = connected();
    const [{ proposed }, customers] = await Promise.all([buildWeek(db, scope, from), ask(() => sq.listCustomers())]);
    const clients = [...new Map(proposed.map((p) => [p.clientId, p.clientName]))];
    const links = await db.query<{ client_id: string; customer_id: string }>(
      `SELECT client_id, customer_id FROM client_square_customers WHERE environment = $1 AND client_id = ANY($2::uuid[]) AND deleted_at IS NULL`,
      [sq.environment, clients.map(([id]) => id)],
    );
    const linked = new Map(links.rows.map((r) => [r.client_id, r.customer_id]));
    await writeAudit(db, { ...auditContext(req), action: 'invoices.customers_viewed', outcome: 'success', metadata: { clients: clients.length, customers: customers.length } });
    return {
      clients: clients.map(([clientId, clientName]) => {
        const customerId = linked.get(clientId) ?? null;
        return { clientId, clientName, customerId, suggestedId: customerId ? null : suggestCustomer(clientName, customers) };
      }),
      customers: customers.sort((a, b) => a.name.localeCompare(b.name)),
    };
  });

  app.put('/api/invoices/customers', { preHandler: prepare }, async (req) => {
    const { links } = customerLinkSaveSchema.parse(req.body);
    const sq = connected();
    await withTransaction(db, async (tx) => {
      const ids = links.map((l) => l.clientId);
      const { rowCount } = await tx.query(`SELECT 1 FROM clients WHERE id = ANY($1::uuid[]) AND workspace_id = ANY($2::text[])`, [ids, scope.workspaceIds]);
      if (rowCount !== new Set(ids).size) throw new HttpError(400, 'unknown_client', 'A client in this list no longer exists. Reload the page.');
      for (const l of links) {
        if (l.customerId === null) await tx.query(`UPDATE client_square_customers SET deleted_at = now() WHERE client_id = $1 AND environment = $2 AND deleted_at IS NULL`, [l.clientId, sq.environment]);
        else
          await tx.query(
            `INSERT INTO client_square_customers (client_id, environment, customer_id, created_by) VALUES ($1, $2, $3, $4)
             ON CONFLICT (client_id, environment) DO UPDATE SET customer_id = EXCLUDED.customer_id, created_by = EXCLUDED.created_by, deleted_at = NULL`,
            [l.clientId, sq.environment, l.customerId, req.auth!.user.id],
          );
      }
      await writeAudit(tx, { ...auditContext(req), action: 'invoices.customers_linked', outcome: 'success', metadata: { linked: links.filter((l) => l.customerId).map((l) => l.clientId), unlinked: links.filter((l) => !l.customerId).map((l) => l.clientId) } });
    });
    return { ok: true };
  });

  app.put('/api/invoices/clients/:id', { preHandler: prepare }, async (req) => {
    const id = idOf(req);
    const { invoiced } = z.object({ invoiced: z.boolean() }).strict().parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(`UPDATE clients SET invoiced = $2 WHERE id = $1 AND workspace_id = ANY($3::text[])`, [id, invoiced, scope.workspaceIds]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'This client no longer exists. Reload the page.');
      await writeAudit(tx, { ...auditContext(req), action: 'invoices.client_setting_changed', outcome: 'success', entityType: 'client', entityId: id, metadata: { invoiced } });
    });
    return { ok: true };
  });

  // ─── Making a draft ───

  /**
   * Asks Square to make an invoice we saved. The request keys come from its id, so doing this again
   * after no answer finds the same order and invoice instead of making new ones.
   */
  async function makeInSquare(req: FastifyRequest, id: string): Promise<void> {
    const sq = connected();
    const i = await stored(id);
    const refuse = async (reason: string) =>
      withTransaction(db, async (tx) => {
        await discardInvoice(tx, id);
        await writeAudit(tx, { ...auditContext(req), action: 'invoice.create_failed', outcome: 'failure', entityType: 'invoice', entityId: id, metadata: { reason } });
      });
    try {
      let orderId = i.square_order_id;
      if (!orderId) {
        const { rows } = await db.query<{ name: string; quantity: string; rate_cents: number }>(`SELECT name, quantity, rate_cents FROM invoice_lines WHERE invoice_id = $1 ORDER BY position`, [id]);
        const order = await sq.createOrder({ key: `${id}-order`, currency: i.currency, lines: rows.map((l) => ({ name: l.name, hours: i.kind === 'late_fees' ? null : Number(l.quantity), rateCents: l.rate_cents })) });
        // A tax or fee set up in Square would change what the family pays: never make that invoice.
        if (order.totalCents !== i.total_cents) {
          await refuse('total_differs');
          throw new HttpError(409, 'total_differs', 'Square worked out a different total, so nothing was made. Check for automatic taxes or service charges in Square.');
        }
        orderId = order.id;
        await db.query(`UPDATE invoices SET square_order_id = $2 WHERE id = $1`, [id, orderId]);
      }
      const made = await sq.createInvoice({ key: `${id}-invoice`, orderId, customerId: i.square_customer_id, title: i.title, description: i.description, dueDate: i.due_date });
      await withTransaction(db, async (tx) => {
        await applySquare(tx, id, made);
        await writeAudit(tx, { ...auditContext(req), action: 'invoice.created', outcome: 'success', entityType: 'invoice', entityId: id, metadata: { kind: i.kind } });
      });
    } catch (err) {
      if (!(err instanceof SquareError)) throw err;
      // No answer: it stays "Not finished" and can be tried again.
      if (!err.unknownOutcome) await refuse(err.codes.join(',') || String(err.status));
      throw new HttpError(502, 'square_failed', squareMessage(err));
    }
  }

  app.post('/api/invoices', { preHandler: prepare }, async (req): Promise<Invoice> => {
    const body = invoiceCreateSchema.parse(req.body);
    const week = weekOf(body.week);
    const sq = connected();
    const pick = async (q: Parameters<typeof buildWeek>[0]) => {
      const p = (await buildWeek(q, scope, week, body.clientId)).proposed.find((x) => x.kind === body.kind && (x.group ?? '') === body.group);
      if (!p || p.totalCents !== body.expectedCents) throw new HttpError(409, 'changed', 'The sessions changed since you opened this page. Look at the new amount, then try again.');
      const open = p.problems.filter((x) => !isAcceptable(x) || !(body.accept as string[]).includes(x));
      if (open.length) throw new HttpError(409, 'problems', 'Something on this invoice has to be checked first.');
      return p;
    };
    const first = await pick(db);

    // The local invoicing app, or someone in Square, may have billed this week already.
    const { rows } = await db.query<{ customer_id: string }>(`SELECT customer_id FROM client_square_customers WHERE client_id = $1 AND environment = $2 AND deleted_at IS NULL`, [body.clientId, sq.environment]);
    const inSquare = await ask(() => sq.listInvoices({ customerId: rows[0]!.customer_id }));
    const ours = await knownIds(inSquare);
    const other = inSquare.find((s) => isLiveInSquare(s) && !ours.has(s.id) && normName(s.title) === normName(first.title));
    if (other) throw new HttpError(409, 'in_square', `Square already has this invoice${other.number ? ` (#${other.number})` : ''}, made outside VitalHIS. Nothing was made.`);

    const due = await dueDate();
    const id = await withTransaction(db, async (tx) => {
      // Two people pressing the button at once: the second finds the sessions taken.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('invoice:' || $1))`, [body.clientId]);
      return saveInvoice(tx, await pick(tx), { environment: sq.environment, week, dueDate: due, userId: req.auth!.user.id });
    });
    await makeInSquare(req, id);
    return one(id);
  });

  app.post('/api/invoices/:id/retry', { preHandler: prepare }, async (req): Promise<Invoice> => {
    const id = idOf(req);
    if ((await stored(id)).status === 'creating') await makeInSquare(req, id);
    return one(id);
  });

  const knownIds = async (list: readonly SquareInvoice[]) =>
    new Set((await db.query<{ id: string }>(`SELECT square_invoice_id AS id FROM invoices WHERE square_invoice_id = ANY($1::text[])`, [list.map((i) => i.id)])).rows.map((r) => r.id));

  // ─── Sending, cancelling, reading back ───

  app.post('/api/invoices/:id/send', { preHandler: send }, async (req): Promise<Invoice> => {
    const id = idOf(req);
    const { acceptChanges } = z.object({ acceptChanges: z.boolean().default(false) }).strict().parse(req.body ?? {});
    const sq = connected();
    const i = await stored(id);
    if (i.status !== 'draft') throw new HttpError(409, 'not_a_draft', 'Only a draft can be sent. Reload the page.');
    if (!acceptChanges && (await one(id)).changedSessions > 0) throw new HttpError(409, 'sessions_changed', 'A session on this invoice was changed after the draft was made. Cancel the draft and make it again, or send it as it is.');
    const result = await ask(async () => {
      let cur = await sq.getInvoice(i.square_invoice_id!);
      if (!cur || cur.status !== 'DRAFT') {
        // Sent or deleted in Square since: say so by showing what it is now.
        await withTransaction(db, (tx) => applySquare(tx, id, cur));
        return null;
      }
      if (cur.totalCents !== i.total_cents) throw new HttpError(409, 'total_differs', 'The amount was changed in Square. Send it from Square, or cancel it here and make it again.');
      // Square doesn't send an invoice that was due before today.
      if (cur.dueDate && cur.dueDate < clinicToday(config.timeZone)) cur = await sq.setDueDate({ id: cur.id, dueDate: await dueDate() });
      return sq.publishInvoice({ key: `${id}-send-${cur.version}`, id: cur.id, version: cur.version });
    });
    if (!result) throw new HttpError(409, 'not_a_draft', 'This invoice was already sent or deleted in Square. The list now shows it as it is.');
    await withTransaction(db, async (tx) => {
      await applySquare(tx, id, result);
      await tx.query(`UPDATE invoices SET sent_by = $2 WHERE id = $1`, [id, req.auth!.user.id]);
      await writeAudit(tx, { ...auditContext(req), action: 'invoice.sent', outcome: 'success', entityType: 'invoice', entityId: id, metadata: { kind: i.kind } });
    });
    return one(id);
  });

  app.post('/api/invoices/:id/cancel', { preHandler: prepare }, async (req): Promise<Invoice> => {
    const id = idOf(req);
    const sq = connected();
    const i = await stored(id);
    if (i.status === 'cancelled') return one(id);
    await ask(async () => {
      let cur = i.square_invoice_id ? await sq.getInvoice(i.square_invoice_id) : null;
      // Not finished: Square may have made it without us hearing back. Its order says whether it did.
      if (!i.square_invoice_id && i.square_order_id) cur = (await sq.listInvoices({ customerId: i.square_customer_id })).find((x) => x.orderId === i.square_order_id) ?? null;
      if (cur && isLiveInSquare(cur)) {
        if (cur.paidCents > 0 || cur.status === 'PAID') {
          await withTransaction(db, (tx) => applySquare(tx, id, cur));
          throw new HttpError(409, 'paid', 'The family has already paid on this invoice. Refund it in Square instead.');
        }
        if (cur.status === 'DRAFT') await sq.deleteDraft({ id: cur.id, version: cur.version });
        else await sq.cancelInvoice({ id: cur.id, version: cur.version });
      }
    });
    await withTransaction(db, async (tx) => {
      await applySquare(tx, id, null);
      await writeAudit(tx, { ...auditContext(req), action: 'invoice.cancelled', outcome: 'success', entityType: 'invoice', entityId: id, metadata: { was: i.status } });
    });
    return one(id);
  });

  /**
   * Reads invoices back from Square: what was sent or paid, and invoices for this week that were
   * made outside VitalHIS (the local invoicing app), to compare amounts or avoid billing twice.
   */
  app.post('/api/invoices/check', { preHandler: read }, async (req): Promise<SquareWeek> => {
    const { week } = z.object({ week: z.string().optional() }).strict().parse(req.body ?? {});
    const from = week === undefined ? null : weekOf(week);
    const sq = connected();
    const { rows: ours } = await db.query<{ id: string; square_invoice_id: string; created_at: Date }>(
      `SELECT id, square_invoice_id, created_at FROM invoices
        WHERE environment = $1 AND deleted_at IS NULL AND square_invoice_id IS NOT NULL AND (status IN ('draft', 'sent', 'part_paid') OR (week = $2 AND status <> 'cancelled'))`,
      [sq.environment, from],
    );
    const starts = [...ours.map((o) => o.created_at.getTime()), ...(from ? [clinicMidnight(config.timeZone, from).getTime()] : [])];
    const list = starts.length ? await ask(() => sq.listInvoices({ since: new Date(Math.min(...starts) - 86_400_000) })) : [];
    const byId = new Map(list.map((s) => [s.id, s]));
    for (const o of ours) {
      // Not in the list isn't proof that it's gone: ask for it by itself.
      const now = byId.get(o.square_invoice_id) ?? (await ask(() => sq.getInvoice(o.square_invoice_id)));
      await applySquare(db, o.id, now);
    }
    const found: SquareWeek['found'] = [];
    if (from) {
      const known = await knownIds(list);
      const { proposed } = await buildWeek(db, scope, from);
      const { rows } = await db.query<{ client_id: string; customer_id: string }>(`SELECT client_id, customer_id FROM client_square_customers WHERE environment = $1 AND deleted_at IS NULL`, [sq.environment]);
      const customer = new Map(rows.map((r) => [r.client_id, r.customer_id]));
      for (const p of proposed) {
        const s = list.find((x) => isLiveInSquare(x) && !known.has(x.id) && x.customerId === customer.get(p.clientId) && normName(x.title) === normName(p.title));
        if (s) found.push({ clientId: p.clientId, kind: p.kind, group: p.group ?? '', number: s.number, status: s.status, totalCents: s.totalCents });
      }
    }
    await writeAudit(db, { ...auditContext(req), action: 'invoices.square_checked', outcome: 'success', metadata: { week: from, invoices: ours.length, found: found.length } });
    return { found };
  });
}
