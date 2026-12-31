import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_INVOICING, billedSeconds, customerNameKey, invoiceDate, type Invoice, type InvoiceWeek, type SquareWeek } from '@vitalhis/shared';
import type { ClockifyClient, ProjectForSync } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { loadConfig } from '../src/config.ts';
import { demoSquare } from '../src/demo/square.ts';
import { suggestCustomer } from '../src/lib/invoicing.ts';
import { clinicMidnight, clinicToday } from '../src/lib/clinic-time.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { isoWeekday } from '../src/lib/slot-finder.ts';
import { createSquareClient, SquareError, type SquareClient } from '../src/square/client.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-inv';
const pw = 'correct horse battery staple';
const LATE = 'Cancellation - Less than 24hr Notice (Billable)';
const ABA = 'ABA Direct - Clinic';
const OT = 'Occupational Therapy - Clinic';
const FEE = 'Cancellation Fee - ABA Clinic';

let t: TestCtx;
let square: SquareClient;
let entries: Record<string, unknown>[] = [];
const project = (id: string, name: string): ProjectForSync => ({ id, name, archived: false, tasks: [ABA, OT, FEE].map((n) => ({ name: n, active: true, rateCents: 6500, currency: 'CAD' })) });
// The stand-in Square has every client but the last by name.
const projects = [project('p-a', 'Alpha Client (AC)'), project('p-b', 'Beta Client (BC)'), project('p-z', 'Zed Client (ZC)')];
const fake = {
  listWorkspaces: async () => [{ id: WS, name: 'Invoices' }],
  detailedReport: async (_ws: string, from: Date, to: Date) => entries.filter((e) => {
    const at = new Date((e.timeInterval as { start: string }).start);
    return at >= from && at < to;
  }),
  listProjectsForSync: async () => projects,
} as unknown as ClockifyClient;

let monday: string;
let seq = 0;
const entry = (o: { project?: string; service?: string; rate?: number; billable?: boolean; tags?: string[]; day?: number; hour?: number; hours?: number; id?: string; status?: string } = {}) => {
  const p = projects.find((x) => x.id === (o.project ?? 'p-a'))!;
  const start = new Date(clinicMidnight(t.config.timeZone, addDaysIso(monday, o.day ?? 0)).getTime() + (o.hour ?? 9) * 3_600_000);
  const hours = o.hours ?? 2;
  const rate = o.rate ?? 6500;
  return {
    _id: o.id ?? `i${++seq}`, userId: 'u1', userName: 'Therapist One', projectId: p.id, projectName: p.name, taskId: 't1', taskName: o.service ?? ABA,
    billable: o.billable ?? true, rate, amount: Math.round(rate * hours), currency: 'CAD', tags: (o.tags ?? []).map((name) => ({ name })),
    status: o.status,
    timeInterval: { start: start.toISOString(), end: new Date(start.getTime() + hours * 3_600_000).toISOString(), duration: Math.round(hours * 3600) },
  };
};
const sync = async (list: (Record<string, unknown> & { status?: string })[]) => {
  entries = list;
  await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
  for (const e of list) await t.db.query(`UPDATE clockify_time_entries SET session_status = $2 WHERE clockify_id = $1`, [e._id, e.status ?? null]);
};

