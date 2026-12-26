import { randomUUID } from 'node:crypto';
import type { Db } from '../db/pool.ts';
import { customerNameKey } from '@vitalhis/shared';
import type { SquareClient, SquareInvoice } from '../square/client.ts';

/**
 * Stands in for Square in the demo and in tests: customers are the demo clients, invoices live in
 * this process only. Nothing leaves this computer and nobody is emailed. The last client by name has
 * no customer, so linking has something to show.
 */
export function demoSquare(db: Db): SquareClient {
  const orders = new Map<string, { id: string; totalCents: number }>();
  const byKey = new Map<string, string>();
  const invoices = new Map<string, SquareInvoice>();
  let number = 1000;
  const get = (id: string) => invoices.get(id)!;
  const change = (id: string, next: Partial<SquareInvoice>) => {
    invoices.set(id, { ...get(id), ...next, version: get(id).version + 1 });
    return get(id);
  };
  return {
    environment: 'sandbox',
    async listCustomers() {
      const { rows } = await db.query<{ id: string; name: string }>(`SELECT clockify_project_id AS id, name FROM clients WHERE NOT archived AND deleted_at IS NULL ORDER BY lower(name)`);
      const title = (s: string) => s.replace(/(^|\s)\S/g, (c) => c.toUpperCase());
      return rows.slice(0, -1).map((r, i) => ({ id: `cust-${r.id}`, name: title(customerNameKey(r.name)), hasEmail: true, hasCard: i % 3 === 0 }));
    },
    async listInvoices({ customerId }) {
      return [...invoices.values()].filter((i) => !customerId || i.customerId === customerId).reverse();
    },
    async getInvoice(id) {
      return invoices.get(id) ?? null;
    },
    async createOrder({ key, lines }) {
      const order = orders.get(key) ?? { id: `order-${randomUUID()}`, totalCents: lines.reduce((n, l) => n + Math.round((l.hours ?? 1) * l.rateCents), 0) };
      orders.set(key, order);
      return order;
    },
    async createInvoice({ key, orderId, customerId, title, dueDate }) {
      const known = byKey.get(key);
      if (known) return get(known);
      const id = `inv-${randomUUID()}`;
      const totalCents = [...orders.values()].find((o) => o.id === orderId)!.totalCents;
      invoices.set(id, { id, version: 0, status: 'DRAFT', title, number: String(++number).padStart(6, '0'), orderId, customerId, createdAt: new Date().toISOString(), dueDate, totalCents, paidCents: 0 });
      byKey.set(key, id);
      return get(id);
    },
    async setDueDate({ id, dueDate }) {
      return change(id, { dueDate });
    },
    async publishInvoice({ id }) {
      return change(id, { status: 'UNPAID' });
    },
    async deleteDraft({ id }) {
      invoices.delete(id);
    },
    async cancelInvoice({ id }) {
      return change(id, { status: 'CANCELED' });
    },
  };
}
