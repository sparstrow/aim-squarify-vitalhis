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

/** Clinic-local date and 24-hour time parts for a timestamp. */
export function clinicDateTimeParts(timeZone: string, date: Date): { date: string; hour: string; minute: string; second: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((x) => [x.type, x.value]),
  );
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    hour: p.hour === '24' ? '00' : p.hour!,
    minute: p.minute!,
    second: p.second!,
  };
}

/** Clinic-local clock time formatted like "9:00 AM" / "1:30 PM" to match the UI. */
export function clinicTimeLabel(timeZone: string, date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(date)
    .replace(/\s+/g, ' ');
}

/** Whole clinic-local calendar days between two instants (1 when ending the next day). */
export function clinicDaysApart(timeZone: string, start: Date, end: Date): number {
  const a = Date.parse(`${clinicToday(timeZone, start)}T00:00:00Z`);
  const b = Date.parse(`${clinicToday(timeZone, end)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** The instant a clinic day reaches `minutes` from midnight on the clock (600 = 10:00 AM). */
export function clinicInstant(timeZone: string, date: string, minutes: number): Date {
  const want = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  let t = want;
  // Twice, so a daylight-saving change between the guess and the answer is settled.
  for (let i = 0; i < 2; i++) {
    const p = parts(new Date(t), timeZone);
    t += want - (Date.parse(`${p.date}T00:00:00Z`) + p.minutes * 60_000);
  }
  return new Date(t);
}

/** The instant a clinic-local day (YYYY-MM-DD) starts. */
export const clinicMidnight = (timeZone: string, date: string): Date => clinicInstant(timeZone, date, 0);
