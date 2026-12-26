import { z } from 'zod';
import type { SquareEnvironment } from '@vitalhis/shared';

/**
 * Minimal Square client for client invoices: customers, orders and invoices. Square is reached only
 * through here. The token never leaves the server, and errors carry Square's error codes, never its
 * messages (they can quote a customer).
 */

const money = z.looseObject({ amount: z.number().nullish(), currency: z.string().nullish() });
const invoiceSchema = z.looseObject({
  id: z.string(),
  version: z.number(),
  status: z.string(),
  title: z.string().nullish(),
  invoice_number: z.string().nullish(),
  order_id: z.string().nullish(),
  created_at: z.string().nullish(),
  primary_recipient: z.looseObject({ customer_id: z.string().nullish() }).nullish(),
  payment_requests: z.array(z.looseObject({ uid: z.string().nullish(), due_date: z.string().nullish(), computed_amount_money: money.nullish(), total_completed_amount_money: money.nullish() })).nullish(),
});

export interface SquareInvoice {
  id: string;
  version: number;
  status: string;
  title: string;
  number: string | null;
  orderId: string | null;
  customerId: string | null;
  createdAt: string | null;
  dueDate: string | null;
  totalCents: number;
  paidCents: number;
}
export interface SquareCustomer {
  id: string;
  name: string;
  hasEmail: boolean;
  hasCard: boolean;
}
export interface SquareLine {
  name: string;
  /** Hours, or null for a fee sold as one thing. */
  hours: number | null;
  rateCents: number;
}

export class SquareError extends Error {
  constructor(
    /** Null: no answer. */
    public readonly status: number | null,
    public readonly codes: readonly string[] = [],
  ) {
    super(status === null ? 'Square didn’t answer.' : `Square answered ${status}.`);
  }
  /** It may have been done: only trying again with the same key can tell. */
  get unknownOutcome() {
    return this.status === null || this.status === 429 || this.status >= 500;
  }
}

export interface SquareClient {
  environment: SquareEnvironment;
  listCustomers(): Promise<SquareCustomer[]>;
  /** The newest invoices first, back to `since`; or one customer's. */
  listInvoices(o: { customerId?: string; since?: Date }): Promise<SquareInvoice[]>;
  /** Null: it no longer exists. */
  getInvoice(id: string): Promise<SquareInvoice | null>;
  createOrder(o: { key: string; currency: string; lines: SquareLine[] }): Promise<{ id: string; totalCents: number }>;
  /** A draft: nobody is emailed until publishInvoice. */
  createInvoice(o: { key: string; orderId: string; customerId: string; title: string; description: string; dueDate: string }): Promise<SquareInvoice>;
  setDueDate(o: { id: string; dueDate: string }): Promise<SquareInvoice>;
  /** Square emails it to the customer. */
  publishInvoice(o: { key: string; id: string; version: number }): Promise<SquareInvoice>;
  /** Only drafts can be deleted, and only sent ones cancelled. */
  deleteDraft(o: { id: string; version: number }): Promise<void>;
  cancelInvoice(o: { id: string; version: number }): Promise<SquareInvoice>;
}

const VERSION = '2025-01-23';
const TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 4;
/** Pages of 100 read at most when listing invoices. */
const MAX_INVOICE_PAGES = 20;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function toInvoice(raw: unknown): SquareInvoice {
  const i = invoiceSchema.parse(raw);
  const requests = i.payment_requests ?? [];
  const sum = (pick: (r: (typeof requests)[number]) => number | null | undefined) => requests.reduce((n, r) => n + (pick(r) ?? 0), 0);
  return {
    id: i.id,
    version: i.version,
    status: i.status,
    title: i.title ?? '',
    number: i.invoice_number || null,
    orderId: i.order_id ?? null,
    customerId: i.primary_recipient?.customer_id ?? null,
    createdAt: i.created_at ?? null,
    dueDate: requests[0]?.due_date ?? null,
    totalCents: sum((r) => r.computed_amount_money?.amount),
    paidCents: sum((r) => r.total_completed_amount_money?.amount),
  };
}

