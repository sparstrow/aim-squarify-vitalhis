import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronsUpDown, X } from 'lucide-react';
import { toast } from 'sonner';
import { needsSwitch, notEnded, type LinkedService, type ServiceReviewAction, type ServicesPreview, type StaffMember, type StaffServicesUpdate } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { HelpTarget } from '@/components/help/help-target';
import { servicesQuery } from '@/components/client-panel';
import { SwitchDialog, caseloadQuery, dayAfter, dayText } from '@/components/caseload/switch-dialog';
import { ServiceBadgeList, ServiceLegend, ServiceReviewList, ServiceStateIcon, serviceHint } from '@/components/service-badge';
import { useReplaceMember } from '@/components/staff-panel';
import { ErrorState } from '@/components/states';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { STAFF_HELP } from './help';
import { outsideText, outsideTotal, useSessionsOutside } from './hours-outside';
import { todayIso } from './time-off';

/**
 * Services a therapist offers: kept by hand, each with an optional first and last day. Shared by the
 * profile's Services tab, the side pane and the Staff table's cell.
 */

type ServicePick = { id: string; startsOn: string | null; endsOn: string | null };
const picksOf = (services: readonly LinkedService[]): ServicePick[] => services.map((s) => ({ id: s.id, startsOn: s.startsOn, endsOn: s.endedOn }));
const day = (iso: string) => formatDate(`${iso}T12:00:00`);

/** Services to pick from: client services still offered in Clockify, plus any already on the list. */
function optionsFor(member: StaffMember, all: readonly { id: string; name: string; kind: string; active: boolean }[] | undefined) {
  const live = (all ?? []).filter((s) => s.kind === 'client' && s.active).map((s) => ({ id: s.id, name: s.name }));
  return [...live, ...member.services.filter((m) => !live.some((s) => s.id === m.id)).map((s) => ({ id: s.id, name: s.name }))];
}

/**
 * Save the whole list. First looks up the sessions it would leave without an offered service and asks
 * when there are any; resolves to null when they'd rather go back.
 */
function useSaveServices(member: StaffMember) {
  const queryClient = useQueryClient();
  const replaceMember = useReplaceMember();
  const outside = useSessionsOutside(member.name, todayIso(), 'services');
  const canPlan = useCan('schedule.plan');
  const [ending, setEnding] = useState<Ending[]>([]);
  const save = useMutation({
    mutationFn: async (services: ServicePick[]) => {
      const url = `/staff/${member.id}/services`;
      const body: StaffServicesUpdate = { services };
      const preview = await api<ServicesPreview>(`${url}?preview=true`, { method: 'PUT', body });
      if (outsideTotal(preview) > 0 && !(await outside.ask(preview))) return null;
      return { member: await api<StaffMember>(url, { method: 'PUT', body }), left: preview };
    },
    onSuccess: (saved) => {
      if (!saved) return;
      replaceMember(saved.member);
      // Session warnings and the pickers follow the list.
      for (const queryKey of [['appointments'], ['appointment-services'], ['standing-sessions'], ['agreed-schedule'], ['draft-week'], ['staff-availability'], ['notifications'], ['staff', 'caseload']])
        void queryClient.invalidateQueries({ queryKey });
      // A service that stops: its regular clients need someone else from the day after.
      const was = new Map(notEnded(member.services, todayIso()).map((s) => [s.id, s]));
      const now = new Map(saved.member.services.map((s) => [s.id, s]));
      if (canPlan)
        setEnding(
          [...was.values()].flatMap((s): Ending[] => {
            const next = now.get(s.id);
            if (next && (!next.endedOn || next.endedOn === s.endedOn)) return [];
            return [{ serviceId: s.id, name: s.name, from: next?.endedOn && next.endedOn >= todayIso() ? dayAfter(next.endedOn) : todayIso() }];
          }),
        );
      const total = outsideTotal(saved.left);
      toast.success(`Saved services for ${member.name}`, total > 0 ? { description: `${outsideText(saved.left)} for a service they don’t offer then: marked with a warning.` } : undefined);
    },
    onError: (err) => toast.error(err.message),
  });
  return {
    save,
    dialog: (
      <>
        {outside.dialog}
        {ending.length > 0 && <HandOverClients staffId={member.id} name={member.name} ending={ending} onClose={() => setEnding([])} />}
      </>
    ),
  };
}

/** A service that stops, and the first day without it. */
interface Ending {
  serviceId: string;
  name: string;
  from: string;
}

