import { serviceWarningText } from '@/lib/service-warning';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarDays, CalendarPlus, CalendarX2, Check, CircleCheck, CircleSlash, ReceiptText, Repeat, Undo2, UserPlus, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  APPOINTMENT_CREATE_MAX,
  GENDER_RULE_TEXT, type GenderForClient, CLIENT_EXCLUDED_TEXT, keepTherapistText,
  NEEDS_ASSISTANT_TEXT,
  OUTSIDE_AVAILABILITY_TEXT,
  isAssistantService,
  isOtherLocation,
  locationToFill,
  isHolidayStatus,
  notOfferedText,
  serviceKey,
  sessionSetting,
  type AppointmentCreate,
  type AppointmentCreateResult,
  type AppointmentFilterOptions,
  type AssistantOptions,
  type AvailabilityCheckMany,
  type CreateOptions,
  type EditOptions,
  type ServiceOptions,
  type WorkSetting,
  DYAD_TEXT,
  dyadRefusedText,
  travelGapText,
  type SessionType,
  isOnWeek, type RepeatWeeks,
} from '@vitalhis/shared';
import { useClinicSettings, useNameRules } from '@/lib/clinic-settings';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Checkbox } from '@/components/ui/checkbox';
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
import { DurationField, sessionMinutes } from '@/components/duration-field';
import { TimeField } from '@/components/time-field';
import { Combobox, TagPicker, durationTo, hhmmOf, type CalendarTimes } from '@/components/appointment-panel';
import { StatusSelect } from '@/components/session-status';
import { PlacePicker } from '@/components/locations/place-picker';
import { conflictText, wrongSettingText } from '@/components/calendar/availability';
import { api, ApiRequestError } from '@/lib/api';
import { addDays, firstDayOfWeek, fromInputDate, toInputDate } from '@/lib/date-ranges';
import { Money } from '@/lib/amounts';
import { formatDuration } from '@/lib/format';
import { useCan } from '@/lib/session';
import { SessionTypeField } from '@/components/session-type';
import { TherapistPicker, pickerTimes } from '@/components/therapist-picker/therapist-picker';
import { RepeatsSelect } from '@/components/schedule/repeats-field';
import { narrowServices } from '@/lib/service-therapists';
import { TIGHT } from '@/components/data-table/tool-row';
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
  /** From Duplicate on a calendar: the rest of the session, and where the original is (a copy has to go somewhere else). */
  serviceId?: string;
  location?: string;
  room?: string;
  tagIds?: string[];
  billable?: boolean;
  copyOf?: { start: string; staffId: string | null };
}

interface Form {
  staffId: string;
  clientId: string;
  serviceId: string | null;
  date: string;
  startTime: string;
  /** Null while blank. */
  durationMinutes: number | null;
  repeat: boolean;
  everyWeeks: RepeatWeeks;
  weekdays: number[];
  endMode: 'never' | 'count' | 'date';
  count: number;
  until: string;
  location: string;
  room: string;
  /** Non-null only when the person picked a status different from defaultStatus. */
  status: string | null;
  /** What the person picked; undefined follows the suggestion. */
  picked?: { type: SessionType | null; coveringFor: string | null };
  tagIds: string[];
  billable: boolean;
}

function nextHour(): string {
  const d = new Date();
  return `${String(Math.min(d.getHours() + 1, 23)).padStart(2, '0')}:00`;
}

function initialForm(d: CreateDefaults, canRepeat: boolean): Form {
  const date = d.date ?? toInputDate(new Date());
  return {
    staffId: d.staffId ?? '',
    clientId: d.clientId ?? '',
    serviceId: d.serviceId ?? null,
    date,
    startTime: d.startTime ?? nextHour(),
    durationMinutes: d.durationMinutes ?? 60,
    repeat: canRepeat && (d.repeatWeeks ?? 1) > 1,
    everyWeeks: 1,
    weekdays: [fromInputDate(date)?.getDay() ?? 1],
    endMode: (d.repeatWeeks ?? 1) > 1 ? 'count' : 'never',
    count: d.repeatWeeks && d.repeatWeeks > 1 ? d.repeatWeeks : 10,
    until: toInputDate(addDays(fromInputDate(date) ?? new Date(), 7 * 12)),
    location: d.location ?? '',
    room: d.room ?? '',
    status: null,
    tagIds: d.tagIds ?? [],
    billable: d.billable ?? true,
  };
}

/** The start of every session the form describes, in local time. */
/** Sessions then that don't make a dyad with this client. */
const doubleBooked = (c: { booked: number; dyad: unknown }) => c.booked > 0 && c.dyad !== 'ok';

export function occurrences(f: Pick<Form, 'date' | 'startTime' | 'repeat' | 'everyWeeks' | 'weekdays' | 'endMode' | 'count' | 'until'>): Date[] {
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
    if (f.weekdays.includes(d.getDay()) && isOnWeek({ everyWeeks: f.everyWeeks, anchorWeek: f.date }, toInputDate(d))) out.push(at(d));
  }
  return out;
}

const key = (d: Date) => d.toISOString();

/** The end (exclusive) of the weeks booked now: what "Make sessions ahead" covers, and at least one week from the start. */
function bookedThrough(startDate: string, weeksAhead: number): Date {
  const now = new Date();
  const nextMonday = addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), ((8 - now.getDay()) % 7) || 7);
  const jobEnd = addDays(nextMonday, weeksAhead * 7);
  const firstWeek = addDays(fromInputDate(startDate) ?? now, 7);
  return firstWeek > jobEnd ? firstWeek : jobEnd;
}

interface BookingOutcome {
  therapist: AppointmentCreateResult;
  assistant?: {
    requested: AppointmentCreate['sessions'];
    result?: AppointmentCreateResult;
    error?: string;
  };
}

