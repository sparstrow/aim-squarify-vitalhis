import { useId, useState, type CSSProperties, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Loader2, Lock, MapPin, MessageSquare, Pencil, Plus, Stethoscope, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { PREFERRED_NOTE_MAX, isAssistantService, type AgreedSchedule, type ClientDetail, type ServiceReviewAction, type ServicesResponse } from '@vitalhis/shared';
import { useNameRules } from '@/lib/clinic-settings';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Combobox } from '@/components/appointment-panel';
import { Switch } from '@/components/ui/switch';
import { CLIENTS_HELP } from '@/components/clients-help';
import { HelpTarget } from '@/components/help/help-target';
import { OpenStaffProfile, PROFILE_BUTTON_IN_BADGE } from '@/components/open-profile-button';
import { agreedScheduleKey, saveAgreedSchedule, useAgreedScheduleQuery } from '@/components/schedule/agreed-schedule';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { PreferredAssistants } from '@/components/schedule/therapist-assistant';
import { dayText } from '@/components/caseload/switch-dialog';
import { ServiceHoldLine } from '@/components/service-hold';
import { ServiceBadge, ServiceLegend, ServiceStateIcon, serviceHint } from '@/components/service-badge';
import { ErrorState } from '@/components/states';
import { todayIso } from '@/components/staff-profile/time-off';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

export const servicesQuery = {
  queryKey: ['services'],
  queryFn: () => api<ServicesResponse>('/services'),
  staleTime: 5 * 60_000,
};

const NO_LOCATION = 'none';

/** "until Dec 31, 2026" for a therapist who is being switched, "from Jan 1, 2027" for the one taking over. */
const datesText = (r: { startsOn: string | null; endsOn: string | null }) =>
  [r.startsOn && r.startsOn > new Date().toLocaleDateString('en-CA') && `from ${dayText(r.startsOn)}`, r.endsOn && `until ${dayText(r.endsOn)}`].filter(Boolean).join(' ');
type Locations = AgreedSchedule['serviceLocations'];
type ServiceName = { id: string; name: string };

const keepDetail = (qc: QueryClient, next: ClientDetail) => {
  qc.setQueryData(['clients', 'detail', next.id], next);
  // Refresh the list, not this detail (a refetch would log another view).
  void qc.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
};

/**
 * The services a client takes: a row each with, for someone who can plan schedules, its location (when
 * "different locations per service" is on), its therapists and whether it needs a therapist assistant.
 * The rows are for reading; adding one and changing one each open a pop-up that saves by itself.
 */
