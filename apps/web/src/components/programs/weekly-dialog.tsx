import { useId, useState, type FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ProgramBookedChoice, ProgramDetail, ProgramOptions, ProgramWeekly, ProgramWeeklyPreview, ProgramWeeklyResult } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { HelpTarget } from '@/components/help/help-target';
import { api, ApiRequestError } from '@/lib/api';
import { AffectedDates, weeklyResultText } from './affected-dates';
import { endHhmmOf } from './draft';
import { PROGRAMS_HELP } from './help';
import { ProgramLocationSelect, ProgramRoomSelect } from './pickers';
import { WeeklyFields, weeklyInput, weeklyIssue, type WeeklyValues } from './weekly-fields';

/** Change a weekly group from now on: its day, time, lead, place, and first and last date. */
export function WeeklyDialog({
  detail,
  weekly,
  options,
  onClose,
  onSaved,
}: {
  detail: ProgramDetail;
  weekly: ProgramWeekly;
  options: ProgramOptions;
  onClose: () => void;
  onSaved: (next: ProgramDetail) => void;
}) {
  const id = useId();
  const [value, setValue] = useState<WeeklyValues>({
    weekday: weekly.weekday,
    start: weekly.start,
    end: endHhmmOf(weekly.start, weekly.minutes),
    startsOn: weekly.startsOn,
    endsOn: weekly.endsOn ?? '',
    leadStaffId: weekly.lead.staffId,
  });
  const [location, setLocation] = useState(detail.location);
  const [room, setRoom] = useState(detail.room);
  const [picked, setPicked] = useState<ProgramBookedChoice | null>(null);

  const issue = weeklyIssue(value);
  const input = issue ? null : { ...weeklyInput(value), location, room };
  const before = {
    weekday: weekly.weekday,
    start: weekly.start,
    minutes: weekly.minutes,
    startsOn: weekly.startsOn,
    endsOn: weekly.endsOn,
    leadStaffId: weekly.lead.staffId,
    location: detail.location,
    room: detail.room,
  };
  const changed = input !== null && JSON.stringify(input) !== JSON.stringify(before);

  const preview = useQuery({
    queryKey: ['programs', 'weekly-preview', detail.id, detail.version, input],
    queryFn: () => api<ProgramWeeklyPreview>(`/programs/${encodeURIComponent(detail.id)}/weekly/preview`, { method: 'POST', body: { ...input!, version: detail.version } }),
    enabled: changed,
    placeholderData: keepPreviousData,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const p = changed ? preview.data : undefined;
  const choice: ProgramBookedChoice = p && !p.canReplace ? 'keep' : (picked ?? 'replace');

  const save = useMutation({
    mutationFn: () =>
      api<ProgramWeeklyResult>(`/programs/${encodeURIComponent(detail.id)}/weekly`, {
        method: 'PUT',
        // Only sent when booked dates were shown: if some were booked meanwhile, the server asks.
        body: { ...input!, version: detail.version, ...(p?.days.some((d) => d.booked) ? { booked: choice } : {}) },
      }),
    onSuccess: (r) => {
      toast.success(weeklyResultText(r));
      if (r.failed) toast.error(`${r.failed} ${r.failed === 1 ? 'session' : 'sessions'} couldn’t be changed in Clockify. Check the coming dates.`);
      onSaved(r.detail);
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && err.code === 'booked_affected') void preview.refetch();
    },
  });
  const canSave = changed && !!p && !preview.isFetching && !save.isPending;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (canSave) save.mutate();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={PROGRAMS_HELP.editWeekly}>Change the weekly group</HelpTarget>
          </DialogTitle>
          <DialogDescription>Applies from now on. Dates you changed one by one keep their change.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <WeeklyFields value={value} staff={options.staff} leadName={weekly.lead.name} onChange={(patch) => setValue((v) => ({ ...v, ...patch }))} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${id}-location`}>
                <HelpTarget help={PROGRAMS_HELP.location}>Location</HelpTarget>
              </Label>
              <ProgramLocationSelect
                id={`${id}-location`}
                value={location}
                locations={options.locations}
                onChange={(l) => {
                  setLocation(l);
                  setRoom(null);
                }}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${id}-room`}>
                <HelpTarget help={PROGRAMS_HELP.room}>Room</HelpTarget>
              </Label>
              <ProgramRoomSelect id={`${id}-room`} locationValue={location} value={room} locations={options.locations} onChange={setRoom} />
            </div>
          </div>

          {issue && (
            <p className="text-sm text-destructive" role="alert">
              {issue}
            </p>
          )}
          {changed && (
            <AffectedDates
              preview={p}
              error={preview.error}
              loading={preview.isFetching}
              onRetry={() => void preview.refetch()}
              choice={choice}
              onChoice={setPicked}
              goneText="No longer runs"
              replaceText="Delete them in Clockify, and book the dates that still run again with the change."
              keepText="Leave the booked dates exactly as they are. Only dates that aren’t booked, and new ones, get the change."
            />
          )}
          {save.isError && (
            <p className="text-sm text-destructive" role="alert">
              {save.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSave}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {save.isPending ? 'Saving…' : 'Save change'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
