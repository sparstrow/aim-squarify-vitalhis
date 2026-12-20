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
import { PROGRAMS_HELP } from './help';
import { OptionalCombobox, ProgramLocationSelect, ProgramRoomSelect } from './pickers';
import { programDetailKey, programsListKey, useProgramOptions, useProgramTags } from './queries';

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

  const canSubmit = name.trim().length > 0 && !create.isPending;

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
                placeholder="e.g. Summer Social Skills Camp"
                onChange={(e) => setName(e.target.value)}
                required
                autoFocus
              />
            </div>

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
              <p className="text-xs text-muted-foreground">The shared project therapists&apos; camp hours go on.</p>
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
