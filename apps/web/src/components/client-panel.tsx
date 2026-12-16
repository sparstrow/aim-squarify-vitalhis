import { useEffect, useId, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, CalendarDays, CircleDot, Flag, History, Layers, Loader2, MapPin, Stethoscope, UserRound, X } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { CARE_STATUSES, CARE_STATUS_LABELS, type CareStatus, type ClientDetail, type PriceGroupRef, type ServiceReviewAction, type AgreedSchedule, type ClientServiceStaff, type ServicesResponse, isAssistantService, DYAD_LABELS, DYAD_SETTINGS, type DyadSetting, type ClientFlagsUpdate, SESSION_DAYS, SESSION_DAYS_LABELS, type SessionDays, type SiblingOptions } from '@vitalhis/shared';
import { CareStatusBadge } from '@/components/care-status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Combobox, DetailRow } from '@/components/appointment-panel';
import { SidePane } from '@/components/side-pane';
import { ServiceBadge, ServiceLegend, ServiceStateIcon, serviceHint } from '@/components/service-badge';
import { ErrorState } from '@/components/states';
import { AgreedScheduleSection, agreedScheduleKey, useAgreedScheduleQuery } from '@/components/schedule/agreed-schedule';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { PreferredAssistants } from '@/components/schedule/therapist-assistant';
import { ServiceTherapists } from '@/components/service-therapists';
import { CLIENTS_HELP } from '@/components/clients-help';
import { ClientContactsSection } from '@/components/client-contacts';
import { NotesSection } from '@/components/notes/notes-section';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { formatDate, formatDuration, formatMoney, formatRelative, formatTimeRange } from '@/lib/format';
import { useCan } from '@/lib/session';
import { useOpenClientProfile } from '@/lib/client-profile';

export const servicesQuery = {
  queryKey: ['services'],
  queryFn: () => api<ServicesResponse>('/services'),
  staleTime: 5 * 60_000,
};

export const priceGroupsQuery = {
  queryKey: ['price-groups'],
  queryFn: () => api<{ priceGroups: PriceGroupRef[] }>('/price-groups'),
  staleTime: 5 * 60_000,
};

