import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Send } from 'lucide-react';
import { toast } from 'sonner';
import type { ProgramBookResult, ProgramDetail } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { api, ApiRequestError } from '@/lib/api';
import { computeBookingPreview, formatBillableHours, formatDayTimeRange, formatShortDay } from './draft';
import { programDetailKey, programsListKey } from './queries';
import { programBookErrorText } from './warnings';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function BookProgramDialog({
  open,
  onOpenChange,
  detail,
  staffNameById,
  onBooked,
  onReload,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: ProgramDetail;
  staffNameById: ReadonlyMap<string, string>;
  onBooked: (result: ProgramBookResult) => void;
  onReload: () => void;
}) {
  const queryClient = useQueryClient();
  const [result, setResult] = useState<ProgramBookResult | null>(null);

  const preview = useMemo(() => computeBookingPreview(detail, staffNameById), [detail, staffNameById]);

  const book = useMutation({
    mutationFn: () =>
      api<ProgramBookResult>(`/programs/${encodeURIComponent(detail.id)}/book`, {
        method: 'POST',
        body: { version: detail.version },
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(programDetailKey(detail.id), res.detail);
      void queryClient.invalidateQueries({ queryKey: programsListKey });
      void queryClient.invalidateQueries({ queryKey: ['calendar'] });
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      setResult(res);
      onBooked(res);
      if (res.failed > 0) {
        toast.warning(`Booked with ${plural(res.failed, 'failure')}.`);
      } else {
        toast.success(`Booked ${plural(res.created, 'entry', 'entries')} in Clockify.`);
      }
    },
  });

  const apiErr = book.error instanceof ApiRequestError ? book.error : null;
  const isStale = apiErr?.status === 409 && apiErr.code === 'changed';

  const handleOpenChange = (next: boolean) => {
    if (!next && book.isPending) return;
    if (!next) {
      setResult(null);
      book.reset();
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                {result.failed > 0 ? (
                  <AlertTriangle className="size-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="size-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                )}
                Booking finished
              </DialogTitle>
              <DialogDescription>Here&apos;s what Clockify returned for this program.</DialogDescription>
            </DialogHeader>

            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-3 gap-2 text-center tabular-nums">
                <div className="rounded-md border p-2.5">
                  <p className="text-lg font-semibold text-emerald-700 dark:text-emerald-400">{result.created}</p>
                  <p className="text-xs text-muted-foreground">Created</p>
                </div>
                <div className="rounded-md border p-2.5">
                  <p className="text-lg font-semibold">{result.matched}</p>
                  <p className="text-xs text-muted-foreground">Already in Clockify</p>
                </div>
                <div className="rounded-md border p-2.5">
                  <p className={`text-lg font-semibold ${result.failed > 0 ? 'text-destructive' : ''}`}>{result.failed}</p>
                  <p className="text-xs text-muted-foreground">Failed</p>
                </div>
              </div>

              {result.errors.length > 0 && (
                <Alert variant="destructive">
                  <AlertTriangle aria-hidden="true" />
                  <AlertTitle>Some rows couldn&apos;t be booked</AlertTitle>
                  <AlertDescription>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-xs">
                      {result.errors.map((e) => (
                        <li key={e.code}>
                          {programBookErrorText(e.code)}
                          {e.count > 1 ? ` (${e.count})` : ''}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-xs">Each failed row is marked on the page so you can fix it and book again.</p>
                  </AlertDescription>
                </Alert>
              )}
            </div>

            <DialogFooter>
              <Button type="button" onClick={() => handleOpenChange(false)}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Book in Clockify?</DialogTitle>
              <DialogDescription>
                Review what will be created in Clockify for <span className="font-medium text-foreground">{detail.name}</span>.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 text-sm">
              <ul className="space-y-1.5 rounded-md border bg-muted/30 p-3 tabular-nums">
                <li>
                  <span className="font-medium">{plural(preview.unbookedStaffCount, 'therapist entry', 'therapist entries')}</span> to create
                  {detail.project && detail.service ? (
                    <span className="text-muted-foreground">
                      {' '}
                      ({detail.project.name} · {detail.service.name})
                    </span>
                  ) : null}
                  {preview.alreadyBookedStaffCount > 0 && (
                    <span className="text-muted-foreground"> · {preview.alreadyBookedStaffCount} already booked</span>
                  )}
                </li>
                <li>
                  <span className="font-medium">{preview.prepaidClientCount} prepaid, not billed</span>
                </li>
                <li>
                  <span className="font-medium">
                    {plural(preview.unbookedSessions.length, 'regular session')},{' '}
                    {formatBillableHours(preview.totalSessionMinutes)} billable{' '}
                    {preview.totalSessionMinutes === 60 ? 'hour' : 'hours'}
                  </span>
                </li>
              </ul>

              {preview.unbookedSessions.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">Regular client sessions to book</p>
                  <ul className="max-h-52 divide-y overflow-y-auto rounded-md border text-xs">
                    {preview.unbookedSessions.map((s) => (
                      <li key={`${s.dayId}:${s.clientId}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2">
                        <span className="font-medium">{s.clientName}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {formatShortDay(s.date)} · {formatDayTimeRange(s.start, s.minutes)}
                        </span>
                        <span className="basis-full text-muted-foreground">
                          {s.staffName} · {s.serviceName}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {preview.warningRowCount > 0 && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    {plural(preview.warningRowCount, 'row has', 'rows have')} warnings. They will still be booked.
                  </span>
                </div>
              )}

              {detail.weekly && !detail.weekly.bookWeekly && (
                <p className="text-xs text-muted-foreground">From now on, new dates of this group are booked by themselves when they’re added.</p>
              )}

              {book.isError && (
                <Alert variant="destructive">
                  <AlertTriangle aria-hidden="true" />
                  <AlertTitle>Couldn&apos;t book</AlertTitle>
                  <AlertDescription className="space-y-2">
                    <p>{book.error.message}</p>
                    {isStale && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          handleOpenChange(false);
                          onReload();
                        }}
                      >
                        <RefreshCw className="size-3" aria-hidden="true" />
                        Reload
                      </Button>
                    )}
                  </AlertDescription>
                </Alert>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" disabled={book.isPending} onClick={() => handleOpenChange(false)}>
                Not yet
              </Button>
              <Button type="button" disabled={book.isPending} onClick={() => book.mutate()}>
                {book.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
                {book.isPending ? 'Booking…' : 'Book in Clockify'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
