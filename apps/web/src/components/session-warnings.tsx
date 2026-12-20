import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { draftToCheck, isWarningNote, type SessionWarnings } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { HelpTarget } from '@/components/help/help-target';
import { APPOINTMENTS_HELP } from '@/components/appointments-help';
import { draftWarningText } from '@/components/schedule/draft-week';

export const sessionWarningsQuery = (id: string) => ({
  queryKey: ['appointments', 'warnings', id],
  queryFn: () => api<SessionWarnings>(`/appointments/${id}/warnings`),
});

/** The problems found with one session right now (time off, a double booking, a closed day...). Needs `schedule.plan`. */
export function SessionWarningsSection({ id }: { id: string }) {
  const q = useQuery(sessionWarningsQuery(id));
  const warnings = q.data?.warnings ?? [];
  const toCheck = draftToCheck(warnings);
  return (
    <section className="mt-4" aria-label="Warnings">
      <p className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        <AlertTriangle className="size-3.5" aria-hidden="true" />
        <HelpTarget help={APPOINTMENTS_HELP.warnings}>Warnings</HelpTarget>
      </p>
      {q.isPending ? (
        <div className="mt-2 space-y-2" role="status" aria-label="Checking the session">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : q.isError ? (
        <div className="mt-2 flex items-center gap-2 text-sm text-destructive" role="alert">
          <span>Couldn’t check this session.</span>
          <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
            Try again
          </Button>
        </div>
      ) : warnings.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">No warnings</p>
      ) : (
        <ul
          className={cn('mt-2 list-disc space-y-0.5 rounded-md border px-3 py-2 pl-8 text-xs', toCheck ? 'border-destructive/50 bg-destructive/5' : 'bg-muted/40')}
          role="status"
        >
          {warnings.map((w) => (
            <li key={w.kind} className={isWarningNote(w) ? 'text-muted-foreground' : undefined}>
              {draftWarningText(w)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
