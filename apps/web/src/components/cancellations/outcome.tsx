import type { CancelledSession } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { DECIDED } from './charts';

const thisYear = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const otherYear = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
/** "Mon, Dec 14, 9:00 AM"; the year instead of the weekday when it isn't this one. */
export const sessionWhen = (iso: string) => {
  const d = new Date(iso);
  return `${(d.getFullYear() === new Date().getFullYear() ? thisYear : otherYear).format(d)}, ${formatTime(iso)}`;
};

/** What came of it, in a word or two; null when there's nothing to say, or the person may not see what is billed. */
export function outcomeOf(s: CancelledSession): string | null {
  if (s.kind === 'therapist') return s.timeOff ? DECIDED[s.timeOff.state].label : null;
  if (s.kind === 'free') return 'Free';
  return s.billed === undefined ? null : s.billed ? 'Charged' : 'Not charged';
}

export function OutcomeBadge({ session: s }: { session: CancelledSession }) {
  const text = outcomeOf(s);
  if (!text) return <span className="text-muted-foreground">—</span>;
  return (
    <Badge
      variant="outline"
      className={cn(
        'shrink-0 border-transparent font-medium',
        s.timeOff?.state === 'undecided' ? 'bg-violet-600 text-white' : s.kind === 'free' ? 'bg-sky-500/15 text-sky-800 dark:text-sky-300' : s.billed && s.kind !== 'therapist' ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300' : 'bg-muted text-muted-foreground',
      )}
    >
      {text}
    </Badge>
  );
}
