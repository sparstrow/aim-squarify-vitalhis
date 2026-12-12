import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarDays, CalendarPlus, CalendarX2, Check, CircleCheck, CircleSlash, ReceiptText, Repeat, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  APPOINTMENT_CREATE_MAX,
  type AppointmentCreate,
  type AppointmentCreateResult,
  type AppointmentFilterOptions,
  CLIENT_EXCLUDED_TEXT,
  OUTSIDE_AVAILABILITY_TEXT,
  sessionSetting,
  type AvailabilityCheckMany,
  type WorkSetting,
  type CreateOptions,
  type EditOptions,
  type ServiceOptions,
} from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HelpTarget } from '@/components/help/help-target';
import { APPOINTMENTS_HELP } from '@/components/appointments-help';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ErrorState } from '@/components/states';
import { Combobox, TagPicker, durationChoices, durationTo, hhmmOf } from '@/components/appointment-panel';
import { PlacePicker } from '@/components/locations/place-picker';
import { conflictText, wrongSettingText } from '@/components/calendar/availability';
import { api, ApiRequestError } from '@/lib/api';
import { addDays, firstDayOfWeek, fromInputDate, toInputDate } from '@/lib/date-ranges';
import { formatDuration } from '@/lib/format';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

/**
 * Booking new sessions: one, or a weekly series (chosen weekdays, until a date or a number of
 * sessions). Each session is written to Clockify on its own; the list shows what happened to each.
 */

const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const rowDate = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
/** JS weekday numbers (0 = Sunday) in the order this browser's week starts. */
const WEEK = Array.from({ length: 7 }, (_, i) => (firstDayOfWeek() + i) % 7);
const weekdayName = (day: number) => weekdayFmt.format(new Date(2024, 0, 7 + day)); // 7 Jan 2024 was a Sunday
/** A series never runs past two years, however far "until" is. */
const MAX_SPAN_DAYS = 731;

export interface CreateDefaults {
  staffId?: string;
  /** From a client profile. */
  clientId?: string;
  /** yyyy-mm-dd and HH:mm, e.g. from an empty slot. */
  date?: string;
  startTime?: string;
  /** From the Slot Finder: the session's length, and a weekly series of this many sessions. */
  durationMinutes?: number;
  repeatWeeks?: number;
  /** Picked once the client's services load, when one has this name. */
  serviceName?: string;
}

interface Form {
  staffId: string;
  clientId: string;
  serviceId: string | null;
  date: string;
  startTime: string;
  durationMinutes: number;
  repeat: boolean;
  weekdays: number[];
  endMode: 'count' | 'date';
  count: number;
  until: string;
  location: string;
  room: string;
  tagIds: string[];
  billable: boolean;
}

function nextHour(): string {
  const d = new Date();
  return `${String(Math.min(d.getHours() + 1, 23)).padStart(2, '0')}:00`;
}

function initialForm(d: CreateDefaults): Form {
  const date = d.date ?? toInputDate(new Date());
  return {
    staffId: d.staffId ?? '',
    clientId: d.clientId ?? '',
    serviceId: null,
    date,
    startTime: d.startTime ?? nextHour(),
    durationMinutes: d.durationMinutes ?? 60,
    repeat: (d.repeatWeeks ?? 1) > 1,
    weekdays: [fromInputDate(date)?.getDay() ?? 1],
    endMode: 'count',
    count: d.repeatWeeks && d.repeatWeeks > 1 ? d.repeatWeeks : 10,
    until: toInputDate(addDays(fromInputDate(date) ?? new Date(), 7 * 12)),
    location: '',
    room: '',
    tagIds: [],
    billable: true,
  };
}

