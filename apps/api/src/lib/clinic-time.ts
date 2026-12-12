import type { LocalSpan } from '@vitalhis/shared';

const ISO_WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function parts(d: Date, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, weekday: ISO_WEEKDAY[p.weekday!]!, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/**
 * A session's day, ISO weekday and minutes in the clinic's time zone. A session running past
 * midnight ends at 1440 (the end of its first day).
 */
export function localSpan(start: Date, end: Date, timeZone: string): LocalSpan {
  const a = parts(start, timeZone);
  const b = parts(end, timeZone);
  return { date: a.date, weekday: a.weekday, startMin: a.minutes, endMin: b.date === a.date ? b.minutes : 24 * 60 };
}

/** Today's date (YYYY-MM-DD) in the clinic's time zone. */
export function clinicToday(timeZone: string, now = new Date()): string {
  return parts(now, timeZone).date;
}