const NO_GROUP = 'none';
const NO_LOCATION = 'none';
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
              <li key={r.serviceId} className="flex items-baseline justify-between gap-2 px-3 py-1.5">
                <span className="truncate">{r.serviceName}</span>
                <span className="shrink-0 tabular-nums">
                  {formatMoney(r.rateCents, r.currency)}
                  {r.groupRateCents !== null && r.groupRateCents !== r.rateCents && (
                    <span className="ml-1 text-xs text-muted-foreground">(group {formatMoney(r.groupRateCents, r.currency)})</span>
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

/** Active, on hold, or discharged. Set here only; Clockify isn't changed. */
export function CareStatusSection({ c }: { c: ClientDetail }) {
  const canEdit = useCan('clients.edit');
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (careStatus: CareStatus) => api<ClientDetail>(`/clients/${c.id}/care-status`, { method: 'PUT', body: { careStatus } }),
    onSuccess: (next) => {
      queryClient.setQueryData(['clients', 'detail', c.id], next);
      void queryClient.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
      toast.success(`Status set to ${CARE_STATUS_LABELS[next.careStatus]}`);
    },
    onError: (err) => toast.error(err.message),
  });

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
      <LastDayField key={`${c.id}-${c.lastDay ?? ''}`} c={c} canEdit={canEdit} />
    </section>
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
      for (const key of [['clients', 'detail'], ['clients', 'sibling-options'], ['cover'], ['draft-week'], ['standing-sessions'], ['staff-availability'], ['agreed-schedule']])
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
        <Label htmlFor={`fn-${c.id}`} className="font-normal">
          <HelpTarget help={CLIENTS_HELP.noticeBeforeChange}>Give notice before a change</HelpTarget>
        </Label>
        <Switch id={`fn-${c.id}`} checked={notice} onCheckedChange={setNotice} disabled={!canEdit || busy} />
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
            <SelectTrigger id={`dy-${c.id}`} className="w-full">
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
            <SelectTrigger id={`sd-${c.id}`} className="w-full">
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
        <div className="flex items-center justify-end gap-2 border-t pt-3">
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
        <li key={s.id} className="flex items-center gap-1 rounded-md border py-0.5 pr-0.5 pl-2 text-sm">
          {s.name}
          {canEdit && (
            <Button variant="ghost" size="icon" className="size-6" aria-label={label(s.name)} disabled={busy} onClick={() => onRemove(s.id)}>
              <X aria-hidden="true" />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The client's last day of service. The day after it, the app sets them to stopped service. */
function LastDayField({ c, canEdit }: { c: ClientDetail; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(c.lastDay ?? '');
  const today = format(new Date(), 'yyyy-MM-dd');
  const save = useMutation({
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
    },
    onError: (err) => toast.error(err.message),
  });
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
          <Input id={`ld-${c.id}`} type="date" value={value} onChange={(e) => setValue(e.target.value)} className="w-44" />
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

/**
 * The services a client takes, as a table with a row per service. With clients.edit services can be
 * added and removed; with schedule.plan each row also has its location (the "different locations per
 * service" switch turns that column on, and then every row needs one), the therapists preferred for it
 * ("Only them" = nobody else should cover it) and whether it needs a therapist assistant. Nothing is
 * saved until `save`: the services first, then the locations, the assistant switches and the therapists. `body` is the card's content; `save` / `reset` / `dirty` / `canSave` drive the buttons.
 */
export function useClientServicesEditor(id: string, c: ClientDetail | undefined) {
  const canEdit = useCan('clients.edit');
  const canPlan = useCan('schedule.plan');
  const queryClient = useQueryClient();
  const fieldId = useId();
  const locId = useId();
  const services = useQuery({ ...servicesQuery, enabled: canEdit });
  const agreed = useAgreedScheduleQuery(canEdit && canPlan ? id : null);
  const schedule = agreed.data;

  const saved = useMemo(() => c?.services.map((s) => s.id) ?? [], [c]);
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => setPicked(saved), [saved]);
  const servicesDirty = !!c && !sameSet(picked, saved);

  // Locations per service: the draft, starting from what the agreed schedule says.
  const placed = schedule?.serviceLocations;
  const savedLocOn = placed?.enabled ?? false;
  const savedLocs = useMemo(() => Object.fromEntries((placed?.services ?? []).map((s) => [s.serviceId, s.locationId])) as Record<string, string | null>, [placed]);
  const savedAssist = useMemo(() => schedule?.assistant.serviceIds ?? [], [schedule]);
  const [locOn, setLocOn] = useState(false);
  // Only what was picked in this draft; undefined = not answered yet, null = "no fixed location".
  const [locs, setLocs] = useState<Record<string, string | null>>({});
  const [assistOn, setAssistOn] = useState<string[]>([]);
  const savedStaff = useMemo(() => schedule?.serviceStaff ?? [], [schedule]);
  const [staffRows, setStaffRows] = useState<ClientServiceStaff[]>([]);
  useEffect(() => setStaffRows(savedStaff), [savedStaff]);
  useEffect(() => {
    setLocOn(savedLocOn);
    setLocs({});
  }, [savedLocOn, savedLocs]);
  useEffect(() => setAssistOn(savedAssist), [savedAssist]);
  const locationOf = (serviceId: string): string | null | undefined => {
    if (serviceId in locs) return locs[serviceId];
    if (savedLocs[serviceId]) return savedLocs[serviceId];
    // Already switched on and saved without one: that was a choice.
    return savedLocOn && saved.includes(serviceId) ? null : undefined;
  };

  // Active services, plus any this client already has that went inactive (they may stay).
  const options = useMemo(() => {
    const all = services.data?.services ?? c?.services ?? [];
    // Client services only; internal hours (admin, IT) aren't something a client takes.
    return all.filter((s) => (s.active && s.kind === 'client') || saved.includes(s.id)).map((s) => ({ id: s.id, name: s.active ? s.name : `${s.name} (no longer offered)` }));
  }, [services.data, c, saved]);

  // The rows, in the picker's order. The assistant goes where the session is, so its own service has
  // no location and never "needs an assistant".
  const rows = options.filter((o) => picked.includes(o.id)).map((o) => ({ ...o, plain: isAssistantService(o.name) }));
  const placeable = rows.filter((r) => !r.plain);
  const missing = locOn ? placeable.filter((r) => locationOf(r.id) === undefined) : [];
  const locDirty = !!placed && (locOn !== savedLocOn || (locOn && placeable.some((r) => (locationOf(r.id) ?? null) !== (savedLocs[r.id] ?? null))));
  const assistNow = assistOn.filter((sid) => placeable.some((r) => r.id === sid));
  const assistDirty = !!schedule && !sameSet(assistNow, savedAssist.filter((sid) => placeable.some((r) => r.id === sid)));
  const onPlaceable = (r: ClientServiceStaff) => placeable.some((p) => p.id === r.serviceId);
  const staffNow = staffRows.filter(onPlaceable);
  const staffKey = (r: ClientServiceStaff) => `${r.serviceId}|${r.staffId}|${r.keep}|${r.note ?? ''}`;
  const staffDirty = !!schedule && !sameSet(staffNow.map(staffKey), savedStaff.filter(onPlaceable).map(staffKey));
  const dirty = servicesDirty || locDirty || assistDirty || staffDirty;
  const noPlaces = locOn && !!placed && placed.options.length === 0;
  const canSave = dirty && missing.length === 0 && !noPlaces;

  const save = useMutation({
    mutationFn: async () => {
      let next: ClientDetail | null = null;
      let latest: AgreedSchedule | null = null;
      if (servicesDirty) next = await api<ClientDetail>(`/clients/${id}/services`, { method: 'PUT', body: { serviceIds: picked } });
      if (locDirty) {
        latest = await api<AgreedSchedule>(`/clients/${id}/service-locations`, {
          method: 'PUT',
          body: { enabled: locOn, locations: locOn ? placeable.map((r) => ({ serviceId: r.id, locationId: locationOf(r.id) ?? null })) : [] },
        });
      }
      if (assistDirty) latest = await api<AgreedSchedule>(`/clients/${id}/assistant-services`, { method: 'PUT', body: { serviceIds: assistNow } });
      if (staffDirty) latest = await api<AgreedSchedule>(`/clients/${id}/service-staff`, { method: 'PUT', body: { rows: staffNow } });
      return { next, latest };
    },
    onSuccess: ({ next, latest }) => {
      if (next) queryClient.setQueryData(['clients', 'detail', id], next);
      if (latest) queryClient.setQueryData(agreedScheduleKey(id), latest);
      // Only the services changed: the agreed schedule lists them too.
      else if (next) void queryClient.invalidateQueries({ queryKey: agreedScheduleKey(id) });
      if (locDirty) void queryClient.invalidateQueries({ queryKey: ['appointment-services'] });
      if (assistDirty) for (const key of [['draft-week'], ['appointments'], ['appointment-assistant-options']]) void queryClient.invalidateQueries({ queryKey: key });
      if (staffDirty) {
        // The header chips and every warning that reads who is kept.
        void queryClient.invalidateQueries({ queryKey: ['clients', 'detail', id] });
        for (const key of [['cover'], ['draft-week'], ['standing-sessions'], ['agreed-schedule', id]]) void queryClient.invalidateQueries({ queryKey: key });
      }
      // Refresh the list, not this detail (a refetch would log another view).
      void queryClient.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
      toast.success('Services saved');
    },
    onError: (err) => {
      // Part of it may have gone through: show what is saved.
      void queryClient.invalidateQueries({ queryKey: agreedScheduleKey(id) });
      toast.error(err.message);
    },
  });

  const review = useMutation({
    mutationFn: ({ serviceId, action }: { serviceId: string; action: ServiceReviewAction['action'] }) =>
      api<ClientDetail>(`/clients/${id}/services/${serviceId}/review`, { method: 'POST', body: { action } }),
    onSuccess: (next, { action }) => {
      queryClient.setQueryData(['clients', 'detail', id], next);
      void queryClient.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast.success(action === 'remove' ? 'Service removed' : 'Service kept');
    },
    onError: (err) => toast.error(err.message),
  });
  const linked = (sid: string) => c?.services.find((s) => s.id === sid);

  // Columns: service | location (when switched on) | assistant | remove.
  const showPlan = canEdit && canPlan && !!schedule;
  const cols = !showPlan ? '1fr 2rem' : locOn ? 'minmax(0,1.4fr) minmax(0,1.2fr) minmax(0,1.3fr) 5rem 5rem 2rem' : 'minmax(0,1.6fr) minmax(0,1.5fr) 5rem 5rem 2rem';
  const nameOf = (staffId: string) => schedule?.staff.find((s) => s.id === staffId)?.name ?? 'Former staff';
  const staffFor = (serviceId: string) => staffRows.filter((r) => r.serviceId === serviceId);
  const keepOnFor = (serviceId: string) => staffFor(serviceId).some((r) => r.keep);
  const addable = (serviceId: string) =>
    (schedule?.staff ?? []).filter(
      (s) => s.serviceIds.includes(serviceId) && !staffFor(serviceId).some((r) => r.staffId === s.id) && !schedule!.excludedStaffIds.includes(s.id) && s.bookingStatus !== 'not_bookable',
    );
  const assistCount = assistNow.length;
  const busy = save.isPending;
  const unpicked = options.filter((o) => !picked.includes(o.id));

  const body = c ? (
    <section className="@container space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={fieldId} className="flex items-center gap-2">
          <Stethoscope className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={CLIENTS_HELP.servicesTaken}>Services</HelpTarget>
        </Label>
        {canEdit &&
          (services.isError ? (
            <ErrorState message={services.error.message} onRetry={() => void services.refetch()} />
          ) : (
            <div className="w-full @md:w-56">
              <Combobox
                id={fieldId}
                value=""
                options={unpicked}
                placeholder={services.isPending ? 'Loading services…' : 'Add a service'}
                onChange={(sid) => setPicked([...picked, sid])}
                disabled={services.isPending || busy || unpicked.length === 0}
              />
            </div>
          ))}
      </div>

      {!canEdit ? (
        c.services.length ? (
          <div className="flex flex-wrap gap-1">
            {c.services.map((s) => (
              <ServiceBadge key={s.id} service={s} className="max-w-full" />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">None picked yet.</p>
        )
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No services yet. Add the therapy services this client takes.</p>
      ) : (
        <div className="overflow-hidden rounded-md border">
          <div className="hidden items-center gap-3 bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground @2xl:grid" style={{ gridTemplateColumns: cols }}>
            <span>Service</span>
            {showPlan && locOn && <span>Location</span>}
            {showPlan && (
              <span>
                <HelpTarget help={SCHEDULE_HELP.preferredStaff}>Therapists</HelpTarget>
              </span>
            )}
            {showPlan && (
              <span>
                <HelpTarget help={CLIENTS_HELP.keepTherapist}>Only them</HelpTarget>
              </span>
            )}
            {showPlan && (
              <span>
                <HelpTarget help={SCHEDULE_HELP.therapistAssistant}>Assistant</HelpTarget>
              </span>
            )}
            <span />
          </div>
          <ul className="divide-y">
            {rows.map((r) => {
              const l = linked(r.id);
              const loc = locationOf(r.id);
              return (
                <li
                  key={r.id}
                  className={cn('relative grid items-center gap-x-3 gap-y-2 px-3 py-2.5 text-sm @2xl:[grid-template-columns:var(--cols)]', l?.needsReview && 'bg-warning/10')}
                  style={{ '--cols': cols } as React.CSSProperties}
                >
                  <div className="min-w-0">
                    <span className="flex items-center gap-1.5 font-medium" title={l ? serviceHint(l) : undefined}>
                      {l && <ServiceStateIcon service={l} />}
                      <span className="truncate">{r.name}</span>
                    </span>
                    {l?.needsReview && (
                      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-amber-800 dark:text-warning">
                        <HelpTarget help={CLIENTS_HELP.serviceReview}>Needs review</HelpTarget>
                        <Button size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={review.isPending} onClick={() => review.mutate({ serviceId: r.id, action: 'keep' })}>
                          Keep
                        </Button>
                        <Button size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={review.isPending} onClick={() => review.mutate({ serviceId: r.id, action: 'remove' })}>
                          Remove
                        </Button>
                      </span>
                    )}
                  </div>
                  {showPlan && locOn && (
                    <div className="min-w-0 @2xl:order-none">
                      {r.plain ? (
                        <span className="text-xs text-muted-foreground">Goes where the session is</span>
                      ) : (
                        <>
                          <Label htmlFor={`${locId}-${r.id}`} className="mb-1 block text-xs font-normal text-muted-foreground @2xl:sr-only">
                            Location
                          </Label>
                          <Select
                            value={loc === undefined ? '' : (loc ?? NO_LOCATION)}
                            disabled={busy}
                            onValueChange={(v) => setLocs({ ...locs, [r.id]: v === NO_LOCATION ? null : v })}
                          >
                            <SelectTrigger id={`${locId}-${r.id}`} className="w-full" aria-invalid={loc === undefined}>
                              <SelectValue placeholder="Pick a location" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NO_LOCATION}>No fixed location</SelectItem>
                              <SelectSeparator />
                              {placed?.options.map((o) => (
                                <SelectItem key={o.id} value={o.id}>
                                  {o.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </>
                      )}
                    </div>
                  )}
                  {showPlan && (
                    <div className="min-w-0">
                      {r.plain ? null : (
                        <>
                          <span className="mb-1 block text-xs text-muted-foreground @2xl:sr-only">Therapists</span>
                          <ServiceTherapists
                            id={`${locId}-t-${r.id}`}
                            service={r.name}
                            therapists={staffFor(r.id).map((s) => ({ staffId: s.staffId, name: nameOf(s.staffId), note: s.note }))}
                            options={addable(r.id).map((s) => ({ id: s.id, name: s.name }))}
                            disabled={busy}
                            onAdd={(staffId) => setStaffRows([...staffRows, { serviceId: r.id, staffId, keep: keepOnFor(r.id), note: null }])}
                            onRemove={(staffId) => setStaffRows(staffRows.filter((s) => !(s.serviceId === r.id && s.staffId === staffId)))}
                            onNote={(staffId, note) => setStaffRows(staffRows.map((s) => (s.serviceId === r.id && s.staffId === staffId ? { ...s, note } : s)))}
                          />
                        </>
                      )}
                    </div>
                  )}
                  {showPlan && (
                    <div className="flex items-center gap-2">
                      {r.plain ? null : (
                        <>
                          <Switch
                            id={`${locId}-k-${r.id}`}
                            checked={keepOnFor(r.id)}
                            disabled={busy || staffFor(r.id).length === 0}
                            aria-label={`Only the therapists listed for ${r.name}`}
                            onCheckedChange={(on) => setStaffRows(staffRows.map((s) => (s.serviceId === r.id ? { ...s, keep: on } : s)))}
                          />
                          <Label htmlFor={`${locId}-k-${r.id}`} className="text-xs font-normal text-muted-foreground @2xl:sr-only">
                            Only them (nobody else covers)
                          </Label>
                        </>
                      )}
                    </div>
                  )}
                  {showPlan && (
                    <div className="flex items-center gap-2">
                      {r.plain ? null : (
                        <>
                          <Switch
                            id={`${locId}-a-${r.id}`}
                            checked={assistOn.includes(r.id)}
                            disabled={busy}
                            aria-label={`${r.name} needs a therapist assistant`}
                            onCheckedChange={(on) => setAssistOn(on ? [...new Set([...assistOn, r.id])] : assistOn.filter((x) => x !== r.id))}
                          />
                          <Label htmlFor={`${locId}-a-${r.id}`} className="text-xs font-normal text-muted-foreground @2xl:sr-only">
                            Needs an assistant
                          </Label>
                        </>
                      )}
                    </div>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 justify-self-end text-muted-foreground hover:text-destructive @max-2xl:absolute @max-2xl:top-2 @max-2xl:right-2"
                    aria-label={`Remove ${r.name}`}
                    disabled={busy}
                    onClick={() => setPicked(picked.filter((x) => x !== r.id))}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {showPlan && placed && (
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${locId}-on`} className="flex items-center gap-2 font-normal">
            <MapPin className="size-4 text-primary" aria-hidden="true" />
            <HelpTarget help={SCHEDULE_HELP.serviceLocations}>Different locations per service</HelpTarget>
          </Label>
          <Switch id={`${locId}-on`} checked={locOn} onCheckedChange={setLocOn} disabled={busy} />
        </div>
      )}
      {showPlan && locOn && noPlaces && <p className="text-sm text-muted-foreground">No locations yet. Add them on the Locations page, or switch this off.</p>}
      {showPlan && missing.length > 0 && !noPlaces && (
        <p className="text-xs text-destructive">Pick a location for {missing.length === 1 ? 'the service' : 'each service'} above to save (No fixed location for in-home or online), or switch this off.</p>
      )}

      {showPlan && schedule && (assistCount > 0 || schedule.assistant.preferred.length > 0) && (
        <div className="border-t pt-3">
          <PreferredAssistants clientId={id} schedule={schedule} onSaved={(next) => queryClient.setQueryData(agreedScheduleKey(id), next)} />
        </div>
      )}

      <ServiceLegend />
      <p className="text-xs text-muted-foreground">Used for scheduling. Kept in VitalHIS only; Clockify isn’t changed.</p>
    </section>
  ) : null;

  return {
    canEdit,
    body,
    dirty,
    canSave,
    saving: busy,
    save: () => save.mutate(),
    reset: () => {
      setPicked(saved);
      setLocOn(savedLocOn);
      setLocs({});
      setAssistOn(savedAssist);
    },
  };
}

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
export function ClientDetailsPane({ id, onClose }: { id: string; onClose: () => void }) {
  const canEdit = useCan('clients.edit');
  const seesMoney = useCan('billing.read');
  const openProfile = useOpenClientProfile();
  const detail = useQuery(clientDetailQuery(id));
  const c = detail.data;
  const editor = useClientServicesEditor(id, c);

  return (
    <SidePane
      label="Client details"
      icon={<UserRound />}
      title={c ? c.name : 'Client details'}
      description={c ? (c.archived ? 'Archived in Clockify' : `${c.sessionsLastYear.toLocaleString()} sessions in the last 12 months`) : 'Loading…'}
      onClose={onClose}
      footer={
        canEdit && c ? (
          <>
            <Button variant="outline" onClick={editor.reset} disabled={!editor.dirty || editor.saving}>
              Reset
            </Button>
            <Button onClick={editor.save} disabled={!editor.canSave || editor.saving}>
              {editor.saving && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save services
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        )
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
          <Button variant="outline" size="sm" className="w-full" onClick={() => openProfile(c.id)}>
            <UserRound aria-hidden="true" />
            View profile
          </Button>

          <CareStatusSection c={c} />

          <ClientFlagsSection key={c.id} c={c} />

          <ClientContactsSection clientId={c.id} clientName={c.name} />

          <NotesSection entityType="client" entityId={c.id} recordName={c.name} />

          {editor.body}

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
