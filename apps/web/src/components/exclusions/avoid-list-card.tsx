import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  EXCLUSION_REASON_LABELS,
  EXCLUSION_REASONS,
  type Exclusion,
  type ExclusionCreate,
  type ExclusionList,
  type ExclusionReason,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Combobox } from '@/components/appointment-panel';
import { ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { api } from '@/lib/api';
import { useCan, useCanAny } from '@/lib/session';
import { EXCLUSIONS_HELP } from './help';

/**
 * Clients to avoid (staff profile) / Therapists to avoid (client profile): one list, read from
 * either side (scheduling plan step 8). Seeing it needs staff.read and clients.read; changing it,
 * staff.edit or clients.edit. The server refuses booking the pair; the reason is shown only here.
 */
export function AvoidListCard({ side, id, name }: { side: 'staff' | 'client'; id: string; name: string }) {
  const seesStaff = useCan('staff.read');
  const seesClients = useCan('clients.read');
  const sees = seesStaff && seesClients;
  const canEdit = useCanAny(['staff.edit', 'clients.edit']);
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Exclusion | null>(null);
  const list = useQuery({
    queryKey: ['exclusions', side, id],
    queryFn: () => api<ExclusionList>(side === 'staff' ? `/staff/${id}/exclusions` : `/clients/${id}/exclusions`),
    enabled: sees,
  });
  // Booking checks, pickers, calendars and drafts all read the list: refresh them.
  const refresh = () => void queryClient.invalidateQueries();
  const setReason = useMutation({
    mutationFn: ({ x, reason }: { x: Exclusion; reason: ExclusionReason }) => api<Exclusion>(`/exclusions/${x.id}`, { method: 'PUT', body: { reason } }),
    onSuccess: () => {
      refresh();
      toast.success('Reason changed');
    },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!sees) return null;

  const title = side === 'staff' ? 'Clients to avoid' : 'Therapists to avoid';
  const other = (x: Exclusion) => (side === 'staff' ? x.clientName : x.staffName);

  return (
    <Card className="gap-3">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-sm">
          <HelpTarget help={side === 'staff' ? EXCLUSIONS_HELP.clientsToAvoid : EXCLUSIONS_HELP.therapistsToAvoid}>{title}</HelpTarget>
        </CardTitle>
        {canEdit && list.data && (
          <Button variant="link" size="sm" className="h-auto gap-1 p-0" onClick={() => setAdding(true)} disabled={!list.data.options.length}>
            <Plus className="size-3" aria-hidden="true" />
            Add
          </Button>
        )}
      </CardHeader>
      <CardContent className="text-sm">
        {list.isError ? (
          <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />
        ) : !list.data ? (
          <Skeleton className="h-8 w-full" />
        ) : !list.data.exclusions.length ? (
          <p className="text-muted-foreground">{side === 'staff' ? 'None. They can be booked with any client.' : 'None. Any therapist can be booked.'}</p>
        ) : (
          <ul className="divide-y" aria-label={title}>
            {list.data.exclusions.map((x) => (
              <li key={x.id} className="flex items-center gap-2 py-2 first:pt-0 last:pb-0">
                <Ban className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-medium">{other(x)}</span>
                {canEdit ? (
                  <Select value={x.reason} onValueChange={(reason) => setReason.mutate({ x, reason: reason as ExclusionReason })} disabled={setReason.isPending}>
                    <SelectTrigger size="sm" className="h-7 w-36 text-xs" aria-label={`Reason for ${other(x)}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {EXCLUSION_REASONS.map((r) => (
                        <SelectItem key={r} value={r}>
                          {EXCLUSION_REASON_LABELS[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Badge variant="secondary">{EXCLUSION_REASON_LABELS[x.reason]}</Badge>
                )}
                {canEdit && (
                  <Button variant="ghost" size="icon" className="size-7" onClick={() => setRemoving(x)} aria-label={`Remove ${other(x)}`}>
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {adding && list.data && <AddDialog side={side} id={id} name={name} options={list.data.options} onDone={refresh} onClose={() => setAdding(false)} />}
      {removing && <RemoveDialog x={removing} label={other(removing)} name={name} onDone={refresh} onClose={() => setRemoving(null)} />}
    </Card>
  );
}

function AddDialog({
  side,
  id,
  name,
  options,
  onDone,
  onClose,
}: {
  side: 'staff' | 'client';
  id: string;
  name: string;
  options: { id: string; name: string }[];
  onDone: () => void;
  onClose: () => void;
}) {
  const [pick, setPick] = useState('');
  const [reason, setReason] = useState<ExclusionReason | ''>('');
  const save = useMutation({
    mutationFn: () => {
      const body: ExclusionCreate = side === 'staff' ? { staffId: id, clientId: pick, reason: reason as ExclusionReason } : { staffId: pick, clientId: id, reason: reason as ExclusionReason };
      return api<Exclusion>('/exclusions', { method: 'POST', body });
    },
    onSuccess: () => {
      onDone();
      toast.success('Added to the avoid list');
      onClose();
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (pick && reason && !save.isPending) save.mutate();
  };
  const what = side === 'staff' ? 'client' : 'therapist';

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{side === 'staff' ? 'Add a client to avoid' : 'Add a therapist to avoid'}</DialogTitle>
          <DialogDescription>
            {side === 'staff' ? `${name} won’t be bookable with this client.` : `This therapist won’t be bookable with ${name}.`} Sessions already booked stay, outlined in red.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="avoid-pick">{side === 'staff' ? 'Client' : 'Therapist'}</Label>
            <Combobox id="avoid-pick" value={pick} options={options} placeholder={`Pick a ${what}`} onChange={setPick} />
          </div>
          <div className="space-y-2">
            <HelpTarget help={EXCLUSIONS_HELP.reason} current={reason || undefined}>
              <Label htmlFor="avoid-reason">Reason</Label>
            </HelpTarget>
            <Select value={reason} onValueChange={(r) => setReason(r as ExclusionReason)}>
              <SelectTrigger id="avoid-reason" className="w-full">
                <SelectValue placeholder="Pick a reason" />
              </SelectTrigger>
              <SelectContent>
                {EXCLUSION_REASONS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {EXCLUSION_REASON_LABELS[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">A category only. Don’t note clinical details.</p>
          </div>
          {save.isError && (
            <p className="text-sm text-destructive" role="alert">
              {save.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!pick || !reason || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({ x, label, name, onDone, onClose }: { x: Exclusion; label: string; name: string; onDone: () => void; onClose: () => void }) {
  const remove = useMutation({
    mutationFn: () => api<void>(`/exclusions/${x.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      onDone();
      toast.success('Removed from the avoid list');
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Remove {label}?</DialogTitle>
          <DialogDescription>
            {label} and {name} can be booked together again.
          </DialogDescription>
        </DialogHeader>
        {remove.isError && (
          <p className="text-sm text-destructive" role="alert">
            {remove.error.message}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {remove.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
