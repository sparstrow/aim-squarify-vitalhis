import { holidayFallsOn, normName, type ClosedDay, type NameRules } from '@vitalhis/shared';
import type { ClockifyClient } from '../clockify/client.ts';
import type { DbClient } from '../db/pool.ts';
import { pickStatus } from './session-status.ts';

export interface HolidayDbRow {
  id: string;
  name: string;
  date: string;
  repeats_yearly: boolean;
  location_id: string | null;
  location_value: string | null;
  location_name: string | null;
  start: string | null;
  end: string | null;
}

export const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** Refusal message when a session falls in a closed time. */
export const closedMessage = (c: Pick<ClosedDay, 'name'>) => `The clinic is closed then (${c.name}).`;

/** The clinic's holiday status, as Clockify spells it. Null: it isn't one of the choices there. */
export const holidayOption = (values: readonly string[], rules: Pick<NameRules, 'holidayStatus'>) => pickStatus(values, rules.holidayStatus, true) ?? pickStatus(values, rules.holidayStatus, false);

/** The clinic's holiday tag in Clockify, as a list to add. Empty when it isn't there or can't be read: the status says enough. */
export async function fetchHolidayTags(clockify: Pick<ClockifyClient, 'listTags'>, workspaceId: string, rules: Pick<NameRules, 'holidayTag'>): Promise<{ id: string; name: string }[]> {
  try {
    return (await clockify.listTags(workspaceId)).filter((t) => normName(t.name) === normName(rules.holidayTag)).slice(0, 1);
  } catch {
    return [];
  }
}

/**
 * The holiday's next date from `today` on (inclusive), or null when a one-off is over.
 * A yearly Feb 29 jumps to the next leap year.
 */
export function nextHolidayDate(h: { date: string; repeatsYearly: boolean }, today: string): string | null {
  if (!h.repeatsYearly) return h.date >= today ? h.date : null;
  if (h.date >= today) return h.date;
  const mmdd = h.date.slice(5);
  const feb29 = mmdd === '02-29';
  for (let y = Number(today.slice(0, 4)); ; y++) {
    if (feb29 && !isLeapYear(y)) continue;
    const cand = `${String(y).padStart(4, '0')}-${mmdd}`;
    if (cand >= today && holidayFallsOn(h, cand)) return cand;
  }
}

/** All live clinic holidays, leaving out those belonging to deleted locations. */
export async function loadHolidayRows(q: DbClient): Promise<HolidayDbRow[]> {
  const { rows } = await q.query<HolidayDbRow>(
    `SELECT h.id, h.name, to_char(h.on_date, 'YYYY-MM-DD') AS date, h.repeats_yearly, h.location_id,
            l.clockify_value AS location_value, l.name AS location_name,
            left(h.start_time::text, 5) AS start,
            CASE WHEN h.end_time = '24:00' THEN '24:00' ELSE left(h.end_time::text, 5) END AS "end"
       FROM clinic_holidays h
       LEFT JOIN locations l ON l.id = h.location_id
      WHERE h.deleted_at IS NULL
        AND (h.location_id IS NULL OR l.deleted_at IS NULL)`,
  );
  return rows;
}

export const toClosedDay = (r: Pick<HolidayDbRow, 'name' | 'location_value' | 'location_name' | 'start' | 'end'>, date: string): ClosedDay => ({
  date,
  name: r.name,
  location: r.location_value,
  locationName: r.location_name,
  start: r.start,
  end: r.end,
});

/**
 * Closed days in `[from, to]` (inclusive clinic-local dates). Expands yearly holidays across year
 * boundaries, leaves out holidays of deleted locations, and sorts by date then whole clinic first.
 */
export async function loadClosedDays(q: DbClient, from: string, to: string): Promise<ClosedDay[]> {
  if (from > to) return [];
  const rows = await loadHolidayRows(q);
  const fromYear = Number(from.slice(0, 4));
  const toYear = Number(to.slice(0, 4));
  const out: ClosedDay[] = [];

  for (const r of rows) {
    const h = { date: r.date, repeatsYearly: r.repeats_yearly };
    if (!h.repeatsYearly) {
      if (r.date >= from && r.date <= to && holidayFallsOn(h, r.date)) out.push(toClosedDay(r, r.date));
      continue;
    }
    const mmdd = r.date.slice(5);
    const feb29 = mmdd === '02-29';
    const firstYear = Math.max(fromYear, Number(r.date.slice(0, 4)));
    for (let y = firstYear; y <= toYear; y++) {
      if (feb29 && !isLeapYear(y)) continue;
      const d = `${String(y).padStart(4, '0')}-${mmdd}`;
      if (d >= from && d <= to && holidayFallsOn(h, d)) out.push(toClosedDay(r, d));
    }
  }

  out.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      Number(a.location !== null) - Number(b.location !== null) ||
      (a.locationName ?? '').localeCompare(b.locationName ?? '') ||
      (a.start ?? '').localeCompare(b.start ?? '') ||
      a.name.localeCompare(b.name),
  );
  return out;
}