export function createSquareClient(opts: { token: string; locationId: string; environment: SquareEnvironment; fetch?: typeof fetch }): SquareClient {
  const base = opts.environment === 'production' ? 'https://connect.squareup.com' : 'https://connect.squareupsandbox.com';
  const doFetch = opts.fetch ?? fetch;

  /** Every write here carries a request key or a version, so a retry can't do it twice. */
  async function request(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<Record<string, unknown>> {
    for (let attempt = 1; ; attempt++) {
      let res: Response | null = null;
      try {
        res = await doFetch(`${base}${path}`, {
          method,
          headers: { authorization: `Bearer ${opts.token}`, 'content-type': 'application/json', 'square-version': VERSION },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        // No answer: handled with the 5xx answers below.
      }
      if (res?.ok) return (await res.json()) as Record<string, unknown>;
      if ((!res || res.status === 429 || res.status >= 500) && attempt < MAX_ATTEMPTS) {
        await sleep(500 * 2 ** (attempt - 1));
        continue;
      }
      if (!res) throw new SquareError(null);
      const errors = ((await res.json().catch(() => ({}))) as { errors?: { code?: string }[] }).errors ?? [];
      throw new SquareError(res.status, errors.flatMap((e) => (typeof e.code === 'string' && /^[A-Z_]{1,60}$/.test(e.code) ? [e.code] : [])));
    }
  }

  async function pages(path: string, key: string): Promise<Record<string, any>[]> {
    const out: Record<string, any>[] = [];
    let cursor: string | undefined;
    do {
      const r = await request('GET', `${path}?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      out.push(...((r[key] as Record<string, any>[] | undefined) ?? []));
      cursor = r.cursor as string | undefined;
    } while (cursor);
    return out;
  }

  const invoicePath = (id: string) => `/v2/invoices/${encodeURIComponent(id)}`;
  const getRaw = async (id: string) => (await request('GET', invoicePath(id))).invoice;

  return {
    environment: opts.environment,
    async listCustomers() {
      const [customers, cards] = await Promise.all([pages('/v2/customers', 'customers'), pages('/v2/cards', 'cards')]);
      const withCard = new Set(cards.filter((c) => c.enabled).map((c) => c.customer_id));
      return customers.map((c) => ({
        id: String(c.id),
        name: [c.given_name, c.family_name].filter(Boolean).join(' ').trim() || String(c.company_name ?? '') || 'No name',
        hasEmail: !!c.email_address,
        hasCard: withCard.has(c.id),
      }));
    },
    async listInvoices({ customerId, since }) {
      const out: SquareInvoice[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_INVOICE_PAGES; page++) {
        const r = await request('POST', '/v2/invoices/search', {
          query: {
            filter: { location_ids: [opts.locationId], ...(customerId ? { customer_ids: [customerId] } : {}) },
            sort: { field: 'INVOICE_SORT_DATE', order: 'DESC' },
          },
          limit: 100,
          ...(cursor ? { cursor } : {}),
        });
        const found = ((r.invoices as unknown[] | undefined) ?? []).map(toInvoice);
        out.push(...found);
        cursor = r.cursor as string | undefined;
        // The sort date can be later than the day it was made, never earlier: a whole page of older ones ends it.
        if (!cursor || (since && found.length > 0 && found.every((i) => i.createdAt !== null && new Date(i.createdAt) < since))) break;
      }
      return out;
    },
    async getInvoice(id) {
      try {
        return toInvoice(await getRaw(id));
      } catch (err) {
        if (err instanceof SquareError && err.status === 404) return null;
        throw err;
      }
    },
    async createOrder({ key, currency, lines }) {
      const hours = { measurement_unit: { time_unit: 'GENERIC_HOUR' }, precision: 2 };
      const r = await request('POST', '/v2/orders', {
        idempotency_key: key,
        order: {
          location_id: opts.locationId,
          line_items: lines.map((l) => ({
            name: l.name,
            quantity: l.hours === null ? '1' : l.hours.toFixed(2),
            ...(l.hours === null ? {} : { quantity_unit: hours }),
            base_price_money: { amount: l.rateCents, currency },
          })),
        },
      });
      const order = z.looseObject({ id: z.string(), total_money: money }).parse(r.order);
      return { id: order.id, totalCents: order.total_money.amount ?? 0 };
    },
    async createInvoice({ key, orderId, customerId, title, description, dueDate }) {
      const r = await request('POST', '/v2/invoices', {
        idempotency_key: key,
        invoice: {
          location_id: opts.locationId,
          order_id: orderId,
          primary_recipient: { customer_id: customerId },
          title,
          ...(description ? { description } : {}),
          delivery_method: 'EMAIL',
          store_payment_method_enabled: true,
          payment_requests: [{ request_type: 'BALANCE', due_date: dueDate, automatic_payment_source: 'NONE' }],
          accepted_payment_methods: { card: true, square_gift_card: false, bank_account: false, buy_now_pay_later: false, cash_app_pay: false },
        },
      });
      return toInvoice(r.invoice);
    },
    async setDueDate({ id, dueDate }) {
      const cur = invoiceSchema.parse(await getRaw(id));
      const uid = cur.payment_requests?.[0]?.uid;
      const r = await request('PUT', invoicePath(id), { invoice: { version: cur.version, payment_requests: [{ uid, due_date: dueDate }] } });
      return toInvoice(r.invoice);
    },
    async publishInvoice({ key, id, version }) {
      return toInvoice((await request('POST', `${invoicePath(id)}/publish`, { version, idempotency_key: key })).invoice);
    },
    async deleteDraft({ id, version }) {
      await request('DELETE', `${invoicePath(id)}?version=${version}`);
    },
    async cancelInvoice({ id, version }) {
      return toInvoice((await request('POST', `${invoicePath(id)}/cancel`, { version })).invoice);
    },
  };
}
