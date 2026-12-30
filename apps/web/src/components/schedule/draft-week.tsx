import { serviceWarningText } from '@/components/service-hold';
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { AlertTriangle, CalendarPlus, CheckCircle2, CircleSlash, FilePen, Loader2, Plus, Repeat, Send, Sparkles, Trash2, Undo2, Users } from 'lucide-react';
import { toast } from 'sonner';
import {
  CANCELLED_LABEL,
  CLIENT_AWAY_REASON_LABELS,
  clientAwayMarkedText,
  clinicClosedMarkedText,
  DRAFT_SOURCES,
  DRAFT_SOURCE_LABELS,
  draftSessionCreateSchema,
  draftNotPublished,
  draftStatus,
  draftToCheck,
  draftSessionUpdateSchema,
  publishErrorText,
  weekDates,
  type CalendarSession,
  type DraftScope,
  sessionSetting,
  settingMismatch,
  isFeeService,
  notOffered,
  notOfferedText,
  type DraftPerson,
  type DraftSession,
  type NameRules,
  type DraftWarning,
  type DraftSessionCreate,
  type DraftSessionUpdate,
  type DraftSource,
  type DraftWeek,
  type DraftWeekList,
  type DraftPublishResult,
  type DraftUndoResult,
  GENDER_RULE_TEXT, CLIENT_EXCLUDED_TEXT,
  OUTSIDE_AVAILABILITY_TEXT,
  DYAD_TEXT,
  dyadRefusedText, keepTherapistText, groupingText,
  isWarningNote,
  travelGapText,
  usualLocationText,
} from '@vitalhis/shared';
import { useNameRules } from '@/lib/clinic-settings';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Combobox, durationTo, endTimeOf, hhmmOf, SessionCard, type CalendarTimes } from '@/components/appointment-panel';
import { narrowToService, narrowToTherapist } from '@/lib/service-therapists';
import { PlacePicker } from '@/components/locations/place-picker';
import { useFillLocation, usualOf } from '@/lib/usual-location';
import { useAgreedScheduleQuery } from '@/components/schedule/agreed-schedule';
import { ErrorState } from '@/components/states';
import { DurationField } from '@/components/duration-field';
import { TimeField } from '@/components/time-field';
import { HelpTarget } from '@/components/help/help-target';
import { OpenStaffProfile } from '@/components/open-profile-button';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { DraftSessionLines, PublishPeopleDialog } from '@/components/schedule/draft-people';
import { RecommendDialog } from '@/components/schedule/recommend-dialog';
import { conflictText, wrongSettingText } from '@/components/calendar/availability';
import { Link } from '@tanstack/react-router';
import { api } from '@/lib/api';
import { toInputDate } from '@/lib/date-ranges';
import { cn } from '@/lib/utils';
import { SessionStatusBadge } from '@/components/session-status';
import { TherapistPicker, pickerTimes } from '@/components/therapist-picker/therapist-picker';
import { useClinicSettings } from '@/lib/clinic-settings';
import { useCan } from '@/lib/session';

/**
 * Weekly drafts (scheduling assistant step 5) in the Staff and Client week views: a week planned in
 * VitalHIS before it goes to Clockify. Only with `schedule.plan`; therapists never see drafts.
 */

export const draftWeekKey = (weekStart: string) => ['draft-week', weekStart] as const;

export function useDraftWeek(weekStart: string, enabled: boolean) {
  return useQuery({
    queryKey: draftWeekKey(weekStart),
    queryFn: () => api<DraftWeek>(`/schedule/weeks/${weekStart}`),
    enabled,
    placeholderData: (prev) => (prev?.weekStart === weekStart ? prev : undefined),
  });
}

const sessionsText = (n: number) => `${n} ${n === 1 ? 'session' : 'sessions'}`;

/** One warning in plain words (step 6 checks). */
export function draftWarningText(w: DraftWarning): string {
  switch (w.kind) {
    case 'no_hours':
      return 'No hours set to check against';
    case 'dyad':
      return DYAD_TEXT;
    case 'keep_therapist':
      return keepTherapistText(w.names);
    case 'tell_family':
      return 'Moved from its recurring session: tell the family first';
    case 'sibling_apart':
    case 'not_stacked':
    case 'split_days':
      return groupingText(w);
    case 'dyad_refused':
      return dyadRefusedText(w.by);
    case 'not_bookable':
      return 'Not taking sessions';
    case 'new_client':
      return 'Takes no new clients, and hasn’t seen this client';
    case 'staff_booked': {
      const parts = [w.drafts ? `${w.drafts} in this draft` : null, w.clockify ? `${w.clockify} in Clockify` : null].filter(Boolean).join(', ');
      return `Therapist already has a session then (${parts})`;
    }
    case 'client_booked': {
      const parts = [w.drafts ? `${w.drafts} in this draft` : null, w.clockify ? `${w.clockify} in Clockify` : null].filter(Boolean).join(', ');
      return `Client already has a session then with someone else (${parts})`;
    }
    case 'travel_gap':
      return travelGapText(w);
    case 'room_full':
      return `The room is full then (${w.capacity} ${w.capacity === 1 ? 'space' : 'spaces'})`;
    case 'service_held':
    case 'service_ended':
      return serviceWarningText(w);
    case 'client_away':
      return w.marked ? clientAwayMarkedText(w.reason) : `Client away then (${CLIENT_AWAY_REASON_LABELS[w.reason]})`;
    case 'wrong_setting':
      return wrongSettingText(w.setting);
    case 'service_not_offered':
      return notOfferedText(w);
    case 'other_location':
      return usualLocationText(w.location);
    case 'client_excluded':
      return CLIENT_EXCLUDED_TEXT;
    case 'gender_rule':
      return GENDER_RULE_TEXT;
    case 'outside_availability':
      return OUTSIDE_AVAILABILITY_TEXT;
    case 'coverage_again':
      return 'Coverage again at the same time as last week: check it wasn’t copied';
    case 'time_off_undecided':
      return w.therapistCancelled ? 'Therapist cancelled: decide who covers it' : 'Therapist time off: decide who covers it';
    case 'not_time_off':
      return 'Marked as therapist time off, but they aren’t away then';
    case 'clinic_closed':
      return w.marked ? clinicClosedMarkedText(w.name) : `Clinic closed: ${w.name}`;
    case 'client_left':
      return w.lastDay ? `After the client’s last day (${dayLabel(w.lastDay)})` : 'The client has stopped service';
    case 'client_on_hold':
      return 'The client is on hold';
    default:
      return conflictText(w);
  }
}

