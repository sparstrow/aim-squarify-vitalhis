import { type Schedule } from '@vitalhis/shared';
import { clinicDateTimeParts } from './clinic-time.ts';

const MIN = 60_000;

/** The instant clinic-local `date` (YYYY-MM-DD) at `minutes` past midnight. */
function clinicInstant(timeZone: string, date: string, minutes: number): Date {
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  const want = Date.parse(`${date}T${hh}:${mm}:00Z`);
  let t = want;
  // Twice, so a daylight-saving change between the guess and the answer is settled.
  for (let i = 0; i < 2; i++) {
    const p = clinicDateTimeParts(timeZone, new Date(t));
    t += want - Date.parse(`${p.date}T${p.hour}:${p.minute}:00Z`);
  }
  return new Date(t);
}

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** ISO weekday (1 = Monday ... 7 = Sunday) of a YYYY-MM-DD date. */
const isoWeekday = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** When a schedule next fires after `from`, in the clinic time zone. */
export function nextRunAt(schedule: Schedule, from: Date, timeZone: string): Date {
  if (schedule.kind === 'every') {
    const step = schedule.minutes * MIN;
    return new Date((Math.floor(from.getTime() / step) + 1) * step);
  }
  const [h, m] = schedule.time.split(':').map(Number) as [number, number];
  const today = clinicDateTimeParts(timeZone, from).date;
  for (let i = 0; i <= 8; i++) {
    const date = addDays(today, i);
    if (schedule.kind === 'weekly' && isoWeekday(date) !== schedule.weekday) continue;
    const at = clinicInstant(timeZone, date, h * 60 + m);
    if (at.getTime() > from.getTime()) return at;
  }
  /* c8 ignore next */
  throw new Error('no next run');
}