export function ClientServicesSection({ c }: { c: ClientDetail }) {
  const rules = useNameRules();
  const canEdit = useCan('clients.edit');
  const canPlan = useCan('schedule.plan');
  const queryClient = useQueryClient();
  const ids = useId();
  const schedule = useAgreedScheduleQuery(canPlan ? c.id : null).data;
  const [dialog, setDialog] = useState<{ service: ServiceName | null } | 'locations' | null>(null);

  const remove = useMutation({
    mutationFn: (serviceId: string) =>
      api<ClientDetail>(`/clients/${c.id}/services`, { method: 'PUT', body: { serviceIds: c.services.map((s) => s.id).filter((x) => x !== serviceId) } }),
    onSuccess: (next) => {
      keepDetail(queryClient, next);
      void queryClient.invalidateQueries({ queryKey: agreedScheduleKey(c.id) });
      toast.success('Service removed');
    },
    onError: (err) => toast.error(err.message),
  });
  const review = useMutation({
    mutationFn: ({ serviceId, action }: { serviceId: string; action: ServiceReviewAction['action'] }) =>
      api<ClientDetail>(`/clients/${c.id}/services/${serviceId}/review`, { method: 'POST', body: { action } }),
    onSuccess: (next, { action }) => {
      keepDetail(queryClient, next);
      void queryClient.invalidateQueries({ queryKey: agreedScheduleKey(c.id) });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast.success(action === 'remove' ? 'Service removed' : 'Service kept');
    },
    onError: (err) => toast.error(err.message),
  });
  const locationsOff = useMutation({
    mutationFn: () => api<AgreedSchedule>(`/clients/${c.id}/service-locations`, { method: 'PUT', body: { enabled: false, locations: [] } }),
    onSuccess: (next) => {
      saveAgreedSchedule(queryClient, c.id, next);
      void queryClient.invalidateQueries({ queryKey: ['appointment-services'] });
      toast.success('Different locations switched off');
    },
    onError: (err) => toast.error(err.message),
  });

  const placed = schedule?.serviceLocations;
  const showLocation = !!placed?.enabled;
  const cols = !schedule ? 'minmax(0,1fr) auto' : `minmax(0,1.3fr) ${showLocation ? 'minmax(0,1fr) ' : ''}minmax(0,1.6fr) 6rem 4.5rem`;
  const locationName = (serviceId: string) => {
    const at = placed?.services.find((s) => s.serviceId === serviceId)?.locationId;
    return placed?.options.find((o) => o.id === at)?.name ?? null;
  };

  return (
    <section className="@container space-y-3" aria-labelledby={`${ids}-title`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${ids}-title`} className="flex items-center gap-2 text-sm font-medium">
          <Stethoscope className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={CLIENTS_HELP.servicesTaken}>Services</HelpTarget>
        </h3>
        {canEdit && (
          <Button variant="outline" size="sm" className="h-7" data-fill="services" onClick={() => setDialog({ service: null })} disabled={canPlan && !schedule}>
            <Plus aria-hidden="true" />
            Add service
          </Button>
        )}
      </div>

      {!canEdit && !schedule ? (
        c.services.length ? (
          <div className="flex flex-wrap gap-1">
            {c.services.map((s) => (
              <ServiceBadge key={s.id} service={s} className="max-w-full" />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">None picked yet.</p>
        )
      ) : c.services.length === 0 ? (
        <p className="text-sm text-muted-foreground">No services yet. Add the therapy services this client takes.</p>
      ) : (
        <div className="overflow-hidden rounded-md border" style={{ '--cols': cols } as CSSProperties}>
          {schedule && (
            <div className="hidden items-center gap-4 bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground @2xl:grid @2xl:[grid-template-columns:var(--cols)]">
              <span>Service</span>
              {showLocation && <span>Location</span>}
              <span>
                <HelpTarget help={SCHEDULE_HELP.preferredStaff}>Therapists</HelpTarget>
              </span>
              <span>
                <HelpTarget help={SCHEDULE_HELP.therapistAssistant}>Assistant</HelpTarget>
              </span>
              <span />
            </div>
          )}
          <ul className="divide-y">
            {c.services.map((s) => {
              // The assistant goes where the session is, so its own service has nothing to set.
              const plain = isAssistantService(s.name, rules);
              const team = schedule?.serviceStaff.filter((r) => r.serviceId === s.id) ?? [];
              const noTherapist = !!schedule?.missing.therapistServiceIds.includes(s.id);
              const only = team.some((r) => r.keep);
              const assisted = !!schedule?.assistant.serviceIds.includes(s.id);
              const removing = remove.isPending && remove.variables === s.id;
              return (
                <li
                  key={s.id}
                  className={cn('relative grid items-center gap-x-4 gap-y-1.5 px-3 py-2.5 text-sm @2xl:[grid-template-columns:var(--cols)]', s.needsReview && 'bg-warning/10')}
                >
                  <div className="min-w-0 @max-2xl:pr-18 max-md:pr-24">
                    <span className="flex items-center gap-1.5 font-medium" title={serviceHint(s)}>
                      <ServiceStateIcon service={s} />
                      <span className="min-w-0 break-words">{s.name}</span>
                    </span>
                    {s.needsReview && (
                      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-amber-800 dark:text-warning">
                        <HelpTarget help={CLIENTS_HELP.serviceReview}>Needs review</HelpTarget>
                        {canEdit &&
                          (['keep', 'remove'] as const).map((action) => (
                            <Button key={action} size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={review.isPending} onClick={() => review.mutate({ serviceId: s.id, action })}>
                              {action === 'keep' ? 'Keep' : 'Remove'}
                            </Button>
                          ))}
                      </span>
                    )}
                    {!plain && <ServiceHoldLine c={c} s={s} canEdit={canEdit} />}
                  </div>
                  {schedule && showLocation && (
                    <div className={cn('min-w-0 truncate', (plain || !locationName(s.id)) && 'text-muted-foreground')}>
                      {plain ? 'Where the session is' : (locationName(s.id) ?? 'No fixed location')}
                    </div>
                  )}
                  {schedule && (
                    <div className={cn('flex min-w-0 flex-wrap items-center gap-1.5', plain && '@max-2xl:hidden')}>
                      {team.map((r) => (
                        <Badge key={r.staffId} variant="secondary" className="font-normal" title={r.note ?? undefined}>
                          {r.staffName}
                          {datesText(r) && <span className="text-muted-foreground">{datesText(r)}</span>}
                          {r.note && <MessageSquare aria-label={`Note: ${r.note}`} />}
                          <OpenStaffProfile staffId={r.staffId} name={r.staffName} className={PROFILE_BUTTON_IN_BADGE} />
                        </Badge>
                      ))}
                      {only && (
                        <Badge variant="outline" className="border-primary/40 font-normal text-primary">
                          <Lock aria-hidden="true" />
                          Only them
                        </Badge>
                      )}
                      {!team.length && !plain && <span className="text-muted-foreground">{noTherapist ? 'None picked yet' : 'Any therapist'}</span>}
                    </div>
                  )}
                  {schedule && (
                    <div className={cn(assisted ? 'text-foreground' : 'text-muted-foreground @max-2xl:hidden')}>
                      {assisted ? (
                        <>
                          Needed<span className="@2xl:hidden">: therapist assistant</span>
                        </>
                      ) : (
                        !plain && 'No'
                      )}
                    </div>
                  )}
                  <div className="flex justify-end gap-1 @max-2xl:absolute @max-2xl:top-1.5 @max-2xl:right-2">
                    {schedule && !plain && (
                      <Button variant="ghost" size="icon" className="size-8" data-fill={[noTherapist && 'serviceTherapist', showLocation && !s.endedOn && !locationName(s.id) && 'serviceLocation'].filter(Boolean).join(' ') || undefined} aria-label={`Edit ${s.name}`} onClick={() => setDialog({ service: s })}>
                        <Pencil aria-hidden="true" />
                      </Button>
                    )}
                    {canEdit && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8 text-muted-foreground hover:text-destructive"
                        aria-label={`Remove ${s.name}`}
                        disabled={remove.isPending}
                        onClick={() => window.confirm(`Remove ${s.name} from this client?`) && remove.mutate(s.id)}
                      >
                        {removing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {schedule && placed && (
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${ids}-places`} className="flex min-w-0 items-center gap-2 font-normal">
            <MapPin className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <HelpTarget help={SCHEDULE_HELP.serviceLocations}>Different locations per service</HelpTarget>
          </Label>
          {/* On needs an answer for each service, so it asks first; off keeps the locations for later. */}
          <Switch id={`${ids}-places`} className="shrink-0" checked={placed.enabled} disabled={locationsOff.isPending} onCheckedChange={(on) => (on ? setDialog('locations') : locationsOff.mutate())} />
        </div>
      )}

      {schedule && (schedule.assistant.serviceIds.length > 0 || schedule.assistant.preferred.length > 0) && (
        <div className="border-t pt-3">
          <PreferredAssistants clientId={c.id} schedule={schedule} onSaved={(next) => queryClient.setQueryData(agreedScheduleKey(c.id), next)} />
        </div>
      )}

      <ServiceLegend />

      {dialog === 'locations' && schedule && <LocationsDialog c={c} schedule={schedule} onClose={() => setDialog(null)} />}
      {dialog && dialog !== 'locations' && <ServiceDialog c={c} schedule={schedule} service={dialog.service} onClose={() => setDialog(null)} />}
    </section>
  );
}

