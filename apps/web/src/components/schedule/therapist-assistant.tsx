import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import {
  ASSISTANT_SERVICE_NAME,
  PREFERRED_NOTE_MAX,
  isAssistantService,
  type AgreedSchedule,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { api } from '@/lib/api';

/**
 * Therapist assistant settings on a client's agreed schedule: which of the client's services need
 * a therapist assistant alongside the therapist, and the preferred assistants for booking.
 * Needs `schedule.plan`.
 */
export function TherapistAssistantSection({
  clientId,
  schedule,
  onSaved,
}: {
  clientId: string;
  schedule: AgreedSchedule;
  onSaved: (next: AgreedSchedule) => void;
}) {
  const headingId = useId();
  const ids = useId();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [staffId, setStaffId] = useState('');
  const [note, setNote] = useState('');

  const refresh = (next: AgreedSchedule) => {
    onSaved(next);
    void queryClient.invalidateQueries({ queryKey: ['draft-week'] });
    void queryClient.invalidateQueries({ queryKey: ['appointments'] });
    void queryClient.invalidateQueries({ queryKey: ['appointment-assistant-options'] });
  };

  // Only services the client takes, never the assistant service itself.
  const eligibleServices = schedule.services.filter((s) => !isAssistantService(s.name));
  const eligibleIds = new Set(eligibleServices.map((s) => s.id));
  const flagged = new Set(schedule.assistant.serviceIds);

  const saveServices = useMutation({
    mutationFn: (serviceIds: string[]) => api<AgreedSchedule>(`/clients/${clientId}/assistant-services`, { method: 'PUT', body: { serviceIds } }),
    onSuccess: (next) => {
      refresh(next);
      toast.success('Therapist assistant services saved');
    },
    onError: (err) => toast.error(err.message),
  });

  const providerIds = new Set(schedule.assistant.providerStaffIds);
  const name = (id: string) => schedule.staff.find((s) => s.id === id)?.name ?? 'Former staff';
  const choices = schedule.staff.filter(
    (s) =>
      providerIds.has(s.id) &&
      !schedule.assistant.preferred.some((p) => p.staffId === s.id) &&
      !schedule.excludedStaffIds.includes(s.id) &&
      s.bookingStatus !== 'not_bookable',
  );

  const addPreferred = useMutation({
    mutationFn: () => api<AgreedSchedule>(`/clients/${clientId}/preferred-assistants`, { method: 'POST', body: { staffId, note: note.trim() || null } }),
    onSuccess: (next) => {
      refresh(next);
      toast.success('Preferred assistant added');
      setAdding(false);
      setStaffId('');
      setNote('');
    },
  });

  const removePreferred = useMutation({
    mutationFn: (id: string) => api<AgreedSchedule>(`/clients/${clientId}/preferred-assistants/${id}`, { method: 'DELETE' }),
    onSuccess: (next) => {
      refresh(next);
      toast.success('Preferred assistant removed');
    },
    onError: (err) => toast.error(err.message),
  });

  const toggleService = (serviceId: string, on: boolean) => {
    const current = schedule.assistant.serviceIds.filter((id) => eligibleIds.has(id));
    const nextIds = on ? [...new Set([...current, serviceId])] : current.filter((id) => id !== serviceId);
    saveServices.mutate(nextIds);
  };

  return (
    <section className="space-y-4" aria-labelledby={headingId}>
      <h3 id={headingId} className="flex items-center gap-2 text-sm font-medium">
        <UserPlus className="size-4 text-primary" aria-hidden="true" />
        <HelpTarget help={SCHEDULE_HELP.therapistAssistant}>Therapist assistant</HelpTarget>
      </h3>

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">Services that need an assistant</p>
        {eligibleServices.length === 0 ? (
          <p className="text-sm text-muted-foreground">This client has no services taken yet. Add them in the client’s details first.</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {eligibleServices.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <Label htmlFor={`${ids}-svc-${s.id}`} className="min-w-0 flex-1 cursor-pointer truncate font-normal">
                  {s.name}
                </Label>
                <Switch
                  id={`${ids}-svc-${s.id}`}
                  checked={flagged.has(s.id)}
                  disabled={saveServices.isPending}
                  onCheckedChange={(on) => toggleService(s.id, on)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-muted-foreground">
            <HelpTarget help={SCHEDULE_HELP.preferredAssistants}>Preferred assistants</HelpTarget>
          </p>
          <Button
            variant="outline"
            size="sm"
            className="h-7"
            onClick={() => {
              addPreferred.reset();
              setStaffId('');
              setNote('');
              setAdding(true);
            }}
            disabled={!choices.length}
          >
            <Plus aria-hidden="true" />
            Add
          </Button>
        </div>
        {schedule.assistant.preferred.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {schedule.assistant.providerStaffIds.length === 0
              ? `No staff currently provide ${ASSISTANT_SERVICE_NAME}.`
              : 'None. Add a preferred assistant to prefill when booking.'}
          </p>
        ) : (
          <ul className="space-y-2">
            {schedule.assistant.preferred.map((p) => (
              <li key={p.staffId} className="flex items-start justify-between gap-3 rounded-md border px-3 py-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium">{name(p.staffId)}</p>
                  {p.note && <p className="text-xs text-muted-foreground">{p.note}</p>}
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 text-muted-foreground"
                  aria-label={`Remove ${name(p.staffId)} from preferred assistants`}
                  disabled={removePreferred.isPending && removePreferred.variables === p.staffId}
                  onClick={() => removePreferred.mutate(p.staffId)}
                >
                  {removePreferred.isPending && removePreferred.variables === p.staffId ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 aria-hidden="true" />
                  )}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {adding && (
        <Dialog open onOpenChange={(o) => !o && !addPreferred.isPending && setAdding(false)}>
          <DialogContent className="sm:max-w-md">
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (staffId) addPreferred.mutate();
              }}
            >
              <DialogHeader>
                <DialogTitle>Add a preferred assistant</DialogTitle>
                <DialogDescription>Shown first and prefilled when booking a session that needs an assistant.</DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                <Label htmlFor={`${ids}-assistant`}>Assistant</Label>
                <Select value={staffId} onValueChange={setStaffId}>
                  <SelectTrigger id={`${ids}-assistant`} className="w-full">
                    <SelectValue placeholder="Pick an assistant" />
                  </SelectTrigger>
                  <SelectContent>
                    {choices.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${ids}-note`}>Note (optional)</Label>
                <Input
                  id={`${ids}-note`}
                  value={note}
                  maxLength={PREFERRED_NOTE_MAX}
                  placeholder="e.g. Works well with this child"
                  onChange={(e) => setNote(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">For the team. Never clinical details.</p>
              </div>
              {addPreferred.error && (
                <p className="text-sm text-destructive" role="alert">
                  {addPreferred.error.message}
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={addPreferred.isPending} onClick={() => setAdding(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={!staffId || addPreferred.isPending}>
                  {addPreferred.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                  Add
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
