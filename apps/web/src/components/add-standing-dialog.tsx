import { useId, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, Repeat } from 'lucide-react';
import { toast } from 'sonner';
import { isWarningNote, type AddStandingPreview, type AddStandingResult, type RepeatWeeks } from '@vitalhis/shared';
import { ErrorState } from '@/components/states';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { draftWarningText } from '@/components/schedule/draft-week';
import { dayName, standingTimeText, warningText } from '@/components/schedule/standing-sessions';
import { SCOPE_HELP } from '@/components/standing-scope-help';
import { RepeatsSelect } from '@/components/schedule/repeats-field';
import { api, ApiRequestError } from '@/lib/api';

/**
 * "Add to standing sessions" on an appointment that isn't part of one: says what repeats, which
 * appointments join and what to check, then adds it. See docs/recurring-appointments.
 */

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const dayOf = (iso: string) => dayFmt.format(new Date(`${iso}T00:00:00`));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function AddStandingDialog({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-md">{open && <Body id={id} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function Body({ id, onClose }: { id: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const ids = useId();
  const [until, setUntil] = useState('');
  const [everyWeeks, setEveryWeeks] = useState<RepeatWeeks>(1);
  const body = { endsOn: until || null, everyWeeks };
  const preview = useQuery({
    // Not under 'appointments': adding refreshes those, and this must not be asked again then.
    queryKey: ['standing-preview', id, until, everyWeeks],
    queryFn: () => api<AddStandingPreview>(`/appointments/${id}/standing-preview`, { method: 'POST', body }),
    placeholderData: keepPreviousData,
    retry: false,
    gcTime: 0,
  });
  const add = useMutation({
    mutationFn: () => api<AddStandingResult>(`/appointments/${id}/standing`, { method: 'POST', body }),
    onSuccess: (r) => {
      for (const queryKey of [['appointments'], ['calendar'], ['standing-sessions'], ['agreed-schedule'], ['clients']]) void queryClient.invalidateQueries({ queryKey });
      toast.success(r.existing ? `Added to the recurring session: ${plural(r.joined, 'appointment')}.` : `Recurring session added with ${plural(r.joined, 'appointment')}.`);
      onClose();
    },
  });
  const p = preview.data;
  // Refused by a rule (the service isn't taken, the gender rule…): trying again won't help.
  const refused = preview.error instanceof ApiRequestError && preview.error.status >= 400 && preview.error.status < 500 ? preview.error.message : null;
  // Notes (no hours set, a dyad) aren't something to check.
  const risky = p?.upcoming.map((u) => ({ ...u, warnings: u.warnings.filter((w) => !isWarningNote(w)) })).filter((u) => u.warnings.length) ?? [];
  const toCheck = p?.warnings.filter((w) => w.kind !== 'no_hours' && w.kind !== 'dyad') ?? [];

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Repeat className="size-4" aria-hidden="true" />
          </span>
          Add to recurring sessions?
        </DialogTitle>
        <DialogDescription>{p?.existing ? 'The client already has this recurring session, so the appointment joins it.' : 'This appointment will repeat at the same time.'}</DialogDescription>
      </DialogHeader>
      <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1 text-sm">
        {add.error && (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden="true" />
            <AlertTitle>Not added</AlertTitle>
            <AlertDescription>{add.error instanceof ApiRequestError ? add.error.message : 'Something went wrong. Try again.'}</AlertDescription>
          </Alert>
        )}
        {refused ? (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden="true" />
            <AlertTitle>This can’t be a recurring session yet</AlertTitle>
            <AlertDescription>{refused}</AlertDescription>
          </Alert>
        ) : preview.isError ? (
          <ErrorState message={preview.error.message} onRetry={() => void preview.refetch()} />
        ) : !p ? (
          <div className="space-y-2" aria-busy="true" aria-label="Checking the appointment">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : (
          <>
            <div className="rounded-lg border px-3 py-2.5">
              <p className="font-medium">
                {p.everyWeeks === 2 ? 'Every second' : 'Every'} {dayName(p.weekday)}, {standingTimeText(p)}
              </p>
              <p className="text-muted-foreground">{[p.serviceName, p.staffName, p.location, p.room].filter(Boolean).join(' · ')}</p>
              <p className="text-xs text-muted-foreground">
                From {dayOf(p.startsOn)}
                {p.endsOn ? ` until ${dayOf(p.endsOn)}` : ', with no end date'}
              </p>
            </div>
            {toCheck.length > 0 && (
              <ul className="list-disc space-y-0.5 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 pl-8 text-xs" aria-label="To check">
                {toCheck.map((w) => (
                  <li key={w.kind}>{warningText(w)}</li>
                ))}
              </ul>
            )}
            <div className="space-y-1">
              <HelpTarget help={SCOPE_HELP.joined} label="Appointments that join">
                <span className="font-medium">{plural(p.joined.length, 'appointment')} already booked will be part of it</span>
              </HelpTarget>
              <p className="text-xs text-muted-foreground">{p.joined.map((j) => `${dayOf(j.date)}${j.isThis ? ' (this one)' : ''}`).join(', ')}</p>
            </div>
            <div className="space-y-1">
              <HelpTarget help={SCOPE_HELP.upcoming} label="Weeks to come">
                <span className="font-medium">Weeks to come</span>
              </HelpTarget>
              {!p.autoSessionsOn ? (
                <p className="flex items-start gap-1.5 text-xs text-warning" role="status">
                  <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  Make sessions ahead is switched off (Settings, Scheduled jobs), so no new appointments are made until someone turns it on or publishes a draft week.
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {p.upcoming.length ? `The next run of Make sessions ahead adds ${plural(p.upcoming.length, 'appointment')}: ${p.upcoming.map((u) => `${dayOf(u.date)}${u.warnings.some((w) => w.kind === 'clinic_closed') ? ' (clinic closed: saved as a holiday)' : ''}`).join(', ')}.` : 'The next weeks are already booked. Make sessions ahead adds later ones.'}
                </p>
              )}
              {risky.length > 0 && (
                <ul className="space-y-1.5 pt-1" aria-label="Dates to check">
                  {risky.map((u) => (
                    <li key={u.date} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block font-medium">{dayOf(u.date)}</span>
                        <span className="block text-xs text-muted-foreground">{u.warnings.map(draftWarningText).join(' · ')}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
        {(p ? !p.existing : !!until || everyWeeks === 2) && (
          <>
          <div className="space-y-1.5">
            <HelpTarget help={SCOPE_HELP.repeats} label="Repeats">
              <Label htmlFor={`${ids}-repeats`}>Repeats</Label>
            </HelpTarget>
            <RepeatsSelect id={`${ids}-repeats`} value={everyWeeks} onChange={setEveryWeeks} disabled={add.isPending} />
          </div>
          <div className="space-y-1.5">
            <HelpTarget help={SCOPE_HELP.until} label="Until">
              <Label htmlFor={`${ids}-until`}>Until (optional)</Label>
            </HelpTarget>
            <Input id={`${ids}-until`} type="date" value={until} onChange={(e) => setUntil(e.target.value)} disabled={add.isPending} />
          </div>
          </>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={add.isPending}>
          Cancel
        </Button>
        <Button onClick={() => add.mutate()} disabled={!p || preview.isError || preview.isFetching || add.isPending}>
          {add.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          {risky.length || toCheck.length ? 'Add anyway' : 'Add'}
        </Button>
      </DialogFooter>
    </>
  );
}
