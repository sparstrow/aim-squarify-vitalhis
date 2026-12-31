/**
 * SQL for "every week or every 2 weeks" (`every_weeks`, `anchor_week` of standing_sessions). The same rule as
 * `packages/shared/src/repeat.ts`: every reader of standing sessions that works with dates goes through these.
 */

const monday = (day: string) => `date_trunc('week', (${day})::timestamp)::date`;

/** Is the standing session `alias` on in the week of this day? */
export const onWeekSql = (alias: string, day: string) => `(${alias}.every_weeks = 1 OR ((${monday(day)} - ${alias}.anchor_week) / 7) % 2 = 0)`;

/** Do the two standing sessions ever fall in the same week? */
export const shareWeeksSql = (a: string, b: string) => `(${a}.every_weeks = 1 OR ${b}.every_weeks = 1 OR ((${a}.anchor_week - ${b}.anchor_week) / 7) % 2 = 0)`;

/** Its first date on or after `from` (a date), without looking at when it ends. */
export const nextRepeatSql = (alias: string, from: string) => {
  const first = `(${from} + (${alias}.weekday - EXTRACT(ISODOW FROM ${from})::int + 7) % 7)`;
  return `(${first} + CASE WHEN ${onWeekSql(alias, first)} THEN 0 ELSE 7 END)`;
};

/** To select them as the API names them. */
export const repeatJsonSql = (alias: string) => `'everyWeeks', ${alias}.every_weeks, 'anchorWeek', to_char(${alias}.anchor_week, 'YYYY-MM-DD')`;
export const repeatColumns = (alias: string) => `${alias}.every_weeks, to_char(${alias}.anchor_week, 'YYYY-MM-DD') AS anchor_week`;
