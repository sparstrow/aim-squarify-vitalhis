import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { PROGRAM_NAME_MAX, type ProgramDetail, type ProgramInput } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { ErrorState } from '@/components/states';
import { api } from '@/lib/api';
import { toInputDate } from '@/lib/date-ranges';
import { cn } from '@/lib/utils';
import { PROGRAMS_HELP } from './help';
import { OptionalCombobox, ProgramLocationSelect, ProgramRoomSelect } from './pickers';
import { WeeklyFields, weeklyInput, weeklyIssue, type WeeklyValues } from './weekly-fields';
import { programDetailKey, programsListKey, useProgramOptions, useProgramTags } from './queries';

const newWeekly = (): WeeklyValues => ({ weekday: 1, start: '16:00', end: '17:00', startsOn: toInputDate(new Date()), endsOn: '', leadStaffId: null });

export function NewProgramDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const ids = useId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [clientId, setClientId] = useState<string | null>(null);
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [tagId, setTagId] = useState<string | null>(null);
  const [tagName, setTagName] = useState<string | null>(null);
  const [location, setLocation] = useState<string | null>(null);
  const [room, setRoom] = useState<string | null>(null);
  const [repeats, setRepeats] = useState(false);
  const [weekly, setWeekly] = useState<WeeklyValues>(newWeekly);

  const options = useProgramOptions(open);
  const tagsQuery = useProgramTags(open);

  const reset = () => {
    setName('');
    setClientId(null);
    setServiceId(null);
    setTagId(null);
    setTagName(null);
    setLocation(null);
    setRoom(null);
    setRepeats(false);
    setWeekly(newWeekly());
  };

  const create = useMutation({
    mutationFn: (body: ProgramInput) => api<ProgramDetail>('/programs', { method: 'POST', body }),
    onSuccess: (created) => {
      queryClient.setQueryData(programDetailKey(created.id), created);
      void queryClient.invalidateQueries({ queryKey: programsListKey });
      toast.success('Program created.');
      reset();
      onOpenChange(false);
      void navigate({ to: '/programs/$programId', params: { programId: created.id } });
    },
  });

  const issue = repeats ? weeklyIssue(weekly) : null;
  const canSubmit = name.trim().length > 0 && !issue && !create.isPending;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    create.mutate({
      name: name.trim(),
      clientId,
      serviceId,
      tagId,
      tagName,
      location,
      room,
      weekly: repeats ? weeklyInput(weekly) : null,
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && create.isPending) return;
        if (!next) create.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={PROGRAMS_HELP.newProgram}>New program</HelpTarget>
          </DialogTitle>
          <DialogDescription>Give the program a name. You can set or change the Clockify details now or later.</DialogDescription>
        </DialogHeader>

        {options.isError ? (
          <ErrorState message={options.error.message} onRetry={() => void options.refetch()} />
        ) : options.isPending ? (
          <div className="space-y-3 py-2" aria-busy="true" aria-label="Loading options">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-name`}>
                Name <span className="text-destructive">*</span>
              </Label>
              <Input
                id={`${ids}-name`}
                value={name}
                maxLength={PROGRAM_NAME_MAX}
                placeholder={repeats ? 'e.g. School Skills Group' : 'e.g. Summer Social Skills Camp'}
                onChange={(e) => setName(e.target.value)}
                required
                autoFocus
              />
            </div>

            <div className="space-y-2">
              <p id={`${ids}-runs`} className="text-sm leading-none font-medium">
                <HelpTarget help={PROGRAMS_HELP.runs}>When it runs</HelpTarget>
              </p>
              <div role="radiogroup" aria-labelledby={`${ids}-runs`} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(
                  [
                    [false, 'On set dates', 'A camp or event. You add the days.'],
                    [true, 'Every week', 'A group that keeps going, say every Monday.'],
                  ] as const
                ).map(([value, label, about]) => (
                  <label
                    key={label}
                    className={cn(
                      'flex cursor-pointer items-start gap-2.5 rounded-md border p-3 transition-colors duration-(--dur-fast) has-focus-visible:ring-2 has-focus-visible:ring-ring',
                      repeats === value ? 'border-primary bg-primary/5' : 'hover:bg-muted/50',
                    )}
                  >
                    <input type="radio" name={`${ids}-runs`} checked={repeats === value} onChange={() => setRepeats(value)} className="mt-0.5 accent-primary outline-none" />
                    <span className="min-w-0 text-sm">
                      <span className="font-medium">{label}</span>
                      <span className="block text-xs text-muted-foreground">{about}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {repeats && (
              <div className="space-y-2 rounded-md border bg-muted/30 p-3">
                <WeeklyFields value={weekly} staff={options.data.staff} onChange={(patch) => setWeekly((v) => ({ ...v, ...patch }))} />
                {issue && weekly.leadStaffId && (
                  <p className="text-xs text-destructive" role="alert">
                    {issue}
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-project`}>
                <HelpTarget help={PROGRAMS_HELP.project}>Clockify project</HelpTarget>
              </Label>
              <OptionalCombobox
                id={`${ids}-project`}
                value={clientId}
                options={options.data.projects}
                placeholder="Not set"
                searchPlaceholder="Search projects…"
                onChange={(id) => setClientId(id)}
              />
              <p className="text-xs text-muted-foreground">The shared project the therapists&apos; hours go on.</p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-service`}>
                  <HelpTarget help={PROGRAMS_HELP.service}>Service</HelpTarget>
                </Label>
                <OptionalCombobox
                  id={`${ids}-service`}
                  value={serviceId}
                  options={options.data.services}
                  placeholder="Not set"
                  searchPlaceholder="Search services…"
                  onChange={(id) => setServiceId(id)}
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-tag`}>
                  <HelpTarget help={PROGRAMS_HELP.tag}>Tag</HelpTarget>
                </Label>
                {tagsQuery.isLoading ? (
                  <Skeleton className="h-9 w-full" />
                ) : (
                  <OptionalCombobox
                    id={`${ids}-tag`}
                    value={tagId}
                    fallbackName={tagName}
                    options={tagsQuery.tags}
                    placeholder={tagsQuery.unavailable ? 'Unavailable' : 'Not set'}
                    searchPlaceholder="Search tags…"
                    disabled={tagsQuery.unavailable}
                    onChange={(id, label) => {
                      setTagId(id);
                      setTagName(label);
                    }}
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-location`}>
                  <HelpTarget help={PROGRAMS_HELP.location}>Location</HelpTarget>
                </Label>
                <ProgramLocationSelect
                  id={`${ids}-location`}
                  value={location}
                  locations={options.data.locations}
                  onChange={(loc) => {
                    setLocation(loc);
                    setRoom(null);
                  }}
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-room`}>
                  <HelpTarget help={PROGRAMS_HELP.room}>Room</HelpTarget>
                </Label>
                <ProgramRoomSelect
                  id={`${ids}-room`}
                  locationValue={location}
                  value={room}
                  locations={options.data.locations}
                  onChange={setRoom}
                />
              </div>
            </div>

            {create.isError && (
              <p className="text-sm text-destructive" role="alert">
                {create.error.message}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" disabled={create.isPending} onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!canSubmit}>
                {create.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                Create program
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
