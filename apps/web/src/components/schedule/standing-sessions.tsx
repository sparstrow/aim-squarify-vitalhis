import { serviceWarningText } from '@/lib/service-warning';
import { useCallback, useId, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { AlertTriangle, Check, Loader2, Pencil, Repeat, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  CLIENT_AWAY_REASON_LABELS,
  clientAwayMarkedText,
  NEEDS_ASSISTANT_TEXT,
  isAssistantService,
  notOfferedText,
  usualLocationText,
  WEEKDAYS,
  minutesText,
  standingProgress,
  isOnWeek,
  mondayOfWeek,
  nextRepeat,
  repeatDates,
  type OffWeeks,
  type Repeats,
  type ScopeResult,
  standingSessionInputSchema,
  type AgreedSchedule,
  type ClientGoal,
  type StandingSession,
  type StandingSessionInput,
  type StandingWarning,
  GENDER_RULE_TEXT, CLIENT_EXCLUDED_TEXT,
  OUTSIDE_AVAILABILITY_TEXT,
  DYAD_TEXT,
  keepTherapistText,
  dyadRefusedText,
  isPastStanding,
  isWarningNote,
  standingToCheckCount,
  NOTICE_TEXT, groupingText,
  travelGapText,
} from '@vitalhis/shared';
import { useNameRules } from '@/lib/clinic-settings';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Combobox, durationTo, endTimeOf } from '@/components/appointment-panel';
import { narrowToService, narrowToTherapist } from '@/lib/service-therapists';
import { conflictText, wrongSettingText } from '@/components/calendar/availability';
import { PlacePicker } from '@/components/locations/place-picker';
import { useFillLocation, usualOf } from '@/lib/usual-location';
import { progressText } from '@/components/schedule/goal-progress';
import { DurationField } from '@/components/duration-field';
import { TimeField } from '@/components/time-field';
import { api } from '@/lib/api';
import { useCanTouchMade, useMadePrompt } from '@/components/made-sessions-dialog';
import { useClinicSettings } from '@/lib/clinic-settings';
import { cn } from '@/lib/utils';
import { HelpTarget } from '@/components/help/help-target';
import { OpenStaffProfile } from '@/components/open-profile-button';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { OffWeeksDialog } from '@/components/schedule/off-weeks-dialog';
import { datesList, RepeatsField } from '@/components/schedule/repeats-field';
import { showScopeResult } from '@/components/series-scope';
import { TherapistPicker, pickerTimes } from '@/components/therapist-picker/therapist-picker';

/**
 * Standing weekly sessions (scheduling assistant step 3): how a client's agreed schedule is normally
 * booked. Kept in VitalHIS only; each week's draft will be built from them. Checked on their next date
 * against the therapist's hours, location, first and last day, booking status and other standing
 * sessions. Warnings only.
 */

const isoToday = () => format(new Date(), 'yyyy-MM-dd');
const dateOf = (iso: string) => new Date(`${iso}T00:00:00`);
const shortDate = (iso: string) =>
  new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(dateOf(iso));
export const dayName = (w: number) => new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(2024, 0, w)); // Jan 1 2024 was a Monday
const dayShort = (w: number) => new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(2024, 0, w));
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const clock = (m: number) =>
  new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(2024, 0, 1, Math.floor(m / 60), m % 60));
export const standingTimeText = (s: Pick<StandingSession, 'start' | 'minutes'>) => `${clock(toMin(s.start))} – ${clock(toMin(s.start) + s.minutes)}`;

/** Monday..Sunday (YYYY-MM-DD) of the week containing a date. */
export function weekOf(iso: string): [string, string] {
  const d = dateOf(iso);
  const back = (d.getDay() + 6) % 7;
  const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back);
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
  return [format(mon, 'yyyy-MM-dd'), format(sun, 'yyyy-MM-dd')];
}

/** "Every 2 weeks, next on Jan 6", for one that isn't weekly. */
export function repeatsText(s: Pick<StandingSession, 'everyWeeks' | 'anchorWeek' | 'weekday' | 'startsOn' | 'endsOn'>): string | null {
  if (s.everyWeeks === 1) return null;
  const [next] = repeatDates(s, s.weekday, s.startsOn > isoToday() ? s.startsOn : isoToday(), 1, s.endsOn);
  return next ? `Every 2 weeks, next on ${datesList([next])}` : 'Every 2 weeks';
}