/** `onDone(true)`: something was booked. */
export function CreateForm({ defaults, onDone, onDirty, moved, onTimes }: { defaults: CreateDefaults; onDone: (booked?: boolean) => void; onDirty: (dirty: boolean) => void } & CalendarTimes) {
  const rules = useNameRules();
  // Without it the server books as billable, and the switch isn't shown.
  const seesBillable = useCan('billing.status');
  const queryClient = useQueryClient();
  const ids = useId();
  // Repeating makes a standing session: scheduling.
  const canRepeat = useCan('schedule.plan');
  const initial = useMemo(() => initialForm(defaults, canRepeat), [defaults, canRepeat]);
  const [form, setForm] = useState<Form>(initial);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  /** Sessions of the series the user took out (e.g. a holiday), by start time. */
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [roomBlocked, setRoomBlocked] = useState<string | null>(null);
  /** Location picked by hand; until then, and again for another client or service, it's filled in. */
  const [placeTouched, setPlaceTouched] = useState(!!defaults.location);
  /** Therapist assistant pairing: ticked by default when the service needs one. */
  const [bookAssistant, setBookAssistant] = useState(true);
  const [assistantStaffId, setAssistantStaffId] = useState('');
  const [assistantTouched, setAssistantTouched] = useState(false);
  const [bookingOutcome, setBookingOutcome] = useState<BookingOutcome | null>(null);
  const dirty = !bookingOutcome && JSON.stringify(form) !== JSON.stringify(initial);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const ownStaff = defaults.copyOf?.staffId ?? null;
  // Dragged on the calendar while the form is open.
  useEffect(() => {
    if (!moved || bookingOutcome) return;
    setForm((f) => ({
      ...f,
      date: toInputDate(moved.start),
      startTime: hhmmOf(moved.start),
      durationMinutes: Math.max(1, Math.round((moved.end.getTime() - moved.start.getTime()) / 60_000)),
      staffId: moved.staffId ?? ownStaff ?? f.staffId,
      ...(f.weekdays.length <= 1 ? { weekdays: [moved.start.getDay()] } : {}),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moved]);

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
    queryKey: ['appointment-services', workspaceId, form.clientId, form.staffId, form.date],
    queryFn: () =>
      api<ServiceOptions>(
        `/appointments/edit-options/services?workspaceId=${encodeURIComponent(workspaceId!)}&clientId=${encodeURIComponent(form.clientId)}${form.staffId ? `&staffId=${encodeURIComponent(form.staffId)}` : ''}${fromInputDate(form.date) ? `&date=${form.date}` : ''}`,
      ),
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === form.clientId ? prev : undefined),
    enabled: !!workspaceId && !!form.clientId,
    staleTime: 5 * 60_000,
  });
  const assistantOptions = useQuery({
    queryKey: ['appointment-assistant-options', workspaceId, form.clientId],
    queryFn: () =>
      api<AssistantOptions>(`/appointments/assistant-options?workspaceId=${encodeURIComponent(workspaceId!)}&clientId=${encodeURIComponent(form.clientId)}`),
    enabled: !!workspaceId && !!form.clientId,
    staleTime: 5 * 60_000,
  });
  // The gender rule: therapists this client isn't booked with are greyed out before they're picked.
  const genderRuleOn = useClinicSettings().data?.genderRule ?? false;
  const blocked = useQuery({
    queryKey: ['gender-rule', 'for-client', form.clientId],
    queryFn: () => api<GenderForClient>('/gender-rule/for-client', { method: 'POST', body: { projectId: form.clientId } }),
    enabled: genderRuleOn && !!form.clientId,
    staleTime: 5 * 60_000,
  });
  const genderBlocked = new Set(form.clientId ? blocked.data?.blockedStaffIds : []);
  // From the Slot Finder: pick its service once the client's services are known.
  useEffect(() => {
    if (!defaults.serviceName || form.serviceId || !services.data) return;
    const match = services.data.services.find((x) => x.name === defaults.serviceName);
    if (match) setForm((f) => (f.serviceId ? f : { ...f, serviceId: match.id }));
  }, [defaults.serviceName, form.serviceId, services.data]);
  // The only service they take is picked by itself.
  useEffect(() => {
    if (defaults.serviceName || form.serviceId || !services.data?.clientTakes) return;
    const takes = services.data.services.filter((x) => services.data.clientTakes!.includes(x.id) && !isAssistantService(x.name, rules));
    if (takes.length === 1) setForm((f) => (f.serviceId ? f : { ...f, serviceId: takes[0]!.id }));
  }, [defaults.serviceName, form.serviceId, services.data, rules]);
  const filterOptions = queryClient.getQueryData<AppointmentFilterOptions>(['appointments', 'filter-options']);

  // Repeating: the first weeks are booked now (as far as the weekly job looks); the job makes the rest.
  const weeksAhead = useClinicSettings().data?.autoSessionWeeks ?? null;
  const series = occurrences(form);
  const horizon = weeksAhead === null ? null : bookedThrough(form.date, weeksAhead);
  const all = form.repeat && horizon ? series.filter((d) => d < horizon) : series;
  const lastOne = series[series.length - 1];
  const endsOn = form.endMode === 'never' ? null : form.endMode === 'date' ? form.until : lastOne ? toInputDate(lastOne) : null;
  const jobOn = options.data?.autoSessionsOn ?? true;
  const later = form.repeat && (form.endMode === 'never' || series.length > all.length);
  const tooMany = all.length > APPOINTMENT_CREATE_MAX;
  const unskippedStarts = all.slice(0, APPOINTMENT_CREATE_MAX).filter((d) => !skipped.has(key(d)));
  const minutes = sessionMinutes(form.durationMinutes);
  const checkedSessions = minutes === null ? [] : unskippedStarts.map((s) => ({ start: s.toISOString(), end: new Date(s.getTime() + minutes * 60_000).toISOString() }));
  const first = all[0] ?? null;
  const firstEnd = first && minutes !== null ? new Date(first.getTime() + minutes * 60_000) : null;

  useEffect(() => {
    if (first && firstEnd) onTimes?.({ start: first, end: firstEnd, staffId: form.staffId && form.staffId !== ownStaff ? form.staffId : null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first?.getTime(), firstEnd?.getTime(), form.staffId, onTimes]);

  const location = form.location.trim() || null;
  // Clinic, In-home, Online… from the service and tags: checked against where the therapist works.
  const serviceName = services.data?.services.find((x) => x.id === form.serviceId)?.name ?? null;
  const tagNames = (lists.data?.tags ?? []).filter((t) => form.tagIds.includes(t.id)).map((t) => t.name);
  const setting = sessionSetting(serviceName, tagNames, rules);

  const times = pickerTimes(unskippedStarts.length ? unskippedStarts : [first], minutes);
  const pickerSlot = times && { ...times, projectId: form.clientId || null, serviceName, location, setting };
  const pickStaff = (staffId: string) => {
    const ws = options.data!.staff.find((s) => s.id === staffId)?.workspaceId;
    // Clients and tags belong to a workspace: keep them only within the same one.
    if (ws !== workspaceId) {
      set({ staffId, clientId: '', serviceId: null, status: null, tagIds: [] });
      setAssistantStaffId('');
      setAssistantTouched(false);
      setBookAssistant(true);
    } else {
      set({ staffId });
    }
  };

  // Therapist assistant: does this client need one for the chosen service?
  const needsAssistant =
    !!serviceName &&
    !isAssistantService(serviceName, rules) &&
    (assistantOptions.data?.serviceNames ?? []).some((n) => serviceKey(n) === serviceKey(serviceName));
  const assistantTask = services.data?.services.find((s) => isAssistantService(s.name, rules)) ?? null;
  const alsoBookAssistant = needsAssistant && !!assistantTask && bookAssistant;
  const assistantChoices = useMemo(
    () => (assistantOptions.data?.assistants ?? []).filter((a) => a.staffId !== form.staffId),
    [assistantOptions.data, form.staffId],
  );

  // Never allow the chosen therapist as the assistant; prefill with the first preferred assistant.
  useEffect(() => {
    if (assistantStaffId && (assistantStaffId === form.staffId || (assistantOptions.data && !assistantChoices.some((a) => a.staffId === assistantStaffId)))) {
      setAssistantStaffId('');
      return;
    }
    if (!needsAssistant || !assistantOptions.data || assistantTouched || assistantStaffId) return;
    const firstPreferred = assistantChoices.find((a) => a.preferred);
    if (firstPreferred) setAssistantStaffId(firstPreferred.staffId);
  }, [needsAssistant, assistantOptions.data, assistantChoices, assistantTouched, assistantStaffId, form.staffId]);

  const rateFor = (name: string | null) => {
    if (!name || !assistantOptions.data?.rates) return null;
    const target = serviceKey(name);
    for (const [k, v] of Object.entries(assistantOptions.data.rates)) {
      if (serviceKey(k) === target) return v;
    }
    return null;
  };
  const serviceRateCents = needsAssistant ? rateFor(serviceName) : null;
  const assistantRateCents = needsAssistant ? rateFor(assistantTask?.name ?? rules.assistantService) : null;
  const serviceChargeCents = serviceRateCents !== null && minutes !== null ? Math.round((serviceRateCents * minutes) / 60) : null;
  const assistantChargeCents = assistantRateCents !== null && minutes !== null ? Math.round((assistantRateCents * minutes) / 60) : null;

  const check = useQuery({
    queryKey: ['staff-availability', 'check-many', form.staffId, location, form.clientId, setting, serviceName, checkedSessions],
    queryFn: () =>
      api<AvailabilityCheckMany>('/staff-availability/check-many', {
        method: 'POST',
        body: { staffId: form.staffId, location, projectId: form.clientId || null, setting, service: serviceName, sessions: checkedSessions },
      }),
    enabled: !!form.staffId && checkedSessions.length > 0 && !bookingOutcome,
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });
  const checks = new Map(check.data && check.data.results.length === checkedSessions.length ? checkedSessions.map((s, i) => [s.start, check.data!.results[i]!]) : []);
  // On a clinic holiday only a holiday can be saved: picked as the status, or a date of a weekly session.
  // Anything else is left out of the count and not sent.
  const holidayStatus = lists.data?.statuses.find((s) => isHolidayStatus(s, rules)) ?? null;
  const asHoliday = holidayStatus && (form.repeat || isHolidayStatus(form.status, rules)) ? holidayStatus : null;
  const onHoliday = [...checks.entries()].filter(([, c]) => !!c.closed).map(([k]) => k);
  const closedStarts = new Set(asHoliday ? [] : onHoliday);
  // The service is paused then: the server refuses it, so it's left out too.
  const pausedStarts = new Set([...checks.entries()].filter(([k, c]) => c.serviceHold?.kind === 'service_held' && !(asHoliday && onHoliday.includes(k))).map(([k]) => k));
  const sessions = checkedSessions.filter((s) => !closedStarts.has(s.start) && !pausedStarts.has(s.start));
  // The server never bills these.
  const neverBilled = !!asHoliday && sessions.length > 0 && sessions.every((s) => onHoliday.includes(s.start));
  const singleClosed = !form.repeat && !asHoliday && first ? (checks.get(key(first))?.closed ?? null) : null;
  const singlePaused = !form.repeat && !!first && pausedStarts.has(key(first));

  const assistantCheck = useQuery({
    queryKey: ['staff-availability', 'check-many', assistantStaffId, location, form.clientId, setting, sessions],
    queryFn: () =>
      api<AvailabilityCheckMany>('/staff-availability/check-many', {
        method: 'POST',
        body: { staffId: assistantStaffId, location, projectId: form.clientId || null, setting, service: assistantTask?.name ?? rules.assistantService, sessions },
      }),
    enabled: alsoBookAssistant && !!assistantStaffId && sessions.length > 0 && !bookingOutcome,
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });
  const assistantChecks = new Map(
    alsoBookAssistant && assistantStaffId && assistantCheck.data && assistantCheck.data.results.length === sessions.length
      ? sessions.map((s, i) => [s.start, assistantCheck.data!.results[i]!])
      : [],
  );
  const warnings = [...checks.values()].filter((c) => !c.closed && (c.conflict || doubleBooked(c) || c.clientAway || c.serviceHold?.kind === 'service_ended' || c.notOffered || c.outsideAvailability || c.onHold || c.travel)).length;
  const assistantWarnings = [...assistantChecks.values()].filter((c) => c.conflict || doubleBooked(c) || c.notOffered || c.onHold).length;
  const totalWarnings = warnings + assistantWarnings;
  // About the therapist, not a time: doesn't take sessions, or this would be a new client.
  const bookingNote = form.staffId && check.data && !bookingOutcome ? check.data.bookingNote : null;
  const wrongSetting = form.staffId && check.data && !bookingOutcome ? check.data.wrongSetting : null;
  // Clients to avoid: the server refuses the booking, so it can't be sent.
  const excluded = !!(form.staffId && form.clientId && check.data && !bookingOutcome && check.data.excluded);
  const genderRule = !!(form.staffId && form.clientId && check.data && !bookingOutcome && check.data.genderRule);
  const keep = form.staffId && form.clientId && check.data && !bookingOutcome ? check.data.keep : null;
  const assistantBookingNote = alsoBookAssistant && assistantStaffId && assistantCheck.data && !bookingOutcome ? assistantCheck.data.bookingNote : null;
  const assistantWrongSetting = alsoBookAssistant && assistantStaffId && assistantCheck.data && !bookingOutcome ? assistantCheck.data.wrongSetting : null;
  const assistantExcluded = !!(alsoBookAssistant && assistantStaffId && form.clientId && assistantCheck.data && !bookingOutcome && assistantCheck.data.excluded);
  const assistantGenderRule = !!(alsoBookAssistant && assistantStaffId && form.clientId && assistantCheck.data && !bookingOutcome && assistantCheck.data.genderRule);
  const assistantMissingPick = alsoBookAssistant && !assistantStaffId;
  // Therapists who work in the service's setting first, then those with none set, then the rest.
  const fit = (s: { workSettings: WorkSetting[] }) => (!setting ? 0 : s.workSettings.includes(setting) ? 0 : s.workSettings.length ? 2 : 1);
  const staffOptions = [...(options.data?.staff ?? [])].sort((a, b) => fit(a) - fit(b));

  // Where this client has the service, else where their hours put the
  // therapist at the first session (else their primary location), until it's picked by hand.
  const workLocation = check.data?.results[0]?.workLocation ?? null;
  const usualLocation = services.data?.services.find((x) => x.id === form.serviceId)?.usualLocation;
  useEffect(() => {
    if (placeTouched || bookingOutcome || (usualLocation === undefined && form.staffId && !check.data)) return;
    const next = locationToFill(usualLocation, workLocation) ?? '';
    if (next !== form.location) set({ location: next, room: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usualLocation?.value, usualLocation === null, workLocation, placeTouched, form.staffId, check.data]);

  // One session: cover for whoever has the client's standing session then, else one-time, until it's picked by hand.
  const standsIn = check.data?.results[0]?.standingStaffId ?? null;
  const suggestedType = standsIn && standsIn !== form.staffId ? { type: 'coverage' as const, coveringFor: standsIn } : { type: 'one_time' as const, coveringFor: null };
  const sessionType = form.picked ?? suggestedType;
  const typesOn = !!lists.data?.typesOn && !form.repeat;

  const statuses = lists.data?.statuses ?? [];
  const newTags = (lists.data?.tags ?? []).filter((t) => t.canAdd);
  const defaultStatus = lists.data?.defaultStatus ?? null;

  const body: AppointmentCreate | null =
    form.staffId && form.clientId && form.serviceId && sessions.length && !tooMany && (!form.repeat || (horizon && form.weekdays.length))
      ? {
          staffId: form.staffId,
          projectId: form.clientId,
          taskId: form.serviceId,
          ...(seesBillable ? { billable: form.billable } : {}),
          // A copied session may have old tags, which new ones don't get.
          tagIds: form.tagIds.filter((t) => newTags.some((x) => x.id === t)),
          location: form.location.trim() || null,
          room: form.room.trim() || null,
          ...(form.status && form.status !== defaultStatus ? { status: form.status } : {}),
          ...(typesOn && sessionType.type !== 'standing' ? { type: sessionType.type, coveringFor: sessionType.coveringFor } : {}),
          sessions,
          ...(form.repeat
            ? {
                standing: {
                  weekdays: form.weekdays.map((d) => d || 7),
                  startsOn: form.date,
                  endsOn,
                  everyWeeks: form.everyWeeks,
                  skip: all.filter((d) => skipped.has(key(d))).map(toInputDate),
                },
              }
            : {}),
        }
      : null;

  const save = useMutation({
    mutationFn: async (b: AppointmentCreate): Promise<BookingOutcome> => {
      const therapistRes = await api<AppointmentCreateResult>('/appointments', { method: 'POST', body: b });
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      void queryClient.invalidateQueries({ queryKey: ['calendar'] });
      void queryClient.invalidateQueries({ queryKey: ['clients', 'detail'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-availability'] });
      if (!alsoBookAssistant || !assistantStaffId || !assistantTask) {
        return { therapist: therapistRes };
      }
      // Only book the assistant for sessions where the therapist session was created or skipped as duplicate.
      const qualifying = new Set(
        therapistRes.results
          .filter((r) => r.status === 'created' || (r.status === 'skipped' && r.code === 'duplicate'))
          .map((r) => r.start),
      );
      const assistantSessions = b.sessions.filter((s) => qualifying.has(s.start));
      if (!assistantSessions.length) {
        return { therapist: therapistRes };
      }
      const assistantBody: AppointmentCreate = {
        staffId: assistantStaffId,
        projectId: b.projectId,
        taskId: assistantTask.id,
        billable: b.billable,
        tagIds: b.tagIds,
        location: b.location,
        room: b.room,
        ...(b.status ? { status: b.status } : {}),
        ...(b.standing ? { standing: b.standing } : {}),
        sessions: assistantSessions,
      };
      try {
        const assistantRes = await api<AppointmentCreateResult>('/appointments', { method: 'POST', body: assistantBody });
        void queryClient.invalidateQueries({ queryKey: ['appointments'] });
        void queryClient.invalidateQueries({ queryKey: ['calendar'] });
        void queryClient.invalidateQueries({ queryKey: ['staff-availability'] });
        return { therapist: therapistRes, assistant: { requested: assistantSessions, result: assistantRes } };
      } catch (e) {
        return {
          therapist: therapistRes,
          assistant: {
            requested: assistantSessions,
            error: e instanceof Error ? e.message : 'Assistant booking failed.',
          },
        };
      }
    },
    onSuccess: (res, sent) => {
      if (sent.standing) for (const queryKey of [['standing-sessions'], ['agreed-schedule'], ['clients']]) void queryClient.invalidateQueries({ queryKey });
      const therapistClean = !res.therapist.skipped && !res.therapist.failed;
      const assistantClean = !res.assistant || (!res.assistant.error && !!res.assistant.result && !res.assistant.result.skipped && !res.assistant.result.failed);
      if (therapistClean && assistantClean) {
        if (res.assistant) {
          toast.success(
            res.therapist.created === 1
              ? 'Session and therapist assistant booked in Clockify.'
              : `${res.therapist.created} sessions and therapist assistant booked in Clockify.`,
          );
        } else {
          toast.success(res.therapist.created === 1 ? 'Session booked in Clockify.' : `${res.therapist.created} sessions booked in Clockify.`);
        }
        onDone(true);
        return;
      }
      setBookingOutcome(res);
    },
  });
  const err = save.error instanceof ApiRequestError ? save.error : save.error ? { message: save.error.message } : null;
  const result = bookingOutcome?.therapist ?? null;
  const outcome = new Map(result?.results.map((r) => [r.start, r]));
  const assistantOutcome = new Map(bookingOutcome?.assistant?.result?.results.map((r) => [r.start, r]));
  const assistantRequested = new Set(bookingOutcome?.assistant?.requested.map((s) => s.start));
  const assistantError = bookingOutcome?.assistant?.error ?? null;

  if (options.isError) return <ErrorState message={options.error.message} onRetry={() => void options.refetch()} />;
  const locked = !!bookingOutcome || save.isPending;
  const today = toInputDate(new Date());
  const tomorrow = toInputDate(addDays(new Date(), 1));
  const otherLocation = !bookingOutcome && !!usualLocation && isOtherLocation(form.location, usualLocation.value);
  const hasAnyNote = !!(bookingNote || wrongSetting || otherLocation || assistantBookingNote || assistantWrongSetting);
  // Don't book before we know whether this client needs an assistant.
  const assistantLoading = !!form.clientId && assistantOptions.isLoading;
  // A copy still on top of its original: it would be the same session twice.
  const notMoved = !!defaults.copyOf && form.staffId === defaults.copyOf.staffId && form.clientId === defaults.clientId && !!first && first.getTime() === new Date(defaults.copyOf.start).getTime();
  const canSubmit = !!body && !notMoved && !roomBlocked && !excluded && !genderRule && !assistantLoading && !assistantMissingPick && !assistantExcluded && !assistantGenderRule && !locked;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (body && canSubmit) save.mutate(body);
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
        {bookingOutcome && <BookingOutcomeAlert outcome={bookingOutcome} />}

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
              <TherapistPicker
                slot={pickerSlot}
                value={form.staffId}
                about={[lists.data?.clients.find((c) => c.id === form.clientId)?.name, serviceName]}
                canPick={(id) => staffOptions.some((s) => s.id === id) && !genderBlocked.has(id)}
                watch={!bookingOutcome}
                disabled={locked}
                onPick={pickStaff}
              >
                <Combobox
                  id={`${ids}-staff`}
                  value={form.staffId}
                  options={staffOptions.filter((s) => s.bookingStatus !== 'not_bookable' && !genderBlocked.has(s.id))}
                  groups={[
                    {
                      heading: 'Male therapists aren’t booked with female clients',
                      options: staffOptions.filter((s) => s.bookingStatus !== 'not_bookable' && genderBlocked.has(s.id)).map((s) => ({ ...s, disabled: true })),
                    },
                  ]}
                  // Supervisors and managers who don't do sessions: only when searched for by name.
                  hidden={{ heading: 'Not bookable', options: staffOptions.filter((s) => s.bookingStatus === 'not_bookable') }}
                  placeholder="Pick a therapist"
                  onChange={pickStaff}
                />
              </TherapistPicker>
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
            {genderRule && (
              <p className="flex items-start gap-1.5 text-xs text-destructive" role="alert">
                <CircleSlash className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                {GENDER_RULE_TEXT}. Pick another therapist.
              </p>
            )}
            {keep && (
              <p className="flex items-start gap-1.5 text-xs text-warning" role="status">
                <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                {keepTherapistText(keep)}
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
                onChange={(clientId) => {
                  if (clientId !== form.clientId) {
                    set({ clientId, serviceId: null });
                    setPlaceTouched(false);
                    setAssistantStaffId('');
                    setAssistantTouched(false);
                    setBookAssistant(true);
                  }
                }}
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
              <Combobox
                id={`${ids}-service`}
                value={form.serviceId ?? ''}
                options={services.data?.services ?? []}
                narrow={narrowServices(services.data, `${form.clientId}|${form.staffId}|${form.date}`)}
                placeholder={form.clientId ? (services.data?.services.length ? 'Pick a service' : 'This client has no services') : 'Pick a client first'}
                searchPlaceholder="Search services…"
                onChange={(serviceId) => {
                  if (serviceId !== form.serviceId) setPlaceTouched(false);
                  set({ serviceId });
                }}
                disabled={!form.clientId || locked}
              />
            )}
          </div>

          {form.clientId && assistantOptions.isError && (
            <ErrorState message={assistantOptions.error.message} onRetry={() => void assistantOptions.refetch()} />
          )}

          {needsAssistant && (
            <div className="space-y-3 rounded-lg border border-warning/40 bg-warning/5 p-3">
              <div className="flex items-center gap-2 text-sm font-medium text-warning">
                <UserPlus className="size-4 shrink-0" aria-hidden="true" />
                <HelpTarget help={APPOINTMENTS_HELP.therapistAssistant}>{NEEDS_ASSISTANT_TEXT}</HelpTarget>
              </div>

              {!assistantTask && (
                <p className="text-xs text-warning" role="status">
                  Add “{rules.assistantService}” to this client’s project in Clockify to book the assistant here.
                </p>
              )}

              <div className="flex items-center gap-2">
                <Checkbox
                  id={`${ids}-also-assistant`}
                  checked={!!assistantTask && bookAssistant}
                  disabled={!assistantTask || locked}
                  onCheckedChange={(v) => setBookAssistant(!!v)}
                />
                <Label htmlFor={`${ids}-also-assistant`} className={cn('cursor-pointer font-normal', !assistantTask && 'cursor-not-allowed opacity-60')}>
                  Also book the assistant
                </Label>
              </div>

              {alsoBookAssistant && (
                <div className="space-y-1.5">
                  <Label htmlFor={`${ids}-assistant`}>
                    Therapist assistant <span className="text-destructive">*</span>
                  </Label>
                  <TherapistPicker
                    slot={pickerSlot && { ...pickerSlot, serviceName: assistantTask?.name ?? rules.assistantService }}
                    value={assistantStaffId}
                    about={[lists.data?.clients.find((c) => c.id === form.clientId)?.name, assistantTask?.name]}
                    canPick={(id) => assistantChoices.some((a) => a.staffId === id)}
                    watch={!bookingOutcome}
                    disabled={locked || !assistantChoices.length}
                    onPick={(v) => {
                      setAssistantStaffId(v);
                      setAssistantTouched(true);
                    }}
                  >
                    <Combobox
                      id={`${ids}-assistant`}
                      value={assistantStaffId}
                      options={assistantChoices.map((a) => ({ id: a.staffId, name: a.name, note: a.preferred ? 'Preferred' : undefined }))}
                      placeholder={assistantChoices.length ? 'Pick an assistant' : 'No assistants available'}
                      searchPlaceholder="Search assistants…"
                      className="bg-background"
                      onChange={(v) => {
                        setAssistantStaffId(v);
                        setAssistantTouched(true);
                      }}
                      disabled={locked || !assistantChoices.length}
                    />
                  </TherapistPicker>
                  {assistantBookingNote && (
                    <p className="flex items-start gap-1.5 text-xs text-warning" role="status">
                      <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                      {assistantBookingNote === 'not_bookable'
                        ? 'Not bookable: doesn’t take sessions'
                        : 'Not taking new clients, and hasn’t had a session with this client'}
                    </p>
                  )}
                  {assistantExcluded && (
                    <p className="flex items-start gap-1.5 text-xs text-destructive" role="alert">
                      <CircleSlash className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                      {CLIENT_EXCLUDED_TEXT}. Pick another assistant.
                    </p>
                  )}
                  {assistantGenderRule && (
                    <p className="flex items-start gap-1.5 text-xs text-destructive" role="alert">
                      <CircleSlash className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                      {GENDER_RULE_TEXT}. Pick another assistant.
                    </p>
                  )}
                  {assistantWrongSetting && (
                    <p className="flex items-start gap-1.5 text-xs text-warning" role="status">
                      <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                      {wrongSettingText(assistantWrongSetting)}
                    </p>
                  )}
                </div>
              )}

              {(serviceChargeCents !== null || assistantChargeCents !== null) && (
                <div className="rounded-md border bg-background/80 px-2.5 py-2 text-xs tabular-nums">
                  <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                    Estimated charges per session ({formatDuration(minutes === null ? null : minutes * 60)})
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-muted-foreground">{serviceName}</span>
                    <span>{serviceChargeCents !== null ? <Money cents={serviceChargeCents} /> : 'Not set'}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-muted-foreground">{assistantTask?.name ?? rules.assistantService}</span>
                    <span>{assistantChargeCents !== null ? <Money cents={assistantChargeCents} /> : 'Not set'}</span>
                  </div>
                  {serviceChargeCents !== null && assistantChargeCents !== null && (
                    <div className="mt-1 flex items-center justify-between gap-2 border-t pt-1 font-medium">
                      <span>Total</span>
                      <span><Money cents={serviceChargeCents + assistantChargeCents} /></span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <Label htmlFor={`${ids}-date`}>{form.repeat ? 'Starts on' : 'Date'}</Label>
              {first && <span className="text-xs font-medium text-primary">{longDate.format(fromInputDate(form.date) ?? first)}</span>}
            </div>
            <div className="flex gap-2 max-md:flex-wrap">
              <Popover>
                <PopoverTrigger asChild>
                  <Button id={`${ids}-date`} variant="outline" className="flex-1 justify-start font-normal max-md:min-w-40">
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

          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-start`} className="min-h-6">Start</Label>
              <TimeField id={`${ids}-start`} stepMinutes={1} value={form.startTime} onChange={(startTime) => set({ startTime })} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-end`} className="min-h-6">End</Label>
              <TimeField
                id={`${ids}-end`}
                stepMinutes={1}
                value={firstEnd ? hhmmOf(firstEnd) : ''}
                disabled={!first}
                onChange={(v) => {
                  const durationMinutes = durationTo(form.startTime, v);
                  if (durationMinutes !== null) set({ durationMinutes });
                }}
                required
              />
              {first && firstEnd && firstEnd.getDate() !== first.getDate() && <p className="text-xs text-muted-foreground">Next day</p>}
            </div>
            <div className="space-y-1.5 max-md:col-span-2">
              <HelpTarget help={APPOINTMENTS_HELP.duration} label="Start, end and duration">
                <Label htmlFor={`${ids}-duration`}>Duration</Label>
              </HelpTarget>
              <DurationField
                id={`${ids}-duration`}
                label="Duration"
                value={form.durationMinutes}
                onChange={(durationMinutes) => set({ durationMinutes })}
                disabled={locked}
                aria-invalid={minutes === null}
                aria-describedby={minutes === null ? `${ids}-duration-error` : undefined}
              />
              {minutes === null && (
                <p id={`${ids}-duration-error`} className="text-xs text-destructive">
                  {form.durationMinutes ? 'At most 24 hours' : 'Enter how long it lasts'}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-3 rounded-lg border p-3">
            <label htmlFor={`${ids}-repeat`} className="flex cursor-pointer items-center gap-3">
              <span className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden="true">
                <Repeat className="size-4" />
              </span>
              <span className="flex-1">
                <HelpTarget help={APPOINTMENTS_HELP.repeats}>
                  <span className="text-sm font-medium">Repeats</span>
                </HelpTarget>
                {!canRepeat && <span className="block text-xs text-muted-foreground">Needs the “Plan schedules” permission</span>}
              </span>
              <Switch
                id={`${ids}-repeat`}
                aria-label="Repeats"
                checked={form.repeat}
                disabled={!canRepeat}
                onCheckedChange={(repeat) => set({ repeat, ...(repeat && !form.weekdays.length ? { weekdays: [fromInputDate(form.date)?.getDay() ?? 1] } : {}) })}
              />
            </label>

            {form.repeat && (
              <div className="space-y-3 border-t pt-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`${ids}-every`}>How often</Label>
                  <RepeatsSelect id={`${ids}-every`} value={form.everyWeeks} onChange={(everyWeeks) => set({ everyWeeks })} disabled={locked} />
                </div>
                <div className="space-y-1.5">
                  <HelpTarget help={APPOINTMENTS_HELP.repeatDays} label="Repeat days">
                    <span className="text-sm font-medium" id={`${ids}-days`}>
                      On
                    </span>
                  </HelpTarget>
                  <div className="flex flex-wrap gap-1 max-md:flex-nowrap" role="group" aria-labelledby={`${ids}-days`}>
                    {WEEK.map((day) => {
                      const on = form.weekdays.includes(day);
                      return (
                        <Button
                          key={day}
                          type="button"
                          size="sm"
                          variant={on ? 'default' : 'outline'}
                          aria-pressed={on}
                          className="w-11 max-md:w-auto max-md:min-w-0 max-md:flex-1 max-md:px-0"
                          onClick={() => set({ weekdays: on ? form.weekdays.filter((d) => d !== day) : [...form.weekdays, day] })}
                        >
                          {weekdayName(day)}
                        </Button>
                      );
                    })}
                  </div>
                  {!form.weekdays.length && <p className="text-xs text-destructive">Pick at least one day.</p>}
                </div>
                <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
                  <div className="space-y-1.5">
                    <HelpTarget help={APPOINTMENTS_HELP.repeatEnds} label="Ends">
                      <Label htmlFor={`${ids}-ends`}>Ends</Label>
                    </HelpTarget>
                    <Select value={form.endMode} onValueChange={(v) => set({ endMode: v as Form['endMode'] })} disabled={locked}>
                      <SelectTrigger id={`${ids}-ends`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="never">Keeps going</SelectItem>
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
                  ) : form.endMode === 'date' ? (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${ids}-until`}>Last day</Label>
                      <Input id={`${ids}-until`} type="date" min={form.date} value={form.until} onChange={(e) => set({ until: e.target.value })} />
                    </div>
                  ) : null}
                </div>
                {later && all.length > 0 && (
                  <p className={cn('flex items-start gap-1.5 text-xs', jobOn ? 'text-muted-foreground' : 'text-warning')} role="status">
                    {!jobOn && <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />}
                    <span>
                      Sessions up to {rowDate.format(all[all.length - 1])} are booked now.{' '}
                      {jobOn
                        ? 'Make sessions ahead adds the later ones, with the default status and no tags.'
                        : 'Later ones won’t be made: Make sessions ahead is switched off in Settings, Scheduled jobs.'}
                    </span>
                  </p>
                )}
              </div>
            )}
          </div>
        </fieldset>

        {/* Every session it will book, with what we know about the therapist (and assistant) then; after saving, what happened to each. */}
        {minutes !== null && (form.staffId || assistantChecks.size > 0) && all.length > 0 && (form.repeat || bookingOutcome || checks.size > 0 || assistantChecks.size > 0) && (
          <SessionList
            starts={all.slice(0, APPOINTMENT_CREATE_MAX)}
            durationMinutes={minutes}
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
            assistantChecks={assistantChecks}
            outcome={outcome}
            assistantOutcome={assistantOutcome}
            assistantRequested={assistantRequested}
            asHoliday={asHoliday}
            holidayStatus={holidayStatus}
            onAsHoliday={locked || form.repeat || !holidayStatus ? null : () => set({ status: holidayStatus })}
            assistantError={assistantError}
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
            usual={bookingOutcome ? null : usualLocation}
            onChange={(patch) => {
              if (patch.location !== undefined) setPlaceTouched(true);
              set(patch);
            }}
            onBlocked={setRoomBlocked}
            suggestions={filterOptions}
          />

          {typesOn && (
            <div className="space-y-1.5">
              <SessionTypeField type={sessionType.type} coveringFor={sessionType.coveringFor} therapists={lists.data!.therapists} therapistId={form.staffId || null} onChange={(picked) => set({ picked })} disabled={locked} />
              {!form.picked && sessionType.type === 'coverage' && <p className="text-xs text-muted-foreground">This client has a recurring session with them then.</p>}
            </div>
          )}

          {statuses.length > 0 && (
            <div className="space-y-1.5">
              <HelpTarget help={APPOINTMENTS_HELP.statusCreate}>
                <Label htmlFor={`${ids}-status`}>Status</Label>
              </HelpTarget>
              <StatusSelect
                id={`${ids}-status`}
                value={form.status ?? defaultStatus ?? ''}
                options={statuses}
                onChange={(v) => set({ status: v === defaultStatus ? null : v })}
                disabled={locked}
              />
            </div>
          )}

          {newTags.length > 0 && (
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
              <TagPicker id={`${ids}-tags`} value={form.tagIds.filter((t) => newTags.some((x) => x.id === t))} options={newTags} onChange={(tagIds) => set({ tagIds })} />
            )}
          </div>
          )}

          {seesBillable && (
            <label htmlFor={`${ids}-billable`} className="flex cursor-pointer items-center gap-3 rounded-lg border p-3">
              <span className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden="true">
                <ReceiptText className="size-4" />
              </span>
              <span className="flex-1">
                <HelpTarget help={APPOINTMENTS_HELP.billable}>
                  <span className="text-sm font-medium">Billable</span>
                </HelpTarget>
                {neverBilled && <span className="block text-xs text-muted-foreground">Not billed: the clinic is closed</span>}
              </span>
              <Switch id={`${ids}-billable`} aria-label="Billable" checked={form.billable && !neverBilled} onCheckedChange={(billable) => set({ billable })} disabled={locked || neverBilled} />
            </label>
          )}
        </fieldset>
      </div>

      <SheetFooter className="flex-row items-center gap-2 border-t max-md:flex-wrap">
        {bookingOutcome ? (
          <Button type="button" className="ml-auto max-md:ml-0 max-md:flex-1" onClick={() => onDone(true)}>
            Done
          </Button>
        ) : (
          <>
            <span className="mr-auto text-xs text-muted-foreground max-md:basis-full" aria-live="polite">
              {!form.staffId || !form.clientId || !form.serviceId
                ? 'Pick a therapist, client and service'
                : notMoved
                  ? 'Move the copy to another time or day first'
                : tooMany
                  ? `At most ${APPOINTMENT_CREATE_MAX} sessions at once`
                  : singleClosed
                    ? holidayStatus
                      ? `Clinic closed then. Click Book as ${holidayStatus} above`
                      : `The clinic is closed then: ${singleClosed}.`
                    : singlePaused
                      ? 'This service is paused then. Resume it on the client’s profile first'
                    : minutes === null
                      ? 'Check the duration'
                    : !sessions.length
                      ? pausedStarts.size > 0
                        ? 'No date left to book: the service is paused'
                      : closedStarts.size > 0
                        ? 'The clinic is closed on every date'
                        : 'No sessions to book'
                      : excluded
                        ? 'Can’t be booked with this client'
                        : genderRule
                        ? GENDER_RULE_TEXT
                        : assistantMissingPick
                          ? assistantChoices.length
                            ? 'Pick a therapist assistant'
                            : 'No assistant available. Untick to book without one'
                          : assistantExcluded || assistantGenderRule
                            ? 'Assistant can’t be booked with this client'
                            : totalWarnings
                              ? `${totalWarnings} with a warning`
                              : hasAnyNote
                                ? otherLocation
                                  ? 'Check the location'
                                  : bookingNote || wrongSetting
                                  ? 'Check the therapist note'
                                  : 'Check the assistant note'
                                : alsoBookAssistant
                                  ? sessions.length === 1
                                    ? 'Therapist and assistant, saved to Clockify'
                                    : `${sessions.length} sessions (+ assistant), saved to Clockify`
                                  : sessions.length === 1
                                    ? 'Saved to Clockify'
                                    : `${sessions.length} sessions, saved to Clockify`}
            </span>
            <Button type="button" variant="outline" className="max-md:flex-1" onClick={() => onDone()} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" className="max-md:flex-1" disabled={!canSubmit}>
              <Check aria-hidden="true" />
              {save.isPending
                ? 'Booking…'
                : `Book${sessions.length > 1 ? ` ${sessions.length} sessions` : ''}${sessions.length > 0 && (totalWarnings || hasAnyNote) ? ' anyway' : ''}`}
            </Button>
          </>
        )}
      </SheetFooter>
    </form>
  );
}

function BookingOutcomeAlert({ outcome }: { outcome: BookingOutcome }) {
  const t = outcome.therapist;
  const a = outcome.assistant;
  const tSkippedClosed = t.results.filter((r) => r.status === 'skipped' && r.code === 'clinic_closed').length;
  const tSkippedDup = t.results.filter((r) => r.status === 'skipped' && r.code !== 'clinic_closed').length;
  if (!a) {
    return (
      <Alert variant={t.created ? 'default' : 'destructive'} role="status">
        {t.created ? <CircleCheck aria-hidden="true" /> : <AlertTriangle aria-hidden="true" />}
        <AlertTitle>
          Booked {t.created} of {t.results.length}
        </AlertTitle>
        <AlertDescription>
          {[
            tSkippedDup && `${tSkippedDup} already booked, so skipped`,
            tSkippedClosed && `${tSkippedClosed} skipped (clinic closed)`,
            t.failed && `${t.failed} not booked`,
          ]
            .filter(Boolean)
            .join('; ')}
          . Each one is marked below.
        </AlertDescription>
      </Alert>
    );
  }
  const therapistBookedCount = t.created + tSkippedDup;
  const assistantCreated = a.result?.created ?? 0;
  const assistantFailed = a.error ? a.requested.length : (a.result?.failed ?? 0);
  const aSkippedClosed = a.result?.results.filter((r) => r.status === 'skipped' && r.code === 'clinic_closed').length ?? 0;
  const aSkippedDup = a.result?.results.filter((r) => r.status === 'skipped' && r.code !== 'clinic_closed').length ?? 0;
  const assistantHasProblem = !!a.error || assistantFailed > 0;
  const title =
    assistantHasProblem && therapistBookedCount > 0
      ? assistantCreated > 0
        ? `Therapist booked; assistant partly booked (${assistantCreated} of ${a.requested.length})`
        : 'Therapist booked; assistant not booked'
      : `Therapist: ${t.created} of ${t.results.length} booked · Assistant: ${assistantCreated} of ${a.requested.length} booked`;
  const therapistParts = [
    t.created && `${t.created} booked`,
    tSkippedDup && `${tSkippedDup} already booked`,
    tSkippedClosed && `${tSkippedClosed} skipped (clinic closed)`,
    t.failed && `${t.failed} not booked`,
  ]
    .filter(Boolean)
    .join(', ');
  const assistantParts = a.error
    ? a.error
    : [
        assistantCreated && `${assistantCreated} booked`,
        aSkippedDup && `${aSkippedDup} already booked`,
        aSkippedClosed && `${aSkippedClosed} skipped (clinic closed)`,
        assistantFailed && `${assistantFailed} not booked`,
      ]
        .filter(Boolean)
        .join(', ');
  return (
    <Alert variant={assistantHasProblem || t.failed ? 'destructive' : 'default'} role="status">
      {assistantHasProblem || t.failed ? <AlertTriangle aria-hidden="true" /> : <CircleCheck aria-hidden="true" />}
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {therapistBookedCount > 0 && (
          <span className="block">
            The therapist’s {therapistBookedCount === 1 ? 'session is' : 'sessions are'} already booked in Clockify ({therapistParts}) and will not be sent again.
          </span>
        )}
        <span className="block">
          Assistant: {assistantParts}. Each session is marked below.
        </span>
      </AlertDescription>
    </Alert>
  );
}

function SessionList(p: {
  starts: Date[];
  durationMinutes: number;
  skipped: Set<string>;
  onToggle: ((d: Date) => void) | null;
  checks: Map<string, AvailabilityCheckMany['results'][number]>;
  assistantChecks: Map<string, AvailabilityCheckMany['results'][number]>;
  outcome: Map<string, AppointmentCreateResult['results'][number]>;
  assistantOutcome: Map<string, AppointmentCreateResult['results'][number]>;
  assistantRequested: Set<string>;
  assistantError: string | null;
  tooMany: boolean;
  /** The status sessions on a clinic holiday are saved with; null: they can't be booked. */
  asHoliday: string | null;
  /** The holiday status there is to pick. */
  holidayStatus: string | null;
  /** Picks the holiday status for a session on a closed day. */
  onAsHoliday: (() => void) | null;
  /** false: one session, shown only for its warning. */
  showAll: boolean;
}) {
  const hasAssistantOutcome = p.assistantRequested.size > 0;
  const shown = (d: Date) => {
    const k = d.toISOString();
    const c = p.checks.get(k);
    const ac = p.assistantChecks.get(k);
    return (
      p.outcome.has(k) ||
      p.assistantRequested.has(k) ||
      !!c?.closed ||
      !!c?.conflict ||
      !!c?.booked ||
      c?.dyad === 'ok' ||
      !!c?.clientAway ||
      !!c?.serviceHold ||
      !!c?.notOffered ||
      !!c?.outsideAvailability ||
      !!c?.onHold ||
      !!c?.travel ||
      c?.hoursSet === false ||
      !!ac?.conflict ||
      !!ac?.booked ||
      !!ac?.notOffered ||
      !!ac?.onHold ||
      ac?.hoursSet === false
    );
  };
  const rows = p.showAll ? p.starts : p.starts.filter(shown);
  if (!rows.length) return null;
  const pausedAt = (c: AvailabilityCheckMany['results'][number] | undefined) => c?.serviceHold?.kind === 'service_held' && !(p.asHoliday && c.closed);
  const included = p.starts.filter((d) => !p.skipped.has(key(d)) && !pausedAt(p.checks.get(key(d))) && (!!p.asHoliday || !p.checks.get(key(d))?.closed)).length;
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
          const ac = p.assistantChecks.get(k);
          const r = p.outcome.get(k);
          const ar = p.assistantOutcome.get(k);
          const aWasRequested = p.assistantRequested.has(k);
          const holiday = !r && p.asHoliday ? (c?.closed ?? null) : null;
          const closed = !r && !holiday ? (c?.closed ?? null) : null;
          const paused = !r && !closed && pausedAt(c) ? c!.serviceHold! : null;
          // Can't be booked at all.
          const refused = !!closed || !!paused;
          const end = new Date(d.getTime() + p.durationMinutes * 60_000);
          const note = r
            ? r.status === 'created'
              ? null
              : (r.message ?? (r.code === 'clinic_closed' ? 'The clinic is closed then.' : r.status === 'failed' ? 'Not booked' : 'Skipped'))
            : holiday
              ? `Clinic closed (${holiday}): saved as ${p.asHoliday}, not billed`
              : closed
              ? p.showAll
                ? `Clinic closed: ${closed}`
                : `The clinic is closed then: ${closed}.${p.holidayStatus ? ` It can only be booked with the status ${p.holidayStatus}, not billed.` : ''}`
              : paused
              ? `${serviceWarningText(paused)}: resume it first`
              : c?.conflict
              ? conflictText(c.conflict)
              : c && doubleBooked(c)
                ? `${c.booked === 1 ? 'Already has a session then' : `Already has ${c.booked} sessions then`}${Array.isArray(c.dyad) ? `. ${dyadRefusedText(c.dyad)}` : ''}`
                : c?.clientAway
                  ? 'Client away then'
                  : c?.serviceHold
                    ? serviceWarningText(c.serviceHold)
                    : c?.notOffered
                    ? notOfferedText(c.notOffered)
                    : c?.outsideAvailability
                    ? OUTSIDE_AVAILABILITY_TEXT
                    : c?.onHold
                      ? 'On hold for a proposal'
                      : c?.travel
                        ? travelGapText(c.travel)
                        : null;
          // Not warnings: a dyad, or nothing to check this day against.
          const dyadNote = !r && !holiday && !note && c?.dyad === 'ok';
          const noHours = !r && !note && c && !c.hoursSet;
          const assistantNote = ar
            ? ar.status === 'created'
              ? null
              : (ar.message ?? (ar.code === 'clinic_closed' ? 'The clinic is closed then.' : ar.status === 'failed' ? 'Not booked' : 'Skipped'))
            : aWasRequested && p.assistantError
              ? `Not booked (${p.assistantError})`
              : !r && ac?.conflict
                ? conflictText(ac.conflict)
                : !r && ac && doubleBooked(ac)
                  ? ac.booked === 1
                    ? 'Already has a session then'
                    : `Already has ${ac.booked} sessions then`
                  : !r && ac?.notOffered
                    ? notOfferedText(ac.notOffered)
                  : !r && ac?.onHold
                    ? 'On hold for a proposal'
                    : null;
          const assistantNoHours = !r && !aWasRequested && !assistantNote && ac && !ac.hoursSet;
          const assistantFailedRow = (aWasRequested && !!p.assistantError) || ar?.status === 'failed';
          const struckOut = off || (refused && p.showAll);
          return (
            <li key={k} className={cn('flex items-center gap-2 px-3 py-2 text-sm', struckOut && 'text-muted-foreground')}>
              <span className="flex size-5 shrink-0 items-center justify-center" aria-hidden="true">
                {r?.status === 'created' && !assistantFailedRow ? (
                  <CircleCheck className="size-4 text-success" />
                ) : r?.status === 'created' && assistantFailedRow ? (
                  <AlertTriangle className="size-4 text-warning" />
                ) : r ? (
                  <CircleSlash className={cn('size-4', r.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')} />
                ) : refused ? (
                  <CircleSlash className="size-4 text-destructive" />
                ) : holiday ? (
                  <CalendarX2 className="size-4 text-muted-foreground" />
                ) : c?.conflict || ac?.conflict ? (
                  <CalendarX2 className="size-4 text-destructive" />
                ) : (c && doubleBooked(c)) || c?.clientAway || c?.serviceHold || c?.notOffered || c?.outsideAvailability || c?.onHold || !!c?.travel || (ac && doubleBooked(ac)) || ac?.notOffered || ac?.onHold ? (
                  <AlertTriangle className="size-4 text-warning" />
                ) : (
                  <CalendarPlus className="size-4 text-muted-foreground" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn('block tabular-nums', struckOut && 'line-through')}>
                  {rowDate.format(d)} · {timeFmt.format(d)}–{timeFmt.format(end)}
                </span>
                {r?.status === 'created' && (
                  <span className="block text-xs text-success">{hasAssistantOutcome ? 'Therapist: Booked' : 'Booked'}</span>
                )}
                {note && !off && (
                  <span
                    role={refused && !p.showAll ? 'alert' : undefined}
                    className={cn(
                      'block text-xs',
                      r?.status === 'skipped' || holiday ? 'text-muted-foreground' : !r && !refused && !c?.conflict ? 'text-warning' : 'text-destructive',
                    )}
                  >
                    {hasAssistantOutcome && r ? `Therapist: ${note}` : note}
                  </span>
                )}
                {dyadNote && !off && <span className="block text-xs text-muted-foreground">{DYAD_TEXT}</span>}
                {noHours && !off && <span className="block text-xs text-muted-foreground">No hours set for this day</span>}
                {ar?.status === 'created' && <span className="block text-xs text-success">Assistant: Booked</span>}
                {assistantNote && !off && (
                  <span
                    className={cn(
                      'block text-xs',
                      ar?.status === 'skipped'
                        ? 'text-muted-foreground'
                        : assistantFailedRow || (!r && ac?.conflict)
                          ? 'text-destructive'
                          : 'text-warning',
                    )}
                  >
                    Assistant: {assistantNote}
                  </span>
                )}
                {assistantNoHours && !off && <span className="block text-xs text-muted-foreground">Assistant: No hours set for this day</span>}
                {off && <span className="block text-xs">Won’t be booked</span>}
              </span>
              {closed && !p.showAll && p.onAsHoliday && (
                <Button type="button" size="sm" variant="outline" className="shrink-0" onClick={p.onAsHoliday}>
                  Book as {p.holidayStatus}
                </Button>
              )}
              {p.onToggle && !refused && (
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
        {open && <CreateForm key={round} defaults={defaults} onDirty={setDirty} onDone={() => onClose()} />}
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
        <span>
          New<span className={TIGHT.last}> session</span>
        </span>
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
