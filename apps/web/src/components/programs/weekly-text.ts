import { WEEKDAY_NAMES } from '@vitalhis/shared';
import { addDays, fromInputDate, toInputDate } from '@/lib/date-ranges';
import { formatDayTimeRange, formatProgramDate } from './draft';

/** "Every Monday, 4:00 PM – 5:30 PM". */
export const weeklyLabel = (w: { weekday: number; start: string; minutes: number }) => `Every ${WEEKDAY_NAMES[w.weekday - 1]}, ${formatDayTimeRange(w.start, w.minutes)}`;

/** The first date it runs: its weekday on or after the date it starts. */
function firstDate(w: { weekday: number; startsOn: string }): string {
  const d = fromInputDate(w.startsOn);
  return d ? toInputDate(addDays(d, (w.weekday - d.getDay() + 7) % 7)) : w.startsOn;
}

/** "from Mon, Jan 4, 2027, no last date". */
export const weeklyDates = (w: { weekday: number; startsOn: string; endsOn: string | null }) =>
  `from ${formatProgramDate(firstDate(w))}, ${w.endsOn ? `last date ${formatProgramDate(w.endsOn)}` : 'no last date'}`;
