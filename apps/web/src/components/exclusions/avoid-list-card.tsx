import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  EXCLUSION_NOTE_MAX,
  EXCLUSION_REASON_LABELS,
  EXCLUSION_REASONS,
  type Exclusion,
  type ExclusionCreate,
  type ExclusionList,
  type ExclusionReason,
  type ExclusionUpdate,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Combobox } from '@/components/appointment-panel';
import { ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile, OpenStaffProfile } from '@/components/open-profile-button';
import { api } from '@/lib/api';
import { useCan, useCanAny } from '@/lib/session';
import { EXCLUSIONS_HELP } from './help';

/** Needs staff.read and clients.read. */
export const avoidListQuery = (side: 'staff' | 'client', id: string) => ({
  queryKey: ['exclusions', side, id],
  queryFn: () => api<ExclusionList>(side === 'staff' ? `/staff/${id}/exclusions` : `/clients/${id}/exclusions`),
});

/**
 * Clients to avoid (staff profile) / Therapists to avoid (client profile): one list, read from
 * either side (scheduling plan step 8). Seeing it needs staff.read and clients.read; changing it,
 * staff.edit or clients.edit. The server refuses booking the pair; the reason and note are shown
 * only here.
 */
export function AvoidListCard({ side, id, name }: { side: 'staff' | 'client'; id: string; name: string }) {
  const seesStaff = useCan('staff.read');
  const seesClients = useCan('clients.read');
  const sees = seesStaff && seesClients;
  const canEdit = useCanAny(['staff.edit', 'clients.edit']);
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Exclusion | null>(null);
  const [removing, setRemoving] = useState<Exclusion | null>(null);
  const list = useQuery({ ...avoidListQuery(side, id), enabled: sees });
  // Booking checks, pickers, calendars and drafts all read the list: refresh them.
  const refresh = () => void queryClient.invalidateQueries();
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
              <li key={x.id} className="flex items-start gap-2 py-2 first:pt-0 last:pb-0">
                <Ban className="mt-1 size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 truncate font-medium">{other(x)}</span>
                    {side === 'staff' ? <OpenClientProfile clientId={x.clientId} name={x.clientName} /> : <OpenStaffProfile staffId={x.staffId} name={x.staffName} />}
                    <Badge variant="secondary" className="shrink-0">
                      {EXCLUSION_REASON_LABELS[x.reason]}
                    </Badge>
                  </div>
                  {x.note ? (
                    <p className="mt-0.5 whitespace-pre-line break-words text-xs text-muted-foreground">{x.note}</p>
                  ) : (
                    <p className="mt-0.5 text-xs italic text-muted-foreground/70">No note</p>
                  )}
                </div>
                {canEdit && (
                  <>
                    <Button variant="ghost" size="icon" className="size-7" onClick={() => setEditing(x)} aria-label={`Edit ${other(x)}`}>
                      <Pencil className="size-3.5" aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="icon" className="size-7" onClick={() => setRemoving(x)} aria-label={`Remove ${other(x)}`}>
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {adding && list.data && <AvoidDialog side={side} id={id} name={name} options={list.data.options} onDone={refresh} onClose={() => setAdding(false)} />}
      {editing && <AvoidDialog side={side} id={id} name={name} editing={editing} label={other(editing)} onDone={refresh} onClose={() => setEditing(null)} />}
      {removing && <RemoveDialog x={removing} label={other(removing)} name={name} onDone={refresh} onClose={() => setRemoving(null)} />}
    </Card>
  );
}

/** Add a pair (pick who, reason, note) or edit one (reason and note). */
function AvoidDialog({
  side,
  id,
  name,
  options = [],
  editing,
  label,
  onDone,
  onClose,
}: {
  side: 'staff' | 'client';
  id: string;
  name: string;
  options?: { id: string; name: string }[];
  editing?: Exclusion;
  label?: string;
  onDone: () => void;
  onClose: () => void;
}) {
  const [pick, setPick] = useState('');
  const [reason, setReason] = useState<ExclusionReason | ''>(editing?.reason ?? '');
  const [note, setNote] = useState(editing?.note ?? '');
  const save = useMutation({
    mutationFn: () => {
      const r = reason as ExclusionReason;
      if (editing) {
        const body: ExclusionUpdate = { reason: r, note };
        return api<Exclusion>(`/exclusions/${editing.id}`, { method: 'PUT', body });
      }
      const body: ExclusionCreate = side === 'staff' ? { staffId: id, clientId: pick, reason: r, note } : { staffId: pick, clientId: id, reason: r, note };
      return api<Exclusion>('/exclusions', { method: 'POST', body });
    },
    onSuccess: () => {
      onDone();
      toast.success(editing ? 'Saved' : 'Added to the avoid list');
      onClose();
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if ((editing || pick) && reason && !save.isPending) save.mutate();
  };
  const what = side === 'staff' ? 'client' : 'therapist';

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? `${label} and ${name}` : side === 'staff' ? 'Add a client to avoid' : 'Add a therapist to avoid'}</DialogTitle>
          <DialogDescription>
            {editing
              ? 'Change why they’re kept apart.'
              : `${side === 'staff' ? `${name} won’t be bookable with this client.` : `This therapist won’t be bookable with ${name}.`} Sessions already booked stay, outlined in red.`}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {!editing && (
            <div className="space-y-2">
              <Label htmlFor="avoid-pick">{side === 'staff' ? 'Client' : 'Therapist'}</Label>
              <Combobox id="avoid-pick" value={pick} options={options} placeholder={`Pick a ${what}`} onChange={setPick} />
            </div>
          )}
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
          </div>
          <div className="space-y-2">
            <HelpTarget help={EXCLUSIONS_HELP.note}>
              <Label htmlFor="avoid-note">Note</Label>
            </HelpTarget>
            <Textarea
              id="avoid-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={EXCLUSION_NOTE_MAX}
              rows={3}
              placeholder="Why they’re kept apart, and who asked. For example: family asked by email on Dec 3."
            />
            <p className="text-xs text-muted-foreground">Optional. Shown on both profiles, never when booking. Keep it short and factual.</p>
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
            <Button type="submit" disabled={(!editing && !pick) || !reason || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {editing ? 'Save' : 'Add'}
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