let owner: Record<string, string>;
const req = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, headers = owner) => t.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
const week = async () => (await req('GET', `/api/invoices/weeks/${monday}`)).json<InvoiceWeek>();
const make = async (i = 0, accept: string[] = []) => {
  const p = (await week()).proposed[i]!;
  return req('POST', '/api/invoices', { week: monday, clientId: p.clientId, kind: p.kind, group: p.group, expectedCents: p.totalCents, accept });
};
const link = async () => {
  const r = (await req('GET', `/api/invoices/customers?week=${monday}`)).json();
  const links = r.clients.filter((c: { suggestedId: string | null }) => c.suggestedId).map((c: { clientId: string; suggestedId: string }) => ({ clientId: c.clientId, customerId: c.suggestedId }));
  if (links.length) await req('PUT', '/api/invoices/customers', { links });
  return r;
};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS }, null, null, null, (db) => (square = demoSquare(db)));
  for (const role of ['owner', 'scheduler', 'accountant', 'admin_no_billing'] as const) await createUser(t.db, { email: `${role}@example.test`, name: role, role, password: pw }, { userId: null, via: 'cli' });
  owner = await signIn(t, 'owner@example.test', pw);
  const today = clinicToday(t.config.timeZone);
  monday = addDaysIso(today, 1 - isoWeekday(today) - 7);
});
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  await t.db.query(`TRUNCATE invoice_sessions, invoice_lines, invoices, client_square_customers`);
  await t.db.query(`UPDATE clients SET invoiced = true`);
  for (const i of await square.listInvoices({})) await square.deleteDraft(i);
});

describe('what a week makes', () => {
  it('one invoice per client and group, a line per service and day, time rounded to 15 minutes', async () => {
    await sync([entry({ hours: 1.05 }), entry({ hour: 13, hours: 1 }), entry({ day: 2, hours: 2.2 }), entry({ service: OT, rate: 16000, hours: 0.75 }), entry({ project: 'p-b' }), entry({ billable: false })]);
    const w = await week();
    expect(w.proposed.map((p) => [p.clientName, p.group, p.hours, p.totalCents])).toEqual([
      ['Alpha Client (AC)', 'ABA', 4.25, 27625],
      ['Alpha Client (AC)', 'OT', 0.75, 12000],
      ['Beta Client (BC)', 'ABA', 2, 13000],
    ]);
    const aba = w.proposed[0]!;
    expect(aba.title).toBe(`Aim Pediatric Therapy - ABA Therapy Week of ${invoiceDate(monday)}`);
    expect(aba.lines).toEqual([
      { name: `ABA Services (Clinic) - ${invoiceDate(monday, true)}`, day: monday, quantity: 2, rateCents: 6500, amountCents: 13000 },
      { name: `ABA Services (Clinic) - ${invoiceDate(addDaysIso(monday, 2), true)}`, day: addDaysIso(monday, 2), quantity: 2.25, rateCents: 6500, amountCents: 14625 },
    ]);
    expect(w.leftOff).toEqual([]);
  });

  it('a late cancellation is never written as therapy: it is a fee, on an invoice of its own', async () => {
    await sync([entry(), entry({ day: 1, tags: [LATE] }), entry({ day: 2, service: FEE, rate: 3250 }), entry({ day: 3 }), entry({ day: 4, tags: ['Cancelled by clinic'] })]);
    await t.db.query(`UPDATE clockify_time_entries SET session_status = 'No Show' WHERE clockify_id = $1`, [entries[3]!._id]);
    const { proposed, leftOff } = await week();
    const [aba, fees] = proposed;
    expect(proposed).toHaveLength(2);
    expect(aba).toMatchObject({ kind: 'sessions', hours: 2, totalCents: 13000 });
    expect(aba!.lines).toHaveLength(1);
    expect(fees).toMatchObject({ kind: 'late_fees', totalCents: 6500 * 3 });
    expect(fees!.title).toContain('Late Cancellation Fees');
    for (const l of fees!.lines) {
      expect(l.name).toMatch(/cancellation|no-show/i);
      expect(l).toMatchObject({ quantity: 1, amountCents: 6500 });
    }
    // Cancelled some other way: on no invoice at all.
    expect(leftOff.map((l) => [l.reason, l.tag])).toEqual([['tag', 'Cancelled by clinic']]);

    // Even when Settings gives the fee service the name of a therapy.
    const invoicing = { ...DEFAULT_INVOICING, groups: [{ name: 'ABA', description: '', services: [{ service: ABA, label: 'ABA Services (Clinic)' }, { service: FEE, label: 'ABA Services (Clinic) ' }] }] };
    expect((await req('PUT', '/api/settings', { invoicing })).statusCode).toBe(200);
    const again = await week();
    expect(again.proposed[0]!.totalCents).toBe(13000);
    expect(again.proposed[1]!.lines.every((l) => /cancellation|no-show/i.test(l.name))).toBe(true);
    await req('PUT', '/api/settings', { invoicing: DEFAULT_INVOICING });
  });

  it('leaves off what isn’t invoiced and says why', async () => {
    await sync([entry({ tags: ['Paid'] }), entry({ day: 1, service: 'Floater Session' }), entry({ day: 2, hours: 0.1 }), entry({ day: 3 })]);
    await t.db.query(`UPDATE clockify_time_entries SET session_status = 'Holiday' WHERE clockify_id = $1`, [entries[3]!._id]);
    const w = await week();
    expect(w.proposed).toEqual([]);
    expect(w.leftOff.map((l) => l.reason)).toEqual(['tag', 'service', 'too_short', 'status']);
    await sync([entry()]);
    const { clientId } = (await week()).proposed[0]!;
    expect((await req('PUT', `/api/invoices/clients/${clientId}`, { invoiced: false })).statusCode).toBe(200);
    expect(await week()).toMatchObject({ proposed: [], notInvoiced: [{ clientId, clientName: 'Alpha Client (AC)' }] });
  });

  it('says what to check', async () => {
    await sync([entry(), entry({ hour: 10 }), entry({ project: 'p-b', service: 'Music', rate: 5000 }), entry({ project: 'p-z', rate: 0 })]);
    expect((await week()).proposed.map((p) => p.problems)).toEqual([['no_customer', 'duplicate'], ['no_group', 'no_customer'], ['no_price', 'no_customer']]);
  });
});

