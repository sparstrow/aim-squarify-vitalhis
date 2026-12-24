import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Loader2, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { ageText, type ClientDetail } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';

const birthFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
/** "Mar 14, 2020": the weekday someone was born on says nothing here. */
export const formatBirthDate = (dateOfBirth: string) => birthFmt.format(new Date(`${dateOfBirth}T12:00:00`));

const todayIso = () => format(new Date(), 'yyyy-MM-dd');
/** "7 years" today, or null without a date. */
export const ageToday = (dateOfBirth: string | null) => ageText(dateOfBirth, todayIso());

/** The date of birth and the age today, with a pencil that opens a pop-up to set or clear it. */
export function BirthDateValue({ c }: { c: ClientDetail }) {
  const canEdit = useCan('clients.edit');
  const [open, setOpen] = useState(false);
  const age = ageToday(c.dateOfBirth);
  return (
    <span className="flex min-w-0 items-center gap-1 max-md:flex-wrap max-md:gap-y-0">
      {c.dateOfBirth ? (
        <span className="min-w-0">
          <span className="whitespace-nowrap">{formatBirthDate(c.dateOfBirth)}</span>
          {age && <> <span className="whitespace-nowrap text-muted-foreground">· {age}</span></>}
        </span>
      ) : (
        <span className="text-muted-foreground">None set</span>
      )}
      {canEdit && (
        <Button variant="ghost" size="icon" className="size-6 shrink-0 text-muted-foreground max-md:-my-1.5 max-md:-mr-1" aria-label={c.dateOfBirth ? 'Change the date of birth' : 'Set a date of birth'} onClick={() => setOpen(true)}>
          <Pencil className="size-3" aria-hidden="true" />
        </Button>
      )}
      {open && <BirthDateDialog c={c} onClose={() => setOpen(false)} />}
    </span>
  );
}

function BirthDateDialog({ c, onClose }: { c: ClientDetail; onClose: () => void }) {
  const [value, setValue] = useState(c.dateOfBirth ?? '');
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (dateOfBirth: string | null) => api<ClientDetail>(`/clients/${c.id}/date-of-birth`, { method: 'PUT', body: { dateOfBirth } }),
    onSuccess: (next) => {
      queryClient.setQueryData(['clients', 'detail', c.id], next);
      void queryClient.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
      toast.success(next.dateOfBirth ? 'Date of birth saved' : 'Date of birth cleared');
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });
  const dirty = value !== (c.dateOfBirth ?? '');
  const age = ageToday(value || null);
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (dirty) save.mutate(value || null);
          }}
        >
          <DialogHeader>
            <DialogTitle>Date of birth</DialogTitle>
            <DialogDescription>The age is worked out from it and stays up to date on its own.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`dob-${c.id}`}>Date of birth</Label>
            <Input id={`dob-${c.id}`} type="date" value={value} min="1900-01-01" max={todayIso()} onChange={(e) => setValue(e.target.value)} />
            <p className="min-h-5 text-sm text-muted-foreground" aria-live="polite">
              {age && `Age today: ${age}`}
            </p>
          </div>
          <DialogFooter>
            {!!c.dateOfBirth && (
              <Button type="button" variant="ghost" className="sm:mr-auto" disabled={save.isPending} onClick={() => save.mutate(null)}>
                Clear
              </Button>
            )}
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!dirty || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
