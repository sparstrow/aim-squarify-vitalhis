import { useId, useState, type CSSProperties, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, Lock, MessageSquare, Pencil, Plus, Stethoscope, Trash2, UserPlus, X } from 'lucide-react';
import { toast } from 'sonner';
import { PREFERRED_NOTE_MAX, isAssistantService, goalText, sessionSetting, type AgreedSchedule, type AppointmentBulkResult, type ClientDetail, type ClientGoal, type ServiceLocationPlans, type ServiceReviewAction, type ServicesResponse } from '@vitalhis/shared';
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
import { GoalCard, GoalDialog, agreedScheduleKey, goalDates, isUpcoming, saveAgreedSchedule, splitGoals, useAgreedScheduleQuery, useRemoveGoal } from '@/components/schedule/agreed-schedule';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { StandingTally } from '@/components/schedule/standing-sessions';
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

/** The services under their discipline, by name; the ones with none last. One group without a name when they aren't known. */
function byDiscipline(services: ClientDetail['services'], schedule: AgreedSchedule | undefined) {
  const names = new Map(schedule?.services.map((s) => [s.id, s.discipline]));
  const groups = new Map<string | null, ClientDetail['services']>();
  for (const s of services) {
    const name = names.get(s.id) ?? null;
    groups.set(name, [...(groups.get(name) ?? []), s]);
  }
  return [...groups]
    .map(([name, list]) => ({ name, services: list }))
    .sort((a, b) => (a.name === null ? 1 : b.name === null ? -1 : a.name.localeCompare(b.name)));
}

/**
 * The services a client takes: a row each with, for someone who can plan schedules, its location (what
 * fills in the location of their sessions), its therapists, whether it needs a therapist assistant, and
 * its weekly goal with what the recurring sessions give. Those rows are grouped by discipline.
 * The rows are for reading; a service and a goal are each added and changed in a pop-up that saves by itself.
 */
