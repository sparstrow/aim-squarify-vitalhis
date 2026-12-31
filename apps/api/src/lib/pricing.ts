import { feeServiceFor, normName, startsWithAny, type AmountProblem, type StatusBilling } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { serviceName } from '../clockify/sync.ts';
import { loadStatusBilling } from './clinic-settings.ts';
import { clinicToday } from './clinic-time.ts';

/**
 * What a session costs, from VitalHIS's own prices: hours × the hourly price on the session's day.
 * The price comes from the client's price group, or their own when they are on Custom rates. A late
 * cancellation costs a percentage of the normal price (Settings, Cancellations), whether it is still on
 * its normal service or on one of Clockify's "Cancellation Fee" services.
 */

/** Clockify rounds each entry by itself: a cent apart is the same amount. */
const ROUNDING_CENTS = 1;

export interface PricedRow {
  workspace_id: string;
  clockify_project_id: string | null;
  task_name: string | null;
  billable: boolean;
  session_status: string | null;
  tags: string[];
  start_at: Date;
  duration_seconds: number | null;
}

/** `full`: what it would cost without the late-cancellation percentage. */
export type Price =
  | { cents: number; rateCents: number | null; full: number; late: boolean; currency: string | null; problem: null }
  | { cents: null; rateCents: null; problem: Extract<AmountProblem, 'no_group' | 'no_rate' | 'no_service' | 'fee_unclear'> };

interface Client {
  id: string;
  groupId: string | null;
  groupName: string | null;
  custom: boolean;
  takes: ReadonlySet<string>;
}
interface Service {
  workspace_id: string;
  id: string;
  name: string;
  kind: 'client' | 'internal';
}
interface Dated {
  /** '' = from the beginning. */
  from: string;
  cents: number | null;
  currency: string;
}

export interface PriceList {
  rules: StatusBilling;
  timeZone: string;
  /** By `workspace|project`. */
  clients: ReadonlyMap<string, Client>;
  /** By `workspace|service name`. */
  services: ReadonlyMap<string, Service>;
  /** By `owner|service`, oldest first. */
  prices: ReadonlyMap<string, readonly Dated[]>;
}

/** Everything needed to price sessions of these workspaces, or of one client only. */
export async function loadPriceList(db: DbClient, timeZone: string, workspaceIds: readonly string[], projectId?: string): Promise<PriceList> {
  const clients = await db.query<{ key: string; id: string; group_id: string | null; group_name: string | null; custom: boolean; takes: string[] }>(
    `SELECT c.workspace_id || '|' || c.clockify_project_id AS key, c.id, g.id AS group_id, g.name AS group_name, coalesce(g.kind = 'custom', false) AS custom,
            ARRAY(SELECT cs.service_id::text FROM client_services cs WHERE cs.client_id = c.id AND cs.deleted_at IS NULL) AS takes
       FROM clients c LEFT JOIN price_groups g ON g.id = c.price_group_id
      WHERE c.workspace_id = ANY($1::text[]) AND ($2::text IS NULL OR c.clockify_project_id = $2)`,
    [workspaceIds, projectId ?? null],
  );
  const services = await db.query<Service>(
    `SELECT workspace_id, id, name, kind FROM services WHERE workspace_id = ANY($1::text[])`,
    [workspaceIds],
  );
  // Only the price groups' own prices, and those of clients on Custom rates: the rest is never used.
  const owners = new Set(clients.rows.flatMap((c) => (c.custom ? [c.id] : c.group_id ? [c.group_id] : [])));
  const prices = await db.query<{ owner: string; service_id: string; starts_on: string; rate_cents: number | null; currency: string }>(
    `SELECT coalesce(price_group_id, client_id) AS owner, service_id, coalesce(to_char(starts_on, 'YYYY-MM-DD'), '') AS starts_on, rate_cents, currency
       FROM service_prices
      WHERE deleted_at IS NULL AND (price_group_id = ANY($1::uuid[]) OR client_id = ANY($1::uuid[]))
      ORDER BY starts_on NULLS FIRST`,
    [[...owners]],
  );
  const byOwner = new Map<string, Dated[]>();
  for (const p of prices.rows) {
    const key = `${p.owner}|${p.service_id}`;
    byOwner.set(key, [...(byOwner.get(key) ?? []), { from: p.starts_on, cents: p.rate_cents, currency: p.currency }]);
  }
  return {
    rules: await loadStatusBilling(db),
    timeZone,
    clients: new Map(clients.rows.map((c) => [c.key, { id: c.id, groupId: c.group_id, groupName: c.group_name, custom: c.custom, takes: new Set(c.takes) }])),
    services: new Map(services.rows.map((s) => [`${s.workspace_id}|${s.name}`, s])),
    prices: byOwner,
  };
}