export function warningText(w: StandingWarning): string {
  switch (w.kind) {
    case 'before_client_start':
      return `Starts before the client’s start date (${shortDate(w.date)})`;
    case 'last_day':
      return `Runs past their last day (${shortDate(w.date)})`;
    case 'not_bookable':
      return 'Not taking sessions';
    case 'new_client':
      return 'Takes no new clients';
    case 'therapist_clash':
      return `Therapist has ${w.count === 1 ? 'another recurring session' : `${w.count} other recurring sessions`} then`;
    case 'client_clash':
      return 'Client has another recurring session then';
    case 'travel_gap':
      return travelGapText(w);
    case 'dyad':
      return DYAD_TEXT;
    case 'keep_therapist':
      return keepTherapistText(w.names);
    case 'sibling_apart':
    case 'not_stacked':
    case 'split_days':
      return groupingText(w);
    case 'dyad_refused':
      return dyadRefusedText(w.by);
    case 'no_hours':
      return 'No hours set to check against';
    case 'hours_change':
      return `${w.problem === 'wrong_location' ? 'Therapist works elsewhere then' : 'Outside their hours'} from ${shortDate(w.from)}`;
    case 'service_held':
    case 'service_ended':
      return serviceWarningText(w);
    case 'client_away':
      return w.marked ? clientAwayMarkedText(w.reason) : `Client away then (${CLIENT_AWAY_REASON_LABELS[w.reason]})`;
    case 'wrong_setting':
      return wrongSettingText(w.setting);
    case 'service_not_offered':
      return notOfferedText(w);
    case 'client_excluded':
      return CLIENT_EXCLUDED_TEXT;
    case 'gender_rule':
      return GENDER_RULE_TEXT;
    case 'outside_availability':
      return OUTSIDE_AVAILABILITY_TEXT;
    case 'other_location':
      return usualLocationText(w.location);
    case 'needs_assistant':
      return `${NEEDS_ASSISTANT_TEXT}: add a recurring therapist assistant session at the same time`;
    default:
      // No cast: a new warning kind without words above fails the typecheck instead of crashing the page.
      return conflictText(w);
  }
}

/** Monday to Sunday of the current week. */
export const thisWeek = () => weekOf(isoToday());

/** "Standing sessions give 4 of 6 h", for a goal, in the week it's in effect from today. */
export function StandingTally({ goal, standing, short = false }: { goal: ClientGoal; standing: readonly StandingSession[]; /** Under a label of its own: only the numbers, amber when it isn't enough. */ short?: boolean }) {
  const tolerance = useClinicSettings().data?.goalToleranceMinutes;
  const today = isoToday();
  const [from, to] = weekOf(goal.startsOn > today ? goal.startsOn : today);
  const p = standingProgress(standing, goal, from, to, tolerance);
  if (!p.sessions && !short) return <p className="text-xs text-muted-foreground">No recurring sessions for this yet.</p>;
  const text = `${progressText(p, goal.unit)}${short && goal.unit === 'sessions' ? (p.target === 1 ? ' session' : ' sessions') : ''}${p.status === 'over' ? ' (over)' : ''}${p.lengthDiffers && goal.sessionMinutes ? ` · not all ${minutesText(goal.sessionMinutes)}` : ''}`;
  return (
    <p
      className={cn(
        'flex items-center gap-1',
        short ? 'text-sm tabular-nums' : 'text-xs',
        p.status === 'met' ? 'text-emerald-700 dark:text-emerald-400' : p.status === 'over' || short ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground',
      )}
    >
      {p.status === 'met' && <Check className="size-3.5" aria-hidden="true" />}
      {short ? text : <HelpTarget help={SCHEDULE_HELP.tally}>Recurring sessions give {text}</HelpTarget>}
    </p>
  );
}