export function ClientServicesSection({ c }: { c: ClientDetail }) {
  const rules = useNameRules();
  const canEdit = useCan('clients.edit');
  const canPlan = useCan('schedule.plan');
  const queryClient = useQueryClient();
  const ids = useId();
  const schedule = useAgreedScheduleQuery(canPlan ? c.id : null).data;
  const [dialog, setDialog] = useState<{ service: ServiceName | null; suggested?: string } | null>(null);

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
  const [goal, setGoal] = useState<{ goal: ClientGoal | null; serviceId: string } | null>(null);
  const [showPast, setShowPast] = useState(false);
  const removeGoal = useRemoveGoal(c.id);
  const { current, past } = splitGoals(schedule?.goals ?? []);
  // Still agreed, for a service that was taken off the client.
  const loose = current.filter((g) => !c.services.some((s) => s.id === g.serviceId));
  const groups = byDiscipline(c.services, schedule);
  const placed = schedule?.serviceLocations;
  const cols = !schedule ? 'minmax(0,1fr) auto' : 'minmax(0,1.2fr) minmax(0,0.8fr) minmax(0,1.3fr) minmax(0,1.5fr) 4.5rem';
  const placeName = (id: string | null | undefined) => placed?.options.find((o) => o.id === id)?.name;

  return (
    <section className="@container space-y-3" aria-labelledby={`${ids}-title`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${ids}-title`} className="flex items-center gap-2 text-sm font-medium">
          <Stethoscope className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={canPlan ? CLIENTS_HELP.servicesAndGoals : CLIENTS_HELP.servicesTaken}>{canPlan ? 'Services and weekly goals' : 'Services'}</HelpTarget>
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
            <div className="hidden items-center gap-4 bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground @3xl:grid @3xl:[grid-template-columns:var(--cols)]">
              <span>Service</span>
              <span>
                <HelpTarget help={SCHEDULE_HELP.serviceLocations}>Location</HelpTarget>
              </span>
              <span>
                <HelpTarget help={SCHEDULE_HELP.preferredStaff}>Therapists</HelpTarget>
              </span>
              <span>
                <HelpTarget help={SCHEDULE_HELP.weeklyGoals}>Weekly goal</HelpTarget>
              </span>
              <span />
            </div>
          )}
          {groups.map((group) => (
            <div key={group.name ?? ''} className="border-t first:border-t-0">
              {(groups.length > 1 || group.name) && <h4 className="border-b bg-muted/40 px-3 py-1.5 text-xs font-medium">{group.name ?? 'Other services'}</h4>}
              <ul className="divide-y">
                {group.services.map((s) => {
                  // The assistant goes where the session is, so its own service has nothing to set.
                  const plain = isAssistantService(s.name, rules);
                  const team = schedule?.serviceStaff.filter((r) => r.serviceId === s.id) ?? [];
                  const noTherapist = !!schedule?.missing.therapistServiceIds.includes(s.id);
                  const only = team.some((r) => r.keep);
                  const goals = current.filter((g) => g.serviceId === s.id).sort((a, b) => a.startsOn.localeCompare(b.startsOn));
                  const assisted = !!schedule?.assistant.serviceIds.includes(s.id);
                  const answer = placed?.services.find((x) => x.serviceId === s.id);
                  const suggested = placed?.suggested.find((x) => x.serviceId === s.id)?.locationId;
                  const noLocation = !!schedule?.missing.locationServiceIds.includes(s.id);
                  const removing = remove.isPending && remove.variables === s.id;
                  return (
                    <li
                      key={s.id}
                      className={cn('relative grid items-center gap-x-4 gap-y-1.5 px-3 py-2.5 text-sm @3xl:[grid-template-columns:var(--cols)]', s.needsReview && 'bg-warning/10')}
                    >
                      <div className="min-w-0 @max-3xl:pr-18 max-md:pr-24">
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
                      </div>
                      {/* Under the name when stacked; on its own line under the whole row when there are columns. */}
                      {!plain && (
                        <div className="min-w-0 @3xl:order-last @3xl:col-span-full">
                          <ServiceHoldLine c={c} s={s} canEdit={canEdit} />
                        </div>
                      )}
                      {schedule && (
                        <div className={cn('flex min-w-0 flex-wrap items-center gap-1.5', (plain || !answer?.locationId) && 'text-muted-foreground')}>
                          {plain ? 'Where the session is' : answer ? (placeName(answer.locationId) ?? 'No fixed location') : 'No location yet'}
                          {!plain && !answer && suggested && !s.endedOn && (
                            <Button size="sm" variant="outline" className="h-6 px-2 text-xs" title="Their recurring sessions are all there" onClick={() => setDialog({ service: s, suggested })}>
                              Use {placeName(suggested)}
                            </Button>
                          )}
                        </div>
                      )}
                      {schedule && (
                        <div className={cn('flex min-w-0 flex-wrap items-center gap-1.5', plain && '@max-3xl:hidden')}>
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
                          {!team.length && !plain && <span className="text-muted-foreground">{noTherapist ? 'No therapist picked yet' : 'Any therapist'}</span>}
                          {assisted && (
                            <Badge variant="outline" className="font-normal">
                              <UserPlus aria-hidden="true" />
                              Assistant needed
                            </Badge>
                          )}
                        </div>
                      )}
                      {schedule && (
                        <div className="min-w-0 space-y-1">
                          {goals.map((g) => (
                            <div key={g.id} className="space-y-0.5">
                              <button
                                type="button"
                                className="group inline-flex max-w-full items-center gap-1.5 rounded-sm text-left font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                aria-label={`Change the ${s.name} goal: ${goalText(g)}`}
                                onClick={() => setGoal({ goal: g, serviceId: s.id })}
                              >
                                {goalText(g)}
                                <Pencil className="size-3 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
                              </button>
                              {(isUpcoming(g) || g.endsOn) && <p className="text-xs text-muted-foreground">{goalDates(g)}</p>}
                              {g.note && <p className="text-xs text-muted-foreground italic">{g.note}</p>}
                              <StandingTally goal={g} standing={schedule.standing} />
                            </div>
                          ))}
                          {!goals.length &&
                            // Nobody agrees hours of the assistant's own service.
                            !plain &&
                            (s.endedOn && s.endedOn < todayIso() ? (
                              <span className="text-muted-foreground">No goal</span>
                            ) : (
                              <Button size="sm" variant="outline" className="h-6 px-2 text-xs" data-fill="goal" aria-label={`Add a weekly goal for ${s.name}`} onClick={() => setGoal({ goal: null, serviceId: s.id })}>
                                <Plus aria-hidden="true" />
                                Add goal
                              </Button>
                            ))}
                        </div>
                      )}
                      <div className="flex justify-end gap-1 @max-3xl:absolute @max-3xl:top-1.5 @max-3xl:right-2">
                        {schedule && !plain && (
                          <Button variant="ghost" size="icon" className="size-8" data-fill={[noTherapist && 'serviceTherapist', noLocation && 'serviceLocation'].filter(Boolean).join(' ') || undefined} aria-label={`Edit ${s.name}`} onClick={() => setDialog({ service: s })}>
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
          ))}
        </div>
      )}

      {loose.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-medium text-muted-foreground">Goals for services they don’t take any more</h4>
          <ul className="space-y-2">
            {loose.map((g) => (
              <GoalCard key={g.id} goal={g} upcoming={isUpcoming(g)} onEdit={() => setGoal({ goal: g, serviceId: g.serviceId })} onDelete={() => removeGoal.mutate(g)} deleting={removeGoal.isPending && removeGoal.variables?.id === g.id} />
            ))}
          </ul>
        </div>
      )}
      {past.length > 0 && (
        <div className="space-y-2">
          <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" onClick={() => setShowPast((v) => !v)} aria-expanded={showPast}>
            {showPast ? 'Hide' : 'Show'} past goals ({past.length})
          </Button>
          {showPast && (
            <ul className="space-y-2 opacity-75">
              {past.map((g) => (
                <GoalCard key={g.id} goal={g} onEdit={() => setGoal({ goal: g, serviceId: g.serviceId })} onDelete={() => removeGoal.mutate(g)} deleting={removeGoal.isPending && removeGoal.variables?.id === g.id} />
              ))}
            </ul>
          )}
        </div>
      )}

      {schedule && (schedule.assistant.serviceIds.length > 0 || schedule.assistant.preferred.length > 0) && (
        <div className="border-t pt-3">
          <PreferredAssistants clientId={c.id} schedule={schedule} onSaved={(next) => queryClient.setQueryData(agreedScheduleKey(c.id), next)} />
        </div>
      )}

      <ServiceLegend />

      {goal && schedule && <GoalDialog clientId={c.id} schedule={schedule} goal={goal.goal} serviceId={goal.serviceId} onClose={() => setGoal(null)} />}
      {dialog && <ServiceDialog c={c} schedule={schedule} service={dialog.service} suggested={dialog.suggested} onClose={() => setDialog(null)} />}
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
function ServiceDialog({
  c,
  schedule,
  service,
  suggested,
  onClose,
}: {
  c: ClientDetail;
  schedule: AgreedSchedule | undefined;
  service: ServiceName | null;
  /** The location to start with, when none is saved. */
  suggested?: string;
  onClose: () => void;
}) {
  const rules = useNameRules();
  const ids = useId();
  const queryClient = useQueryClient();
  const catalog = useQuery({ ...servicesQuery, enabled: !service });
  const [serviceId, setServiceId] = useState(service?.id ?? '');
  const placed = schedule?.serviceLocations;
  /** undefined = no answer yet: a new service needs one, an older one can still be saved without. */
  const savedAt = placed?.services.find((s) => s.serviceId === serviceId)?.locationId;
  const [location, setLocation] = useState<string | null | undefined>(savedAt === undefined ? suggested : savedAt);
  const savedTeam = schedule?.serviceStaff.filter((r) => r.serviceId === service?.id) ?? [];
  const [team, setTeam] = useState(savedTeam.map((r) => ({ staffId: r.staffId, note: r.note ?? '' })));
  const [only, setOnly] = useState(savedTeam.some((r) => r.keep));
  const [assisted, setAssisted] = useState(!!service && !!schedule?.assistant.serviceIds.includes(service.id));

  // The one being added stays listed if a first try saved it but not the rest.
  const choices = (catalog.data?.services ?? []).filter((s) => s.active && s.kind === 'client' && (s.id === serviceId || !c.services.some((x) => x.id === s.id)));
  const name = service?.name ?? choices.find((s) => s.id === serviceId)?.name ?? '';
  const details = !!schedule && !!serviceId && !isAssistantService(name, rules);
  // Someone who left isn't in the staff list any more: their name comes with the row.
  const staffName = (id: string) => schedule?.staff.find((s) => s.id === id)?.name ?? savedTeam.find((r) => r.staffId === id)?.staffName ?? 'Former staff';
  const addable = (schedule?.staff ?? []).filter(
    (s) => s.serviceIds.includes(serviceId) && !s.serviceDates.some((d) => d.serviceId === serviceId && d.endsOn && d.endsOn < todayIso()) && !team.some((t) => t.staffId === s.id) && !schedule!.excludedStaffIds.includes(s.id) && !schedule!.genderBlockedStaffIds.includes(s.id) && s.bookingStatus !== 'not_bookable',
  );
  // Sessions still to come that are somewhere else: ask before it's saved.
  const newPlace = service && location && location !== savedAt ? location : null;
  const fetchPlans = () => api<ServiceLocationPlans>(`/clients/${c.id}/service-locations/preview`, { method: 'POST', body: { serviceId, locationId: newPlace } });
  const preview = useQuery({ queryKey: ['service-location-plans', c.id, serviceId, newPlace], queryFn: fetchPlans, enabled: !!newPlace, staleTime: 0, gcTime: 0 });
  const plans = newPlace ? preview.data : undefined;
  const affected = plans ? plans.standing + plans.drafts + plans.booked : 0;
  const [plan, setPlan] = useState<'move' | 'keep' | null>(null);
  const ready = !!serviceId && (!details || !!service || location !== undefined) && (!newPlace || (!!plans && (!affected || !!plan)));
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
        if (location !== undefined && (!service || location !== savedAt)) {
          const move = !!affected && plan === 'move';
          // Looked up again now: sessions may have been booked since the pop-up was opened.
          const booked = move ? (await fetchPlans()).bookedIds : [];
          await put('service-locations', { locations: [{ serviceId, locationId: location }], move });
          if (booked.length) {
            const value = placed!.options.find((o) => o.id === location)!.clockifyValue;
            const res = await api<AppointmentBulkResult>('/appointments/bulk-update', { method: 'POST', body: { ids: booked, changes: { location: value, room: null } } });
            if (res.updated) toast.success(`${res.updated} booked ${res.updated === 1 ? 'session' : 'sessions'} moved`);
            if (res.failed) toast.error(`${res.failed} booked ${res.failed === 1 ? 'session' : 'sessions'} couldn’t be moved. Change ${res.failed === 1 ? 'it' : 'them'} from the calendar.`);
          }
        }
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
        for (const key of [['clients', 'detail', c.id], ['cover'], ['draft-week'], ['standing-sessions'], ['calendar'], ['appointments'], ['appointment-services'], ['appointment-assistant-options']])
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
                    // Named for the home, online or the community: nowhere fixed, unless they pick a place.
                    const setting = sessionSetting(choices.find((s) => s.id === v)?.name ?? null, [], rules);
                    setLocation(setting && setting !== 'clinic' ? null : undefined);
                    // Therapists are per service: start again for another one.
                    setTeam([]);
                    setOnly(false);
                  }}
                />
                {!catalog.isPending && choices.length === 0 && <p className="text-xs text-muted-foreground">They already take every service the clinic offers.</p>}
              </div>
            ))}

          {details && placed && (
            <div className="space-y-2">
              <HelpTarget help={SCHEDULE_HELP.serviceLocations}>
                <Label htmlFor={`${ids}-location`}>Location</Label>
              </HelpTarget>
              <LocationSelect
                id={`${ids}-location`}
                value={location}
                options={placed.options}
                disabled={save.isPending}
                onChange={(v) => {
                  setLocation(v);
                  setPlan(null);
                }}
              />
              <p className="text-xs text-muted-foreground">
                {placed.options.length ? 'Filled in on every session of this service. Pick No fixed location for in-home or online.' : 'No locations yet. Add them on the Locations page.'}
              </p>
              {newPlace && preview.isError && <ErrorState message={preview.error.message} onRetry={() => void preview.refetch()} />}
              {plans && affected > 0 && <Elsewhere plans={plans} place={placed.options.find((o) => o.id === newPlace)?.name ?? ''} plan={plan} name={`${ids}-plan`} disabled={save.isPending} onPlan={setPlan} />}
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

/** The sessions still to come that aren't at the new location, and what to do with them. */
function Elsewhere({ plans: p, place, plan, name, disabled, onPlan }: { plans: ServiceLocationPlans; place: string; plan: 'move' | 'keep' | null; name: string; disabled: boolean; onPlan: (plan: 'move' | 'keep') => void }) {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const movable = p.standing + p.drafts + p.bookedIds.length;
  const left = p.booked - p.bookedIds.length;
  return (
    <div role="alert" className="space-y-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-sm">
      <p className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-warning">
        <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
        Some sessions aren’t at {place}
      </p>
      <ul className="list-disc pl-5 text-muted-foreground">
        {p.standing > 0 && <li>{n(p.standing, 'recurring session', 'recurring sessions')}</li>}
        {p.drafts > 0 && <li>{n(p.drafts, 'session', 'sessions')} in drafts that aren’t published</li>}
        {p.booked > 0 && (
          <li>
            {n(p.booked, 'booked session', 'booked sessions')} still to come
            {p.bookedSoon > 0 && ` (${p.bookedSoon} within ${p.noticeHours} hours: tell the family)`}
          </li>
        )}
      </ul>
      {p.therapistElsewhere > 0 && (
        <p className="text-amber-800 dark:text-warning">For {p.therapistElsewhere} of them, the therapist works somewhere else at that time. Moved there, they get a warning.</p>
      )}
      <fieldset className="space-y-1.5" disabled={disabled}>
        <legend className="mb-1">What should happen to them?</legend>
        {movable > 0 && (
          <label className="flex items-center gap-2">
            <input type="radio" name={name} checked={plan === 'move'} onChange={() => onPlan('move')} className="accent-primary" />
            Move them to {place}
          </label>
        )}
        <label className="flex items-center gap-2">
          <input type="radio" name={name} checked={plan === 'keep'} onChange={() => onPlan('keep')} className="accent-primary" />
          Keep them where they are
        </label>
      </fieldset>
      {plan === 'move' && <p className="text-xs text-muted-foreground">Their rooms are cleared: pick new ones after.</p>}
      {plan === 'move' && left > 0 && (
        <p className="text-xs text-muted-foreground">{p.canEditBooked ? `${left} of the booked ones are left for a second time: save this again after.` : 'You can’t change booked sessions, so those stay where they are.'}</p>
      )}
      {plan === 'keep' && <p className="text-xs text-muted-foreground">They get a warning that it isn’t the client’s usual location.</p>}
    </div>
  );
}