describe('the Session Status decides', () => {
  const reasons = async () => (await week()).leftOff.map((l) => [l.reason, l.status, l.tag]);

  it('each status, without any tag, whatever the billable switch says', async () => {
    const off = ['Cancellation - More than 24hr Notice (Non-Billable)', 'Free Emergency Cancellation', 'Therapist Cancellation', 'Therapist time off', 'Holiday'];
    await sync([entry({ status: 'Completed' }), entry({ day: 1, status: LATE }), entry({ day: 2, status: 'No Show' }), ...off.map((status, i) => entry({ project: 'p-b', hour: 8 + i, hours: 1, status }))]);
    const w = await week();
    expect(w.proposed.map((p) => [p.kind, p.sessions.length, p.totalCents])).toEqual([['sessions', 1, 13000], ['late_fees', 2, 13000]]);
    expect(await reasons()).toEqual(off.map((s) => ['status', s, null]));
  });

  it('holds back what isn’t confirmed, doesn’t match or isn’t known, and invoices the rest', async () => {
    await sync([
      entry({ status: 'Completed' }),
      entry({ day: 1, hour: 8, status: 'To Be Confirmed' }),
      entry({ day: 1, hour: 11, tags: ['To be confirmed'] }),
      entry({ day: 2, hour: 8, status: 'Completed', tags: ['Holiday'] }),
      entry({ day: 2, hour: 11, status: 'Completed', tags: [LATE] }),
      entry({ day: 3, hour: 8, status: 'Completed', service: FEE, rate: 3250 }),
      entry({ day: 3, hour: 11, status: LATE, tags: ['Waive off'] }),
      entry({ day: 4, status: 'Something new' }),
    ]);
    const w = await week();
    expect(w.proposed).toMatchObject([{ kind: 'sessions', totalCents: 13000, problems: ['no_customer'] }]);
    expect(await reasons()).toEqual([
      ['unconfirmed', 'To Be Confirmed', null],
      ['unconfirmed', null, 'To be confirmed'],
      ['mismatch', 'Completed', 'Holiday'],
      ['mismatch', 'Completed', LATE],
      ['mismatch', 'Completed', null],
      ['mismatch', LATE, 'Waive off'],
      ['unknown_status', 'Something new', null],
    ]);
    // Decided: it is on the next invoice.
    await sync([entry({ status: 'Completed', tags: [] })]);
    expect(await reasons()).toEqual([]);
  });

  it('a status wins over an old tag that agrees or no longer matters', async () => {
    await sync([entry({ status: LATE, tags: [LATE] }), entry({ day: 1, status: 'Free Emergency Cancellation', tags: [LATE, 'Free Emergency Cancellation'] }), entry({ day: 2, status: 'Completed', tags: ['Coverage'] })]);
    const w = await week();
    expect(w.proposed.map((p) => [p.kind, p.totalCents])).toEqual([['sessions', 13000], ['late_fees', 6500]]);
    expect(await reasons()).toEqual([['status', 'Free Emergency Cancellation', null]]);
  });

  it('a late one that isn’t billable is named, never charged', async () => {
    await sync([entry({ status: LATE, billable: false }), entry({ day: 1, status: 'Completed', billable: false })]);
    expect(await week()).toMatchObject({ proposed: [], leftOff: [{ reason: 'late_not_billable' }] });
  });

  it('says when the client still has the free one, counted over the whole month', async () => {
    const fee = async () => (await week()).proposed.find((p) => p.kind === 'late_fees')!;
    await sync([entry({ day: 2, status: 'No Show' })]);
    await link();
    expect((await fee()).problems).toEqual(['free_left']);
    expect((await fee()).sessions[0]!.problems).toEqual(['free_left']);
    const p = await fee();
    const body = { week: monday, clientId: p.clientId, kind: p.kind, group: p.group, expectedCents: p.totalCents };
    expect((await req('POST', '/api/invoices', { ...body, accept: [] })).json().error.code).toBe('problems');

    // Used on another day of that month (its first or second), outside this week or not.
    const { rows } = await t.db.query<{ first: string; at: string }>(`SELECT to_char(date_trunc('month', $1::date), 'YYYY-MM-DD') AS first, $1 AS at`, [addDaysIso(monday, 2)]);
    const other = rows[0]!.first === rows[0]!.at ? addDaysIso(rows[0]!.first, 1) : rows[0]!.first;
    const day = Math.round((Date.parse(other) - Date.parse(monday)) / 86_400_000);
    await sync([...entries, entry({ day, hour: 14, hours: 1, status: 'Free Emergency Cancellation', billable: false })] as never);
    expect((await fee()).problems).toEqual([]);
    expect((await req('POST', '/api/invoices', { ...body, accept: [] })).statusCode).toBe(200);
  });

  it('a status changed after the invoice was made is noticed; a “Paid” tag isn’t a change', async () => {
    const e = entry({ status: 'Completed' });
    await sync([e]);
    await link();
    await make();
    const changed = async (status: string, tags: string[]) => {
      await t.db.query(`UPDATE clockify_time_entries SET session_status = $2, tags = $3 WHERE clockify_id = $1`, [e._id, status, tags]);
      return (await week()).invoices[0]!.changedSessions;
    };
    expect(await changed('Completed', ['Paid'])).toBe(0);
    expect(await changed('No Show', [])).toBe(1);
    expect(await changed('To Be Confirmed', [])).toBe(1);
    expect(await changed('Free Emergency Cancellation', [])).toBe(1);
  });
});

