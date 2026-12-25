import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, CalendarDays, ChevronDown, CircleDot, Flag, History, Layers, Loader2, Pencil, UserRound, X } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { CARE_STATUSES, CARE_STATUS_LABELS, type CareStatus, type ClientDetail, type ClientsOrderQuery, type PriceGroupRef, DYAD_LABELS, DYAD_SETTINGS, type DyadSetting, type ClientFlagsUpdate, SESSION_DAYS, SESSION_DAYS_LABELS, type SessionDays, type SiblingOptions } from '@vitalhis/shared';
import { CareStatusBadge } from '@/components/care-status';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Combobox, DetailRow } from '@/components/appointment-panel';
import { SidePane } from '@/components/side-pane';
import { ErrorState } from '@/components/states';
import { AgreedScheduleSection } from '@/components/schedule/agreed-schedule';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile } from '@/components/open-profile-button';
import { ClientServicesSection } from '@/components/client-services';
import { CLIENTS_HELP } from '@/components/clients-help';
import { BirthDateValue } from '@/components/client-birth-date';
import { GenderValue } from '@/components/gender/gender-value';
import { GENDER_HELP } from '@/components/gender/help';
import { ClientContactsSection } from '@/components/client-contacts';
import { RecordChats } from '@/components/chat/record-chats';
import { NotesSection } from '@/components/notes/notes-section';
import { api } from '@/lib/api';
import { Money } from '@/lib/amounts';
import { formatDate, formatDuration, formatRelative, formatTimeRange } from '@/lib/format';
import { useCan } from '@/lib/session';

export { servicesQuery } from '@/components/client-services';

export const priceGroupsQuery = {
  queryKey: ['price-groups'],
  queryFn: () => api<{ priceGroups: PriceGroupRef[] }>('/price-groups'),
  staleTime: 5 * 60_000,
};

const NO_GROUP = 'none';
const MATCH_TEXT = {
  template: (g: string) => `Clockify rates match ${g}.`,
  custom: () => 'Clockify rates differ from every template.',
  ambiguous: () => 'Clockify rates match more than one template.',
  none: () => 'No Clockify rates to compare with a template.',
} as const;