/** The warnings that need a look (not the notes), as text. */
export const draftIssues = (d: DraftSession) => [
  ...(d.publishError ? [`Not published: ${publishErrorText(d.publishError)}`] : []),
  ...d.warnings.filter((w) => !isWarningNote(w)).map(draftWarningText),
];

/** The draft sessions still to show as drafts: published ones are real sessions in Clockify now. */
export const unpublished = (week: DraftWeek | undefined) => (week?.sessions ?? []).filter((s) => !s.published);

/** `person` (a profile): only their sessions of the clinic-wide draft. */
export const draftsFor = (sessions: DraftSession[], person: DraftPerson | undefined) =>
  !person ? sessions : sessions.filter((s) => (person.kind === 'staff' ? s.staffId : s.clientId) === person.id);

/** "2 created, 1 failed: The service isn’t on this client’s project in Clockify." */
export function publishSummary(r: DraftPublishResult): string {
  const parts = [`${r.created.toLocaleString()} created`];
  if (r.matched) parts.push(`${r.matched.toLocaleString()} already in Clockify`);
  if (r.failed) parts.push(`${r.failed.toLocaleString()} failed: ${r.errors.map((e) => `${publishErrorText(e.code)}${r.errors.length > 1 ? ` (${e.count})` : ''}`).join(' ')}`);
  return parts.join(', ');
}

/** A draft session as a calendar session (dashed "draft" chip; red outline when it has warnings). */
const draftToCalendar = (d: DraftSession, rules: NameRules, gets: ReturnType<typeof draftStatus>): CalendarSession => ({
  id: d.id,
  startAt: d.startAt,
  endAt: d.endAt,
  clientId: d.clientId,
  clientName: d.clientName,
  serviceName: d.serviceName,
  disciplineId: d.disciplineId,
  staffId: d.staffId,
  staffName: d.staffName,
  location: d.location,
  room: d.room,
  // A holiday, or somebody is away: shown as it will be once published.
  status: gets && { label: gets.by === 'client' ? CANCELLED_LABEL : gets.status, kind: 'cancelled' },
  ...(gets?.by === 'therapist' ? { timeOff: { state: 'undecided', staffId: d.staffId } } : {}),
  setting: sessionSetting(d.serviceName, [], rules),
  ...(d.standingSessionId ? { type: 'standing' as const } : {}),
  draft: true,
  warnings: draftIssues(d),
});

/** The status a draft session gets when it's published, on a holiday or when somebody is away (null: the usual one). */
export function useDraftStatus() {
  const settings = useClinicSettings().data;
  return useCallback((d: DraftSession) => (settings ? draftStatus(d.warnings, settings) : null), [settings]);
}
/** Draft sessions as calendar sessions. */
export function useDraftsToCalendar() {
  const rules = useNameRules();
  const statusOf = useDraftStatus();
  return useCallback((list: readonly DraftSession[]) => list.map((d) => draftToCalendar(d, rules, statusOf(d))), [rules, statusOf]);
}

const MODE_KEY = 'vitalhis.calendar.draftMode';

/** The Draft switch of the week views, kept in the browser (a display choice, no data). */
export function useDraftMode(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(MODE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const set = useCallback((v: boolean) => {
    setOn(v);
    try {
      localStorage.setItem(MODE_KEY, v ? '1' : '0');
    } catch {
      // Ignore storage errors in restricted browser contexts.
    }
  }, []);
  return [on, set];
}

const dayLabel = (iso: string) => new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${iso}T00:00:00`));
const weekLabel = (iso: string) => `week of ${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${iso}T00:00:00`))}`;
const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** The Draft switch, for the toolbar. */
export function DraftSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Switch id={id} size="sm" checked={on} onCheckedChange={onChange} />
      <HelpTarget help={SCHEDULE_HELP.draftMode}>
        <Label htmlFor={id} className="cursor-pointer text-xs font-normal">
          Draft
        </Label>
      </HelpTarget>
    </div>
  );
}

/**
 * Under the toolbar in draft mode: this week's draft (or a way to start one), its count, "Only draft
 * sessions", Add session, publishing one by one and Discard. With `person` (a profile's Schedule tab)
 * it counts, fills and publishes only their sessions, and leaves out what changes the whole clinic's
 * week (Mark ready, Publish week, Discard).
 */
