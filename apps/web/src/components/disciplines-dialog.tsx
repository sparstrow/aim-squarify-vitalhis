import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Shapes, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { DISCIPLINE_NAME_MAX, type Discipline, type DisciplineDeleteResult } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { HelpTarget } from '@/components/help/help-target';
import { SERVICES_HELP } from '@/components/services-help';
import { api } from '@/lib/api';

const servicesLabel = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'service' : 'services'}`;

/** One discipline: rename in place (saves on Enter or leaving the field), delete with an inline confirm. */
function DisciplineRow({ d }: { d: Discipline }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(d.name);
  const [confirming, setConfirming] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['services'] });

  const rename = useMutation({
    mutationFn: (next: string) => api<Discipline>(`/disciplines/${d.id}`, { method: 'PATCH', body: { name: next } }),
    onSuccess: (r) => {
      void refresh();
      toast.success(`Renamed to ${r.name}`);
    },
    onError: (err) => {
      setName(d.name);
      toast.error(err.message);
    },
  });
  const remove = useMutation({
    mutationFn: () => api<DisciplineDeleteResult>(`/disciplines/${d.id}`, { method: 'DELETE' }),
    onSuccess: (r) => {
      void refresh();
      toast.success(`${d.name} deleted${r.servicesCleared ? `; ${servicesLabel(r.servicesCleared)} now have no discipline` : ''}`);
    },
    onError: (err) => toast.error(err.message),
  });

  const commit = () => {
    const next = name.trim();
    if (!next) return setName(d.name);
    if (next !== d.name) rename.mutate(next);
  };

  if (confirming) {
    return (
      <li className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2">
        <p className="min-w-0 flex-1 text-sm">
          Delete <span className="font-medium">{d.name}</span>?{' '}
          <span className="text-muted-foreground">
            {d.serviceCount ? `Its ${servicesLabel(d.serviceCount)} will have no discipline.` : 'No services use it.'}
          </span>
        </p>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setConfirming(false)} disabled={remove.isPending}>
          Cancel
        </Button>
        <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={() => remove.mutate()} disabled={remove.isPending}>
          {remove.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          Delete
        </Button>
      </li>
    );
  }

  return (
    <li className="flex items-center gap-2">
      <Label htmlFor={`discipline-${d.id}`} className="sr-only">
        Name of {d.name}
      </Label>
      <Input
        id={`discipline-${d.id}`}
        value={name}
        maxLength={DISCIPLINE_NAME_MAX}
        disabled={rename.isPending}
        onChange={(e) => setName(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape' && name !== d.name) {
            e.stopPropagation();
            setName(d.name);
          }
        }}
        className="h-8 flex-1"
        autoComplete="off"
      />
      <span className="w-24 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{servicesLabel(d.serviceCount)}</span>
      <Button
        size="icon"
        variant="ghost"
        className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
        aria-label={`Delete ${d.name}`}
        title="Delete"
        onClick={() => setConfirming(true)}
      >
        <Trash2 />
      </Button>
    </li>
  );
}

/** Add, rename and delete disciplines (needs services.edit). Fed from the services catalogue. */
export function DisciplinesDialog({ disciplines, open, onOpenChange }: { disciplines: Discipline[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const newInputRef = useRef<HTMLInputElement>(null);
  const add = useMutation({
    mutationFn: (n: string) => api<Discipline>('/disciplines', { method: 'POST', body: { name: n } }),
    onSuccess: (d) => {
      setName('');
      void queryClient.invalidateQueries({ queryKey: ['services'] });
      toast.success(`${d.name} added`);
    },
    onError: (err) => toast.error(err.message),
  });
  const submit = () => {
    const n = name.trim();
    if (n) add.mutate(n);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        // Start in the "new discipline" field, not on the first name, so typing can't rename one by accident.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          newInputRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={SERVICES_HELP.disciplines}>Disciplines</HelpTarget>
          </DialogTitle>
          <DialogDescription>
            Categories for services, such as ABA, Speech and OT. Set a service’s discipline in the table, then group or filter by it. Kept in VitalHIS only;
            Clockify isn’t changed.
          </DialogDescription>
        </DialogHeader>
        {disciplines.length ? (
          <ul className="max-h-80 space-y-2 overflow-y-auto pr-1" aria-label="Disciplines">
            {disciplines.map((d) => (
              // Keyed on the name too, so a rename from elsewhere resets the field.
              <DisciplineRow key={`${d.id}:${d.name}`} d={d} />
            ))}
          </ul>
        ) : (
          <div className="flex flex-col items-center gap-1 rounded-md border border-dashed py-6 text-center text-sm text-muted-foreground">
            <Shapes className="size-5" aria-hidden="true" />
            No disciplines yet. Add one below.
          </div>
        )}
        <form
          className="flex items-center gap-2 border-t pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Label htmlFor="new-discipline" className="sr-only">
            New discipline
          </Label>
          <Input
            ref={newInputRef}
            id="new-discipline"
            placeholder="New discipline, e.g. Physiotherapy"
            value={name}
            maxLength={DISCIPLINE_NAME_MAX}
            onChange={(e) => setName(e.target.value)}
            className="h-8 flex-1"
            autoComplete="off"
          />
          <Button type="submit" size="sm" className="h-8" disabled={!name.trim() || add.isPending}>
            {add.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
            Add
          </Button>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