/** The start of every session the form describes, in local time. */
export function occurrences(f: Pick<Form, 'date' | 'startTime' | 'repeat' | 'weekdays' | 'endMode' | 'count' | 'until'>): Date[] {
  const day = fromInputDate(f.date);
  const m = /^(\d{2}):(\d{2})$/.exec(f.startTime);
  if (!day || !m) return [];
  const at = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(m[1]), Number(m[2]));
  if (!f.repeat || !f.weekdays.length) return [at(day)];
  const until = f.endMode === 'date' ? fromInputDate(f.until) : null;
  const limit = f.endMode === 'count' ? Math.max(1, Math.min(f.count, APPOINTMENT_CREATE_MAX)) : APPOINTMENT_CREATE_MAX + 1;
  const out: Date[] = [];
  for (let i = 0, d = day; i < MAX_SPAN_DAYS && out.length < limit; i++, d = addDays(day, i)) {
    if (until && d > until) break;
    if (f.weekdays.includes(d.getDay())) out.push(at(d));
  }
  return out;
}

const key = (d: Date) => d.toISOString();

function CreateForm({ defaults, onDone, onDirty }: { defaults: CreateDefaults; onDone: () => void; onDirty: (dirty: boolean) => void }) {
  const queryClient = useQueryClient();
  const ids = useId();
  const initial = useMemo(() => initialForm(defaults), [defaults]);
  const [form, setForm] = useState<Form>(initial);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  /** Sessions of the series the user took out (e.g. a holiday), by start time. */
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [roomBlocked, setRoomBlocked] = useState<string | null>(null);
  /** Location picked by hand; until then it follows the therapist's hours. */
  const [placeTouched, setPlaceTouched] = useState(false);
  const [result, setResult] = useState<AppointmentCreateResult | null>(null);
  const dirty = !result && JSON.stringify(form) !== JSON.stringify(initial);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  const options = useQuery({
    queryKey: ['appointment-create-options'],
    queryFn: () => api<CreateOptions>('/appointments/create-options'),
    staleTime: 5 * 60_000,
  });
  const staff = options.data?.staff.find((s) => s.id === form.staffId) ?? null;
  // Clients, services and tags belong to a workspace: the therapist's, or the only one there is.
  const onlyWorkspace = options.data?.workspaceIds.length === 1 ? options.data.workspaceIds[0]! : null;
  const workspaceId = staff?.workspaceId ?? onlyWorkspace;
  const lists = useQuery({
    queryKey: ['appointment-edit-options', workspaceId],
    queryFn: () => api<EditOptions>(`/appointments/edit-options?workspaceId=${encodeURIComponent(workspaceId!)}`),
    enabled: !!workspaceId,
    staleTime: 5 * 60_000,
  });
  const services = useQuery({
    queryKey: ['appointment-services', workspaceId, form.clientId],
    queryFn: () => api<ServiceOptions>(`/appointments/edit-options/services?workspaceId=${encodeURIComponent(workspaceId!)}&clientId=${encodeURIComponent(form.clientId)}`),
    enabled: !!workspaceId && !!form.clientId,
    staleTime: 5 * 60_000,
  });
  // From the Slot Finder: pick its service once the client's services are known.
  useEffect(() => {
    if (!defaults.serviceName || form.serviceId || !services.data) return;
    const match = services.data.services.find((x) => x.name === defaults.serviceName);
    if (match) setForm((f) => (f.serviceId ? f : { ...f, serviceId: match.id }));
  }, [defaults.serviceName, form.serviceId, services.data]);
  const filterOptions = queryClient.getQueryData<AppointmentFilterOptions>(['appointments', 'filter-options']);

  const all = occurrences(form);
  const tooMany = all.length > APPOINTMENT_CREATE_MAX;
  const starts = all.slice(0, APPOINTMENT_CREATE_MAX).filter((d) => !skipped.has(key(d)));
  const sessions = starts.map((s) => ({ start: s.toISOString(), end: new Date(s.getTime() + form.durationMinutes * 60_000).toISOString() }));
  const first = all[0] ?? null;
  const firstEnd = first ? new Date(first.getTime() + form.durationMinutes * 60_000) : null;

  const location = form.location.trim() || null;
  // Clinic, In-home, Online… from the service and tags: checked against where the therapist works.
  const serviceName = services.data?.services.find((x) => x.id === form.serviceId)?.name ?? null;
  const tagNames = (lists.data?.tags ?? []).filter((t) => form.tagIds.includes(t.id)).map((t) => t.name);
  const setting = sessionSetting(serviceName, tagNames);
  const check = useQuery({
    queryKey: ['staff-availability', 'check-many', form.staffId, location, form.clientId, setting, sessions],
    queryFn: () =>
      api<AvailabilityCheckMany>('/staff-availability/check-many', {
        method: 'POST',
        body: { staffId: form.staffId, location, projectId: form.clientId || null, setting, sessions },
      }),
    enabled: !!form.staffId && sessions.length > 0 && !result,
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });
  const checks = new Map(check.data && check.data.results.length === sessions.length ? sessions.map((s, i) => [s.start, check.data!.results[i]!]) : []);
  const warnings = [...checks.values()].filter((c) => c.conflict || c.booked || c.clientAway || c.outsideAvailability || c.onHold).length;
  // About the therapist, not a time: doesn't take sessions, or this would be a new client.
  const bookingNote = form.staffId && check.data && !result ? check.data.bookingNote : null;
  const wrongSetting = form.staffId && check.data && !result ? check.data.wrongSetting : null;
  // Clients to avoid: the server refuses the booking, so it can't be sent.
  const excluded = !!(form.staffId && form.clientId && check.data && !result && check.data.excluded);
  // Therapists who work in the service's setting first, then those with none set, then the rest.
  const fit = (s: { workSettings: WorkSetting[] }) => (!setting ? 0 : s.workSettings.includes(setting) ? 0 : s.workSettings.length ? 2 : 1);
  const staffOptions = [...(options.data?.staff ?? [])].sort((a, b) => fit(a) - fit(b));

  // Location follows where their hours put them at the first session (else their primary location),
  // until it's picked by hand.
  const workLocation = check.data?.results[0]?.workLocation ?? null;
  useEffect(() => {
    if (placeTouched || result || !form.staffId || !check.data) return;
    const next = workLocation ?? '';
    if (next !== form.location) set({ location: next, room: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workLocation, placeTouched, form.staffId, check.data]);

  const body: AppointmentCreate | null =
    form.staffId && form.clientId && form.serviceId && sessions.length && !tooMany
      ? {
          staffId: form.staffId,
          projectId: form.clientId,
          taskId: form.serviceId,
          billable: form.billable,
          tagIds: form.tagIds,
          location: form.location.trim() || null,
          room: form.room.trim() || null,
          sessions,
        }
      : null;

  const save = useMutation({
    mutationFn: (b: AppointmentCreate) => api<AppointmentCreateResult>('/appointments', { method: 'POST', body: b }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      void queryClient.invalidateQueries({ queryKey: ['calendar'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-availability'] });
      if (!r.skipped && !r.failed) {
        toast.success(r.created === 1 ? 'Session booked in Clockify.' : `${r.created} sessions booked in Clockify.`);
        onDone();
        return;
      }
      setResult(r);
    },
  });
  const err = save.error instanceof ApiRequestError ? save.error : save.error ? { message: save.error.message } : null;
  const outcome = new Map(result?.results.map((r) => [r.start, r]));

  if (options.isError) return <ErrorState message={options.error.message} onRetry={() => void options.refetch()} />;
  const locked = !!result || save.isPending;
  const today = toInputDate(new Date());
  const tomorrow = toInputDate(addDays(new Date(), 1));

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (body && !roomBlocked && !locked) save.mutate(body);
      }}
    >
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-4">
        {err && (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden="true" />
            <AlertTitle>Not booked</AlertTitle>
            <AlertDescription>{err.message}</AlertDescription>
          </Alert>
        )}
        {result && (
          <Alert variant={result.created ? 'default' : 'destructive'} role="status">
            {result.created ? <CircleCheck aria-hidden="true" /> : <AlertTriangle aria-hidden="true" />}
            <AlertTitle>
              Booked {result.created} of {result.results.length}
            </AlertTitle>
            <AlertDescription>
              {[result.skipped && `${result.skipped} already booked, so skipped`, result.failed && `${result.failed} not booked`].filter(Boolean).join('; ')}. Each one is marked below.
            </AlertDescription>
          </Alert>
        )}

        <fieldset disabled={locked} className="space-y-5">
          <div className="space-y-1.5">
            <HelpTarget help={APPOINTMENTS_HELP.therapist}>
              <Label htmlFor={`${ids}-staff`}>
                Therapist <span className="text-destructive">*</span>
              </Label>
            </HelpTarget>
            {options.isPending ? (
              <Skeleton className="h-9 w-full" />
            ) : (
              <Combobox
                id={`${ids}-staff`}
                value={form.staffId}
                options={staffOptions.filter((s) => s.bookingStatus !== 'not_bookable')}
                // Supervisors and managers who don't do sessions: only when searched for by name.
                hidden={{ heading: 'Not bookable', options: staffOptions.filter((s) => s.bookingStatus === 'not_bookable') }}
                placeholder="Pick a therapist"
                onChange={(staffId) => {
                  const ws = options.data!.staff.find((s) => s.id === staffId)?.workspaceId;
                  // Clients and tags belong to a workspace: keep them only within the same one.
                  set(ws === workspaceId ? { staffId } : { staffId, clientId: '', serviceId: null, tagIds: [] });
                }}
              />
            )}
            {bookingNote && (
              <p className="flex items-start gap-1.5 text-xs text-warning" role="status">
                <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                {bookingNote === 'not_bookable' ? 'Not bookable: doesn’t take sessions' : 'Not taking new clients, and hasn’t had a session with this client'}
              </p>
            )}
            {excluded && (
              <p className="flex items-start gap-1.5 text-xs text-destructive" role="alert">
                <CircleSlash className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                {CLIENT_EXCLUDED_TEXT}. Pick another therapist.
              </p>
            )}
            {wrongSetting && (
              <p className="flex items-start gap-1.5 text-xs text-warning" role="status">
                <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                {wrongSettingText(wrongSetting)}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${ids}-client`}>
              Client <span className="text-destructive">*</span>
            </Label>
            {!workspaceId ? (
              <Button id={`${ids}-client`} variant="outline" className="w-full justify-start font-normal text-muted-foreground" disabled>
                Pick a therapist first
              </Button>
            ) : lists.isError ? (
              <ErrorState message={lists.error.message} onRetry={() => void lists.refetch()} />
            ) : lists.isPending ? (
              <Skeleton className="h-9 w-full" />
            ) : (
              <Combobox
                id={`${ids}-client`}
                value={form.clientId}
                options={lists.data.clients}
                placeholder="Pick a client"
                onChange={(clientId) => set({ clientId, serviceId: clientId === form.clientId ? form.serviceId : null })}
              />
            )}
          </div>

          <div className="space-y-1.5">
            <HelpTarget help={APPOINTMENTS_HELP.service}>
              <Label htmlFor={`${ids}-service`}>
                Service <span className="text-destructive">*</span>
              </Label>
            </HelpTarget>
            {services.isPending && form.clientId ? (
              <Skeleton className="h-9 w-full" />
            ) : services.isError ? (
              <ErrorState message={services.error.message} onRetry={() => void services.refetch()} />
            ) : (
              <Select value={form.serviceId ?? ''} onValueChange={(v) => set({ serviceId: v })} disabled={!form.clientId || locked}>
                <SelectTrigger id={`${ids}-service`} className="w-full">
                  <SelectValue placeholder={form.clientId ? (services.data?.services.length ? 'Pick a service' : 'This client has no services') : 'Pick a client first'} />
                </SelectTrigger>
                <SelectContent>
                  {(services.data?.services ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <Label htmlFor={`${ids}-date`}>{form.repeat ? 'Starts on' : 'Date'}</Label>
              {first && <span className="text-xs font-medium text-primary">{longDate.format(fromInputDate(form.date) ?? first)}</span>}
            </div>
            <div className="flex gap-2">
              <Popover>
                <PopoverTrigger asChild>
                  <Button id={`${ids}-date`} variant="outline" className="flex-1 justify-start font-normal">
                    <CalendarDays className="text-muted-foreground" aria-hidden="true" />
                    {form.date}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={fromInputDate(form.date) ?? undefined}
                    defaultMonth={fromInputDate(form.date) ?? undefined}
                    weekStartsOn={(firstDayOfWeek() % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6}
                    onSelect={(d) => d && set({ date: toInputDate(d), ...(form.weekdays.length <= 1 ? { weekdays: [d.getDay()] } : {}) })}
                  />
                </PopoverContent>
              </Popover>
              <Button type="button" variant={form.date === today ? 'secondary' : 'outline'} onClick={() => set({ date: today, ...(form.weekdays.length <= 1 ? { weekdays: [new Date().getDay()] } : {}) })}>
                Today
              </Button>
              <Button
                type="button"
                variant={form.date === tomorrow ? 'secondary' : 'outline'}
                onClick={() => set({ date: tomorrow, ...(form.weekdays.length <= 1 ? { weekdays: [addDays(new Date(), 1).getDay()] } : {}) })}
              >
                Tomorrow
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-start`}>Start</Label>
              <Input id={`${ids}-start`} type="time" step={60} value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-end`}>End</Label>
              <Input
                id={`${ids}-end`}
                type="time"
                step={60}
                value={firstEnd ? hhmmOf(firstEnd) : ''}
                disabled={!first}
                onChange={(e) => {
                  const durationMinutes = durationTo(form.startTime, e.target.value);
                  if (durationMinutes !== null) set({ durationMinutes });
                }}
                required
              />
              {first && firstEnd && firstEnd.getDate() !== first.getDate() && <p className="text-xs text-muted-foreground">Next day</p>}
            </div>
            <div className="space-y-1.5">
              <HelpTarget help={APPOINTMENTS_HELP.duration} label="Start, end and duration">
                <Label htmlFor={`${ids}-duration`}>Duration</Label>
              </HelpTarget>
              <Select value={String(form.durationMinutes)} onValueChange={(v) => set({ durationMinutes: Number(v) })} disabled={locked}>
                <SelectTrigger id={`${ids}-duration`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {durationChoices(form.durationMinutes).map((m) => (
                    <SelectItem key={m} value={String(m)}>
                      {formatDuration(m * 60)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-3 rounded-lg border p-3">
            <label htmlFor={`${ids}-repeat`} className="flex cursor-pointer items-center gap-3">
              <span className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden="true">
                <Repeat className="size-4" />
              </span>
              <span className="flex-1">
                <span className="block text-sm font-medium">Repeats weekly</span>
                <span className="block text-xs text-muted-foreground">Book a series on the days you pick</span>
              </span>
              <Switch
                id={`${ids}-repeat`}
                checked={form.repeat}
                onCheckedChange={(repeat) => set({ repeat, ...(repeat && !form.weekdays.length ? { weekdays: [fromInputDate(form.date)?.getDay() ?? 1] } : {}) })}
              />
            </label>

            {form.repeat && (
              <div className="space-y-3 border-t pt-3">
                <div className="space-y-1.5">
                  <HelpTarget help={APPOINTMENTS_HELP.repeatDays} label="Repeat days">
                    <span className="text-sm font-medium" id={`${ids}-days`}>
                      On
                    </span>
                  </HelpTarget>
                  <div className="flex flex-wrap gap-1" role="group" aria-labelledby={`${ids}-days`}>
                    {WEEK.map((day) => {
                      const on = form.weekdays.includes(day);
                      return (
                        <Button
                          key={day}
                          type="button"
                          size="sm"
                          variant={on ? 'default' : 'outline'}
                          aria-pressed={on}
                          className="w-11"
                          onClick={() => set({ weekdays: on ? form.weekdays.filter((d) => d !== day) : [...form.weekdays, day] })}
                        >
                          {weekdayName(day)}
                        </Button>
                      );
                    })}
                  </div>
                  {!form.weekdays.length && <p className="text-xs text-destructive">Pick at least one day.</p>}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <HelpTarget help={APPOINTMENTS_HELP.repeatEnds} label="Ends">
                      <Label htmlFor={`${ids}-ends`}>Ends</Label>
                    </HelpTarget>
                    <Select value={form.endMode} onValueChange={(v) => set({ endMode: v as Form['endMode'] })} disabled={locked}>
                      <SelectTrigger id={`${ids}-ends`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="count">After a number of sessions</SelectItem>
                        <SelectItem value="date">On a date</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {form.endMode === 'count' ? (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${ids}-count`}>Sessions</Label>
                      <Input
                        id={`${ids}-count`}
                        type="number"
                        min={1}
                        max={APPOINTMENT_CREATE_MAX}
                        value={form.count}
                        onChange={(e) => set({ count: Math.max(1, Math.min(APPOINTMENT_CREATE_MAX, Number(e.target.value) || 1)) })}
                      />
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${ids}-until`}>Last day</Label>
                      <Input id={`${ids}-until`} type="date" min={form.date} value={form.until} onChange={(e) => set({ until: e.target.value })} />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </fieldset>

        {/* Every session it will book, with what we know about the therapist then; after saving, what happened to each. */}
        {form.staffId && all.length > 0 && (form.repeat || result || checks.size > 0) && (
          <SessionList
            starts={all.slice(0, APPOINTMENT_CREATE_MAX)}
            durationMinutes={form.durationMinutes}
            skipped={skipped}
            onToggle={
              locked || !form.repeat
                ? null
                : (d) =>
                    setSkipped((s) => {
                      const next = new Set(s);
                      if (!next.delete(key(d))) next.add(key(d));
                      return next;
                    })
            }
            checks={checks}
            outcome={outcome}
            tooMany={tooMany}
            showAll={form.repeat}
          />
        )}

        <fieldset disabled={locked} className="space-y-5">
          <PlacePicker
            idPrefix={ids}
            staffId={form.staffId || null}
            location={form.location}
            room={form.room}
            start={first}
            end={firstEnd}
            projectId={form.clientId || null}
            service={services.data?.services.find((x) => x.id === form.serviceId)?.name ?? null}
            onChange={(patch) => {
              if (patch.location !== undefined) setPlaceTouched(true);
              set(patch);
            }}
            onBlocked={setRoomBlocked}
            suggestions={filterOptions}
          />

          <div className="space-y-1.5">
            <HelpTarget help={APPOINTMENTS_HELP.tags}>
              <Label htmlFor={`${ids}-tags`}>Tags</Label>
            </HelpTarget>
            {!workspaceId ? (
              <Button id={`${ids}-tags`} variant="outline" className="w-full justify-start font-normal text-muted-foreground" disabled>
                Pick a therapist first
              </Button>
            ) : lists.isPending ? (
              <Skeleton className="h-9 w-full" />
            ) : (
              <TagPicker id={`${ids}-tags`} value={form.tagIds} options={lists.data?.tags ?? []} onChange={(tagIds) => set({ tagIds })} />
            )}
          </div>

          <label htmlFor={`${ids}-billable`} className="flex cursor-pointer items-center gap-3 rounded-lg border p-3">
            <span className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden="true">
              <ReceiptText className="size-4" />
            </span>
            <span className="flex-1">
              <span className="block text-sm font-medium">Billable</span>
              <span className="block text-xs text-muted-foreground">Counts toward invoices</span>
            </span>
            <Switch id={`${ids}-billable`} checked={form.billable} onCheckedChange={(billable) => set({ billable })} disabled={locked} />
          </label>
        </fieldset>
      </div>

      <SheetFooter className="flex-row items-center gap-2 border-t">
        {result ? (
          <Button type="button" className="ml-auto" onClick={onDone}>
            Done
          </Button>
        ) : (
          <>
            <span className="mr-auto text-xs text-muted-foreground" aria-live="polite">
              {!form.staffId || !form.clientId || !form.serviceId
                ? 'Pick a therapist, client and service'
                : tooMany
                  ? `At most ${APPOINTMENT_CREATE_MAX} sessions at once`
                  : !sessions.length
                    ? 'No sessions to book'
                    : excluded
                      ? 'Can’t be booked with this client'
                    : warnings
                      ? `${warnings} with a warning`
                      : bookingNote || wrongSetting
                        ? 'Check the therapist note'
                      : sessions.length === 1
                        ? 'Saved to Clockify'
                        : `${sessions.length} sessions, saved to Clockify`}
            </span>
            <Button type="button" variant="outline" onClick={onDone} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!body || !!roomBlocked || excluded || save.isPending}>
              <Check aria-hidden="true" />
              {save.isPending ? 'Booking…' : `Book${sessions.length > 1 ? ` ${sessions.length} sessions` : ''}${warnings || bookingNote || wrongSetting ? ' anyway' : ''}`}
            </Button>
          </>
        )}
      </SheetFooter>
    </form>
  );
}

function SessionList(p: {
  starts: Date[];
  durationMinutes: number;
  skipped: Set<string>;
  onToggle: ((d: Date) => void) | null;
  checks: Map<string, AvailabilityCheckMany['results'][number]>;
  outcome: Map<string, AppointmentCreateResult['results'][number]>;
  tooMany: boolean;
  /** false: one session, shown only for its warning. */
  showAll: boolean;
}) {
  const shown = (d: Date) => {
    const c = p.checks.get(d.toISOString());
    return p.outcome.has(d.toISOString()) || !!c?.conflict || !!c?.booked || !!c?.clientAway || !!c?.outsideAvailability || !!c?.onHold || c?.hoursSet === false;
  };
  const rows = p.showAll ? p.starts : p.starts.filter(shown);
  if (!rows.length) return null;
  const included = p.starts.length - p.starts.filter((d) => p.skipped.has(key(d))).length;
  return (
    <section aria-label="Sessions to book" className="space-y-1.5">
      {p.showAll && (
        <div className="flex items-baseline justify-between">
          <HelpTarget help={APPOINTMENTS_HELP.sessionList}>
            <span className="text-sm font-medium">Sessions</span>
          </HelpTarget>
          <span className="text-xs text-muted-foreground">
            {included} of {p.starts.length}
            {p.tooMany && ` (first ${APPOINTMENT_CREATE_MAX} only)`}
          </span>
        </div>
      )}
      <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border">
        {rows.map((d) => {
          const k = key(d);
          const off = p.skipped.has(k);
          const c = p.checks.get(k);
          const r = p.outcome.get(k);
          const end = new Date(d.getTime() + p.durationMinutes * 60_000);
          const note = r
            ? r.status === 'created'
              ? null
              : r.message
            : c?.conflict
              ? conflictText(c.conflict)
              : c?.booked
                ? c.booked === 1
                  ? 'Already has a session then'
                  : `Already has ${c.booked} sessions then`
                : c?.clientAway
                  ? 'Client away then'
                  : c?.outsideAvailability
                    ? OUTSIDE_AVAILABILITY_TEXT
                    : c?.onHold
                      ? 'On hold for a proposal'
                      : null;
          // Not a warning: there's just nothing to check this day against.
          const noHours = !r && !note && c && !c.hoursSet;
          return (
            <li key={k} className={cn('flex items-center gap-2 px-3 py-2 text-sm', off && 'text-muted-foreground')}>
              <span className="flex size-5 shrink-0 items-center justify-center" aria-hidden="true">
                {r?.status === 'created' ? (
                  <CircleCheck className="size-4 text-success" />
                ) : r ? (
                  <CircleSlash className={cn('size-4', r.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')} />
                ) : c?.conflict ? (
                  <CalendarX2 className="size-4 text-destructive" />
                ) : c?.booked || c?.clientAway || c?.outsideAvailability || c?.onHold ? (
                  <AlertTriangle className="size-4 text-warning" />
                ) : (
                  <CalendarPlus className="size-4 text-muted-foreground" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn('block tabular-nums', off && 'line-through')}>
                  {rowDate.format(d)} · {timeFmt.format(d)}–{timeFmt.format(end)}
                </span>
                {r?.status === 'created' && <span className="block text-xs text-success">Booked</span>}
                {note && !off && <span className={cn('block text-xs', r?.status === 'skipped' ? 'text-muted-foreground' : !r && !c?.conflict ? 'text-warning' : 'text-destructive')}>{note}</span>}
                {noHours && !off && <span className="block text-xs text-muted-foreground">No hours set for this day</span>}
                {off && <span className="block text-xs">Won’t be booked</span>}
              </span>
              {p.onToggle && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  onClick={() => p.onToggle!(d)}
                  aria-label={off ? `Book ${rowDate.format(d)} after all` : `Don’t book ${rowDate.format(d)}`}
                  title={off ? 'Book this one' : 'Leave this one out'}
                >
                  {off ? <Undo2 aria-hidden="true" /> : <X aria-hidden="true" />}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** "New session" slide-over. Saves to Clockify. */
export function AppointmentCreateSheet({ open, defaults, onClose }: { open: boolean; defaults: CreateDefaults; onClose: () => void }) {
  const [dirty, setDirty] = useState(false);
  // A fresh form every time it opens.
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (open) {
      setRound((r) => r + 1);
      setDirty(false);
    }
  }, [open]);
  const requestClose = () => {
    if (dirty && !window.confirm('Discard this booking?')) return;
    onClose();
  };
  return (
    <Sheet open={open} onOpenChange={(o) => !o && requestClose()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md" aria-describedby={undefined}>
        <SheetHeader className="flex-row items-center gap-3 pr-12">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden="true">
            <CalendarPlus className="size-4" />
          </span>
          <div className="min-w-0">
            <HelpTarget help={APPOINTMENTS_HELP.newSession}>
              <SheetTitle>New session</SheetTitle>
            </HelpTarget>
            <SheetDescription>Booked in Clockify for the therapist.</SheetDescription>
          </div>
        </SheetHeader>
        {open && <CreateForm key={round} defaults={defaults} onDirty={setDirty} onDone={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

/**
 * Booking from a page: `button` is the "New session" button (null without appointments.create),
 * `openAt` opens the form with a therapist and time filled in (e.g. an empty calendar slot).
 */
export function useNewSession(base: CreateDefaults = {}): { canCreate: boolean; openAt: ((d: CreateDefaults) => void) | undefined; button: ReactNode; sheet: ReactNode } {
  const canCreate = useCan('appointments.create');
  const [state, setState] = useState<{ open: boolean; defaults: CreateDefaults }>({ open: false, defaults: {} });
  const openAt = (d: CreateDefaults) => setState({ open: true, defaults: { ...base, ...d } });
  return {
    canCreate,
    openAt: canCreate ? openAt : undefined,
    button: canCreate ? (
      <Button size="sm" className="h-8" onClick={() => openAt({})}>
        <CalendarPlus aria-hidden="true" />
        New session
      </Button>
    ) : null,
    sheet: canCreate ? <AppointmentCreateSheet open={state.open} defaults={state.defaults} onClose={() => setState((s) => ({ ...s, open: false }))} /> : null,
  };
}

/** yyyy-mm-dd and HH:mm for a calendar slot. */
export const slotDefaults = (day: Date, minutes: number, staffId?: string): CreateDefaults => ({
  ...(staffId ? { staffId } : {}),
  date: toInputDate(day),
  startTime: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
});