/** Shows the past ones too. Off each time the page opens; not there when nothing is past. */
export function PastStandingSwitch({ standing, on, onChange }: { standing: readonly StandingSession[]; on: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  const count = standing.filter(isPastStanding).length;
  if (!count) return null;
  return (
    <span className="flex items-center gap-1.5">
      <Switch id={id} size="sm" checked={on} onCheckedChange={onChange} />
      <HelpTarget help={SCHEDULE_HELP.pastStanding}>
        <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
          Show past ({count})
        </Label>
      </HelpTarget>
    </span>
  );
}

export function StandingList({
  schedule,
  showPast,
  onEdit,
  onDelete,
  deletingId,
}: {
  schedule: AgreedSchedule;
  showPast: boolean;
  onEdit: (s: StandingSession) => void;
  onDelete: (s: StandingSession) => void;
  deletingId: string | null;
}) {
  const on = isoToday();
  const current = schedule.standing.filter((s) => !isPastStanding(s));
  // The latest to end first.
  const past = schedule.standing.filter(isPastStanding).sort((a, b) => (b.endsOn ?? '').localeCompare(a.endsOn ?? ''));
  const card = (s: StandingSession) => (
    <StandingCard key={s.id} s={s} onEdit={() => onEdit(s)} onDelete={() => onDelete(s)} deleting={deletingId === s.id} today={on} noLocation={schedule.missing.locationStandingIds.includes(s.id)} noRoom={schedule.missing.roomStandingIds.includes(s.id)} />
  );
  return (
    <div className="space-y-2">
      {current.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
          {past.length ? 'No current recurring sessions.' : 'No recurring sessions yet.'} Add how the goal is normally booked, one session at a time.
        </p>
      ) : (
        <ul className="space-y-2">{current.map(card)}</ul>
      )}
      {showPast && past.length > 0 && (
        <ul className="space-y-2" aria-label="Past recurring sessions">
          {past.map(card)}
        </ul>
      )}
    </div>
  );
}

