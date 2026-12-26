import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AMOUNT_CHECK_WEEKS, type AmountDifference, type AmountsCheck, type AmountWeek, type AmountWeekDetail } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAllPermissions } from '../auth/plugin.ts';
import { addDaysIso } from '../lib/agreed-schedule.ts';
import { clinicMidnight, clinicToday } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { isoWeekday } from '../lib/slot-finder.ts';
import { amountProblem, clientOf, loadPriceList, priceSession, type PricedRow, type PriceList } from '../lib/pricing.ts';

interface Row extends PricedRow {
  id: string;
  project_name: string | null;
  user_name: string | null;
  duration_seconds: number;
  rate_cents: string | null;
  amount_cents: string | null;
  currency: string | null;
  waiting: boolean;
}

const mondayOf = (day: string) => addDaysIso(day, 1 - isoWeekday(day));

/**
 * Amounts check: each session's amount from VitalHIS's own prices next to Clockify's. Worked out when
 * it's opened, never stored, so a fixed price or session is right straight away. Reads only.
 */
export async function amountsCheckRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;
  const tz = config.timeZone;
  // Every session's amount, so both: dollar values and everyone's sessions.
  const access = requireAllPermissions(db, ['billing.read', 'appointments.read']);

  /** Finished entries from Monday `from` up to Monday `until`. */
  const load = async (from: string, until: string) =>
    (
      await db.query<Row>(
        `SELECT id, workspace_id, clockify_project_id, project_name, task_name, user_name, billable, session_status, tags, start_at, duration_seconds,
                rate_cents, amount_cents, currency, source_hash = '' AS waiting
           FROM clockify_time_entries
          WHERE workspace_id = ANY($1::text[]) AND deleted_in_source_at IS NULL AND end_at IS NOT NULL AND duration_seconds IS NOT NULL
            AND start_at >= $2 AND start_at < $3
          ORDER BY start_at, id`,
        [ws, clinicMidnight(tz, from), clinicMidnight(tz, until)],
      )
    ).rows;

  function compare(rows: readonly Row[], monday: string, list: PriceList): AmountWeekDetail {
    const week: AmountWeek = { from: monday, to: addDaysIso(monday, 6), sessions: 0, clockifyCents: 0, vitalhisCents: 0, differences: 0, waiting: 0 };
    const differences: AmountDifference[] = [];
    for (const r of rows) {
      // Its amount is ours until the sync brings Clockify's: nothing to compare yet.
      if (r.waiting) {
        week.waiting++;
        continue;
      }
      const price = priceSession(r, list);
      const problem = amountProblem(r, price);
      const clockifyCents = r.billable ? Number(r.amount_cents ?? 0) : 0;
      week.sessions++;
      week.clockifyCents += clockifyCents;
      week.vitalhisCents += price.cents ?? 0;
      if (!problem) continue;
      week.differences++;
      const client = clientOf(list, r);
      differences.push({
        id: r.id,
        startAt: r.start_at.toISOString(),
        durationSeconds: r.duration_seconds,
        clientName: r.project_name,
        clientId: client?.id ?? null,
        serviceName: r.task_name,
        staffName: r.user_name,
        priceGroup: client?.groupName ?? null,
        problem,
        clockifyCents,
        clockifyRateCents: r.rate_cents === null ? null : Number(r.rate_cents),
        vitalhisCents: price.cents,
        vitalhisRateCents: price.rateCents,
        currency: r.currency,
      });
    }
    return { week, differences };
  }

  app.get('/api/amounts-check', { preHandler: access }, async (req): Promise<AmountsCheck> => {
    const thisWeek = mondayOf(clinicToday(tz));
    const mondays = Array.from({ length: AMOUNT_CHECK_WEEKS }, (_, i) => addDaysIso(thisWeek, -7 * i));
    const [rows, list] = await Promise.all([load(mondays.at(-1)!, addDaysIso(thisWeek, 7)), loadPriceList(db, tz, ws)]);
    const byWeek = new Map(mondays.map((m) => [m, [] as Row[]]));
    for (const r of rows) byWeek.get(mondayOf(clinicToday(tz, r.start_at)))?.push(r);
    const weeks = mondays.map((m) => compare(byWeek.get(m)!, m, list).week);
    // This week isn't over yet.
    const finished = weeks.slice(1);
    const broken = finished.findIndex((w) => w.sessions === 0 || w.differences > 0 || w.waiting > 0);
    const currencies = new Set(rows.flatMap((r) => (r.currency ? [r.currency] : [])));
    await writeAudit(db, {
      ...auditContext(req),
      action: 'amounts_check.viewed',
      outcome: 'success',
      metadata: { weeks: weeks.length, sessions: weeks.reduce((n, w) => n + w.sessions, 0), differences: weeks.reduce((n, w) => n + w.differences, 0) },
    });
    return { weeks, currency: currencies.size === 1 ? [...currencies][0]! : null, matchingWeeks: broken < 0 ? finished.length : broken, latePercent: list.rules.latePercent };
  });

  app.get('/api/amounts-check/weeks/:monday', { preHandler: access }, async (req): Promise<AmountWeekDetail> => {
    const { monday } = z.object({ monday: z.iso.date() }).parse(req.params);
    if (isoWeekday(monday) !== 1) throw new HttpError(400, 'not_a_monday', 'A week starts on a Monday.');
    const [rows, list] = await Promise.all([load(monday, addDaysIso(monday, 7)), loadPriceList(db, tz, ws)]);
    const detail = compare(rows, monday, list);
    await writeAudit(db, {
      ...auditContext(req),
      action: 'amounts_check.viewed',
      outcome: 'success',
      metadata: { weeks: 1, sessions: detail.week.sessions, differences: detail.differences.length },
    });
    return detail;
  });
}
