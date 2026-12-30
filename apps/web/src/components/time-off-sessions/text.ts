import type { CoverOtherWay, InsteadOf, TimeOffSession } from '@vitalhis/shared';
import { formatTime } from '@/lib/format';

/** How a session during its therapist's time off, and the one in its place, say so. */

const near = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const far = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const DAY = 86_400_000;
/** "Thu, 2:00 PM"; with the date when it isn't within a week of `from`. */
export const whenText = (iso: string, from: string) => `${(Math.abs(Date.parse(iso) - Date.parse(from)) < 6 * DAY ? near : far).format(new Date(iso))}, ${formatTime(iso)}`;

/** "Covered by Ann, Thu, 2:00 PM". `at`: when the session itself was. */
export function outcomeText(t: TimeOffSession, at: string): string {
  switch (t.state) {
    case 'covered':
      return `Covered by ${t.by?.staffName ?? 'someone else'}${t.by && !t.by.sameTime ? `, ${whenText(t.by.startAt, at)}` : ''}`;
    case 'moved':
      return t.by ? `Moved to ${whenText(t.by.startAt, at)}` : 'Moved to another day';
    case 'declined':
      return 'Family declined cover';
    case 'clinic_cancelled':
      return 'Cancelled by the clinic';
    case 'cancelled':
      return 'Family cancelled the cover';
    default:
      return t.fellThrough ? 'Cover fell through, needs a decision' : 'Needs a decision';
  }
}
/** One word or two, for a small tile. */
export const OUTCOME_SHORT: Record<TimeOffSession['state'], string> = { undecided: 'Decide', covered: 'Covered', moved: 'Moved', declined: 'Declined', clinic_cancelled: 'Cancelled', cancelled: 'Cancelled' };

/** "For Ann, was Tue, 9:00 AM" on the session booked in its place. */
export const insteadText = (i: InsteadOf, at: string) =>
  i.kind === 'move' ? `Moved from ${whenText(i.startAt, at)}` : `For ${i.staffName}${i.sameTime ? '' : `, was ${whenText(i.startAt, at)}`}`;

const dollars = (cents: number) => `$${(cents / 100).toFixed(2).replace(/\.00$/, '')}`;
/** What to know before a family has a session somewhere else that day: is it new to them, and is the price another one? */
export function otherWayNote({ taken, price }: CoverOtherWay): string {
  const cost =
    !price ? 'The price may be different.'
    : price.then === null ? 'They have no price for it yet.'
    : price.now === null ? `It’s ${dollars(price.then)} an hour.`
    : price.now === price.then ? `Same price: ${dollars(price.then)} an hour.`
    : `The price is different: ${dollars(price.then)} an hour instead of ${dollars(price.now)}.`;
  return taken ? cost : `They don’t take it yet. ${cost}`;
}

/** Text colour by outcome: amber still needs someone, green has someone, grey is settled without. */
export const outcomeTone = (t: TimeOffSession) =>
  t.state === 'undecided' ? 'text-amber-800 dark:text-warning' : t.state === 'covered' || t.state === 'moved' ? 'text-emerald-700 dark:text-success' : 'text-muted-foreground';