describe('making, sending and cancelling', () => {
  it('makes a draft once, sends it, reads the payment, and bills no session twice', async () => {
    await sync([entry(), entry({ project: 'p-z' })]);
    expect((await make()).json().error.code).toBe('problems'); // not linked
    const links = await link();
    expect(links.clients.map((c: { suggestedId: string | null }) => c.suggestedId)).toEqual(['cust-p-a', null]);

    const both = await Promise.all([make(), make()]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const draft = both.find((r) => r.statusCode === 200)!.json<Invoice>();
    expect(draft).toMatchObject({ status: 'draft', totalCents: 13000, hours: 2, group: 'ABA', changedSessions: 0 });
    expect(draft.number).toBeTruthy();
    const w = await week();
    expect(w.proposed.map((p) => p.clientName)).toEqual(['Zed Client (ZC)']);
    expect(w.invoices).toHaveLength(1);

    const sent = (await req('POST', `/api/invoices/${draft.id}/send`)).json<Invoice>();
    expect(sent).toMatchObject({ status: 'sent', paidCents: 0 });
    expect(sent.sentAt).toBeTruthy();
    expect((await req('POST', `/api/invoices/${draft.id}/send`)).json().error.code).toBe('not_a_draft');

    const [live] = await square.listInvoices({});
    Object.assign(live!, { status: 'PAID', paidCents: 13000 });
    expect((await req('POST', '/api/invoices/check', {})).statusCode).toBe(200);
    expect((await week()).invoices[0]).toMatchObject({ status: 'paid', paidCents: 13000 });
    expect((await req('GET', '/api/invoices')).json().invoices).toEqual([]);
    expect((await req('GET', '/api/invoices?show=all')).json().invoices).toHaveLength(1);
    expect((await req('POST', `/api/invoices/${draft.id}/cancel`)).json().error.code).toBe('paid');
  });

  it('a cancelled draft, or one deleted in Square, frees its sessions', async () => {
    await sync([entry()]);
    await link();
    const a = (await make()).json<Invoice>();
    expect((await req('POST', `/api/invoices/${a.id}/cancel`)).json()).toMatchObject({ status: 'cancelled' });
    expect(await square.listInvoices({})).toEqual([]);
    const b = (await make()).json<Invoice>();
    expect(b.status).toBe('draft');
    await square.deleteDraft((await square.listInvoices({}))[0]!);
    await req('POST', '/api/invoices/check', { week: monday });
    const w = await week();
    expect(w.invoices.map((i) => i.status)).toEqual(['cancelled', 'cancelled']);
    expect(w.proposed).toHaveLength(1);
  });

  it('refuses when the amount changed, and holds back a draft whose session changed', async () => {
    const e = entry();
    await sync([e]);
    await link();
    const p = (await week()).proposed[0]!;
    expect((await req('POST', '/api/invoices', { week: monday, clientId: p.clientId, kind: p.kind, group: p.group, expectedCents: 1, accept: [] })).json().error.code).toBe('changed');
    const a = (await make()).json<Invoice>();
    await sync([entry({ id: e._id, hours: 1 })]);
    expect((await week()).invoices[0]!.changedSessions).toBe(1);
    expect((await req('POST', `/api/invoices/${a.id}/send`)).json().error.code).toBe('sessions_changed');
    expect((await req('POST', `/api/invoices/${a.id}/send`, { acceptChanges: true })).json()).toMatchObject({ status: 'sent', totalCents: 13000 });
  });

  it('a duplicate needs a yes; a second invoice for the same week too', async () => {
    await sync([entry(), entry({ hour: 10 })]);
    await link();
    expect((await make()).json().error.code).toBe('problems');
    expect((await make(0, ['duplicate'])).statusCode).toBe(200);
    await sync([...entries, entry({ day: 4 })]);
    expect((await week()).proposed[0]!.problems).toEqual(['second_invoice']);
    // Ours has the same title in Square, and doesn't count as made elsewhere.
    expect((await make(0, ['second_invoice'])).statusCode).toBe(200);
  });

  it('finds an invoice the local app already made, and doesn’t make it again', async () => {
    await sync([entry()]);
    await link();
    const p = (await week()).proposed[0]!;
    const order = await square.createOrder({ key: 'x', currency: 'CAD', lines: [{ name: 'x', hours: 2, rateCents: 6500 }] });
    await square.createInvoice({ key: 'x', orderId: order.id, customerId: 'cust-p-a', title: p.title, description: '', dueDate: monday });
    expect((await req('POST', '/api/invoices/check', { week: monday })).json<SquareWeek>().found).toMatchObject([{ clientId: p.clientId, group: 'ABA', totalCents: 13000, status: 'DRAFT' }]);
    expect((await make()).json().error.code).toBe('in_square');
    expect((await week()).invoices).toEqual([]);
  });

  it('no answer: it can be tried again without making it twice. A no puts it away', async () => {
    await sync([entry()]);
    await link();
    const real = square.createInvoice;
    // Square makes it, but its answer is lost.
    square.createInvoice = async (o) => {
      await real(o);
      throw new SquareError(null);
    };
    expect((await make()).statusCode).toBe(502);
    square.createInvoice = real;
    const [i] = (await week()).invoices;
    expect(i!.status).toBe('creating');
    expect((await req('POST', `/api/invoices/${i!.id}/retry`)).json()).toMatchObject({ status: 'draft' });
    expect(await square.listInvoices({})).toHaveLength(1);
    await req('POST', `/api/invoices/${i!.id}/cancel`);

    square.createInvoice = async () => {
      throw new SquareError(400, ['INVALID_VALUE']);
    };
    expect((await make()).json().error.message).toContain('INVALID_VALUE');
    square.createInvoice = real;
    const w = await week();
    expect(w.invoices.filter((x) => x.status !== 'cancelled')).toEqual([]);
    expect(w.proposed).toHaveLength(1);

    // Lost again, then cancelled instead of tried again: the one in Square goes too.
    square.createInvoice = async (o) => {
      await real(o);
      throw new SquareError(503);
    };
    await make();
    square.createInvoice = real;
    const open = (await week()).invoices.find((x) => x.status === 'creating')!;
    await req('POST', `/api/invoices/${open.id}/cancel`);
    expect(await square.listInvoices({})).toEqual([]);
  });

  it('a different total in Square stops it', async () => {
    await sync([entry()]);
    await link();
    const real = square.createOrder;
    square.createOrder = async (o) => ({ ...(await real(o)), totalCents: 14690 });
    expect((await make()).json().error.code).toBe('total_differs');
    square.createOrder = real;
    const a = (await make()).json<Invoice>();
    Object.assign((await square.listInvoices({}))[0]!, { totalCents: 1 });
    expect((await req('POST', `/api/invoices/${a.id}/send`)).json().error.code).toBe('total_differs');
  });

  it('a due date that has passed becomes today before sending', async () => {
    await sync([entry()]);
    await link();
    const a = (await make()).json<Invoice>();
    Object.assign((await square.listInvoices({}))[0]!, { dueDate: monday });
    expect((await req('POST', `/api/invoices/${a.id}/send`)).json()).toMatchObject({ status: 'sent', dueDate: clinicToday(t.config.timeZone), overdue: false });
  });
});

describe('access', () => {
  it('is for people who do billing; audited with ids and counts only', async () => {
    await sync([entry()]);
    for (const who of ['scheduler', 'admin_no_billing']) {
      const h = await signIn(t, `${who}@example.test`, pw);
      for (const [m, u] of [['GET', `/api/invoices/weeks/${monday}`], ['GET', '/api/invoices'], ['GET', `/api/invoices/customers?week=${monday}`], ['POST', '/api/invoices'], ['POST', '/api/invoices/check']] as const) expect((await req(m, u, undefined, h)).statusCode).toBe(403);
    }
    expect((await req('GET', `/api/invoices/weeks/${monday}`, undefined, await signIn(t, 'accountant@example.test', pw))).statusCode).toBe(200);
    expect((await req('GET', `/api/invoices/weeks/${addDaysIso(monday, 1)}`)).statusCode).toBe(400);
    await link();
    await make();
    const { rows } = await t.db.query(`SELECT metadata::text AS m FROM audit_log WHERE action LIKE 'invoice%'`);
    expect(rows.length).toBeGreaterThan(3);
    for (const r of rows) expect(r.m).not.toMatch(/Alpha|ABA Services|Therapist One/);
  });

  it('someone who may prepare but not send can’t send', async () => {
    await t.db.query(`DELETE FROM role_permissions WHERE role = 'accountant' AND permission = 'invoices.send'`);
    await sync([entry()]);
    await link();
    const a = (await make()).json<Invoice>();
    expect((await req('POST', `/api/invoices/${a.id}/send`, {}, await signIn(t, 'accountant@example.test', pw))).statusCode).toBe(403);
    expect((await square.listInvoices({}))[0]!.status).toBe('DRAFT');
  });
});

describe('pieces', () => {
  it('settings refuse a service listed twice, and match the migration', async () => {
    expect((await req('GET', '/api/settings')).json().invoicing).toEqual(DEFAULT_INVOICING);
    const g = DEFAULT_INVOICING.groups[0]!;
    expect((await req('PUT', '/api/settings', { invoicing: { ...DEFAULT_INVOICING, groups: [g, { ...g, name: 'Other' }] } })).statusCode).toBe(400);
  });
  it('rounds, dates and matches names', () => {
    expect([1080, 1500, 3600].map((s) => billedSeconds(s, 15))).toEqual([900, 1800, 3600]);
    expect([invoiceDate('2026-03-05'), invoiceDate('2026-03-05', true)]).toEqual(['March 5 2026', 'March 05 2026']);
    expect([customerNameKey('Mary-Jane Doe (MJ)'), customerNameKey('Sam Lee - (HK )')]).toEqual(['mary jane doe', 'sam lee']);
    const c = (id: string, name: string) => ({ id, name, hasEmail: true, hasCard: false });
    expect(suggestCustomer('Sam Lee (SL)', [c('1', 'Lee Sam'), c('2', 'Sam A Lee')])).toBe('1');
    expect(suggestCustomer('Sam Lee (SL)', [c('2', 'Sam A Lee'), c('3', 'Sam B Lee')])).toBeNull();
    expect(suggestCustomer('Sam (S)', [c('2', 'Sam A Lee')])).toBeNull();
  });
  it('production Square only on the live server, and both keys together', () => {
    const env = { DATABASE_URL: 'postgres://x:y@localhost/z', SQUARE_ACCESS_TOKEN: 'a', SQUARE_LOCATION_ID: 'b' };
    expect(loadConfig(env).square).toMatchObject({ environment: 'sandbox' });
    expect(() => loadConfig({ ...env, SQUARE_ENVIRONMENT: 'production' })).toThrow('live server');
    expect(() => loadConfig({ ...env, SQUARE_LOCATION_ID: '' })).toThrow('together');
  });
  it('talks to Square: keys on every write, codes but never messages in errors', async () => {
    const calls: { url: string; method: string; body: any }[] = [];
    const answers: [number, unknown][] = [
      [200, { order: { id: 'o1', total_money: { amount: 13000, currency: 'CAD' } } }],
      [400, { errors: [{ code: 'INVALID_VALUE', detail: 'Alpha Client has no email' }] }],
    ];
    const sq = createSquareClient({
      token: 'secret', locationId: 'L1', environment: 'sandbox',
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, method: init.method!, body: JSON.parse(String(init.body ?? '{}')) });
        const [status, body] = answers.shift()!;
        return new Response(JSON.stringify(body), { status });
      }) as unknown as typeof fetch,
    });
    expect(await sq.createOrder({ key: 'k-order', currency: 'CAD', lines: [{ name: 'ABA', hours: 2, rateCents: 6500 }, { name: 'Fee', hours: null, rateCents: 100 }] })).toEqual({ id: 'o1', totalCents: 13000 });
    expect(calls[0]).toMatchObject({ url: 'https://connect.squareupsandbox.com/v2/orders', body: { idempotency_key: 'k-order', order: { location_id: 'L1', line_items: [{ quantity: '2.00', base_price_money: { amount: 6500, currency: 'CAD' } }, { quantity: '1' }] } } });
    const err = await sq.createInvoice({ key: 'k', orderId: 'o1', customerId: 'c', title: 't', description: '', dueDate: '2026-01-01' }).catch((e) => e);
    expect(err).toMatchObject({ status: 400, codes: ['INVALID_VALUE'], unknownOutcome: false });
    expect(String(err)).not.toContain('Alpha');
  });
});