function LocationSelect({
  id,
  value,
  options,
  disabled,
  onChange,
}: {
  id: string;
  /** undefined = not answered yet, null = no fixed location. */
  value: string | null | undefined;
  options: Locations['options'];
  disabled?: boolean;
  onChange: (v: string | null) => void;
}) {
  return (
    <Select value={value === undefined ? '' : (value ?? NO_LOCATION)} disabled={disabled} onValueChange={(v) => onChange(v === NO_LOCATION ? null : v)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder="Pick a location" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_LOCATION}>No fixed location</SelectItem>
        <SelectSeparator />
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function DatesNote({ row }: { row: { startsOn: string | null; endsOn: string | null } | undefined }) {
  const text = row && datesText(row);
  return text ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">{text}</span> : null;
}

/** Add a service (`service` null) or change one: its location, therapists and assistant, saved together. */
function ServiceDialog({ c, schedule, service, onClose }: { c: ClientDetail; schedule: AgreedSchedule | undefined; service: ServiceName | null; onClose: () => void }) {
  const rules = useNameRules();
  const ids = useId();
  const queryClient = useQueryClient();
  const catalog = useQuery({ ...servicesQuery, enabled: !service });
  const [serviceId, setServiceId] = useState(service?.id ?? '');
  const placed = schedule?.serviceLocations;
  // Already saved without a location: that was a choice. A new service has to be answered.
  const [location, setLocation] = useState<string | null | undefined>(service ? (placed?.services.find((s) => s.serviceId === service.id)?.locationId ?? null) : undefined);
  const savedTeam = schedule?.serviceStaff.filter((r) => r.serviceId === service?.id) ?? [];
  const [team, setTeam] = useState(savedTeam.map((r) => ({ staffId: r.staffId, note: r.note ?? '' })));
  const [only, setOnly] = useState(savedTeam.some((r) => r.keep));
  const [assisted, setAssisted] = useState(!!service && !!schedule?.assistant.serviceIds.includes(service.id));

  // The one being added stays listed if a first try saved it but not the rest.
  const choices = (catalog.data?.services ?? []).filter((s) => s.active && s.kind === 'client' && (s.id === serviceId || !c.services.some((x) => x.id === s.id)));
  const name = service?.name ?? choices.find((s) => s.id === serviceId)?.name ?? '';
  const details = !!schedule && !!serviceId && !isAssistantService(name, rules);
  const asksLocation = details && !!placed?.enabled;
  // Someone who left isn't in the staff list any more: their name comes with the row.
  const staffName = (id: string) => schedule?.staff.find((s) => s.id === id)?.name ?? savedTeam.find((r) => r.staffId === id)?.staffName ?? 'Former staff';
  const addable = (schedule?.staff ?? []).filter(
    (s) => s.serviceIds.includes(serviceId) && !s.serviceDates.some((d) => d.serviceId === serviceId && d.endsOn && d.endsOn < todayIso()) && !team.some((t) => t.staffId === s.id) && !schedule!.excludedStaffIds.includes(s.id) && !schedule!.genderBlockedStaffIds.includes(s.id) && s.bookingStatus !== 'not_bookable',
  );
  const ready = !!serviceId && (!asksLocation || location !== undefined);
  const therapistPrompt = addable.length ? (team.length ? 'Add another therapist' : 'Pick a therapist') : team.length ? 'Nobody else offers this service' : 'No therapist offers this service';

  const save = useMutation({
    mutationFn: async () => {
      let planned = false;
      const put = async (path: string, body: unknown) => {
        const next = await api<AgreedSchedule>(`/clients/${c.id}/${path}`, { method: 'PUT', body });
        // Kept as each step saves, so a retry after an error only does what's left.
        saveAgreedSchedule(queryClient, c.id, next);
        planned = true;
      };
      if (!c.services.some((s) => s.id === serviceId))
        keepDetail(queryClient, await api<ClientDetail>(`/clients/${c.id}/services`, { method: 'PUT', body: { serviceIds: [...c.services.map((s) => s.id), serviceId] } }));
      if (details) {
        const wasAt = placed?.services.find((s) => s.serviceId === serviceId)?.locationId ?? null;
        if (asksLocation && (!service || (location ?? null) !== wasAt)) await put('service-locations', { enabled: true, locations: [{ serviceId, locationId: location ?? null }] });
        // Adding always writes these, so nothing comes back from when they last took the service.
        if (!service || assisted !== schedule.assistant.serviceIds.includes(serviceId)) {
          const others = schedule.assistant.serviceIds.filter((x) => x !== serviceId);
          await put('assistant-services', { serviceIds: assisted ? [...others, serviceId] : others });
        }
        const rows = team.map((t) => ({ serviceId, staffId: t.staffId, keep: only, note: t.note.trim() || null }));
        const key = (r: { staffId: string; keep: boolean; note: string | null }) => `${r.staffId}|${r.keep}|${r.note ?? ''}`;
        const before = schedule.serviceStaff.filter((r) => r.serviceId === serviceId);
        if (!service || rows.map(key).sort().join() !== before.map(key).sort().join())
          await put('service-staff', { rows: [...schedule.serviceStaff.filter((r) => r.serviceId !== serviceId), ...rows] });
      }
      return planned;
    },
    onSuccess: (planned) => {
      // The header chips, and everything that reads where, who and whether an assistant is needed.
      if (planned)
        for (const key of [['clients', 'detail', c.id], ['cover'], ['draft-week'], ['standing-sessions'], ['appointments'], ['appointment-services'], ['appointment-assistant-options']])
          void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: agreedScheduleKey(c.id) });
      toast.success(service ? 'Service saved' : 'Service added');
      onClose();
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (ready && !save.isPending) save.mutate();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <form onSubmit={onSubmit} className="min-w-0 space-y-5" noValidate>
          <DialogHeader>
            <DialogTitle>{service ? service.name : 'Add a service'}</DialogTitle>
            <DialogDescription>{service ? 'Where they have it, and who with.' : schedule ? 'A service this client takes, where, and who with.' : 'A service this client takes.'}</DialogDescription>
          </DialogHeader>

          {!service &&
            (catalog.isError ? (
              <ErrorState message={catalog.error.message} onRetry={() => void catalog.refetch()} />
            ) : (
              <div className="space-y-2">
                <Label htmlFor={`${ids}-service`}>Service</Label>
                <Combobox
                  id={`${ids}-service`}
                  value={serviceId}
                  options={choices}
                  disabled={catalog.isPending || save.isPending}
                  placeholder={catalog.isPending ? 'Loading services…' : 'Pick a service'}
                  searchPlaceholder="Search services…"
                  onChange={(v) => {
                    setServiceId(v);
                    // Therapists are per service: start again for another one.
                    setTeam([]);
                    setOnly(false);
                  }}
                />
                {!catalog.isPending && choices.length === 0 && <p className="text-xs text-muted-foreground">They already take every service the clinic offers.</p>}
              </div>
            ))}

          {asksLocation && (
            <div className="space-y-2">
              <Label htmlFor={`${ids}-location`}>Location</Label>
              <LocationSelect id={`${ids}-location`} value={location} options={placed.options} disabled={save.isPending} onChange={setLocation} />
              <p className="text-xs text-muted-foreground">Pick No fixed location for in-home or online.</p>
            </div>
          )}

          {details && (
            <>
              <div className="space-y-2">
                <HelpTarget help={SCHEDULE_HELP.preferredStaff}>
                  <Label htmlFor={`${ids}-staff`}>Therapists (optional)</Label>
                </HelpTarget>
                {team.length > 0 && (
                  <ul className="divide-y rounded-md border">
                    {team.map((t) => (
                      <li key={t.staffId} className="space-y-1.5 py-2 pr-2 pl-3">
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="min-w-0 truncate font-medium">
                            {staffName(t.staffId)}
                            <DatesNote row={savedTeam.find((r) => r.staffId === t.staffId)} />
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                            aria-label={`Take off ${staffName(t.staffId)}`}
                            disabled={save.isPending}
                            onClick={() => {
                              const rest = team.filter((x) => x.staffId !== t.staffId);
                              setTeam(rest);
                              if (!rest.length) setOnly(false);
                            }}
                          >
                            <X aria-hidden="true" />
                          </Button>
                        </div>
                        <Input
                          className="h-8 text-xs md:text-xs"
                          aria-label={`Note about ${staffName(t.staffId)}`}
                          placeholder="Note for the team (never clinical details)"
                          maxLength={PREFERRED_NOTE_MAX}
                          value={t.note}
                          disabled={save.isPending}
                          onChange={(e) => setTeam(team.map((x) => (x.staffId === t.staffId ? { ...x, note: e.target.value } : x)))}
                        />
                      </li>
                    ))}
                  </ul>
                )}
                <Combobox
                  id={`${ids}-staff`}
                  value=""
                  options={addable}
                  placeholder={therapistPrompt}
                  searchPlaceholder="Search therapists…"
                  disabled={save.isPending || addable.length === 0}
                  onChange={(staffId) => staffId && setTeam([...team, { staffId, note: '' }])}
                />
              </div>

              <div className="space-y-3 rounded-md border px-3 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <HelpTarget help={CLIENTS_HELP.keepTherapist}>
                    <Label htmlFor={`${ids}-only`} className="font-normal">
                      Only them: nobody else covers
                    </Label>
                  </HelpTarget>
                  <Switch id={`${ids}-only`} checked={only} disabled={save.isPending || !team.length} onCheckedChange={setOnly} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <HelpTarget help={SCHEDULE_HELP.therapistAssistant}>
                    <Label htmlFor={`${ids}-assistant`} className="font-normal">
                      Needs a therapist assistant
                    </Label>
                  </HelpTarget>
                  <Switch id={`${ids}-assistant`} checked={assisted} disabled={save.isPending} onCheckedChange={setAssisted} />
                </div>
              </div>
            </>
          )}

          {save.isError && (
            <p className="text-sm text-destructive" role="alert">
              {save.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {service ? 'Save' : 'Add service'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Switching on "different locations per service": every service is answered before anything is saved. */
function LocationsDialog({ c, schedule, onClose }: { c: ClientDetail; schedule: AgreedSchedule; onClose: () => void }) {
  const rules = useNameRules();
  const ids = useId();
  const queryClient = useQueryClient();
  const { options, services: saved } = schedule.serviceLocations;
  const services = c.services.filter((s) => !isAssistantService(s.name, rules));
  const [picked, setPicked] = useState<Record<string, string | null>>(() => Object.fromEntries(saved.map((s) => [s.serviceId, s.locationId])));
  const ready = services.every((s) => picked[s.id] !== undefined);
  const save = useMutation({
    mutationFn: () =>
      api<AgreedSchedule>(`/clients/${c.id}/service-locations`, {
        method: 'PUT',
        body: { enabled: true, locations: services.map((s) => ({ serviceId: s.id, locationId: picked[s.id] ?? null })) },
      }),
    onSuccess: (next) => {
      saveAgreedSchedule(queryClient, c.id, next);
      for (const key of [['appointment-services'], ['standing-sessions'], ['draft-week']]) void queryClient.invalidateQueries({ queryKey: key });
      toast.success('Locations saved');
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <form
          className="min-w-0 space-y-5"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !save.isPending) save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>Different locations per service</DialogTitle>
            <DialogDescription>
              {services.length ? 'Pick where they have each service. No fixed location is for in-home or online.' : 'They have no services yet. Each one you add will ask for its location.'}
            </DialogDescription>
          </DialogHeader>
          {services.map((s) => (
            <div key={s.id} className="space-y-2">
              <Label htmlFor={`${ids}-${s.id}`}>{s.name}</Label>
              <LocationSelect id={`${ids}-${s.id}`} value={picked[s.id]} options={options} disabled={save.isPending} onChange={(v) => setPicked({ ...picked, [s.id]: v })} />
            </div>
          ))}
          {!options.length && <p className="text-xs text-muted-foreground">No locations yet. Add them on the Locations page.</p>}
          {save.isError && (
            <p className="text-sm text-destructive" role="alert">
              {save.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Switch on
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