export const clientOf = (list: PriceList, s: Pick<PricedRow, 'workspace_id' | 'clockify_project_id'>) => list.clients.get(`${s.workspace_id}|${s.clockify_project_id}`) ?? null;

/** A late cancellation, by its status. Only a session without one (from before the status field) is read from its tags. */
export const isLate = (s: Pick<PricedRow, 'session_status' | 'tags'>, rules: StatusBilling) => (s.session_status ? [s.session_status] : s.tags).some((x) => startsWithAny(x, rules.lateFee));

export function priceSession(s: PricedRow, list: PriceList): Price {
  const nothing: Price = { cents: 0, rateCents: null, full: 0, late: false, currency: null, problem: null };
  const unknown = (problem: Exclude<Price['problem'], null>): Price => ({ cents: null, rateCents: null, problem });
  if (!s.billable) return nothing;
  if (!s.task_name) return unknown('no_service');
  const name = serviceName(s.task_name);
  const service = list.services.get(`${s.workspace_id}|${name}`);
  if (service?.kind === 'internal') return nothing;
  const client = clientOf(list, s);
  if (!client?.groupId) return unknown('no_group');
  const owner = client.custom ? client.id : client.groupId;
  const day = clinicToday(list.timeZone, s.start_at);
  const on = (serviceId: string) => {
    const now = list.prices.get(`${owner}|${serviceId}`)?.filter((p) => p.from <= day).at(-1);
    return now && now.cents !== null ? { cents: now.cents, currency: now.currency } : null;
  };

  const { fees, latePercent } = list.rules;
  let price = service ? on(service.id) : null;
  let late = isLate(s, list.rules);
  if (fees.some((f) => normName(f.fee) === normName(name))) {
    // Clockify's stand-in for a late cancellation: priced from the service it stands for.
    const normal = [...list.services.values()].filter((x) => x.workspace_id === s.workspace_id && x.kind === 'client' && normName(feeServiceFor(x.name, fees)) === normName(name));
    const priced = normal.flatMap((x) => {
      const p = on(x.id);
      return p ? [{ ...p, taken: client.takes.has(x.id) }] : [];
    });
    const likely = priced.some((p) => p.taken) ? priced.filter((p) => p.taken) : priced;
    if (new Set(likely.map((p) => p.cents)).size > 1) return unknown('fee_unclear');
    if (likely[0]) {
      price = likely[0];
      late = true;
    } else late = false; // Only the fee service itself has a price: that is the fee.
  }
  if (!price) return unknown('no_rate');
  const percent = late ? latePercent : 100;
  const hours = (s.duration_seconds ?? 0) / 3600;
  return {
    cents: Math.round((price.cents * hours * percent) / 100),
    rateCents: Math.round((price.cents * percent) / 100),
    full: Math.round(price.cents * hours),
    late,
    currency: price.currency,
    problem: null,
  };
}

