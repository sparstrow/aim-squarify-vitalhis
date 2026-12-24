import { useMutation } from '@tanstack/react-query';
import { AlertTriangle, CalendarPlus, CalendarX2, Info, Loader2, Pencil, Repeat } from 'lucide-react';
import { toast } from 'sonner';
import type { ProgramDetail, ProgramWeekly } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { HelpTarget } from '@/components/help/help-target';
import { OpenStaffProfile } from '@/components/open-profile-button';
import { api } from '@/lib/api';
import { formatShortDay } from './draft';
import { PROGRAMS_HELP } from './help';
import { LockedHint } from './locked-hint';
import { weeklyDates, weeklyLabel } from './weekly-text';

export const SAVE_FIRST_REASON = 'Save or cancel your other changes first.';

/** What a group that repeats every week does by itself, and the way to change it. */
export function WeeklyCard({ detail, weekly, dirty, onEdit, onSaved }: { detail: ProgramDetail; weekly: ProgramWeekly; dirty: boolean; onEdit: () => void; onSaved: (next: ProgramDetail) => void }) {
  const add = useMutation({
    mutationFn: () => api<ProgramDetail>(`/programs/${encodeURIComponent(detail.id)}/dates`, { method: 'POST' }),
    onSuccess: (next) => {
      const n = next.days.length - detail.days.length;
      toast.success(n > 0 ? `${n} ${n === 1 ? 'date' : 'dates'} added.` : 'Every coming date is already there.');
      onSaved(next);
    },
    onError: (err) => toast.error(err.message),
  });

  const last = detail.days.at(-1)?.date;

  return (
    <Card>
      <CardHeader className="max-md:px-4">
        <CardTitle>
          <HelpTarget help={PROGRAMS_HELP.weekly}>Every week</HelpTarget>
        </CardTitle>
        <CardAction>
          <LockedHint locked={dirty} reason={SAVE_FIRST_REASON}>
            <Button type="button" size="sm" variant="outline" disabled={dirty} onClick={onEdit}>
              <Pencil aria-hidden="true" />
              Change group
            </Button>
          </LockedHint>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3 text-sm max-md:px-4">
        <div className="space-y-1">
          <p className="flex items-center gap-2 text-base font-medium">
            <Repeat className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {weeklyLabel(weekly)}
          </p>
          <p className="text-muted-foreground">
            Led by <span className="font-medium text-foreground">{weekly.lead.name}</span>
            <OpenStaffProfile staffId={weekly.lead.staffId} name={weekly.lead.name} className="mx-0.5 align-middle" />
            {[detail.location, detail.room].filter(Boolean).map((x) => ` · ${x}`)} · {weeklyDates(weekly)}
          </p>
        </div>

        {!weekly.lead.active && (
          <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400" role="status">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {weekly.lead.name} no longer works here, so new dates have no therapist. Pick a new lead with Change group.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-muted-foreground">
          <p className="flex min-w-0 items-start gap-1.5">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              {!weekly.jobOn
                ? 'New dates aren’t added by themselves: the job Make sessions ahead is switched off (Settings, Scheduled jobs).'
                : weekly.bookWeekly
                  ? `New dates are added and booked by themselves.${last ? ` The last one now is ${formatShortDay(last)}.` : ''}`
                  : 'New dates are added by themselves. Click Book in Clockify once, and from then on they’re booked by themselves too.'}
            </span>
          </p>
          {!weekly.jobOn && (
            <Button type="button" size="xs" variant="outline" disabled={dirty || add.isPending} onClick={() => add.mutate()}>
              {add.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <CalendarPlus aria-hidden="true" />}
              Add coming dates
            </Button>
          )}
        </div>

        {weekly.skipped.length > 0 && (
          <p className="flex items-start gap-1.5 text-muted-foreground">
            <CalendarX2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              No group on {weekly.skipped.map((s) => `${formatShortDay(s.date)} (${s.reason === 'closed' ? `closed: ${s.name}` : 'removed'})`).join(', ')}.
            </span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