function StandingCard({
  s,
  onEdit,
  onDelete,
  deleting,
  today,
  noLocation,
  noRoom,
}: {
  s: StandingSession;
  onEdit: () => void;
  onDelete: () => void;
  deleting: boolean;
  today: string;
  /** Missing information (client-missing.ts). */
  noLocation: boolean;
  noRoom: boolean;
}) {
  const past = isPastStanding(s);
  const place = [s.location, s.room].filter(Boolean).join(' · ');
  const notes = s.warnings.filter(isWarningNote);
  const problems = s.warnings.filter((w) => !isWarningNote(w));
  const dates = s.endsOn ? `${shortDate(s.startsOn)} – ${shortDate(s.endsOn)}` : s.startsOn > today ? `From ${shortDate(s.startsOn)}` : null;
  return (
    <li className={cn('rounded-lg border p-3', problems.length && 'border-amber-500/50', past && 'border-dashed bg-muted/60 text-muted-foreground')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium">
            {dayShort(s.weekday)} {standingTimeText(s)}
            <span className="font-normal text-muted-foreground"> · {minutesText(s.minutes)}</span>
            {past && (
              <Badge variant="secondary" className="ml-2 align-middle">
                Past
              </Badge>
            )}
          </p>
          <p className="text-sm">
            {s.serviceName} <span className="text-muted-foreground">with</span> {s.staffName}
            <OpenStaffProfile staffId={s.staffId} name={s.staffName} className="ml-1 align-middle" />
          </p>
          {!past && repeatsText(s) && <p className="text-xs font-medium">{repeatsText(s)}</p>}
          {place && <p className="text-xs text-muted-foreground">{place}</p>}
          {(noLocation || noRoom) && <p className="text-xs text-muted-foreground italic">{noLocation ? (noRoom ? 'No location or room yet' : 'No location yet') : 'No room yet'}</p>}
          {dates && <p className="text-xs text-muted-foreground">{dates}</p>}
          {problems.map((w, i) => (
            <p key={i} className="flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              {warningText(w)}
            </p>
          ))}
          {notes.map((w, i) => (
            <p key={`n${i}`} className="text-xs text-muted-foreground">
              {warningText(w)}
            </p>
          ))}
        </div>
        <div className="flex shrink-0 gap-1">
          <Button variant="ghost" size="icon" className="size-8" data-fill={[noLocation && 'standingLocation', noRoom && 'standingRoom'].filter(Boolean).join(' ') || undefined} onClick={onEdit} aria-label={`Edit the ${dayName(s.weekday)} recurring session`}>
            <Pencil aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground hover:text-destructive"
            disabled={deleting}
            onClick={() => window.confirm('Remove this recurring session? Use an end date instead if the schedule just changed.') && onDelete()}
            aria-label={`Remove the ${dayName(s.weekday)} recurring session`}
          >
            {deleting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
          </Button>
        </div>
      </div>
    </li>
  );
}

export function StandingForm({
  clientId,
  schedule,
  standing,
  inDialog,
  onSaved,
  onDone,
}: {
  clientId: string;
  schedule: AgreedSchedule;
  standing: StandingSession | null;
  /** In a pop-up, which has the title already. */
  inDialog?: boolean;
  onSaved: (next: AgreedSchedule) => void;
  onDone: () => void;
}) {
  const rules = useNameRules();
  const ids = useId();
  const queryClient = useQueryClient();
  // A row's service or therapist may no longer be on offer; keep it selectable while editing that row.
  const services =
    standing && !schedule.services.some((s) => s.id === standing.serviceId)
      ? [...schedule.services, { id: standing.serviceId, name: standing.serviceName }]
      : schedule.services;
  const staff =
    standing && !schedule.staff.some((s) => s.id === standing.staffId)
      ? [
          ...schedule.staff,
          {
            id: standing.staffId,
            name: standing.staffName,
            bookingStatus: 'open' as const,
            serviceIds: [] as string[],
            serviceDates: [],
          },
        ]
      : schedule.staff;
  const [serviceId, setServiceId] = useState(standing?.serviceId ?? (services.length === 1 ? services[0]!.id : ''));
  const [staffId, setStaffId] = useState(standing?.staffId ?? '');
  const [weekday, setWeekday] = useState(String(standing?.weekday ?? 1));
  const [start, setStart] = useState(standing?.start ?? '09:00');
  const [minutes, setMinutes] = useState<number | null>(standing?.minutes ?? schedule.goals.find((g) => g.services.some((x) => x.id === serviceId))?.sessionMinutes ?? 60);
  const usual = usualOf(schedule, serviceId);
  const [location, setLocation] = useState(standing ? (standing.location ?? '') : (usual?.value ?? ''));
  /** Filled in for a new one, and again for another service, until it's picked by hand. */
  const [fillPlace, setFillPlace] = useState(!standing);
  const [room, setRoom] = useState(standing?.room ?? '');
  const [startsOn, setStartsOn] = useState(standing?.startsOn ?? (schedule.clientStartDate && schedule.clientStartDate > isoToday() ? schedule.clientStartDate : isoToday()));
  const [endsOn, setEndsOn] = useState(standing?.endsOn ?? '');
  const [repeats, setRepeats] = useState<Repeats>({ everyWeeks: standing?.everyWeeks ?? 1, anchorWeek: standing?.anchorWeek ?? null });
  const today = isoToday();
  /** The first day it can fall on from now. */
  const from = startsOn ? (startsOn > today ? startsOn : today) : null;

  const body: StandingSessionInput = {
    serviceId,
    staffId,
    weekday: Number(weekday),
    start,
    minutes: minutes ?? 0,
    location: location.trim() || null,
    room: room.trim() || null,
    startsOn,
    endsOn: endsOn || null,
    ...repeats,
  };
  const check = standingSessionInputSchema.safeParse(body);
  const issue = (k: string) => (!check.success ? check.error.issues.find((i) => i.path[0] === k)?.message : undefined);
  const startBad = start !== '' && issue('start');
  const lengthBad = issue('minutes');
  const datesBad = issue('endsOn');

  // The room picker shows space on the next date this session falls on.
  const day = from ? dateOf(nextRepeat(repeats, Number(weekday), from)) : null;
  // Pickers list who offers the service on that date.
  const onDay = day ? format(day, 'yyyy-MM-dd') : today;
  const first =
    day && /^\d\d:\d\d$/.test(start) ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(start.slice(0, 2)), Number(start.slice(3, 5))) : null;
  const firstEnd = first && minutes ? new Date(first.getTime() + minutes * 60_000) : null;
  useFillLocation({
    on: fillPlace && !!serviceId,
    existing: !!standing,
    usual,
    staffId: staffId || null,
    start: first,
    end: firstEnd,
    location,
    fill: (next) => {
      setLocation(next);
      setRoom('');
    },
  });
  const ignoreBlocked = useCallback(() => {}, []);
  const moving =
    !!standing && (staffId !== standing.staffId || Number(weekday) !== standing.weekday || start !== standing.start || minutes !== standing.minutes);
  /** Other weeks than it had: something may be planned in the ones it will be off. */
  const newWeeks = !!standing && repeats.everyWeeks === 2 && !(standing.everyWeeks === 2 && isOnWeek(standing, repeats.anchorWeek ?? startsOn));

  // Who can take it is checked over the coming weeks, like a proposed schedule.
  const checkWeeks = useClinicSettings().data?.proposalCheckWeeks ?? 1;
  const weeks = first ? Array.from({ length: Math.ceil(checkWeeks / repeats.everyWeeks) }, (_, i) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + 7 * repeats.everyWeeks * i, first.getHours(), first.getMinutes())) : [];
  const times = pickerTimes(weeks.filter((d, i) => i === 0 || !endsOn || format(d, 'yyyy-MM-dd') <= endsOn), minutes);
  const pickerSlot = times && { ...times, clientId, serviceId: serviceId || null, location: location.trim() || null, weekly: true, everyWeeks: repeats.everyWeeks, ...(endsOn ? { until: endsOn } : {}), ...(standing ? { standingId: standing.id } : {}) };

  const canTouchMade = useCanTouchMade('update');
  const madePrompt = useMadePrompt(onDone);
  const save = useMutation({
    mutationFn: (answer: { deleteIds: string[]; dropDrafts: boolean }) =>
      standing
        ? api<AgreedSchedule>(`/clients/${clientId}/standing-sessions/${standing.id}${answer.dropDrafts ? '?dropOffWeeks=true' : ''}`, { method: 'PUT', body })
        : api<AgreedSchedule>(`/clients/${clientId}/standing-sessions`, {
            method: 'POST',
            body,
          }),
    onSuccess: async (next, { deleteIds }) => {
      onSaved(next);
      void queryClient.invalidateQueries({ queryKey: ['week-goals'] });
      void queryClient.invalidateQueries({ queryKey: ['standing-sessions'] });
      toast.success(standing ? 'Recurring session saved' : 'Recurring session added');
      // Saved first: a deletion that fails leaves the session with its off-week warning.
      if (deleteIds.length) {
        try {
          showScopeResult(await api<ScopeResult>('/standing-sessions/apply-made', { method: 'POST', body: { mode: 'delete', entryIds: deleteIds } }), 'deleted');
        } catch (err) {
          toast.error(`Sessions not deleted: ${err instanceof Error ? err.message : 'something went wrong'}`);
        }
      }
      for (const queryKey of [['appointments'], ['calendar'], ['draft-week'], ['clients', 'detail']]) void queryClient.invalidateQueries({ queryKey });
      setOff(null);
      // Sessions already made from it keep their old values unless the person changes them too.
      if (standing && canTouchMade) madePrompt.ask({ standingSessionIds: [standing.id], from: startsOn > isoToday() ? startsOn : isoToday(), mode: 'update' });
      else onDone();
    },
  });
  const [off, setOff] = useState<OffWeeks | null>(null);
  const look = useMutation({
    mutationFn: () => api<OffWeeks>('/standing-sessions/off-weeks', { method: 'POST', body: { standingSessionId: standing!.id, anchorWeek: repeats.anchorWeek ?? mondayOfWeek(startsOn) } }),
    onSuccess: (r) => (r.sessions.length || r.drafts ? setOff(r) : save.mutate({ deleteIds: [], dropDrafts: false })),
  });
  const busy = save.isPending || look.isPending;
  const failed = save.error ?? look.error;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!check.success || busy) return;
    save.reset();
    if (newWeeks) look.mutate();
    else save.mutate({ deleteIds: [], dropDrafts: false });
  };
  const notBookable = staff.filter((s) => s.bookingStatus === 'not_bookable');
  // Clients to avoid: can't be picked (the server refuses); one already on this row stays.
  const avoid = new Map<string, string>();
  for (const id of schedule.genderBlockedStaffIds) avoid.set(id, 'male therapist, female client');
  for (const id of schedule.excludedStaffIds) avoid.set(id, 'can’t be booked with this client');
  if (standing) avoid.delete(standing.staffId);

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <div className={cn('relative min-h-0 flex-1 space-y-5 overflow-y-auto', inDialog ? 'px-6 py-4 max-md:px-4' : 'p-4')}>
        {!inDialog && (
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Repeat className="size-4 text-primary" aria-hidden="true" />
            {standing ? 'Edit recurring session' : 'New recurring session'}
          </h3>
        )}

        <div className="space-y-2">
          <Label htmlFor={`${ids}-service`}>Service</Label>
          <Combobox
            id={`${ids}-service`}
            value={serviceId}
            options={services}
            narrow={narrowToTherapist(staff, staffId, onDay)}
            placeholder="Pick a service"
            searchPlaceholder="Search services…"
            onChange={(id) => {
              setServiceId(id);
              const own = standing?.serviceId === id;
              setFillPlace(!own);
              if (own) {
                setLocation(standing.location ?? '');
                setRoom(standing.room ?? '');
              }
              // A new one takes the agreed session length of that service's current goal.
              const agreed = schedule.goals.find((g) => g.services.some((x) => x.id === id) && (g.endsOn === null || g.endsOn >= isoToday()))?.sessionMinutes;
              if (!standing && agreed) setMinutes(agreed);
            }}
          />
        </div>

        <div className="space-y-2">
          <span className="flex items-center gap-2">
            <Label htmlFor={`${ids}-staff`}>Therapist</Label>
            <HelpTarget help={SCHEDULE_HELP.therapistByService}>{null}</HelpTarget>
          </span>
          <TherapistPicker
            slot={pickerSlot}
            value={staffId}
            currentStaffId={standing?.staffId}
            about={[services.find((x) => x.id === serviceId)?.name]}
            canPick={(id) => staff.some((x) => x.id === id) && !avoid.has(id)}
            watch={!standing || moving}
            onPick={setStaffId}
          >
            <Combobox
              id={`${ids}-staff`}
              value={staffId}
              narrow={narrowToService(staff, [serviceId], onDay)}
              options={staff
                .filter((s) => s.bookingStatus !== 'not_bookable')
                .map((s) => ({
                  ...s,
                  disabled: avoid.has(s.id),
                  note: avoid.get(s.id) ?? (s.bookingStatus === 'no_new_clients' ? 'no new clients' : undefined),
                }))}
              groups={[
                {
                  heading: 'Not taking sessions',
                  options: notBookable.map((s) => ({ ...s, disabled: avoid.has(s.id), note: avoid.get(s.id) ?? 'not taking sessions' })),
                },
              ]}
              placeholder="Pick a therapist"
              searchPlaceholder="Search therapists…"
              onChange={setStaffId}
            />
          </TherapistPicker>
        </div>

        <div className="grid grid-cols-3 gap-3 max-md:grid-cols-2">
          <div className="col-span-3 min-w-0 space-y-2 max-md:col-span-2">
            <Label htmlFor={`${ids}-day`}>Day</Label>
            <Select value={weekday} onValueChange={setWeekday}>
              <SelectTrigger id={`${ids}-day`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WEEKDAYS.map((w) => (
                  <SelectItem key={w} value={String(w)}>
                    {dayName(w)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor={`${ids}-start`} className="min-h-6">Start</Label>
            <TimeField
              id={`${ids}-start`}
              stepMinutes={5}
              value={start}
              onChange={setStart}
              aria-invalid={!!startBad || undefined}
              aria-describedby={startBad ? `${ids}-time-error` : undefined}
            />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor={`${ids}-end`} className="min-h-6">End</Label>
            <TimeField
              id={`${ids}-end`}
              stepMinutes={5}
              value={endTimeOf(start, minutes)}
              disabled={!start}
              onChange={(v) => {
                const next = durationTo(start, v);
                if (next !== null) setMinutes(next);
              }}
              aria-invalid={!!lengthBad || undefined}
              aria-describedby={lengthBad ? `${ids}-time-error` : undefined}
            />
          </div>
          <div className="min-w-0 space-y-2 max-md:col-span-2">
            <HelpTarget help={SCHEDULE_HELP.sessionLength} label="Start, end and length">
              <Label htmlFor={`${ids}-length`}>Length</Label>
            </HelpTarget>
            <DurationField
              id={`${ids}-length`}
              label="Length"
              value={minutes}
              onChange={setMinutes}
              aria-invalid={!!lengthBad}
              aria-describedby={lengthBad ? `${ids}-time-error` : undefined}
            />
          </div>
        </div>
        {(startBad || lengthBad) && (
          <p id={`${ids}-time-error`} className="text-xs text-destructive">
            {startBad || lengthBad}
          </p>
        )}

        <PlacePicker
          idPrefix={ids}
          staffId={staffId || null}
          location={location}
          room={room}
          start={first}
          end={firstEnd}
          projectId={schedule.projectId}
          service={services.find((s) => s.id === serviceId)?.name ?? null}
          usual={usual}
          onChange={(patch) => {
            if (patch.location !== undefined) {
              setLocation(patch.location);
              setFillPlace(false);
            }
            if (patch.room !== undefined) setRoom(patch.room);
          }}
          onBlocked={ignoreBlocked}
        />
        {first && (
          <p className="-mt-3 text-xs text-muted-foreground">
            Room space shown for the next one,{' '}
            {new Intl.DateTimeFormat(undefined, {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
            }).format(first)}
            .
          </p>
        )}

        <div className="flex flex-wrap gap-4 max-md:grid max-md:grid-cols-1 max-md:gap-3">
          <div className="space-y-2">
            <Label htmlFor={`${ids}-from`}>From</Label>
            <Input id={`${ids}-from`} type="date" required value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className="w-44 max-md:w-full" />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${ids}-until`}>Until (optional)</Label>
            <Input
              id={`${ids}-until`}
              type="date"
              value={endsOn}
              min={startsOn || undefined}
              onChange={(e) => setEndsOn(e.target.value)}
              className="w-44 max-md:w-full"
              aria-invalid={!!datesBad || undefined}
            />
          </div>
        </div>
        {datesBad && <p className="text-xs text-destructive">{datesBad}</p>}
        <RepeatsField value={repeats} weekday={Number(weekday)} from={from} until={endsOn || null} onChange={setRepeats} />

        {(moving || newWeeks) && schedule.noticeBeforeChange && (
          <p className="flex items-start gap-1.5 text-xs text-warning" role="status">
            <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            {NOTICE_TEXT}
          </p>
        )}
        {failed && (
          <p className="text-sm text-destructive" role="alert">
            {failed.message}
          </p>
        )}
      </div>
      <div className={cn('flex justify-end gap-2 border-t', inDialog ? 'px-6 py-4 max-md:px-4' : 'p-4')}>
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={!check.success || busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {standing ? 'Save' : 'Add recurring session'}
        </Button>
      </div>
      {off && <OffWeeksDialog off={off} saving={save.isPending} onAnswer={(deleteIds, dropDrafts) => save.mutate({ deleteIds, dropDrafts })} onClose={() => setOff(null)} />}
      {madePrompt.element}
    </form>
  );
}

/** Count of standing sessions with warnings, for a badge. */
/** How many standing sessions have something to check (notes don't count). */
export const standingToCheck = standingToCheckCount;

export function StandingWarningsBadge({ standing }: { standing: readonly StandingSession[] }) {
  const n = standingToCheck(standing);
  if (!n) return null;
  return (
    <HelpTarget help={SCHEDULE_HELP.toCheck} label={`${n} to check`}>
      <Badge variant="outline" className="border-amber-500/50 px-1.5 py-0 text-[10px] text-amber-700 dark:text-amber-400">
        {n} to check
      </Badge>
    </HelpTarget>
  );
}