/** After a service was ended or removed: the regular clients who still have this therapist for it, with the switch. Nothing to show = no pop-up. */
function HandOverClients({ staffId, name, ending, onClose }: { staffId: string; name: string; ending: Ending[]; onClose: () => void }) {
  const caseload = useQuery({ ...caseloadQuery(staffId), refetchOnMount: 'always' });
  const [switching, setSwitching] = useState<Ending | null>(null);
  const rows = caseload.isFetchedAfterMount ? (caseload.data?.rows.filter(needsSwitch) ?? []) : [];
  const list = ending.map((e) => ({ ...e, clients: rows.filter((r) => r.serviceId === e.serviceId) })).filter((e) => e.clients.length);
  if (switching) return <SwitchDialog staffId={staffId} from={switching.from} only={(r) => r.serviceId === switching.serviceId && needsSwitch(r)} onClose={() => setSwitching(null)} />;
  if (!list.length) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={STAFF_HELP.serviceHandOver}>Clients who need someone else</HelpTarget>
          </DialogTitle>
          <DialogDescription>The services are saved. These regular clients still have {name}.</DialogDescription>
        </DialogHeader>
        <ul className="max-h-[50vh] space-y-3 overflow-y-auto">
          {list.map((e) => (
            <li key={e.serviceId} className="space-y-2 rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{e.name}</span>
                <Button size="sm" onClick={() => setSwitching(e)}>
                  Switch from {dayText(e.from)}
                </Button>
              </div>
              <p className="text-muted-foreground">{e.clients.map((c) => c.clientName).join(', ')}</p>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Later
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Staff table cell ───

/** Services this staff member offers now or later. Picks are saved when the list closes; dates are set on the profile. */
export function ServicesCell({ member, canEdit }: { member: StaffMember; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const services = useQuery({ ...servicesQuery, enabled: canEdit && open });
  const { save, dialog } = useSaveServices(member);
  const shown = notEnded(member.services, todayIso());
  const title = shown.map((s) => s.name).join(', ') || undefined;
  if (!canEdit) {
    return (
      <span className="block" title={title}>
        <ServiceBadgeList services={shown} max={2} />
      </span>
    );
  }
  const current = shown.map((s) => s.id);
  const onOpenChange = (next: boolean) => {
    if (next) setDraft(current);
    else if (draft.length !== current.length || draft.some((id) => !current.includes(id))) {
      // Ended services stay on the list as they were, unless picked again.
      const kept = picksOf(member.services).filter((p) => (current.includes(p.id) ? draft.includes(p.id) : !draft.includes(p.id)));
      save.mutate([...kept, ...draft.filter((id) => !kept.some((k) => k.id === id)).map((id) => ({ id, startsOn: null, endsOn: null }))]);
    }
    setOpen(next);
  };
  const toggle = (id: string) => setDraft((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));
  return (
    <>
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-full justify-between gap-1 px-1.5 font-normal"
            disabled={save.isPending}
            title={title}
            aria-label={`Services offered by ${member.name}`}
          >
            <ServiceBadgeList services={shown} max={2} />
            <ChevronsUpDown className="shrink-0 text-muted-foreground" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-0" align="start">
          <Command>
            <CommandInput placeholder="Search services…" />
            <CommandList>
              {services.isPending ? (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">Loading services…</p>
              ) : services.isError ? (
                <p className="px-3 py-6 text-center text-sm text-destructive">Couldn’t load services.</p>
              ) : (
                <>
                  <CommandEmpty>No match.</CommandEmpty>
                  <CommandGroup>
                    {optionsFor(member, services.data.services).map((o) => (
                      <CommandItem key={o.id} value={`${o.name} ${o.id}`} onSelect={() => toggle(o.id)}>
                        <Check className={cn(draft.includes(o.id) ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                        {o.name}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </>
              )}
            </CommandList>
          </Command>
          <p className="border-t px-3 py-2 text-xs text-muted-foreground">Saved when you close this list. Set dates on their profile.</p>
        </PopoverContent>
      </Popover>
      {dialog}
    </>
  );
}

// ─── Services tab and side pane ───

/** The list being edited, saved together; also the per-service review (keep / remove). */
export function useServicesEditor(member: StaffMember, canEdit: boolean) {
  const replaceMember = useReplaceMember();
  const queryClient = useQueryClient();
  const services = useQuery({ ...servicesQuery, enabled: canEdit });
  const { save, dialog } = useSaveServices(member);

  const saved = picksOf(member.services);
  const savedKey = JSON.stringify(saved);
  const [picked, setPicked] = useState<ServicePick[]>(saved);
  // A save from the table cell (or here) resets the list to what is stored.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setPicked(saved), [savedKey]);
  const byId = (a: ServicePick, b: ServicePick) => a.id.localeCompare(b.id);
  const dirty = JSON.stringify([...picked].sort(byId)) !== JSON.stringify([...saved].sort(byId));
  const invalid = picked.some((p) => p.startsOn && p.endsOn && p.startsOn > p.endsOn);

  const review = useMutation({
    mutationFn: ({ serviceId, action }: { serviceId: string; action: ServiceReviewAction['action'] }) =>
      api<StaffMember>(`/staff/${member.id}/services/${serviceId}/review`, { method: 'POST', body: { action } }),
    onSuccess: (updated, { action }) => {
      replaceMember(updated);
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast.success(action === 'remove' ? 'Service removed' : 'Service kept');
    },
    onError: (err) => toast.error(err.message),
  });
  return {
    member,
    canEdit,
    services,
    options: optionsFor(member, services.data?.services),
    picked,
    setPicked,
    dirty,
    canSave: dirty && !invalid && !save.isPending,
    reset: () => setPicked(saved),
    save: () => save.mutate(picked),
    saving: save.isPending,
    review,
    dialog,
  };
}
export type ServicesEditor = ReturnType<typeof useServicesEditor>;

/** "From Jan 15, 2027", "Until…", "Ended…": where today falls in the dates. */
function DatesBadge({ p, today }: { p: ServicePick; today: string }) {
  if (p.endsOn && p.endsOn < today) return <Badge variant="outline" className="font-normal text-muted-foreground">Ended {day(p.endsOn)}</Badge>;
  if (p.startsOn && p.startsOn > today) return <Badge variant="outline" className="border-primary/40 font-normal text-primary">From {day(p.startsOn)}</Badge>;
  if (p.endsOn) return <Badge variant="outline" className="border-warning/50 font-normal text-amber-800 dark:text-warning">Until {day(p.endsOn)}</Badge>;
  return null;
}

/** Services offered: each with its dates, services to review, and the legend. */
export function ServicesEditorBody({ editor, id, onClients }: { editor: ServicesEditor; id: string; /** Opens a service's clients (profile only). */ onClients?: (serviceId: string) => void }) {
  const { member, canEdit, services, options, picked, setPicked, saving, review } = editor;
  const [adding, setAdding] = useState(false);
  const today = todayIso();
  const canPlan = useCan('schedule.plan');
  const caseload = useQuery({ ...caseloadQuery(member.id), enabled: canPlan && !!onClients });
  const regular = (sid: string) => new Set(caseload.data?.rows.filter((r) => r.serviceId === sid && r.group === 'regular').map((r) => r.clientId)).size;
  const name = (sid: string) => options.find((o) => o.id === sid)?.name ?? 'Unknown service';
  const ended = (p: ServicePick) => !!p.endsOn && p.endsOn < today;
  const change = (sid: string, patch: Partial<ServicePick>) => setPicked((list) => list.map((p) => (p.id === sid ? { ...p, ...patch } : p)));
  // Where each row sits follows the saved dates, so a row doesn't jump while its date is typed.
  const wasEnded = (p: ServicePick) => {
    const s = member.services.find((x) => x.id === p.id);
    return s ? !!s.endedOn && s.endedOn < today : false;
  };
  const rows = [...picked].sort((a, b) => Number(wasEnded(a)) - Number(wasEnded(b)) || name(a.id).localeCompare(name(b.id)));
  const left = options.filter((o) => !picked.some((p) => p.id === o.id));

  return (
    <>
      {canEdit &&
        (services.isError ? (
          <ErrorState message={services.error.message} onRetry={() => void services.refetch()} />
        ) : (
          <Popover open={adding} onOpenChange={setAdding}>
            <PopoverTrigger asChild>
              <Button id={id} data-fill="services" variant="outline" role="combobox" aria-expanded={adding} className="w-full justify-between font-normal" disabled={services.isPending || saving}>
                <span className="text-muted-foreground">{services.isPending ? 'Loading services…' : 'Add a service'}</span>
                <ChevronsUpDown className="text-muted-foreground" aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
              <Command>
                <CommandInput placeholder="Search services…" />
                <CommandList>
                  <CommandEmpty>{left.length ? 'No match.' : 'Every service is on the list.'}</CommandEmpty>
                  <CommandGroup>
                    {left.map((o) => (
                      <CommandItem key={o.id} value={`${o.name} ${o.id}`} onSelect={() => setPicked((list) => [...list, { id: o.id, startsOn: null, endsOn: null }])}>
                        {o.name}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        ))}
      {rows.length ? (
        <ul className="divide-y rounded-md border">
          {rows.map((p) => (
            <ServiceRow
              key={p.id}
              p={p}
              name={name(p.id)}
              service={member.services.find((s) => s.id === p.id)}
              today={today}
              ended={ended(p)}
              canEdit={canEdit}
              disabled={saving}
              clients={onClients && caseload.data ? { n: regular(p.id), open: () => onClients(p.id) } : null}
              onChange={(patch) => change(p.id, patch)}
              onRemove={() => setPicked((list) => list.filter((x) => x.id !== p.id))}
            />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">None listed. Add the ones they offer, so they’re suggested when booking.</p>
      )}
      <ServiceReviewList
        services={member.services}
        canEdit={canEdit}
        pendingId={review.isPending ? (review.variables?.serviceId ?? null) : null}
        onReview={(serviceId, action) => review.mutate({ serviceId, action })}
      />
      <ServiceLegend />
      <p className="text-xs text-muted-foreground">Kept in VitalHIS only; Clockify isn’t changed, and sessions never change this list.</p>
      {editor.dialog}
    </>
  );
}

function ServiceRow(props: {
  p: ServicePick;
  name: string;
  service: LinkedService | undefined;
  today: string;
  ended: boolean;
  canEdit: boolean;
  disabled: boolean;
  clients: { n: number; open: () => void } | null;
  onChange: (patch: Partial<ServicePick>) => void;
  onRemove: () => void;
}) {
  const { p, name, service, today, ended, canEdit, disabled, clients, onChange, onRemove } = props;
  const ids = useId();
  const wrong = !!p.startsOn && !!p.endsOn && p.startsOn > p.endsOn;
  return (
    <li className={cn('space-y-2 px-3 py-2.5 text-sm', ended && 'bg-muted/40')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn('font-medium break-words', ended && 'text-muted-foreground')}>{name}</span>
            <DatesBadge p={p} today={today} />
          </p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground" title={service && serviceHint(service)}>
            {service && <ServiceStateIcon service={service} />}
            {!service
              ? 'Not saved yet'
              : service.sessions
                ? `${service.sessions.toLocaleString()} ${service.sessions === 1 ? 'session' : 'sessions'}, last one ${service.lastSessionAt ? formatDate(service.lastSessionAt) : 'not known'}`
                : 'No sessions yet'}
            {!!clients?.n && (
              <>
                {' · '}
                <button type="button" className="rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={clients.open}>
                  {clients.n} regular {clients.n === 1 ? 'client' : 'clients'}
                </button>
              </>
            )}
          </p>
        </div>
        {canEdit && (
          <Button variant="ghost" size="icon" className="-mt-1 -mr-1.5 size-7 shrink-0 text-muted-foreground" disabled={disabled} onClick={onRemove} aria-label={`Remove ${name}`} title="Remove from the list">
            <X />
          </Button>
        )}
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="flex items-center gap-2">
            <label htmlFor={`${ids}-from`} className="text-xs text-muted-foreground">
              First day
            </label>
            <Input id={`${ids}-from`} type="date" className="h-8 w-38" value={p.startsOn ?? ''} disabled={disabled} onChange={(e) => onChange({ startsOn: e.target.value || null })} />
          </span>
          <span className="flex items-center gap-2">
            <HelpTarget help={STAFF_HELP.serviceDates} label="First and last day">
              <label htmlFor={`${ids}-to`} className="text-xs text-muted-foreground">
                Last day
              </label>
            </HelpTarget>
            <Input
              id={`${ids}-to`}
              type="date"
              className="h-8 w-38"
              min={p.startsOn ?? undefined}
              value={p.endsOn ?? ''}
              disabled={disabled}
              aria-invalid={wrong}
              aria-describedby={wrong ? `${ids}-wrong` : undefined}
              onChange={(e) => onChange({ endsOn: e.target.value || null })}
            />
          </span>
          {wrong && (
            <p id={`${ids}-wrong`} className="text-xs text-destructive" role="alert">
              The last day can’t be before the first.
            </p>
          )}
        </div>
      )}
    </li>
  );
}
