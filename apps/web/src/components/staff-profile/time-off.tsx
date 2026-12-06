import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Loader2, MoreHorizontal, Pencil, Plus, Sun, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { TIME_OFF_KINDS, TIME_OFF_LABELS, timeOffInputSchema, type StaffMember, type TimeOff, type TimeOffInput, type TimeOffKind, type TimeOffList } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/states';
import { api } from '@/lib/api';

/**
 * Time off tab of a staff profile: vacation, sick leave and so on, by date. Owners and admins
 * (staff.edit) add, change and remove entries; removing keeps the record (soft delete). The note is
 * optional and short; it is never written to the audit log.
 */

export const timeOffQuery = (staffId: string) => ({
  queryKey: ['staff', 'time-off', staffId],
  queryFn: () => api<TimeOffList>(`/staff/${staffId}/time-off`),
});

const todayIso = () => format(new Date(), 'yyyy-MM-dd');

/** Entries that haven't ended yet, soonest first. */
export const upcomingTimeOff = (list: TimeOff[]) =>
  list.filter((t) => t.endsOn >= todayIso()).sort((a, b) => a.startsOn.localeCompare(b.startsOn));

const fmt = (isoDate: string) => format(new Date(`${isoDate}T00:00:00`), 'EEE, MMM d, yyyy');
const rangeText = (t: TimeOff) => `${fmt(t.startsOn)}${t.endsOn !== t.startsOn ? ` – ${fmt(t.endsOn)}` : ''} · ${t.days} ${t.days === 1 ? 'day' : 'days'}`;

export function TimeOffTab({ member, canEdit }: { member: StaffMember; canEdit: boolean }) {
  const query = useQuery(timeOffQuery(member.id));
  const [editing, setEditing] = useState<TimeOff | 'new' | null>(null);
  const [removing, setRemoving] = useState<TimeOff | null>(null);

  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  if (!query.data) {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Loading time off">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-14 w-full max-w-3xl" />
        ))}
      </div>
    );
  }

  const today = todayIso();
  const upcoming = upcomingTimeOff(query.data.timeOff);
  const past = query.data.timeOff.filter((t) => t.endsOn < today);
  const addButton = canEdit && (
    <Button size="sm" onClick={() => setEditing('new')}>
      <Plus aria-hidden="true" />
      Add time off
    </Button>
  );

  return (
    <div className="max-w-3xl space-y-4">
      {query.data.timeOff.length === 0 ? (
        <EmptyState icon={<Sun />} title="No time off on file" action={addButton}>
          {canEdit ? 'Add vacation, sick leave and other days away, so everyone knows when they’re out.' : 'Nobody has added time off for this person.'}
        </EmptyState>
      ) : (
        <>
          <Section title="Now and upcoming" action={addButton} entries={upcoming} empty="Nothing planned." today={today} canEdit={canEdit} onEdit={setEditing} onRemove={setRemoving} />
          {past.length > 0 && <Section title="Past" entries={past} today={today} canEdit={canEdit} onEdit={setEditing} onRemove={setRemoving} />}
        </>
      )}
      {editing && <TimeOffDialog member={member} entry={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {removing && <RemoveDialog member={member} entry={removing} onClose={() => setRemoving(null)} />}
    </div>
  );
}

function Section({
  title,
  action,
  entries,
  empty,
  today,
  canEdit,
  onEdit,
  onRemove,
}: {
  title: string;
  action?: ReactNode;
  entries: TimeOff[];
  empty?: string;
  today: string;
  canEdit: boolean;
  onEdit: (t: TimeOff) => void;
  onRemove: (t: TimeOff) => void;
}) {
  return (
    <Card className="gap-3">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Sun className="size-4 text-muted-foreground" aria-hidden="true" />
          {title}
        </CardTitle>
        {action}
      </CardHeader>
      <CardContent>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="divide-y">
            {entries.map((t) => {
              const now = t.startsOn <= today && t.endsOn >= today;
              return (
                <li key={t.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {TIME_OFF_LABELS[t.kind]}
                      {now && (
                        <Badge variant="secondary" className="bg-primary/10 px-1.5 py-0 text-[10px] text-primary">
                          Away now
                        </Badge>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums">{rangeText(t)}</p>
                    {t.note && <p className="mt-0.5 truncate text-xs text-muted-foreground" title={t.note}>{t.note}</p>}
                  </div>
                  {canEdit && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${TIME_OFF_LABELS[t.kind]} ${fmt(t.startsOn)}`}>
                          <MoreHorizontal aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => onEdit(t)}>
                          <Pencil aria-hidden="true" />
                          Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onSelect={() => onRemove(t)}>
                          <Trash2 aria-hidden="true" />
                          Remove
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function TimeOffDialog({ member, entry, onClose }: { member: StaffMember; entry: TimeOff | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<TimeOffKind>(entry?.kind ?? 'vacation');
  const [startsOn, setStartsOn] = useState(entry?.startsOn ?? todayIso());
  const [endsOn, setEndsOn] = useState(entry?.endsOn ?? todayIso());
  const [note, setNote] = useState(entry?.note ?? '');

  const body: TimeOffInput = { kind, startsOn, endsOn, note: note.trim() || null };
  const check = timeOffInputSchema.safeParse(body);
  const save = useMutation({
    mutationFn: () =>
      entry
        ? api<TimeOff>(`/staff/${member.id}/time-off/${entry.id}`, { method: 'PUT', body })
        : api<TimeOff>(`/staff/${member.id}/time-off`, { method: 'POST', body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: timeOffQuery(member.id).queryKey });
      toast.success(entry ? 'Time off changed' : 'Time off added');
      onClose();
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (check.success && !save.isPending) save.mutate();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{entry ? 'Edit time off' : `Add time off for ${member.name}`}</DialogTitle>
          <DialogDescription>Days away from work, first and last day included.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="timeoff-kind">Type</Label>
            <Select value={kind} onValueChange={(v) => setKind(v as TimeOffKind)}>
              <SelectTrigger id="timeoff-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIME_OFF_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {TIME_OFF_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="timeoff-from">First day</Label>
              <Input
                id="timeoff-from"
                type="date"
                value={startsOn}
                onChange={(e) => {
                  setStartsOn(e.target.value);
                  if (e.target.value > endsOn) setEndsOn(e.target.value);
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="timeoff-to">Last day</Label>
              <Input id="timeoff-to" type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} aria-invalid={!check.success && endsOn < startsOn} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="timeoff-note">Note (optional)</Label>
            <Input id="timeoff-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} aria-describedby="timeoff-note-hint" />
            <p id="timeoff-note-hint" className="text-xs text-muted-foreground">
              For the clinic, e.g. “covering: Sam”. Don’t add health details.
            </p>
          </div>
          {(!check.success || save.isError) && (
            <p role="alert" className="text-sm text-destructive">
              {save.isError ? save.error.message : check.error?.issues[0]?.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!check.success || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {entry ? 'Save' : 'Add time off'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({ member, entry, onClose }: { member: StaffMember; entry: TimeOff; onClose: () => void }) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api<void>(`/staff/${member.id}/time-off/${entry.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: timeOffQuery(member.id).queryKey });
      toast.success('Time off removed');
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Remove this time off?</DialogTitle>
          <DialogDescription>
            {TIME_OFF_LABELS[entry.kind]}, {rangeText(entry)}. It stops showing on the profile; the audit log keeps a record.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep it
          </Button>
          <Button variant="destructive" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {remove.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