/** What Clockify charges against ours. Null: the same. */
export function amountProblem(s: PricedRow & { amount_cents: string | number | null }, price: Price): AmountProblem | null {
  const clockify = s.billable ? Number(s.amount_cents ?? 0) : 0;
  // Free in Clockify and no price here: neither charges anything.
  if (price.problem) return clockify === 0 ? null : price.problem;
  const same = (a: number) => Math.abs(a - clockify) <= ROUNDING_CENTS;
  if (same(price.cents)) return null;
  if (clockify === 0) return 'clockify_none';
  return price.late && same(price.full) ? 'late_full' : 'rate';
}

/**
 * Puts our own price on a session just booked, or moved to another client or service, so its amount
 * shows without waiting for the sync (which then brings Clockify's). No price: no amount. An entry
 * the sync has already read (source_hash is set) keeps Clockify's.
 */
export async function priceEntry(tx: DbClient, timeZone: string, entryId: string): Promise<{ rate_cents: string | null; amount_cents: string | null } | null> {
  const { rows } = await tx.query<PricedRow>(
    `SELECT workspace_id, clockify_project_id, task_name, billable, session_status, tags, start_at, duration_seconds FROM clockify_time_entries WHERE id = $1`,
    [entryId],
  );
  const s = rows[0]!;
  const price = priceSession(s, await loadPriceList(tx, timeZone, [s.workspace_id], s.clockify_project_id ?? ''));
  const saved = await tx.query<{ rate_cents: string | null; amount_cents: string | null }>(
    `UPDATE clockify_time_entries SET rate_cents = $2, amount_cents = $3, currency = coalesce($4, currency) WHERE id = $1 AND source_hash = '' RETURNING rate_cents, amount_cents`,
    [entryId, price.rateCents, price.cents, price.problem ? null : price.currency],
  );
  return saved.rows[0] ?? null;
}

/**
 * Remembers the prices the sync just read: a new price counts from today (clinic day), the first one
 * we ever see from the beginning. One that is gone ends today. Price groups and clients that are
 * themselves gone from Clockify keep their last prices.
 */
export async function recordPrices(db: DbClient, workspaceId: string, today: string): Promise<number> {
  const { rowCount } = await db.query(
    `WITH owners AS (
       SELECT id AS owner, true AS is_group FROM price_groups WHERE workspace_id = $1 AND deleted_at IS NULL
       UNION ALL
       SELECT id, false FROM clients WHERE workspace_id = $1 AND deleted_at IS NULL
     ), live AS (
       SELECT price_group_id AS owner, service_id, rate_cents, currency FROM price_group_rates WHERE deleted_at IS NULL
       UNION ALL
       SELECT client_id, service_id, rate_cents, currency FROM client_rates WHERE deleted_at IS NULL
     ), last AS (
       SELECT DISTINCT ON (coalesce(price_group_id, client_id), service_id)
              coalesce(price_group_id, client_id) AS owner, service_id, rate_cents, currency
         FROM service_prices
        WHERE deleted_at IS NULL
        ORDER BY coalesce(price_group_id, client_id), service_id, starts_on DESC NULLS LAST
     ), changed AS (
       SELECT owner, service_id, live.rate_cents, coalesce(live.currency, last.currency) AS currency, last.owner IS NULL AS first
         FROM live FULL JOIN last USING (owner, service_id)
        WHERE live.rate_cents IS DISTINCT FROM last.rate_cents
           OR live.currency IS DISTINCT FROM last.currency AND live.owner IS NOT NULL
     )
     INSERT INTO service_prices (price_group_id, client_id, service_id, starts_on, rate_cents, currency)
     SELECT CASE WHEN o.is_group THEN o.owner END, CASE WHEN NOT o.is_group THEN o.owner END, c.service_id,
            CASE WHEN NOT c.first THEN $2::date END, c.rate_cents, c.currency
       FROM changed c JOIN owners o USING (owner)
     ON CONFLICT (coalesce(price_group_id, client_id), service_id, starts_on) WHERE deleted_at IS NULL
       DO UPDATE SET rate_cents = EXCLUDED.rate_cents, currency = EXCLUDED.currency`,
    [workspaceId, today],
  );
  return rowCount ?? 0;
}
