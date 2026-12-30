import { z } from 'zod';

/**
 * How often a recurring session, a goal or a proposed session comes: every week or every 2 weeks. One that is
 * every 2 weeks is on in the week of `anchorWeek` (a Monday) and every second week before and after it.
 * The server's SQL for the same rule is in `apps/api/src/lib/repeat.ts`.
 */
export const REPEAT_WEEKS = [1, 2] as const;
export type RepeatWeeks = (typeof REPEAT_WEEKS)[number];
export const repeatWeeksSchema = z.union([z.literal(1), z.literal(2)]);

export interface Repeats {
  everyWeeks: RepeatWeeks;
  /** The Monday of a week it's on. Null when it's every week. */
  anchorWeek: string | null;
}

const DAY = 86_400_000;
const at = (date: string) => Date.parse(`${date}T00:00:00Z`);
const plusDays = (date: string, n: number) => new Date(at(date) + n * DAY).toISOString().slice(0, 10);

/** The Monday of a date's week (YYYY-MM-DD). */
export const mondayOfWeek = (date: string) => plusDays(date, -((new Date(at(date)).getUTCDay() + 6) % 7));

/** Is it on in the week of this date? */
export const isOnWeek = (r: Repeats, date: string): boolean =>
  r.everyWeeks === 1 || r.anchorWeek === null || Math.round((at(mondayOfWeek(date)) - at(mondayOfWeek(r.anchorWeek))) / (7 * DAY)) % 2 === 0;

/** The first date on or after `from` with this ISO weekday, in a week it's on. */
export function nextRepeat(r: Repeats, weekday: number, from: string): string {
  const first = plusDays(from, (weekday - (new Date(at(from)).getUTCDay() || 7) + 7) % 7);
  return isOnWeek(r, first) ? first : plusDays(first, 7);
}

/** The next `count` dates from `from` on, up to `until`. */
export function repeatDates(r: Repeats, weekday: number, from: string, count: number, until: string | null = null): string[] {
  const first = nextRepeat(r, weekday, from);
  return Array.from({ length: count }, (_, i) => plusDays(first, 7 * r.everyWeeks * i)).filter((d) => !until || d <= until);
}

/** Do the two ever fall in the same week? Only two that are every 2 weeks, on opposite weeks, never do. */
export const shareWeeks = (a: Repeats, b: Repeats): boolean => a.everyWeeks === 1 || b.everyWeeks === 1 || a.anchorWeek === null || isOnWeek(b, a.anchorWeek);

export const REPEAT_LABELS: Record<RepeatWeeks, string> = { 1: 'Every week', 2: 'Every 2 weeks' };
/** "3 a week", "1 every 2 weeks" or "3, 1 every 2 weeks": a client's recurring sessions, `everyTwo` of them every 2 weeks. */
export const recurringCountText = (all: number, everyTwo: number) => (!everyTwo ? `${all} a week` : everyTwo === all ? `${all} every 2 weeks` : `${all}, ${everyTwo} every 2 weeks`);
/** "a week" or "every 2 weeks", after an amount. */
export const perWeeks = (n: RepeatWeeks) => (n === 1 ? 'a week' : 'every 2 weeks');
