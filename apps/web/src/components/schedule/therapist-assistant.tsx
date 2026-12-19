import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import {
  PREFERRED_NOTE_MAX,
  type AgreedSchedule,
} from '@vitalhis/shared';
import { useNameRules } from '@/lib/clinic-settings';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { api } from '@/lib/api';

/**
 * Preferred therapist assistants for a client, shown under the services table once any service needs
 * an assistant (which services need one is a column of that table). Adding and removing are saved at
 * once. Needs `schedule.plan`.
 */
export function PreferredAssistants({
  clientId,
  schedule,
  onSaved,
}: {
  clientId: string;
  schedule: AgreedSchedule;
  onSaved: (next: AgreedSchedule) => void;
}) {
  const rules = useNameRules();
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

  return (
    <section className="space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <UserPlus className="size-4 text-primary" aria-hidden="true" />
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
              ? `No staff currently provide ${rules.assistantService}.`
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
                  className="size-7 shrink-0 text-muted-foreground"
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