/** Which price group the client is on, what their Clockify rates say, and their rates. */
export function PriceGroupSection({ c }: { c: ClientDetail }) {
  const canEdit = useCan('billing.edit');
  const queryClient = useQueryClient();
  const groups = useQuery({ ...priceGroupsQuery, enabled: canEdit });
  const save = useMutation({
    mutationFn: (priceGroupId: string | null) => api<ClientDetail>(`/clients/${c.id}/price-group`, { method: 'PUT', body: { priceGroupId } }),
    onSuccess: (next) => {
      queryClient.setQueryData(['clients', 'detail', c.id], next);
      void queryClient.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
      void queryClient.invalidateQueries({ queryKey: ['services', 'catalog'] });
      toast.success(next.priceGroup ? `Price group set to ${next.priceGroup.name}` : 'Price group cleared');
    },
    onError: (err) => toast.error(err.message),
  });
  const suggested = c.suggestedPriceGroup;
  const mismatch = !!suggested && !!c.priceGroup && suggested.id !== c.priceGroup.id;
  const differing = c.rates.filter((r) => r.groupRateCents !== null && r.groupRateCents !== r.rateCents);

  return (
    <section className="space-y-2">
      <Label htmlFor={`pg-${c.id}`} className="flex items-center gap-2">
        <Layers className="size-4 text-primary" aria-hidden="true" />
        <HelpTarget help={CLIENTS_HELP.priceGroup}>Price group</HelpTarget>
      </Label>
      {canEdit ? (
        <Select
          value={c.priceGroup?.id ?? NO_GROUP}
          onValueChange={(v) => save.mutate(v === NO_GROUP ? null : v)}
          disabled={!groups.data || save.isPending}
        >
          <SelectTrigger id={`pg-${c.id}`} className="w-full">
            <SelectValue placeholder="Loading…" />
          </SelectTrigger>
          <SelectContent>
            {groups.data?.priceGroups.map((g) => (
              <SelectItem key={g.id} value={g.id}>
                {g.name}
              </SelectItem>
            ))}
            <SelectSeparator />
            <SelectItem value={NO_GROUP}>Not assigned</SelectItem>
          </SelectContent>
        </Select>
      ) : (
        <p className="text-sm">{c.priceGroup?.name ?? <span className="text-muted-foreground">Not assigned</span>}</p>
      )}
      <p className={mismatch ? 'flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400' : 'text-xs text-muted-foreground'}>
        {mismatch && <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />}
        <span>
          <HelpTarget help={CLIENTS_HELP.rateMatch} label="the Clockify rates check">
            {MATCH_TEXT[c.rateMatch](suggested?.name ?? '')}
          </HelpTarget>
          {suggested && suggested.id !== c.priceGroup?.id && canEdit && (
            <>
              {' '}
              <button type="button" className="font-medium text-primary hover:underline disabled:opacity-50" onClick={() => save.mutate(suggested.id)} disabled={save.isPending}>
                Use {suggested.name}
              </button>
            </>
          )}
        </span>
      </p>
      {(c.priceGroup?.kind === 'custom' || differing.length > 0) && c.rates.length > 0 && (
        <div className="rounded-md border">
          <p className="border-b px-3 py-1.5 text-xs font-medium text-muted-foreground">
            {c.priceGroup?.kind === 'custom' ? 'Their rates in Clockify (per hour)' : 'Rates that differ from the group (per hour)'}
          </p>
          <ul className="divide-y text-sm">
            {(c.priceGroup?.kind === 'custom' ? c.rates : differing).map((r) => (
              <li key={r.serviceId} className="flex items-baseline justify-between gap-2 px-3 py-1.5 max-md:flex-wrap">
                <span className="min-w-0 truncate">{r.serviceName}</span>
                <span className="shrink-0 tabular-nums">
                  <Money cents={r.rateCents} currency={r.currency} />
                  {r.groupRateCents !== null && r.groupRateCents !== r.rateCents && (
                    <span className="ml-1 text-xs text-muted-foreground">(group <Money cents={r.groupRateCents} currency={r.currency} />)</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function useSetCareStatus(c: ClientDetail) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (careStatus: CareStatus) => api<ClientDetail>(`/clients/${c.id}/care-status`, { method: 'PUT', body: { careStatus } }),
    onSuccess: (next) => {
      queryClient.setQueryData(['clients', 'detail', c.id], next);
      void queryClient.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
      toast.success(`Status set to ${CARE_STATUS_LABELS[next.careStatus]}`);
    },
    onError: (err) => toast.error(err.message),
  });
}

/** Active, on hold, or discharged. Set here only; Clockify isn't changed. */
export function CareStatusSection({ c }: { c: ClientDetail }) {
  const canEdit = useCan('clients.edit');
  const save = useSetCareStatus(c);

  return (
    <section className="space-y-2">
      <Label htmlFor={`cs-${c.id}`} className="flex items-center gap-2">
        <CircleDot className="size-4 text-primary" aria-hidden="true" />
        <HelpTarget help={CLIENTS_HELP.status} current={c.careStatus}>
          Status
        </HelpTarget>
      </Label>
      {canEdit ? (
        <Select value={c.careStatus} onValueChange={(v) => save.mutate(v as CareStatus)} disabled={save.isPending}>
          <SelectTrigger id={`cs-${c.id}`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CARE_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {CARE_STATUS_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <div>
          <CareStatusBadge status={c.careStatus} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">New, active, on hold, or stopped service. Kept in VitalHIS only.</p>
      <StartDateField key={`${c.id}-s-${c.startDate ?? ''}`} c={c} canEdit={canEdit} />
      <LastDayField key={`${c.id}-${c.lastDay ?? ''}`} c={c} canEdit={canEdit} />
    </section>
  );
}

/** The client's gender, for the clinic's rule on male therapists and female clients. */
function GenderSection({ c }: { c: ClientDetail }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <HelpTarget help={GENDER_HELP.gender}>
        <span className="font-medium">Gender</span>
      </HelpTarget>
      <GenderValue kind="clients" id={c.id} gender={c.gender} name={c.name} />
    </div>
  );
}

type Named = { id: string; name: string };

/**
 * Flags: warnings set per client. Nothing changes until Save: the notice switch, Session days, the dyad
 * setting and the sibling list are a draft, and Cancel puts back what was saved. Switching one on never
 * blocks anything by itself. (Keeping a therapist is per service, on the services table.)
 */
export function ClientFlagsSection({ c }: { c: ClientDetail }) {
  // A new key whenever the saved flags change, so the draft always starts from what's saved.
  const saved = JSON.stringify([c.flags.noticeBeforeChange, c.grouping.sessionDays, c.grouping.siblings.map((s) => s.id), c.dyad]);
  return <FlagsForm key={`${c.id}-${saved}`} c={c} />;
}

function FlagsForm({ c }: { c: ClientDetail }) {
  const canEdit = useCan('clients.edit');
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState(c.flags.noticeBeforeChange);
  const [days, setDays] = useState<SessionDays | null>(c.grouping.sessionDays);
  const [dyad, setDyad] = useState<DyadSetting | null>(c.dyad);
  const [siblings, setSiblings] = useState<Named[]>(c.grouping.siblings);

  const flagsChanged = notice !== c.flags.noticeBeforeChange;
  const daysChanged = days !== c.grouping.sessionDays;
  const dyadChanged = dyad !== c.dyad;
  const savedSiblings = c.grouping.siblings.map((s) => s.id);
  const siblingsChanged = !sameSet(siblings.map((s) => s.id), savedSiblings);
  const dirty = flagsChanged || daysChanged || dyadChanged || siblingsChanged;

  const siblingOptions = useQuery({
    queryKey: ['clients', 'sibling-options', c.id],
    queryFn: () => api<SiblingOptions>(`/clients/${c.id}/sibling-options`),
    enabled: canEdit,
    staleTime: 5 * 60_000,
  });

  const save = useMutation({
    mutationFn: async () => {
      let next = c;
      if (flagsChanged)
        next = await api<ClientDetail>(`/clients/${c.id}/flags`, { method: 'PUT', body: { noticeBeforeChange: notice } satisfies ClientFlagsUpdate });
      if (daysChanged) next = await api<ClientDetail>(`/clients/${c.id}/session-days`, { method: 'PUT', body: { sessionDays: days } });
      if (dyadChanged) next = await api<ClientDetail>(`/clients/${c.id}/dyad`, { method: 'PUT', body: { dyad } });
      for (const id of savedSiblings.filter((x) => !siblings.some((s) => s.id === x))) next = await api<ClientDetail>(`/clients/${c.id}/siblings/${id}`, { method: 'DELETE' });
      for (const s of siblings.filter((s) => !savedSiblings.includes(s.id))) next = await api<ClientDetail>(`/clients/${c.id}/siblings`, { method: 'POST', body: { siblingId: s.id } });
      return next;
    },
    onSuccess: (next) => {
      queryClient.setQueryData(['clients', 'detail', c.id], next);
      // Siblings' own profiles change too.
      for (const key of [['clients'], ['cover'], ['draft-week'], ['standing-sessions'], ['staff-availability'], ['agreed-schedule']])
        void queryClient.invalidateQueries({ queryKey: key });
      toast.success('Flags saved');
    },
    onError: (err) => {
      // Some of it may have gone through: show what's saved.
      void queryClient.invalidateQueries({ queryKey: ['clients', 'detail', c.id] });
      toast.error(err.message);
    },
  });
  const reset = () => {
    setNotice(c.flags.noticeBeforeChange);
    setDays(c.grouping.sessionDays);
    setDyad(c.dyad);
    setSiblings(c.grouping.siblings);
  };
  const busy = save.isPending;
  const siblingChoices = [...(siblingOptions.data?.clients ?? []), ...c.grouping.siblings].filter((o, i, all) => all.findIndex((x) => x.id === o.id) === i && !siblings.some((s) => s.id === o.id));

  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <Flag className="size-4 text-primary" aria-hidden="true" />
        <HelpTarget help={CLIENTS_HELP.flags}>Flags</HelpTarget>
      </h3>
      <SubHeading>Family</SubHeading>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`fn-${c.id}`} className="min-w-0 font-normal">
          <HelpTarget help={CLIENTS_HELP.noticeBeforeChange}>Give notice before a change</HelpTarget>
        </Label>
        <Switch id={`fn-${c.id}`} className="shrink-0" checked={notice} onCheckedChange={setNotice} disabled={!canEdit || busy} />
      </div>
      <SubHeading>Grouping</SubHeading>
      <div className="space-y-1.5">
        <Label htmlFor={`dy-${c.id}`} className="font-normal">
          <HelpTarget help={CLIENTS_HELP.dyad} current={dyad ?? 'unset'}>
            Can be in a dyad
          </HelpTarget>
        </Label>
        {canEdit ? (
          <Select value={dyad ?? 'unset'} onValueChange={(v) => setDyad(v === 'unset' ? null : (v as DyadSetting))} disabled={busy}>
            <SelectTrigger id={`dy-${c.id}`} data-fill="dyad" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="unset">Not set</SelectItem>
              {DYAD_SETTINGS.map((d) => (
                <SelectItem key={d} value={d}>
                  {DYAD_LABELS[d]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm">{dyad ? DYAD_LABELS[dyad] : <span className="text-muted-foreground">Not set</span>}</p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`sd-${c.id}`} className="font-normal">
          <HelpTarget help={CLIENTS_HELP.sessionDays} current={days ?? 'unset'}>
            Session days
          </HelpTarget>
        </Label>
        {canEdit ? (
          <Select value={days ?? 'unset'} onValueChange={(v) => setDays(v === 'unset' ? null : (v as SessionDays))} disabled={busy}>
            <SelectTrigger id={`sd-${c.id}`} data-fill="sessionDays" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="unset">Not set</SelectItem>
              {SESSION_DAYS.map((d) => (
                <SelectItem key={d} value={d}>
                  {SESSION_DAYS_LABELS[d]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm">{days ? SESSION_DAYS_LABELS[days] : <span className="text-muted-foreground">Not set</span>}</p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`sb-${c.id}`} className="font-normal">
          <HelpTarget help={CLIENTS_HELP.siblings}>Siblings</HelpTarget>
        </Label>
        {siblings.length > 0 ? (
          <NameChips names={siblings} canEdit={canEdit} busy={busy} label={(n) => `Unlink ${n}`} onRemove={(id) => setSiblings(siblings.filter((s) => s.id !== id))} />
        ) : (
          !canEdit && <p className="text-sm text-muted-foreground">None linked</p>
        )}
        {canEdit &&
          (siblingOptions.isError ? (
            <ErrorState message={siblingOptions.error.message} onRetry={() => void siblingOptions.refetch()} />
          ) : !siblingOptions.data ? (
            <Skeleton className="h-9 w-full" />
          ) : (
            <Combobox
              id={`sb-${c.id}`}
              value=""
              options={siblingChoices}
              placeholder="Link a brother or sister"
              onChange={(siblingId) => {
                const picked = siblingChoices.find((o) => o.id === siblingId);
                if (picked) setSiblings([...siblings, picked]);
              }}
              disabled={busy}
            />
          ))}
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          {dirty && !busy && <span className="mr-auto text-xs text-muted-foreground">Not saved yet</span>}
          <Button type="button" variant="outline" size="sm" onClick={reset} disabled={!dirty || busy}>
            Cancel
          </Button>
          <Button type="button" size="sm" onClick={() => save.mutate()} disabled={!dirty || busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Save
          </Button>
        </div>
      )}
    </section>
  );
}

/** A small label that groups fields on the Flags card. */
function SubHeading({ children }: { children: string }) {
  return <p className="pt-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase first-of-type:pt-0">{children}</p>;
}

function NameChips({ names, canEdit, busy, label, onRemove }: { names: Named[]; canEdit: boolean; busy: boolean; label: (name: string) => string; onRemove: (id: string) => void }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {names.map((s) => (
        <li key={s.id} className="flex max-w-full items-center gap-1 rounded-md border py-0.5 pr-0.5 pl-2 text-sm">
          <span className="min-w-0 truncate">{s.name}</span>
          <OpenClientProfile clientId={s.id} name={s.name} />
          {canEdit && (
            <Button variant="ghost" size="icon" className="size-6 shrink-0" aria-label={label(s.name)} disabled={busy} onClick={() => onRemove(s.id)}>
              <X aria-hidden="true" />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function useSetLastDay(c: ClientDetail, onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (lastDay: string | null) => api<ClientDetail>(`/clients/${c.id}/last-day`, { method: 'PUT', body: { lastDay } }),
    onSuccess: (next) => {
      queryClient.setQueryData(['clients', 'detail', c.id], next);
      void queryClient.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast.success(
        !next.lastDay
          ? 'Last day cleared'
          : next.careStatus !== c.careStatus
            ? `Last day saved. Status set to ${CARE_STATUS_LABELS[next.careStatus]}`
            : 'Last day saved',
      );
      onDone?.();
    },
    onError: (err) => toast.error(err.message),
  });
}

function useSetStartDate(c: ClientDetail, onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (startDate: string | null) => api<ClientDetail>(`/clients/${c.id}/start-date`, { method: 'PUT', body: { startDate } }),
    onSuccess: (next) => {
      queryClient.setQueryData(['clients', 'detail', c.id], next);
      void queryClient.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
      toast.success(next.startDate ? 'Start date saved' : 'Start date cleared');
      onDone?.();
    },
    onError: (err) => toast.error(err.message),
  });
}

/** The day the client starts service. */
function StartDateField({ c, canEdit }: { c: ClientDetail; canEdit: boolean }) {
  const [value, setValue] = useState(c.startDate ?? '');
  const save = useSetStartDate(c);
  const dirty = value !== (c.startDate ?? '');
  return (
    <div className="space-y-2 pt-2">
      <Label htmlFor={`sd-${c.id}`} className="flex items-center gap-2">
        <CalendarDays className="size-4 text-primary" aria-hidden="true" />
        <HelpTarget help={CLIENTS_HELP.startDate}>Start date</HelpTarget>
      </Label>
      {canEdit ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (dirty) save.mutate(value || null);
          }}
        >
          <Input id={`sd-${c.id}`} type="date" value={value} max={c.lastDay ?? undefined} onChange={(e) => setValue(e.target.value)} className="w-44 max-md:min-w-0 max-md:flex-1" />
          <Button type="submit" size="sm" disabled={!dirty || save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Save
          </Button>
          {!!c.startDate && (
            <Button type="button" variant="ghost" size="sm" disabled={save.isPending} onClick={() => save.mutate(null)}>
              Clear
            </Button>
          )}
        </form>
      ) : (
        <p className="text-sm">{c.startDate ? formatDate(`${c.startDate}T12:00:00`) : <span className="text-muted-foreground">None</span>}</p>
      )}
    </div>
  );
}

/** The start date, with a pencil that opens a pop-up to set or clear it (the profile's header). */
export function StartDateValue({ c }: { c: ClientDetail }) {
  const canEdit = useCan('clients.edit');
  const [open, setOpen] = useState(false);
  return (
    <span className="flex min-w-0 items-center gap-1 max-md:flex-wrap max-md:gap-y-0">
      <span className="min-w-0 truncate">{c.startDate ? formatDate(`${c.startDate}T12:00:00`) : <span className="text-muted-foreground">None set</span>}</span>
      {canEdit && (
        <Button variant="ghost" size="icon" className="size-6 shrink-0 text-muted-foreground max-md:-my-1.5 max-md:-mr-1" data-fill="startDate" aria-label={c.startDate ? 'Change the start date' : 'Set a start date'} onClick={() => setOpen(true)}>
          <Pencil className="size-3" aria-hidden="true" />
        </Button>
      )}
      {open && <StartDateDialog c={c} onClose={() => setOpen(false)} />}
    </span>
  );
}

function StartDateDialog({ c, onClose }: { c: ClientDetail; onClose: () => void }) {
  const [value, setValue] = useState(c.startDate ?? '');
  const save = useSetStartDate(c, onClose);
  const dirty = value !== (c.startDate ?? '');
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
            <DialogTitle>Start date</DialogTitle>
            <DialogDescription>Recurring sessions start from it, and sessions made ahead automatically never come before it.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`sdd-${c.id}`}>Start date of therapy</Label>
            <Input id={`sdd-${c.id}`} type="date" value={value} max={c.lastDay ?? undefined} onChange={(e) => setValue(e.target.value)} />
          </div>
          <DialogFooter>
            {!!c.startDate && (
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

/** The client's last day of service. The day after it, the app sets them to stopped service. */
function LastDayField({ c, canEdit }: { c: ClientDetail; canEdit: boolean }) {
  const [value, setValue] = useState(c.lastDay ?? '');
  const today = format(new Date(), 'yyyy-MM-dd');
  const save = useSetLastDay(c);
  const dirty = value !== (c.lastDay ?? '');
  const past = dirty && !!value && value < today && c.careStatus !== 'discharged';

  return (
    <div className="space-y-2 pt-2">
      <Label htmlFor={`ld-${c.id}`} className="flex items-center gap-2">
        <CalendarDays className="size-4 text-primary" aria-hidden="true" />
        <HelpTarget help={CLIENTS_HELP.lastDay}>Last day</HelpTarget>
      </Label>
      {canEdit ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (dirty) save.mutate(value || null);
          }}
        >
          <Input id={`ld-${c.id}`} type="date" value={value} onChange={(e) => setValue(e.target.value)} className="w-44 max-md:min-w-0 max-md:flex-1" />
          <Button type="submit" size="sm" disabled={!dirty || save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Save
          </Button>
          {!!c.lastDay && (
            <Button type="button" variant="ghost" size="sm" disabled={save.isPending} onClick={() => save.mutate(null)}>
              Clear
            </Button>
          )}
        </form>
      ) : (
        <p className="text-sm">{c.lastDay ? formatDate(`${c.lastDay}T12:00:00`) : <span className="text-muted-foreground">None</span>}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {past
          ? 'Will change the status to Stopped service when you save: that day has passed.'
          : 'The day after it, the status changes to Stopped service and owners and admins are notified.'}
      </p>
    </div>
  );
}

/** The status as a badge that opens the choices (the profile's header); just the badge without clients.edit. */
export function CareStatusMenu({ c }: { c: ClientDetail }) {
  const canEdit = useCan('clients.edit');
  const save = useSetCareStatus(c);
  return (
    <span className="flex shrink-0 items-center gap-1">
      {canEdit ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={save.isPending}
              aria-label={`Status: ${CARE_STATUS_LABELS[c.careStatus]}. Change it`}
              className="flex items-center gap-0.5 rounded-full text-muted-foreground transition-colors duration-(--dur-fast) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:-my-1.5 pointer-coarse:min-h-9"
            >
              <CareStatusBadge status={c.careStatus} />
              {save.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <ChevronDown className="size-3.5" aria-hidden="true" />}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup value={c.careStatus} onValueChange={(v) => v !== c.careStatus && save.mutate(v as CareStatus)}>
              {CARE_STATUSES.map((s) => (
                <DropdownMenuRadioItem key={s} value={s}>
                  {CARE_STATUS_LABELS[s]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <CareStatusBadge status={c.careStatus} />
      )}
      <HelpTarget help={CLIENTS_HELP.status} current={c.careStatus} label="Status">
        {null}
      </HelpTarget>
    </span>
  );
}

/** The last day, with a pencil that opens a pop-up to set or clear it (the profile's header). */
export function LastDayValue({ c }: { c: ClientDetail }) {
  const canEdit = useCan('clients.edit');
  const [open, setOpen] = useState(false);
  return (
    <span className="flex min-w-0 items-center gap-1 max-md:flex-wrap max-md:gap-y-0">
      <span className="min-w-0 truncate">{c.lastDay ? formatDate(`${c.lastDay}T12:00:00`) : <span className="text-muted-foreground">None set</span>}</span>
      {canEdit && (
        <Button variant="ghost" size="icon" className="size-6 shrink-0 text-muted-foreground max-md:-my-1.5 max-md:-mr-1" aria-label={c.lastDay ? 'Change the last day' : 'Set a last day'} onClick={() => setOpen(true)}>
          <Pencil className="size-3" aria-hidden="true" />
        </Button>
      )}
      {open && <LastDayDialog c={c} onClose={() => setOpen(false)} />}
    </span>
  );
}

function LastDayDialog({ c, onClose }: { c: ClientDetail; onClose: () => void }) {
  const [value, setValue] = useState(c.lastDay ?? '');
  const save = useSetLastDay(c, onClose);
  const dirty = value !== (c.lastDay ?? '');
  const past = dirty && !!value && value < format(new Date(), 'yyyy-MM-dd') && c.careStatus !== 'discharged';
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
            <DialogTitle>Last day</DialogTitle>
            <DialogDescription>The day after it, the status changes to Stopped service and owners and admins are notified.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`ldd-${c.id}`}>Last day of therapy</Label>
            <Input id={`ldd-${c.id}`} type="date" value={value} onChange={(e) => setValue(e.target.value)} />
            {past && <p className="text-xs text-amber-700 dark:text-warning">That day has passed: saving changes the status to Stopped service now.</p>}
          </div>
          <DialogFooter>
            {!!c.lastDay && (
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

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function SessionDate({ iso, empty }: { iso: string | null; empty: string }) {
  if (!iso) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <span>
      {formatDate(iso)} <span className="text-muted-foreground">· {formatRelative(iso)}</span>
    </span>
  );
}

/** One client's details. Each fetch is an audited view, so callers share this cache entry. */
export const clientDetailQuery = (id: string) => ({ queryKey: ['clients', 'detail', id], queryFn: () => api<ClientDetail>(`/clients/${id}`) });

/** The 10 most recent sessions of a client. */
export function RecentSessions({ c }: { c: ClientDetail }) {
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
        <CalendarDays className="size-4 text-primary" aria-hidden="true" />
        <HelpTarget help={CLIENTS_HELP.recentSessions}>Recent sessions</HelpTarget>
      </h3>
      {c.recentSessions.length ? (
        <ul className="divide-y rounded-md border">
          {c.recentSessions.map((s) => (
            <li key={s.id} className="px-3 py-2 text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium">{formatDate(s.startAt)}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{formatDuration(s.durationSeconds)}</span>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {formatTimeRange(s.startAt, s.endAt)}
                {s.serviceName && ` · ${s.serviceName}`}
                {s.staffName && ` · ${s.staffName}`}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No sessions synced for this client.</p>
      )}
    </section>
  );
}

/** Client details beside the table, with the services they take (editable here). */
export function ClientDetailsPane({ id, list, onClose, onOpenProfile }: { id: string; list?: ClientsOrderQuery; onClose: () => void; onOpenProfile: () => void }) {
  const seesMoney = useCan('billing.read');
  const detail = useQuery(clientDetailQuery(id));
  const c = detail.data;

  return (
    <SidePane
      label="Client details"
      icon={<UserRound />}
      title={c ? c.name : 'Client details'}
      description={c ? (c.archived ? 'Archived in Clockify' : `${c.sessionsLastYear.toLocaleString()} sessions in the last 12 months`) : 'Loading…'}
      onClose={onClose}
      footer={
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      }
    >
      {detail.isError ? (
        <ErrorState message={detail.error.message} onRetry={() => void detail.refetch()} />
      ) : !c ? (
        <div className="space-y-4">
          <Skeleton className="h-20 w-full" />
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="sm" className="min-w-0 flex-1" onClick={onOpenProfile}>
              <UserRound aria-hidden="true" />
              View profile
            </Button>
            <OpenClientProfile clientId={c.id} name={c.name} list={list} className="size-8 border" />
          </div>

          <CareStatusSection c={c} />

          <GenderSection c={c} />
          <div className="flex items-center justify-between gap-3 text-sm">
            <HelpTarget help={CLIENTS_HELP.dateOfBirth}>
              <span className="font-medium">Date of birth</span>
            </HelpTarget>
            <BirthDateValue c={c} />
          </div>

          <ClientFlagsSection key={c.id} c={c} />

          <ClientContactsSection clientId={c.id} clientName={c.name} />

          <RecordChats type="client" id={c.id} label={c.name} />

          <NotesSection entityType="client" entityId={c.id} recordName={c.name} />

          <ClientServicesSection c={c} />

          <AgreedScheduleSection client={c} />

          {seesMoney && <PriceGroupSection c={c} />}

          <div>
            <DetailRow icon={<History />} label="Last session">
              <SessionDate iso={c.lastSessionAt} empty="None yet" />
            </DetailRow>
            <DetailRow icon={<CalendarClock />} label="Next session">
              <SessionDate iso={c.nextSessionAt} empty="None booked" />
            </DetailRow>
          </div>

          <RecentSessions c={c} />
        </div>
      )}
    </SidePane>
  );
}
