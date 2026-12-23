import { useId, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { SWITCH_REFUSAL_TEXT, type AppointmentBulkDeleteResult, type Caseload, type CaseloadRow, type CaseloadSwitchPreview, type SwitchSessions } from '@vitalhis/shared';
import { Combobox } from '@/components/appointment-panel';
import { HelpTarget } from '@/components/help/help-target';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { offersOn } from '@/lib/service-therapists';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { CASELOAD_HELP } from './help';

export const caseloadQuery = (staffId: string) => ({ queryKey: ['staff', 'caseload', staffId], queryFn: () => api<Caseload>(`/staff/${staffId}/caseload`) });
export const rowKey = (r: { clientId: string; serviceId: string }) => `${r.clientId}|${r.serviceId}`;
export const dayText = (d: string) => formatDate(`${d}T12:00:00`);
const PREVIEW_KEY = 'caseload-switch-preview';
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const today = () => new Date().toLocaleDateString('en-CA');
export const dayAfter = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Hand clients to other therapists. `only` limits it to one client's service (opened from the client). */
export function SwitchDialog({ staffId, only, from, onClose }: { staffId: string; only: (r: CaseloadRow) => boolean; /** The day to start from; left out, the day after a last day, else today. */ from?: string; onClose: () => void }) {
  // Always read again: a last day saved a moment ago decides the day to start from.
  const caseload = useQuery({ ...caseloadQuery(staffId), refetchOnMount: 'always' });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        {caseload.isError ? (
          <>
            <DialogHeader>
              <DialogTitle>Switch clients</DialogTitle>
              <DialogDescription>The clients couldn’t be loaded.</DialogDescription>
            </DialogHeader>
            <ErrorState message={caseload.error.message} onRetry={() => void caseload.refetch()} />
          </>
        ) : !caseload.data || !caseload.isFetchedAfterMount ? (
          <>
            <DialogHeader>
              <DialogTitle>Switch clients</DialogTitle>
              <DialogDescription>Loading the clients…</DialogDescription>
            </DialogHeader>
            <Skeleton className="h-40 w-full" />
          </>
        ) : (
          <SwitchForm data={caseload.data} rows={caseload.data.rows.filter(only)} startFrom={from} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SwitchForm({ data, rows, startFrom, onClose }: { data: Caseload; rows: CaseloadRow[]; startFrom?: string; onClose: () => void }) {
  const id = useId();
  const qc = useQueryClient();
  const { staff, others } = data;
  const [from, setFrom] = useState(() => (startFrom && startFrom >= today() ? startFrom : staff.lastDay && staff.lastDay >= today() ? dayAfter(staff.lastDay) : today()));
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [sessions, setSessions] = useState<SwitchSessions>('move');
  const optionsFor = (serviceId: string) => others.filter((o) => offersOn(o, serviceId, from) && (!o.lastDay || o.lastDay >= from));
  // Someone who offers every service here can take all of them at once.
  const forAll = others.filter((o) => rows.every((r) => offersOn(o, r.serviceId, from)) && (!o.lastDay || o.lastDay >= from));
  const items = rows.flatMap((r) => (picks[rowKey(r)] ? [{ clientId: r.clientId, serviceId: r.serviceId, toStaffId: picks[rowKey(r)]! }] : []));
  const validDay = !!from && from >= today();

  const fetchPreview = () => api<CaseloadSwitchPreview>(`/staff/${staff.id}/caseload/switch-preview`, { method: 'POST', body: { from, items } });
  const preview = useQuery({
    queryKey: [PREVIEW_KEY, staff.id, from, items.map((i) => `${rowKey(i)}|${i.toStaffId}`).join()],
    queryFn: fetchPreview,
    enabled: validDay && items.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 0,
    gcTime: 0,
  });
  const p = items.length ? preview.data : undefined;
  const planned = new Map(p?.items.map((i) => [rowKey(i), i]));
  const sum = (k: 'booked' | 'bookedLate' | 'drafts' | 'standing') => p?.items.reduce((n, i) => n + i[k], 0) ?? 0;
  const [booked, late, drafts, standing] = [sum('booked'), sum('bookedLate'), sum('drafts'), sum('standing')];
  const total = booked + drafts + standing;
  const refused = p?.items.some((i) => i.refusal) ?? false;

  const save = useMutation({
    mutationFn: async () => {
      // Looked up again now: sessions may have been booked since the list was made.
      const fresh = await fetchPreview();
      await api<Caseload>(`/staff/${staff.id}/caseload/switch`, { method: 'POST', body: { from, items, sessions } });
      if (sessions !== 'delete' || !fresh.bookedIds.length) return { deleted: 0, failed: 0 };
      try {
        const res = await api<AppointmentBulkDeleteResult>('/appointments/bulk-delete', { method: 'POST', body: { ids: fresh.bookedIds } });
        return { deleted: res.deleted, failed: res.failed + (fresh.items.reduce((n, i) => n + i.booked, 0) - fresh.bookedIds.length) };
      } catch {
        // The switch itself is saved: say what is left rather than fail the whole thing.
        return { deleted: 0, failed: fresh.bookedIds.length };
      }
    },
    onSuccess: ({ deleted, failed }) => {
      // Clients, schedules, warnings and calendars all read who has whom. This preview is over.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== PREVIEW_KEY });
      toast.success(`${plural(items.length, 'client', 'clients')} switched from ${dayText(from)}`);
      if (deleted) toast.success(`${plural(deleted, 'booked session', 'booked sessions')} deleted`);
      if (failed) toast.error(`${plural(failed, 'booked session', 'booked sessions')} couldn’t be deleted. Delete ${failed === 1 ? 'it' : 'them'} from the calendar.`);
      onClose();
    },
  });

  const counts = (r: CaseloadRow) => {
    const i = planned.get(rowKey(r));
    if (!picks[rowKey(r)] || !i) return null;
    if (i.refusal) return <span className="text-destructive">{SWITCH_REFUSAL_TEXT[i.refusal]}. Pick someone else.</span>;
    const parts = [i.booked && `${i.booked} booked`, i.standing && `${i.standing} standing`, i.drafts && `${i.drafts} in drafts`].filter(Boolean);
    return <span className="text-muted-foreground">{parts.length ? `Still planned: ${parts.join(', ')}` : 'Nothing planned from that day'}</span>;
  };
  const choices: [SwitchSessions, string][] = [
    ['move', 'Give them to the new therapist, same day and time'],
    ['delete', 'Remove them'],
    ['keep', 'Leave them as they are'],
  ];

  return (
    <form
      noValidate
      className="min-w-0 space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (p && !refused && !preview.isFetching && !save.isPending) save.mutate();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <HelpTarget help={CASELOAD_HELP.switch}>{rows.length === 1 ? 'Choose who takes over' : 'Switch clients'}</HelpTarget>
        </DialogTitle>
        <DialogDescription>
          From {staff.name} to another therapist{staff.lastDay ? `. ${staff.name}’s last day ${staff.lastDay < today() ? 'was' : 'is'} ${dayText(staff.lastDay)}` : ''}.
        </DialogDescription>
      </DialogHeader>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">These clients are no longer with {staff.name}. Close this and reload the page.</p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <HelpTarget help={CASELOAD_HELP.from}>
                <Label htmlFor={`${id}-from`}>New therapist starts on</Label>
              </HelpTarget>
              <Input id={`${id}-from`} type="date" min={today()} value={from} disabled={save.isPending} onChange={(e) => setFrom(e.target.value)} />
              {!validDay && <p className="text-xs text-destructive">Pick a day from today on.</p>}
            </div>
            {rows.length > 1 && (
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-all`} className="min-h-6">Same therapist for all</Label>
                <Combobox
                  id={`${id}-all`}
                  value={rows.every((r) => picks[rowKey(r)] && picks[rowKey(r)] === picks[rowKey(rows[0]!)]) ? picks[rowKey(rows[0]!)]! : ''}
                  options={forAll}
                  placeholder={forAll.length ? 'Pick for all' : 'Nobody offers all of these'}
                  searchPlaceholder="Search therapists…"
                  disabled={save.isPending || !forAll.length}
                  onChange={(v) => setPicks(v ? Object.fromEntries(rows.map((r) => [rowKey(r), v])) : {})}
                />
              </div>
            )}
          </div>

          <ul className="divide-y rounded-md border">
            {rows.map((r) => {
              const key = rowKey(r);
              const options = optionsFor(r.serviceId);
              return (
                <li key={key} className="grid items-center gap-x-3 gap-y-1.5 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{r.clientName}</p>
                    <p className="truncate text-xs text-muted-foreground">{r.serviceName}</p>
                  </div>
                  <ArrowRight className="size-4 text-muted-foreground max-sm:hidden" aria-hidden="true" />
                  <Combobox
                    aria-label={`Who takes over ${r.serviceName} for ${r.clientName}`}
                    value={picks[key] ?? ''}
                    options={options}
                    placeholder={options.length ? 'Pick a therapist' : 'Nobody else offers this service'}
                    searchPlaceholder="Search therapists…"
                    disabled={save.isPending || !options.length}
                    onChange={(v) => setPicks((was) => ({ ...was, [key]: v }))}
                  />
                  <p className="text-xs empty:hidden sm:col-span-3">{counts(r)}</p>
                </li>
              );
            })}
          </ul>
          {rows.length > 1 && items.length < rows.length && <p className="text-xs text-muted-foreground">Clients with nobody picked stay with {staff.name}.</p>}

          {preview.isError && items.length > 0 && (
            <p role="alert" className="text-sm text-destructive">
              {preview.error.message}
            </p>
          )}
          {p && total > 0 && (
            <div role="alert" className="space-y-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-sm">
              <p className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-warning">
                <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                {staff.name} still has sessions with them from {dayText(from)}
              </p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {booked > 0 && (
                  <li>
                    {plural(booked, 'booked session', 'booked sessions')}
                    {late > 0 && ` (${late} within ${p.noticeHours} hours)`}
                  </li>
                )}
                {drafts > 0 && <li>{plural(drafts, 'session', 'sessions')} in drafts that aren’t published</li>}
                {standing > 0 && <li>{plural(standing, 'recurring session', 'recurring sessions')}</li>}
              </ul>
              <fieldset className="space-y-1.5" disabled={save.isPending}>
                <legend className="mb-1">What should happen to them?</legend>
                {choices.map(([v, label]) => (
                  <label key={v} className="flex items-center gap-2">
                    <input type="radio" name={`${id}-sessions`} checked={sessions === v} onChange={() => setSessions(v)} className="accent-primary" />
                    {label}
                  </label>
                ))}
              </fieldset>
              <p className="text-xs text-muted-foreground">
                {sessions === 'move'
                  ? `Recurring and draft sessions move and are checked against the new therapist’s hours.${booked ? ' Booked sessions stay with the current therapist and are flagged: change the therapist on each from the calendar.' : ''}`
                  : sessions === 'delete'
                    ? `Recurring sessions end the day before.${booked && !p.canDeleteBooked ? ' You can’t delete booked sessions, so they stay and are flagged.' : booked ? ' Booked sessions are deleted in Clockify too.' : ''}`
                    : 'They stay with the current therapist and are flagged “Not the client’s therapist”.'}
              </p>
            </div>
          )}
        </>
      )}

      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          {save.error.message}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant={sessions === 'delete' && total > 0 ? 'destructive' : 'default'}
          disabled={!items.length || !validDay || !p || refused || preview.isError || preview.isFetching || save.isPending}
        >
          {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          {items.length ? `Switch ${plural(items.length, 'client', 'clients')}` : 'Switch'}
          {sessions === 'delete' && total > 0 && ' and remove sessions'}
        </Button>
      </DialogFooter>
    </form>
  );
}
