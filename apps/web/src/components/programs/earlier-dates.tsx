import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { ProgramDetail } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { ErrorState } from '@/components/states';
import { cn } from '@/lib/utils';
import { formatDayTimeRange, formatProgramDate } from './draft';
import { PROGRAMS_HELP } from './help';
import { useEarlierDates } from './queries';

/** A weekly group's dates before this week: who led and who came. Read when opened. */
export function EarlierDates({ detail }: { detail: ProgramDetail }) {
  const [open, setOpen] = useState(false);
  const count = detail.weekly?.earlierDays ?? 0;
  const query = useEarlierDates(detail.id, open && count > 0);
  if (!count) return null;
  return (
    <Card>
      <CardHeader className="max-md:px-4">
        <CardTitle>
          <HelpTarget help={PROGRAMS_HELP.earlierDates}>Earlier dates ({count})</HelpTarget>
        </CardTitle>
        <CardAction>
          <Button type="button" size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide' : 'Show'}
            <ChevronDown className={cn('transition-transform duration-(--dur-fast)', open && 'rotate-180')} aria-hidden="true" />
          </Button>
        </CardAction>
      </CardHeader>
      {open && (
        <CardContent className="max-md:px-4">
          {query.isError ? (
            <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
          ) : query.isPending ? (
            <Skeleton className="h-24 w-full" aria-label="Loading earlier dates" />
          ) : (
            <ul className="divide-y rounded-md border text-sm" aria-label="Earlier dates">
              {query.data.days.map((d) => (
                <li key={d.id} className="grid gap-x-4 gap-y-0.5 px-3 py-2 sm:grid-cols-[14rem_1fr]">
                  <span>
                    <span className="font-medium">{formatProgramDate(d.date)}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">{formatDayTimeRange(d.start, d.minutes)}</span>
                  </span>
                  <span className="min-w-0">
                    {d.staff.map((s) => s.name).join(', ') || 'No therapist'}
                    <span className="block text-xs text-muted-foreground">{d.clients.map((c) => c.name).join(', ') || 'No clients'}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {query.data && query.data.days.length < count && <p className="mt-2 text-xs text-muted-foreground">The latest {query.data.days.length} are shown.</p>}
        </CardContent>
      )}
    </Card>
  );
}