export function DraftBar({
  weekStart,
  query,
  onlyDrafts,
  onOnlyDrafts,
  onlyCheck,
  onOnlyCheck,
  onAdd,
  person,
  listBy = 'staff',
}: {
  weekStart: string;
  query: UseQueryResult<DraftWeek>;
  onlyDrafts: boolean;
  onOnlyDrafts: (on: boolean) => void;
  /** Show only the draft sessions with warnings. */
  onlyCheck: boolean;
  onOnlyCheck: (on: boolean) => void;
  onAdd: () => void;
  person?: DraftPerson;
  /** Whole clinic: who Publish one by one lists first. */
  listBy?: DraftPerson['kind'];
}) {
  const queryClient = useQueryClient();
  const canPublish = useCan('schedule.publish');
  const [creating, setCreating] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [oneByOne, setOneByOne] = useState(false);
  const [recommending, setRecommending] = useState(false);
  const [lastResult, setLastResult] = useState<{ weekStart: string; text: string; failed: boolean } | null>(null);
  const onlyId = useId();
  const data = query.data?.weekStart === weekStart ? query.data : undefined;
  const shown = draftsFor(data?.sessions ?? [], person);
  const open = shown.filter((s) => !s.published);
  const anyToCheck = open.some((d) => draftToCheck(d.warnings) || d.publishError);
  // Nothing left to check: the "to check" filter switches itself off.
  useEffect(() => {
    if (data && onlyCheck && !anyToCheck) onOnlyCheck(false);
  }, [data, onlyCheck, anyToCheck, onOnlyCheck]);

  const settle = (next: DraftWeek) => {
    queryClient.setQueryData(draftWeekKey(weekStart), next);
    void queryClient.invalidateQueries({ queryKey: ['draft-weeks'] });
  };
  const discard = useMutation({
    mutationFn: () => api<DraftWeek>(`/schedule/weeks/${weekStart}`, { method: 'DELETE' }),
    onSuccess: (next) => {
      settle(next);
      toast.success('Draft discarded');
      setDiscarding(false);
    },
  });
  const status = useMutation({
    mutationFn: (to: 'ready' | 'reopen') => api<DraftWeek>(`/schedule/weeks/${weekStart}/${to}`, { method: 'POST' }),
    onSuccess: (next, to) => {
      settle(next);
      toast.success(to === 'ready' ? 'Marked ready to publish' : 'Back to draft');
    },
    onError: (err) => toast.error(err.message),
  });
  const fill = useMutation({
    mutationFn: () => api<DraftWeek>(`/schedule/weeks/${weekStart}/fill`, { method: 'POST', body: person ? { person } : {} }),
    onSuccess: (next) => {
      settle({ ...next, added: undefined, linked: undefined, away: undefined, clientAway: undefined, holiday: undefined, closed: undefined });
      const leftOut = [
        next.linked && `${next.linked} already in Clockify`,
        next.clientAway && `${next.clientAway} during a client’s time off`,
        next.holiday && `${next.holiday} on a day the clinic is closed`,
        next.away && `${next.away} left out: client away or stopped, or service paused`,
        next.closed && `${next.closed} left out: the clinic is closed`,
      ].filter(Boolean);
      toast.success([next.added ? `${count(next.added, 'recurring session', 'recurring sessions')} added` : 'No recurring sessions to add', ...leftOut].join(' · '));
    },
    onError: (err) => toast.error(err.message),
  });
  const undo = useMutation({
    mutationFn: (id: string) => api<DraftUndoResult>(`/schedule/weeks/${weekStart}/recommend/${id}/undo`, { method: 'POST' }),
    onSuccess: ({ restored, kept, ...next }) => {
      settle(next);
      const left = kept ? ` · ${count(kept, 'session', 'sessions')} left as ${kept === 1 ? 'it is' : 'they are'}: changed or published since` : '';
      toast.success(`Recommendation undone: ${count(restored, 'session', 'sessions')} put back${left}`);
    },
    onError: (err) => {
      toast.error(err.message);
      void query.refetch();
    },
  });
  const publish = useMutation<DraftPublishResult, Error, DraftPerson | undefined>({
    mutationFn: (who) => api<DraftPublishResult>(`/schedule/weeks/${weekStart}/publish`, { method: 'POST', body: who ? { person: who } : {} }),
    onSuccess: (r) => {
      settle(r);
      // The new sessions are real ones now.
      void queryClient.invalidateQueries({ queryKey: ['calendar'] });
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      const text = publishSummary(r);
      setLastResult({ weekStart, text, failed: r.failed > 0 });
      if (r.failed) toast.warning(text);
      else toast.success(text);
      setPublishing(false);
    },
  });

  let body;
  if (query.isError) {
    body = <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  } else if (!data) {
    body = <Skeleton className="h-8 w-80 max-w-full" aria-label="Loading the draft" />;
  } else if (!data.week) {
    body = (
      <>
        <p className="min-w-0 text-sm text-muted-foreground">No draft for this week yet.</p>
        <Button size="sm" className="h-8" onClick={() => setCreating(true)}>
          <FilePen aria-hidden="true" />
          New draft
        </Button>
      </>
    );
  } else {
    const st = data.week.status;
    const n = open.length;
    const done = shown.length - n;
    const toCheck = open.filter((d) => draftToCheck(d.warnings) || d.publishError).length;
    // Approved time off that hits draft sessions: "Ann off: 3 sessions need cover".
    const cover = new Map<string, number>();
    for (const d of open) {
      if (d.warnings.some((w) => w.kind === 'time_off' && w.status === 'approved')) cover.set(d.staffName, (cover.get(d.staffName) ?? 0) + 1);
    }
    const result = lastResult?.weekStart === weekStart ? lastResult : null;
    body = (
      <>
        <span className="flex items-center gap-1">
          <Badge
            variant="outline"
            className={cn(
              st === 'draft' && 'border-dashed border-primary/70 text-primary',
              st === 'ready' && 'border-primary bg-primary/10 text-primary',
              st === 'published' && 'border-emerald-600/60 text-emerald-700 dark:text-emerald-400',
            )}
          >
            {st === 'draft' ? 'Draft' : st === 'ready' ? 'Ready' : 'Published'}
          </Badge>
          <HelpTarget help={SCHEDULE_HELP.weekStatus} label="the week status">
            <span className="sr-only">Week status</span>
          </HelpTarget>
        </span>
        <span className="min-w-0 text-sm tabular-nums">
          {st === 'published'
            ? `${done.toLocaleString()} published${n ? ` · ${count(n, 'not published yet', 'not published yet')}` : ''}`
            : `${count(n, 'draft session', 'draft sessions')}${done ? ` · ${done.toLocaleString()} published` : ''}`}
        </span>
        {toCheck > 0 ? (
          <span className="flex items-center gap-1">
            <Button
              size="sm"
              variant={onlyCheck ? 'default' : 'outline'}
              className={cn('h-7 gap-1.5 px-2 text-xs', !onlyCheck && 'border-destructive/50 text-destructive hover:text-destructive')}
              aria-pressed={onlyCheck}
              onClick={() => onOnlyCheck(!onlyCheck)}
            >
              <AlertTriangle className="size-3.5" aria-hidden="true" />
              {toCheck} to check
            </Button>
            <HelpTarget help={SCHEDULE_HELP.draftChecks} label="the to-check count">
              <span className="sr-only">To check</span>
            </HelpTarget>
          </span>
        ) : (
          n > 0 && <span className="text-xs text-muted-foreground">No warnings</span>
        )}
        {(st !== 'published' || n > 0) && (
          <div className="flex items-center gap-2">
            <Switch id={onlyId} checked={onlyDrafts} onCheckedChange={onOnlyDrafts} />
            <HelpTarget help={SCHEDULE_HELP.onlyDrafts}>
              <Label htmlFor={onlyId} className="text-xs font-normal">
                Only draft sessions
              </Label>
            </HelpTarget>
          </div>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2 max-md:ml-0 max-md:w-full">
          {/* On a profile, only one made for that person: undoing the whole clinic's belongs in the calendar. */}
          {st !== 'ready' && data.undo && (!person || data.undo.person?.id === person.id) && (
            <Button size="sm" variant="outline" className="h-8" disabled={undo.isPending} onClick={() => undo.mutate(data.undo!.id)}>
              {undo.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Undo2 aria-hidden="true" />}
              Undo recommendation
            </Button>
          )}
          {st !== 'ready' && (
            <span className="flex items-center gap-1">
              <Button size="sm" variant="outline" className="h-8 border-primary/50 text-primary hover:text-primary" onClick={() => setRecommending(true)}>
                <Sparkles aria-hidden="true" />
                Recommend
              </Button>
              <HelpTarget help={SCHEDULE_HELP.recommend} label="Recommend">
                <span className="sr-only">Recommend</span>
              </HelpTarget>
            </span>
          )}
          {st !== 'ready' && (
            <Button size="sm" variant="outline" className="h-8" onClick={onAdd}>
              <Plus aria-hidden="true" />
              Add session
            </Button>
          )}
          {st !== 'ready' && (
            <span className="flex items-center gap-1">
              <Button size="sm" variant="outline" className="h-8" disabled={fill.isPending} onClick={() => fill.mutate()}>
                {fill.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Repeat aria-hidden="true" />}
                Add missing recurring
              </Button>
              <HelpTarget help={SCHEDULE_HELP.addMissing} label="adding missing recurring sessions">
                <span className="sr-only">Add missing recurring</span>
              </HelpTarget>
            </span>
          )}
          {st === 'draft' && !person && (
            <Button size="sm" className="h-8" disabled={status.isPending || n === 0} onClick={() => status.mutate('ready')}>
              {status.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
              Mark ready
            </Button>
          )}
          {st === 'ready' && !person && (
            <Button size="sm" variant="outline" className="h-8" disabled={status.isPending} onClick={() => status.mutate('reopen')}>
              {status.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Undo2 aria-hidden="true" />}
              Back to draft
            </Button>
          )}
          {canPublish && !person && n > 0 && (
            <Button size="sm" variant="outline" className="h-8" onClick={() => setOneByOne(true)}>
              <Users aria-hidden="true" />
              Publish one by one
            </Button>
          )}
          {canPublish && person && n > 0 && (
            <Button size="sm" className="h-8" onClick={() => setPublishing(true)}>
              <Send aria-hidden="true" />
              Publish {count(n, 'session', 'sessions')}
            </Button>
          )}
          {canPublish && !person && (st === 'ready' || (st === 'published' && n > 0)) && (
            <Button size="sm" className="h-8" onClick={() => setPublishing(true)}>
              <Send aria-hidden="true" />
              {st === 'ready' ? 'Publish week' : `Publish ${count(n, 'session', 'sessions')}`}
            </Button>
          )}
          {st !== 'published' && !person && (
            <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" onClick={() => setDiscarding(true)}>
              <Trash2 aria-hidden="true" />
              Discard draft
            </Button>
          )}
          {person && (
            <Button asChild size="sm" variant="ghost" className="h-8 text-muted-foreground">
              <Link to={person.kind === 'staff' ? '/calendar/staff' : '/calendar/clients'}>Whole clinic’s draft</Link>
            </Button>
          )}
        </div>
        {st === 'ready' && person && (
          <p className="min-w-0 basis-full text-xs text-muted-foreground">This week is marked ready, so its draft can’t be changed. Move it back to draft in the Staff or Client view first.{canPublish && n > 0 && ' You can still publish this person’s sessions.'}</p>
        )}
        {st === 'ready' && !canPublish && !person && (
          <p className="min-w-0 basis-full text-xs text-muted-foreground">Ready for someone who can publish weeks to review and publish.</p>
        )}
        {result && (
          <p className={cn('min-w-0 basis-full break-words text-xs', result.failed ? 'text-destructive' : 'text-muted-foreground')} role="status">
            Last publish: {result.text}
            {result.failed && ' Fix or remove the failed sessions, then publish again.'}
          </p>
        )}
        {cover.size > 0 && (
          <p className="min-w-0 basis-full break-words text-xs text-destructive" role="status">
            {[...cover].map(([name, c]) => `${name} off: ${sessionsText(c)} need${c === 1 ? 's' : ''} cover`).join(' · ')}
          </p>
        )}
      </>
    );
  }

  const toPublish = open.length;
  const publishChecks = open.filter((d) => draftToCheck(d.warnings)).length;
  const leftOut = open.filter((d) => draftNotPublished(d.warnings)).length;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-primary/50 bg-primary/5 px-3 py-2 max-md:gap-2" aria-live="polite">
      <span className="text-sm font-medium">
        <HelpTarget help={person ? SCHEDULE_HELP.draftWeekPerson : SCHEDULE_HELP.draftWeek}>Draft week</HelpTarget>
      </span>
      {body}
      {creating && <NewDraftDialog weekStart={weekStart} person={person} onClose={() => setCreating(false)} />}
      {recommending && <RecommendDialog weekStart={weekStart} week={weekLabel(weekStart)} person={person} onApplied={settle} onClose={() => setRecommending(false)} />}
      {oneByOne && <PublishPeopleDialog sessions={open} startWith={listBy} week={weekLabel(weekStart)} publish={publish} onClose={() => setOneByOne(false)} />}
      <Dialog open={publishing} onOpenChange={(o) => !o && !publish.isPending && setPublishing(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Publish to Clockify?</DialogTitle>
            <DialogDescription>
              {count(toPublish, 'session', 'sessions')} for the {weekLabel(weekStart)} {toPublish === 1 ? 'is' : 'are'} created in Clockify, as if booked one by one.
              After that they show as normal sessions and are changed from the session details.
              {person && ` Only this ${person.kind === 'client' ? 'client' : 'therapist'}’s sessions: everyone else stays in the draft.`}
            </DialogDescription>
          </DialogHeader>
          {person && <DraftSessionLines sessions={open} kind={person.kind} />}
          {publishChecks > 0 && (
            <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {count(publishChecks, 'session still has warnings', 'sessions still have warnings')}. They’re published anyway
              {leftOut > 0 && `, except ${leftOut.toLocaleString()} that can’t be: the clinic is closed, the client has left or is on hold, or the two are never booked together`}.
            </p>
          )}
          {publish.isError && (
            <p className="text-sm text-destructive" role="alert">
              {publish.error.message}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={publish.isPending} onClick={() => setPublishing(false)}>
              Not yet
            </Button>
            <Button disabled={publish.isPending || toPublish === 0} onClick={() => publish.mutate(person)}>
              {publish.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
              {publish.isPending ? 'Publishing…' : `Publish ${count(toPublish, 'session', 'sessions')}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={discarding} onOpenChange={(o) => !o && setDiscarding(false)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Discard this draft?</DialogTitle>
            <DialogDescription>
              The {weekLabel(weekStart)} draft and its {count(open.length, 'session', 'sessions')} are thrown away. Recurring sessions and Clockify aren’t changed.
              {shown.length > open.length && ` ${count(shown.length - open.length, 'session', 'sessions')} already published ${shown.length - open.length === 1 ? 'stays' : 'stay'}.`}
            </DialogDescription>
          </DialogHeader>
          {discard.isError && (
            <p className="text-sm text-destructive" role="alert">
              {discard.error.message}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDiscarding(false)}>
              Keep it
            </Button>
            <Button variant="destructive" disabled={discard.isPending} onClick={() => discard.mutate()}>
              {discard.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Discard draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const SOURCE_TEXT: Record<DraftSource, string> = {
  standing: 'Each client’s weekly recurring sessions in effect that week.',
  last_week: 'Last week’s client sessions in Clockify, a week later.',
  draft: 'The sessions of another draft week, on the same days and times.',
  empty: 'Start with nothing and add sessions by hand.',
};

function NewDraftDialog({ weekStart, person, onClose }: { weekStart: string; /** Opened from one person's profile: their sessions only, or everyone's. */ person?: DraftPerson; onClose: () => void }) {
  const queryClient = useQueryClient();
  const ids = useId();
  const [source, setSource] = useState<DraftSource>('standing');
  const [copyFrom, setCopyFrom] = useState('');
  const [everyone, setEveryone] = useState(!person);
  const weeks = useQuery({ queryKey: ['draft-weeks'], queryFn: () => api<DraftWeekList>('/schedule/weeks'), enabled: source === 'draft' });
  const others = (weeks.data?.weeks ?? []).filter((w) => w.weekStart !== weekStart);
  const create = useMutation({
    mutationFn: () => api<DraftWeek>('/schedule/weeks', { method: 'POST', body: { weekStart, source, ...(source === 'draft' ? { copyFrom } : {}), ...(everyone ? {} : { person }) } }),
    onSuccess: (next) => {
      queryClient.setQueryData(draftWeekKey(weekStart), { ...next, linked: undefined, away: undefined, clientAway: undefined, holiday: undefined, closed: undefined, oneOff: undefined, givenBack: undefined });
      void queryClient.invalidateQueries({ queryKey: ['draft-weeks'] });
      const linked = next.linked ? ` · ${count(next.linked, 'already in Clockify', 'already in Clockify')}` : '';
      const off = next.clientAway ? ` · ${next.clientAway} during a client’s time off` : '';
      const holiday = next.holiday ? ` · ${next.holiday} on a day the clinic is closed` : '';
      const away = next.away ? ` · ${next.away} left out: client away or stopped, or service paused` : '';
      const closed = next.closed ? ` · ${count(next.closed, 'left out: the clinic is closed', 'left out: the clinic is closed')}` : '';
      const oneOff = next.oneOff ? ` · ${count(next.oneOff, 'left out: only for that day', 'left out: only for that day')}` : '';
      const back = next.givenBack ? ` · ${count(next.givenBack, 'cover given back to its therapist', 'covers given back to their therapists')}` : '';
      toast.success(`Draft started: ${count(next.sessions.length, 'session', 'sessions')}${linked}${off}${holiday}${away}${closed}${oneOff}${back}`);
      onClose();
    },
  });
  const ready = source !== 'draft' || !!copyFrom;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (ready && !create.isPending) create.mutate();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={SCHEDULE_HELP.newDraft}>New draft</HelpTarget>
          </DialogTitle>
          <DialogDescription>
            For the {weekLabel(weekStart)}. Nothing goes to Clockify.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {person && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Whose sessions</legend>
              {[false, true].map((all) => (
                <label
                  key={String(all)}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2 text-sm transition-colors duration-(--dur-fast)',
                    everyone === all ? 'border-primary bg-primary/5' : 'hover:bg-muted/50',
                  )}
                >
                  <input type="radio" name={`${ids}-who`} checked={everyone === all} onChange={() => setEveryone(all)} className="mt-1 accent-primary" />
                  <span>
                    <span className="block font-medium">{all ? 'Everyone at the clinic' : `Only this ${person.kind === 'client' ? 'client' : 'therapist'}`}</span>
                    <span className="block text-xs text-muted-foreground">
                      {all ? 'The whole week, in one go.' : 'Add the others later, one by one or all together, with Add missing recurring.'}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Start from</legend>
            {DRAFT_SOURCES.map((s) => (
              <label
                key={s}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2 text-sm transition-colors duration-(--dur-fast)',
                  source === s ? 'border-primary bg-primary/5' : 'hover:bg-muted/50',
                )}
              >
                <input type="radio" name={`${ids}-source`} value={s} checked={source === s} onChange={() => setSource(s)} className="mt-1 accent-primary" />
                <span>
                  <span className="block font-medium">
                    {DRAFT_SOURCE_LABELS[s]}
                    {s === 'standing' && <span className="font-normal text-muted-foreground"> (usual)</span>}
                  </span>
                  <span className="block text-xs text-muted-foreground">{SOURCE_TEXT[s]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {source === 'draft' && (
            <div className="space-y-2">
              <Label htmlFor={`${ids}-from`}>Draft to copy</Label>
              {weeks.isError ? (
                <ErrorState message={weeks.error.message} onRetry={() => void weeks.refetch()} />
              ) : weeks.isPending ? (
                <Skeleton className="h-9 w-full" />
              ) : others.length === 0 ? (
                <p className="text-sm text-muted-foreground">There are no other drafts yet.</p>
              ) : (
                <Select value={copyFrom} onValueChange={setCopyFrom}>
                  <SelectTrigger id={`${ids}-from`} className="w-full">
                    <SelectValue placeholder="Pick a week" />
                  </SelectTrigger>
                  <SelectContent>
                    {others.map((w) => (
                      <SelectItem key={w.weekStart} value={w.weekStart}>
                        {weekLabel(w.weekStart)} · {count(w.sessions, 'session', 'sessions')}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}
          <p className="text-xs text-muted-foreground">Sessions already in Clockify that week (same client, therapist, service and start) aren’t drafted again.{source !== 'standing' && source !== 'empty' && ' One-time sessions are left out, and coverage goes back to the therapist who was covered.'} While a week is a draft, Make sessions ahead leaves booking it to you, for everyone.</p>
          {create.isError && (
            <p className="text-sm text-destructive" role="alert">
              {create.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || create.isPending}>
              {create.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Start draft
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** What a new draft session starts with. */
export interface DraftDefaults {
  clientId?: string;
  staffId?: string;
  date?: string;
  start?: string;
}

/** Add a draft session. Changing one happens beside the calendar (`SessionEditPane`). */
export function DraftSessionSheet({
  weekStart,
  defaults,
  clients,
  onClose,
}: {
  weekStart: string;
  /** null: closed. */
  defaults: DraftDefaults | null;
  clients: { id: string; name: string }[];
  onClose: () => void;
}) {
  return (
    <Sheet open={!!defaults} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md">
        <SheetHeader className="flex-row items-center gap-3 pr-12">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-dashed border-primary/70 bg-primary/5 text-primary" aria-hidden="true">
            <CalendarPlus className="size-4" />
          </span>
          <div className="min-w-0">
            <HelpTarget help={SCHEDULE_HELP.draftSession}>
              <SheetTitle>Add a draft session</SheetTitle>
            </HelpTarget>
            <SheetDescription>For the {weekLabel(weekStart)}. Not in Clockify yet.</SheetDescription>
          </div>
        </SheetHeader>
        {defaults && <DraftSessionForm weekStart={weekStart} defaults={defaults} clients={clients} onDone={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

/**
 * One draft session: a new one, a change to `source`, or (`copy`) another one like it. A change asks:
 * just this week, or from now on.
 */
export function DraftSessionForm({
  weekStart,
  source,
  copy = false,
  defaults,
  clients = [],
  onDone,
  onDirty,
  moved,
  onTimes,
}: {
  weekStart: string;
  source?: DraftSession;
  copy?: boolean;
  defaults?: DraftDefaults;
  /** To pick from, for a new one. */
  clients?: { id: string; name: string }[];
  onDone: (saved?: boolean) => void;
  onDirty?: (dirty: boolean) => void;
} & CalendarTimes) {
  const rules = useNameRules();
  const ids = useId();
  const queryClient = useQueryClient();
  /** The one being changed; null for a new one. */
  const s = copy ? null : (source ?? null);
  const statusOf = useDraftStatus();
  const gets = s && statusOf(s);
  const dates = weekDates(weekStart);
  // Where it was dropped on the calendar, before and while the form is open.
  const droppedAt = moved && { date: toInputDate(moved.start), start: hhmmOf(moved.start), minutes: Math.max(1, Math.round((moved.end.getTime() - moved.start.getTime()) / 60_000)), staffId: moved.staffId ?? source?.staffId ?? '' };
  const [clientId, setClientId] = useState(source?.clientId ?? defaults?.clientId ?? '');
  const schedule = useAgreedScheduleQuery(clientId || null);
  const [serviceId, setServiceId] = useState(source?.serviceId ?? '');
  const [staffId, setStaffId] = useState(droppedAt?.staffId ?? source?.staffId ?? defaults?.staffId ?? '');
  const [date, setDate] = useState(droppedAt?.date ?? source?.date ?? (defaults?.date && dates.includes(defaults.date) ? defaults.date : dates[0]!));
  const [start, setStart] = useState(droppedAt?.start ?? source?.start ?? defaults?.start ?? '09:00');
  const [minutes, setMinutes] = useState<number | null>(droppedAt?.minutes ?? source?.minutes ?? 60);
  const [location, setLocation] = useState(source?.location ?? '');
  const [room, setRoom] = useState(source?.room ?? '');
  /** Filled in for a new one, and again for another service, until it's picked by hand. */
  const [fillPlace, setFillPlace] = useState(!source);
  const [scope, setScope] = useState<DraftScope>('week');
  const ignoreBlocked = useCallback(() => {}, []);
  useEffect(() => {
    if (!droppedAt) return;
    setDate(droppedAt.date);
    setStart(droppedAt.start);
    setMinutes(droppedAt.minutes);
    setStaffId(droppedAt.staffId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moved]);

  const data = schedule.data;
  // A new client: pick their only service, and the agreed length of its goal.
  useEffect(() => {
    if (s || !data || serviceId) return;
    if (data.services.length === 1) setServiceId(data.services[0]!.id);
  }, [s, data, serviceId]);

  const services = data
    ? s && !data.services.some((x) => x.id === s.serviceId)
      ? [...data.services, { id: s.serviceId, name: s.serviceName }]
      : data.services
    : [];
  const staff = data
    ? s && !data.staff.some((x) => x.id === s.staffId)
      ? [...data.staff, { id: s.staffId, name: s.staffName, bookingStatus: 'open' as const, workSettings: [], serviceIds: [], serviceDates: [] }]
      : data.staff
    : [];

  // Where they work, checked as the form changes (the saved session's warnings say it again once saved).
  const liveSetting = settingMismatch(sessionSetting(services.find((x) => x.id === serviceId)?.name, [], rules), staff.find((x) => x.id === staffId)?.workSettings);
  // The same for the services they offer on that day.
  const therapist = staff.find((x) => x.id === staffId);
  const liveOffer =
    serviceId && therapist?.serviceIds.length && !isFeeService(services.find((x) => x.id === serviceId)?.name ?? '', rules)
      ? notOffered(therapist.serviceIds.map((id) => therapist.serviceDates.find((d) => d.serviceId === id) ?? { serviceId: id, startsOn: null, endsOn: null }), serviceId, date)
      : null;
  const showOffer = liveOffer && !s?.warnings.some((w) => w.kind === 'service_not_offered' && serviceId === s.serviceId && staffId === s.staffId && date === s.date);
  const showSetting = liveSetting && !s?.warnings.some((w) => w.kind === 'wrong_setting' && w.setting === liveSetting && serviceId === s.serviceId && staffId === s.staffId);

  const fields = { serviceId, staffId, date, start, minutes: minutes ?? 0, location: location.trim() || null, room: room.trim() || null };
  const check = s ? draftSessionUpdateSchema.safeParse({ ...fields, scope }) : draftSessionCreateSchema.safeParse({ clientId, ...fields });
  const issue = !check.success ? check.error.issues.find((i) => i.path[0] === 'minutes' || i.path[0] === 'start' || i.path[0] === 'room')?.message : undefined;
  const lengthBad = !check.success && check.error.issues.some((i) => i.path[0] === 'minutes');

  const begin = /^\d\d:\d\d$/.test(start) ? new Date(`${date}T${start}:00`) : null;
  const end = begin && minutes ? new Date(begin.getTime() + minutes * 60_000) : null;
  // Typing a time moves it on the calendar too.
  useEffect(() => {
    if (begin && end) onTimes?.({ start: begin, end, staffId: staffId && staffId !== source?.staffId ? staffId : null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [begin?.getTime(), end?.getTime(), staffId, onTimes]);
  const usual = usualOf(data, serviceId);
  useFillLocation({
    on: fillPlace && !!serviceId && !!data,
    existing: !!s,
    usual,
    staffId: staffId || null,
    start: begin,
    end,
    location,
    fill: (next) => {
      setLocation(next);
      setRoom('');
    },
  });
  const newTime = !!source && (date !== source.date || start !== source.start || minutes !== source.minutes);
  // A copy still on top of its original: it would be the same session twice.
  const notMoved = copy && !!source && date === source.date && start === source.start && staffId === source.staffId;
  const times = pickerTimes([begin], minutes);
  const pickerSlot = times && { ...times, clientId: clientId || null, serviceId: serviceId || null, location: location.trim() || null, ...(s ? { draftId: s.id } : {}) };
  const current = JSON.stringify({ ...fields, scope });
  const untouched = useMemo(
    () => source && JSON.stringify({ serviceId: source.serviceId, staffId: source.staffId, date: source.date, start: source.start, minutes: source.minutes, location: source.location, room: source.room, scope: 'week' }),
    [source],
  );
  const dirty = current !== untouched;
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);

  const done = (next: DraftWeek, message: string) => {
    const known = new Set(queryClient.getQueryData<DraftWeek>(draftWeekKey(weekStart))?.sessions.map((x) => x.id));
    const saved = next.sessions.find((x) => (s ? x.id === s.id : !known.has(x.id)));
    const issues = saved ? draftIssues(saved) : [];
    queryClient.setQueryData(draftWeekKey(weekStart), next);
    void queryClient.invalidateQueries({ queryKey: ['draft-weeks'] });
    if (scope === 'from_now') void queryClient.invalidateQueries({ queryKey: ['agreed-schedule'] });
    // Checked at its new time only now: say what to look at, as the form closes.
    if (issues.length) toast.warning(message, { description: `To check: ${issues.join('. ')}` });
    else toast.success(message);
    onDone(true);
  };
  const save = useMutation({
    mutationFn: () =>
      s
        ? api<DraftWeek>(`/schedule/weeks/${weekStart}/sessions/${s.id}`, { method: 'PUT', body: { ...fields, scope } satisfies DraftSessionUpdate })
        : api<DraftWeek>(`/schedule/weeks/${weekStart}/sessions`, { method: 'POST', body: { clientId, ...fields } satisfies DraftSessionCreate }),
    onSuccess: (next) => done(next, s ? (scope === 'from_now' ? 'Saved, and the recurring session changed from now on' : 'Saved for this week') : 'Draft session added'),
  });
  const remove = useMutation({
    mutationFn: () => api<DraftWeek>(`/schedule/weeks/${weekStart}/sessions/${s!.id}?scope=${scope}`, { method: 'DELETE' }),
    onSuccess: (next) => done(next, scope === 'from_now' ? 'Removed, and the recurring session stopped from now on' : 'Removed from this week'),
  });
  const busy = save.isPending || remove.isPending;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (check.success && !notMoved && !busy) save.mutate();
  };
  const notBookable = staff.filter((x) => x.bookingStatus === 'not_bookable');
  // Clients to avoid: can't be picked (the server refuses); one already on this session stays.
  const avoid = new Map<string, string>();
  for (const id of data?.genderBlockedStaffIds ?? []) avoid.set(id, 'male therapist, female client');
  for (const id of data?.excludedStaffIds ?? []) avoid.set(id, 'can’t be booked with this client');
  if (s) avoid.delete(s.staffId);
  const error = save.error ?? remove.error;

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <div className={cn('relative min-h-0 flex-1 space-y-5 overflow-y-auto p-4', source && 'pt-0')}>
        {source && (
          <SessionCard
            // A copy leaves the original where it is: only its own time.
            a={{ ...source, ...(copy && begin && end ? { startAt: begin.toISOString(), endAt: end.toISOString() } : {}), durationSeconds: ((copy && minutes) || source.minutes) * 60 }}
            next={!copy && newTime && begin && end ? { start: begin, end } : null}
            therapist={!copy && staffId !== source.staffId ? staff.find((x) => x.id === staffId)?.name : undefined}
          />
        )}
        {s?.publishError && (
          <div className="rounded-md border border-destructive/50 bg-destructive/5 px-3 py-2 text-sm" role="alert">
            <HelpTarget help={SCHEDULE_HELP.publishError}>
              <p className="font-medium text-destructive">Not published</p>
            </HelpTarget>
            <p className="mt-1 text-xs">{publishErrorText(s.publishError)}</p>
            <p className="mt-1 text-xs text-muted-foreground">Fix it here or remove it, then publish again.</p>
          </div>
        )}
        {gets && (
          <div className="space-y-1 text-sm">
            <HelpTarget help={SCHEDULE_HELP.draftStatus}>
              <p className="font-medium">Status when published</p>
            </HelpTarget>
            <SessionStatusBadge status={{ label: gets.status, kind: 'cancelled' }} />
            <p className="text-xs text-muted-foreground">
              {gets.by === 'clinic' ? 'The clinic is closed. Not billed, and the therapist is free.' : gets.by === 'client' ? 'The client is away. Not billed, and the therapist is free.' : 'The therapist is away. Not billed. Give it to someone else here, or publish it and decide then: cover, move or cancel.'}
            </p>
          </div>
        )}
        {s && s.warnings.length > 0 && (
          <div
            className={cn('rounded-md border px-3 py-2 text-sm', draftToCheck(s.warnings) ? 'border-destructive/50 bg-destructive/5' : 'bg-muted/40')}
            role="status"
          >
            <HelpTarget help={SCHEDULE_HELP.draftChecks}>
              <p className={cn('font-medium', draftToCheck(s.warnings) ? 'text-destructive' : 'text-muted-foreground')}>
                {draftToCheck(s.warnings) ? 'To check' : 'Note'}
              </p>
            </HelpTarget>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
              {s.warnings.map((w) => (
                <li key={w.kind} className={isWarningNote(w) ? 'text-muted-foreground' : undefined}>
                  {draftWarningText(w)}
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-muted-foreground">{newTime ? 'For the time it was saved at. The new time is checked when you save.' : 'Checked as saved.'} Warnings never stop a save.</p>
          </div>
        )}
        {!source && (
          <div className="space-y-2">
            <Label htmlFor={`${ids}-client`}>Client</Label>
            <Combobox
              id={`${ids}-client`}
              value={clientId}
              options={clients}
              placeholder="Pick a client"
              onChange={(id) => {
                setClientId(id);
                setServiceId('');
                setFillPlace(true);
              }}
            />
          </div>
        )}

        {clientId && schedule.isError ? (
          <ErrorState message={schedule.error.message} onRetry={() => void schedule.refetch()} />
        ) : clientId && !data ? (
          <div className="space-y-3">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : clientId && data ? (
          <>
            <div className="space-y-2">
              <Label htmlFor={`${ids}-service`}>Service</Label>
              <Combobox
                id={`${ids}-service`}
                value={serviceId}
                options={services}
                narrow={narrowToTherapist(staff, staffId, date)}
                placeholder={services.length ? 'Pick a service' : 'This client takes no services'}
                searchPlaceholder="Search services…"
                onChange={(id) => {
                  setServiceId(id);
                  const own = source?.serviceId === id;
                  setFillPlace(!own);
                  if (own) {
                    setLocation(source.location ?? '');
                    setRoom(source.room ?? '');
                  }
                  const agreed = data.goals.find((g) => g.services.some((x) => x.id === id) && (g.endsOn === null || g.endsOn >= date) && g.startsOn <= date)?.sessionMinutes;
                  if (!s && agreed) setMinutes(agreed);
                }}
              />
            </div>

            <div className="space-y-2">
              <span className="flex items-center gap-2">
                <Label htmlFor={`${ids}-staff`}>Therapist</Label>
                <HelpTarget help={SCHEDULE_HELP.therapistByService}>{null}</HelpTarget>
                {source && <OpenStaffProfile staffId={staffId} name={staff.find((x) => x.id === staffId)?.name ?? 'therapist'} />}
              </span>
              <TherapistPicker
                slot={pickerSlot}
                value={staffId}
                currentStaffId={s?.staffId}
                about={[source?.clientName ?? clients.find((c) => c.id === clientId)?.name, services.find((x) => x.id === serviceId)?.name]}
                canPick={(id) => staff.some((x) => x.id === id) && !avoid.has(id)}
                watch={!s || newTime || staffId !== s.staffId}
                onPick={setStaffId}
              >
                <Combobox
                  id={`${ids}-staff`}
                  value={staffId}
                  narrow={narrowToService(staff, [serviceId], date)}
                  options={staff
                    .filter((x) => x.bookingStatus !== 'not_bookable')
                    .map((x) => ({
                      ...x,
                      disabled: avoid.has(x.id),
                      note: avoid.get(x.id) ?? (x.bookingStatus === 'no_new_clients' ? 'no new clients' : undefined),
                    }))}
                  groups={[
                    {
                      heading: 'Not taking sessions',
                      options: notBookable.map((x) => ({ ...x, disabled: avoid.has(x.id), note: avoid.get(x.id) ?? 'not taking sessions' })),
                    },
                  ]}
                  placeholder="Pick a therapist"
                  searchPlaceholder="Search therapists…"
                  onChange={setStaffId}
                />
              </TherapistPicker>
              {avoid.has(staffId) && (
                <p className="flex items-start gap-1.5 text-xs text-destructive" role="alert">
                  <CircleSlash className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  {CLIENT_EXCLUDED_TEXT}. Pick another therapist.
                </p>
              )}
              {showSetting && (
                <p className="flex items-start gap-1.5 text-xs text-warning" role="status">
                  <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  {wrongSettingText(liveSetting)}
                </p>
              )}
              {showOffer && (
                <p className="flex items-start gap-1.5 text-xs text-warning" role="status">
                  <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  {notOfferedText(liveOffer)}
                </p>
              )}
            </div>

            {/* Beside the calendar there is no room for three. */}
            <div className={cn('grid grid-cols-2 gap-3', !source && 'md:grid-cols-3')}>
              <div className={cn('col-span-2 space-y-2', !source && 'md:col-span-3')}>
                <Label htmlFor={`${ids}-day`}>Day</Label>
                <Select value={date} onValueChange={setDate}>
                  <SelectTrigger id={`${ids}-day`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {dates.map((d) => (
                      <SelectItem key={d} value={d}>
                        {dayLabel(d)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${ids}-start`} className="min-h-6">Start</Label>
                <TimeField
                  id={`${ids}-start`}
                  stepMinutes={5}
                  value={start}
                  onChange={setStart}
                  aria-invalid={(!check.success && check.error.issues.some((i) => i.path[0] === 'start')) || undefined}
                  aria-describedby={issue ? `${ids}-time-error` : undefined}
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
                  aria-invalid={lengthBad || undefined}
                  aria-describedby={lengthBad ? `${ids}-time-error` : undefined}
                />
              </div>
              <div className={cn('min-w-0 space-y-2', source ? 'col-span-2' : 'max-md:col-span-2')}>
                <HelpTarget help={SCHEDULE_HELP.sessionLength} label="Start, end and length">
                  <Label htmlFor={`${ids}-length`}>Length</Label>
                </HelpTarget>
                <DurationField
                  id={`${ids}-length`}
                  label="Length"
                  value={minutes}
                  onChange={setMinutes}
                  aria-invalid={lengthBad}
                  aria-describedby={lengthBad ? `${ids}-time-error` : undefined}
                />
              </div>
            </div>
            {issue && (
              <p id={`${ids}-time-error`} className="text-xs text-destructive">
                {issue}
              </p>
            )}

            <PlacePicker
              idPrefix={ids}
              staffId={staffId || null}
              location={location}
              room={room}
              start={begin}
              end={end}
              projectId={data.projectId}
              service={services.find((x) => x.id === serviceId)?.name ?? null}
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

            {s && (
              <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-medium">
                  <HelpTarget help={SCHEDULE_HELP.draftScope} current={scope}>
                    Apply to
                  </HelpTarget>
                </legend>
                {(['week', 'from_now'] as const).map((v) => {
                  const off = v === 'from_now' && !s.standingSessionId;
                  return (
                    <label
                      key={v}
                      className={cn(
                        'flex items-start gap-3 rounded-md border px-3 py-2 text-sm',
                        off ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                        scope === v && 'border-primary bg-primary/5',
                      )}
                    >
                      <input type="radio" name={`${ids}-scope`} value={v} checked={scope === v} disabled={off} onChange={() => setScope(v)} className="mt-1 accent-primary" />
                      <span>
                        <span className="block font-medium">{v === 'week' ? 'Just this week' : 'From now on'}</span>
                        <span className="block text-xs text-muted-foreground">
                          {v === 'week'
                            ? 'Only this draft changes. The recurring session stays as it is.'
                            : off
                              ? 'Not made from a recurring session, so there is nothing to change from now on.'
                              : `Also changes the client’s recurring session from ${dayLabel(s.date)} on.`}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Pick a client to see their services.</p>
        )}

        <p className="text-xs text-muted-foreground">Kept in VitalHIS only; nothing is booked in Clockify until the week is published.</p>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error.message}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t p-4">
        {s && (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            disabled={busy}
            onClick={() => {
              if (scope === 'from_now' && !window.confirm(`Also stop ${s.clientName}’s recurring session from ${dayLabel(s.date)} on?`)) return;
              remove.mutate();
            }}
          >
            {remove.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
            Remove
          </Button>
        )}
        {notMoved && (
          <span className="min-w-0 flex-1 text-xs text-muted-foreground max-md:basis-full" role="status">
            Move the copy to another time or day first
          </span>
        )}
        <div className="ml-auto flex gap-2 max-md:ml-0 max-md:w-full">
          <Button type="button" variant="outline" className="max-md:flex-1" onClick={() => onDone()} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" className="max-md:flex-1" disabled={!check.success || notMoved || busy}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {s ? 'Save' : 'Add session'}
          </Button>
        </div>
      </div>
    </form>
  );
}
