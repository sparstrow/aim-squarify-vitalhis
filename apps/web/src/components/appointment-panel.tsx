import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronsUpDown,
  CircleDot,
  Clock,
  Copy,
  DoorOpen,
  Lock,
  MapPin,
  Pencil,
  ReceiptText,
  Repeat,
  Tag,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  NEEDS_ASSISTANT_TEXT,
  NOTE_READ_PERMISSION,
  sessionSetting,
  type AppointmentDetail,
  type AppointmentSaved,
  type AppointmentFilterOptions,
  type AppointmentUpdate,
  type CreateOptions,
  type EditOptions,
  type EditScope,
  type NamedOption,
  type ScopeResult,
  type ServiceOptions,
  type SessionType,
  type StatusPreview,
  type StatusPreviewResponse,
} from '@vitalhis/shared';
import { useClinicSettings, useNameRules } from '@/lib/clinic-settings';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ErrorState } from '@/components/states';
import { DurationField, sessionMinutes } from '@/components/duration-field';
import { TimeField } from '@/components/time-field';
import { api, ApiRequestError } from '@/lib/api';
import { addDays, firstDayOfWeek, fromInputDate, toInputDate } from '@/lib/date-ranges';
import { Money } from '@/lib/amounts';
import { formatDuration, formatTimeRange } from '@/lib/format';
import { useCan } from '@/lib/session';
import { SidePane } from '@/components/side-pane';
import { PlacePicker } from '@/components/locations/place-picker';
import { useFillLocation } from '@/lib/usual-location';
import { AvailabilityWarning } from '@/components/calendar/availability-warning';
import { RecordChats } from '@/components/chat/record-chats';
import { NotesSection } from '@/components/notes/notes-section';
import { SessionWarningsSection } from '@/components/session-warnings';
import { DeleteSessionDialog } from '@/components/bulk-delete-dialog';
import { AddStandingDialog } from '@/components/add-standing-dialog';
import { RecurringMark, ScopeDialog, showScopeResult, useScopeState, useSeries } from '@/components/series-scope';
import { FreeCancellationTick, showCancellations } from '@/components/free-cancellation';
import { SessionStatusBadge, StatusSelect, statusPreviewMessage } from '@/components/session-status';
import { SessionTypeBadge, SessionTypeField } from '@/components/session-type';
import { TherapistCancelHint } from '@/components/time-off-sessions/cancelled-hint';
import { TimeOffPanel } from '@/components/time-off-sessions/outcome';
import { narrowServices } from '@/lib/service-therapists';
import { cn } from '@/lib/utils';
import type { HelpEntry } from '@/components/help/types';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile, OpenStaffProfile } from '@/components/open-profile-button';
import { APPOINTMENTS_HELP } from '@/components/appointments-help';
import { TherapistPicker, pickerTimes } from '@/components/therapist-picker/therapist-picker';

const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
export const NO_SERVICE = '__none__';
const CURRENT_STAFF = '__current__';

// ─── Form state (local time; the browser is expected to be in the clinic's time zone) ───

interface FormState {
  clientId: string;
  serviceId: string | null;
  date: string; // yyyy-mm-dd
  startTime: string; // HH:mm
  /** Null while blank. */
  durationMinutes: number | null;
  /** Null without billing.status: not shown, and kept as it is. */
  billable: boolean | null;
  tagIds: string[];
  location: string;
  room: string;
  /** Non-null only when the person picked a status different from the preselected one. */
  status: string | null;
  /** With a late cancellation: use the client's free one if there is one. */
  useFree: boolean;
  /** A new therapist (our staff id); null keeps the session's own. */
  staffId: string | null;
  type: SessionType | null;
  /** Coverage: our staff id of who was covered. */
  coveringFor: string | null;
}

const pad = (n: number) => String(n).padStart(2, '0');

function toForm(a: AppointmentDetail): FormState {
  const start = new Date(a.startAt);
  const end = a.endAt ? new Date(a.endAt) : new Date(start.getTime() + 3_600_000);
  return {
    clientId: a.projectId ?? '',
    serviceId: a.taskId,
    date: toInputDate(start),
    startTime: hhmmOf(start),
    durationMinutes: Math.max(1, Math.round((end.getTime() - start.getTime()) / 60_000)),
    billable: a.billable,
    tagIds: a.tagIds,
    location: a.location ?? '',
    room: a.room ?? '',
    status: null,
    useFree: true,
    staffId: null,
    type: a.type ?? null,
    coveringFor: a.coveringFor?.id ?? null,
  };
}

function startOf(f: FormState): Date | null {
  const day = fromInputDate(f.date);
  const m = /^(\d{2}):(\d{2})$/.exec(f.startTime);
  if (!day || !m) return null;
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(m[1]), Number(m[2]));
}

/** `typeOf`: the session as it was, when its type can be picked; null leaves the type to the server. */
function toUpdate(f: FormState, was: FormState | null): AppointmentUpdate | null {
  const start = startOf(f);
  const minutes = sessionMinutes(f.durationMinutes);
  if (!start || !f.clientId || minutes === null) return null;
  return {
    projectId: f.clientId,
    taskId: f.serviceId,
    start: start.toISOString(),
    end: new Date(start.getTime() + minutes * 60_000).toISOString(),
    ...(f.billable === null ? {} : { billable: f.billable }),
    tagIds: f.tagIds,
    location: f.location.trim() || null,
    room: f.room.trim() || null,
    ...(f.status !== null ? { status: f.status, ...(f.useFree ? {} : { useFree: false }) } : {}),
    ...(f.staffId !== null ? { staffId: f.staffId } : {}),
    // Standing isn't picked here: it can only be left as it is.
    ...(was && f.type !== 'standing' && (f.staffId !== null || f.type !== was.type || f.coveringFor !== was.coveringFor) ? { type: f.type, coveringFor: f.type === 'coverage' ? f.coveringFor : null } : {}),
  };
}

/**
 * A session given to another therapist, as its form would send it: cover for `from`, everything else
 * as it is. Null when its therapist can't be changed (no client or service, or marked as time off).
 */
export function therapistChange(a: AppointmentDetail, staffId: string, from: string, typesOn: boolean): AppointmentUpdate | null {
  if (!a.projectId || !a.taskId || a.timeOff || !a.endAt) return null;
  const was = toForm(a);
  const covers = was.type === null || was.type === 'standing';
  const body = toUpdate({ ...was, staffId, ...(covers ? { type: 'coverage' as const, coveringFor: from } : {}) }, typesOn && !a.typeFixed ? was : null);
  // To the second, as it was logged.
  return body && { ...body, start: a.startAt, end: a.endAt };
}

const sameForm = (a: FormState, b: FormState) => JSON.stringify({ ...a, tagIds: [...a.tagIds].sort() }) === JSON.stringify({ ...b, tagIds: [...b.tagIds].sort() });

export const minutesOf = (hhmm: string) => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
export const hhmmOf = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Duration implied by a new end time; an end at or before the start means the next day. */
export function durationTo(startTime: string, endTime: string): number | null {
  const s = minutesOf(startTime);
  const e = minutesOf(endTime);
  if (s === null || e === null) return null;
  return (e - s + 1440) % 1440 || 1440;
}

/** The end time that many minutes after the start ("HH:MM"), or "" while either is blank. */
export function endTimeOf(startTime: string, minutes: number | null): string {
  const s = minutesOf(startTime);
  if (s === null || minutes === null) return '';
  const e = (s + minutes) % 1440;
  return `${pad(Math.floor(e / 60))}:${pad(e % 60)}`;
}

// ─── Small pieces ───

export function DetailRow({ icon, label, help, children }: { icon: ReactNode; label: string; help?: HelpEntry; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 border-b py-3 last:border-b-0">
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border text-muted-foreground [&>svg]:size-4" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {help ? <HelpTarget help={help} label={label}>{label}</HelpTarget> : label}
        </p>
        <div className="mt-0.5 text-sm">{children}</div>
      </div>
    </div>
  );
}

const NotSet = () => <span className="text-muted-foreground">Not set</span>;

/** Warning badge when a session's service needs a therapist assistant and none covers it. */
export function AssistantMissingBadge({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <Badge
      variant="outline"
      title={NEEDS_ASSISTANT_TEXT}
      className={cn(
        'shrink-0 gap-1 border-warning/40 bg-warning/10 px-1.5 py-0 text-[10.5px] font-medium text-warning',
        className,
      )}
    >
      <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
      {compact ? 'No assistant' : NEEDS_ASSISTANT_TEXT}
    </Badge>
  );
}

/** While a change isn't saved: `next`, the time it would move to, and `therapist`, who would have it. */
export function SessionCard({ a, next, therapist }: { a: Pick<AppointmentDetail, 'clientId' | 'clientName' | 'serviceName' | 'staffName' | 'startAt' | 'endAt' | 'durationSeconds' | 'recurring'>; next?: { start: Date; end: Date } | null; therapist?: string }) {
  const line = 'flex items-center justify-between gap-2 rounded-md px-3 py-2 text-sm max-md:flex-wrap max-md:gap-x-3 max-md:gap-y-1';
  return (
    <div className="rounded-lg border border-t-4 border-t-primary bg-card p-4 shadow-xs">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-lg leading-tight font-semibold break-words">
          {a.clientName ?? 'No client'}
          <RecurringMark kind={a.recurring} className="ml-1.5 align-[-1px]" />
          <OpenClientProfile clientId={a.clientId} name={a.clientName ?? 'client'} className="ml-1.5 border align-[-6px] text-primary" />
        </p>
        {a.serviceName && (
          <Badge variant="outline" className="max-w-40 shrink-0 border-transparent bg-primary/10 text-primary" title={a.serviceName}>
            <span className="truncate">{a.serviceName}</span>
          </Badge>
        )}
      </div>
      <div className={cn(line, 'mt-3 bg-muted/60')}>
        <span className={cn('flex items-center gap-2 font-medium tabular-nums', next && 'text-muted-foreground line-through')}>
          <Clock className={cn('size-4', !next && 'text-primary')} aria-hidden="true" />
          <span>
            {next && <span className="sr-only">Now </span>}
            {next && `${format(new Date(a.startAt), 'EEE, MMM d')}, `}
            {formatTimeRange(a.startAt, a.endAt)}
          </span>
        </span>
        <span className="shrink-0 text-muted-foreground">{formatDuration(a.durationSeconds)}</span>
      </div>
      {next && (
        <div className={cn(line, 'mt-1.5 bg-primary/10')}>
          <span className="flex items-center gap-2 font-medium tabular-nums">
            <ArrowRight className="size-4 text-primary" aria-hidden="true" />
            <span>
              <span className="sr-only">New </span>
              {`${format(next.start, 'EEE, MMM d')}, `}
              {formatTimeRange(next.start.toISOString(), next.end.toISOString())}
            </span>
          </span>
          <span className="shrink-0 text-muted-foreground">{formatDuration((next.end.getTime() - next.start.getTime()) / 1000)}</span>
        </div>
      )}
      {therapist && (
        <p className="mt-1.5 flex items-center gap-2 rounded-md bg-primary/10 px-3 py-2 text-sm font-medium">
          <UserRound className="size-4 shrink-0 text-primary" aria-hidden="true" />
          {a.staffName ? `${therapist} instead of ${a.staffName}` : therapist}
        </p>
      )}
    </div>
  );
}

/** A choice in a {@link Combobox}: a name, plus an optional muted note, icon or disabled state. */
export type ComboOption = NamedOption & {
  /** Muted text after the name, e.g. "no new clients". Not searched. */
  note?: string;
  disabled?: boolean;
  icon?: ReactNode;
};

/** How a {@link Combobox} narrows its list, e.g. to the therapists who offer the chosen service. */
export type ComboNarrow = {
  /** Changes when the narrowing does (e.g. the service id); the list then starts narrowed again. */
  key: string;
  /** Options to keep when narrowed. */
  keep: (id: string) => boolean;
  /** Button that turns the narrowing off, e.g. "Show all therapists". The count of hidden options is added. */
  allLabel: string;
  /** Button that turns it back on, e.g. "Only therapists who offer this service". */
  onlyLabel: string;
  /** Shown when nothing narrowed matches. */
  emptyText?: string;
  /** Note on a current pick that falls outside the narrowing. */
  outsideNote?: string;
};

/**
 * Case-insensitive "contains" match on the option's name only (passed as the cmdk keyword).
 * cmdk's default fuzzy match would also match the id kept in the item value, so typing a few
 * letters could match every row.
 */
export function matchesName(_value: string, search: string, keywords?: string[]): number {
  const q = search.trim().toLowerCase();
  if (!q) return 1;
  return (keywords ?? []).some((k) => k.toLowerCase().includes(q)) ? 1 : 0;
}

/** Searchable single choice: type to narrow the list (clients and staff can number in the hundreds). */
export function Combobox(props: {
  id?: string;
  value: string;
  options: ComboOption[];
  /** More options under their own headings, after the main list. */
  groups?: { heading: string; options: ComboOption[] }[];
  /** Options listed (under their heading) only once something is typed in the search. */
  hidden?: { heading: string; options: ComboOption[] };
  placeholder: string;
  searchPlaceholder?: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  'aria-label'?: string;
  className?: string;
  /** Show only some options (e.g. therapists who offer the chosen service), with a button to show everyone. */
  narrow?: ComboNarrow;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  // A new narrowing (another service) starts narrowed again.
  const narrowKey = props.narrow?.key;
  useEffect(() => setShowAll(false), [narrowKey]);
  const all = [...props.options, ...(props.groups ?? []).flatMap((g) => g.options), ...(props.hidden?.options ?? [])];
  const selected = all.find((o) => o.id === props.value);
  const narrowing = !!props.narrow && !showAll;
  // The current pick always stays listed, even when it falls outside the narrowing.
  const kept = (o: ComboOption) => !props.narrow || o.id === props.value || props.narrow.keep(o.id);
  const shown = (list: ComboOption[]) =>
    !narrowing
      ? list
      : list.filter(kept).map((o) => (props.narrow!.keep(o.id) || !props.narrow!.outsideNote ? o : { ...o, note: o.note ? `${o.note}, ${props.narrow!.outsideNote}` : props.narrow!.outsideNote }));
  const outside = props.narrow ? all.filter((o) => !kept(o)).length : 0;
  const item = (o: ComboOption) => (
    <CommandItem
      key={o.id}
      value={`${o.name} ${o.id}`}
      keywords={[o.name]}
      disabled={o.disabled}
      onSelect={() => {
        props.onChange(o.id);
        setOpen(false);
        setSearch('');
      }}
    >
      <Check className={cn(o.id === props.value ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
      {o.icon}
      <span className="truncate">
        {o.name}
        {o.note && <span className="text-muted-foreground"> · {o.note}</span>}
      </span>
    </CommandItem>
  );
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setSearch('');
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={props.id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={props['aria-label']}
          className={cn('w-full justify-between font-normal', props.className)}
          disabled={props.disabled}
        >
          <span className={cn('truncate', !selected && 'text-muted-foreground')}>{selected?.name ?? props.placeholder}</span>
          <ChevronsUpDown className="text-muted-foreground" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-56 p-0" align="start">
        <Command filter={matchesName}>
          <CommandInput placeholder={props.searchPlaceholder ?? 'Search…'} value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>{narrowing && props.narrow!.emptyText ? props.narrow!.emptyText : 'No match.'}</CommandEmpty>
            {shown(props.options).length > 0 && <CommandGroup>{shown(props.options).map(item)}</CommandGroup>}
            {props.groups?.map((g) => shown(g.options).length > 0 && <CommandGroup key={g.heading} heading={g.heading}>{shown(g.options).map(item)}</CommandGroup>)}
            {props.hidden && search.trim() && shown(props.hidden.options).length > 0 && (
              <CommandGroup heading={props.hidden.heading}>{shown(props.hidden.options).map(item)}</CommandGroup>
            )}
          </CommandList>
          {props.narrow && (showAll || outside > 0) && (
            <div className="border-t p-1">
              <Button type="button" variant="ghost" size="sm" className="w-full justify-start font-normal text-muted-foreground" onClick={() => setShowAll((v) => !v)}>
                {showAll ? props.narrow.onlyLabel : `${props.narrow.allLabel} (${outside} more)`}
              </Button>
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** A multi-select: a searchable list, with the picks shown as removable badges. */
export function TagPicker(props: {
  id: string;
  value: string[];
  options: NamedOption[];
  onChange: (ids: string[]) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  unknownLabel?: string;
  disabled?: boolean;
  /** Name for openFill (missing-info.tsx). */
  fill?: string;
  /** Optional symbol and hover text per picked badge (e.g. where a service came from). */
  tagDecor?: (id: string) => { icon?: ReactNode; title?: string; className?: string } | undefined;
}) {
  const [open, setOpen] = useState(false);
  const toggle = (id: string) => props.onChange(props.value.includes(id) ? props.value.filter((x) => x !== id) : [...props.value, id]);
  const name = (id: string) => props.options.find((o) => o.id === id)?.name ?? props.unknownLabel ?? 'Unknown tag';
  return (
    <div className="space-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={props.id} data-fill={props.fill} variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal" disabled={props.disabled}>
            <span className="text-muted-foreground">{props.value.length ? `${props.value.length} selected` : (props.placeholder ?? 'Add tags')}</span>
            <ChevronsUpDown className="text-muted-foreground" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
          <Command>
            <CommandInput placeholder={props.searchPlaceholder ?? 'Search tags…'} />
            <CommandList>
              <CommandEmpty>No match.</CommandEmpty>
              <CommandGroup>
                {props.options.map((o) => (
                  <CommandItem key={o.id} value={`${o.name} ${o.id}`} onSelect={() => toggle(o.id)}>
                    <Check className={cn(props.value.includes(o.id) ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                    <span className="truncate">{o.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {props.value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {props.value.map((id) => {
            const decor = props.tagDecor?.(id);
            return (
            <Badge key={id} variant="secondary" className={cn('max-w-full gap-1 pr-1 font-normal', decor?.className)} title={decor?.title}>
              {decor?.icon}
              <span className="truncate">{name(id)}</span>
              <button type="button" onClick={() => toggle(id)} disabled={props.disabled} className="rounded-sm hover:bg-foreground/10 disabled:pointer-events-none" aria-label={`Remove ${name(id)}`}>
                <X className="size-3" aria-hidden="true" />
              </button>
            </Badge>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Edit form ───

/** Beside a calendar: where the session was dropped, and the form's times back to it. `staffId` null = the session's own therapist. */
export interface CalendarTimes {
  moved?: { start: Date; end: Date; staffId: string | null } | null;
  onTimes?: (t: { start: Date; end: Date; staffId: string | null }) => void;
}

export function EditForm({ a, onDone, onDirty, moved: droppedAt, onTimes }: { a: AppointmentDetail; onDone: (saved?: AppointmentDetail) => void; onDirty: (dirty: boolean) => void } & CalendarTimes) {
  const rules = useNameRules();
  const policyEnabled = useClinicSettings().data?.statusBilling.enabled;
  const seesBilling = useCan('billing.status') && a.billable !== null;
  const queryClient = useQueryClient();
  const ids = useId();
  const initial = useMemo(() => toForm(a), [a]);
  // Someone else has it that day: most often cover for the one who had it. Back to their own: as it was.
  const withTherapist = (staffId: string | null, own: string | null): Partial<FormState> =>
    staffId === null
      ? { staffId, type: initial.type, coveringFor: initial.coveringFor }
      : { staffId, ...(initial.type === null || initial.type === 'standing' ? { type: 'coverage' as const, coveringFor: own } : {}) };
  const dropOn = (f: FormState): FormState =>
    droppedAt
      ? {
          ...f,
          date: toInputDate(droppedAt.start),
          startTime: hhmmOf(droppedAt.start),
          durationMinutes: Math.max(1, Math.round((droppedAt.end.getTime() - droppedAt.start.getTime()) / 60_000)),
          ...(droppedAt.staffId !== f.staffId ? withTherapist(droppedAt.staffId, a.staffId ?? null) : {}),
        }
      : f;
  const [form, setForm] = useState<FormState>(() => dropOn(initial));
  const set = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }));
  // Dragged again while the form is open.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setForm(dropOn), [droppedAt]);
  const [roomBlocked, setRoomBlocked] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [closedName, setClosedName] = useState<string | null>(null);
  const dirty = !sameForm(form, initial);
  const moved =
    form.date !== initial.date ||
    form.startTime !== initial.startTime ||
    form.durationMinutes !== initial.durationMinutes ||
    form.location.trim() !== initial.location.trim();
  const closedBlocked = !!closedName && moved;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  const options = useQuery({
    queryKey: ['appointment-edit-options', a.workspaceId],
    queryFn: () => api<EditOptions>(`/appointments/edit-options?workspaceId=${encodeURIComponent(a.workspaceId)}`),
    staleTime: 5 * 60_000,
  });
  // Suggestions for location / room: values already used on synced sessions.
  const filterOptions = queryClient.getQueryData<AppointmentFilterOptions>(['appointments', 'filter-options']);

  const statusPreview = useQuery({
    queryKey: ['appointments', 'status-preview', [a.id], form.status, form.useFree],
    queryFn: () =>
      api<StatusPreviewResponse>('/appointments/status-preview', {
        method: 'POST',
        body: { ids: [a.id], status: form.status!, useFree: form.useFree } satisfies StatusPreview,
      }),
    enabled: form.status !== null,
    retry: false,
    // Ticking keeps the box in place while the new answer comes.
    placeholderData: (prev, q) => (q?.queryKey[3] === form.status ? prev : undefined),
  });

  // Changing the therapist creates the session for them and deletes the old one: needs both rights.
  const canCreate = useCan('appointments.create');
  const canDelete = useCan('appointments.delete');
  // Marked as its therapist's time off, or cancelled by them and decided: someone else gets a session of their own (Decide), this one stays.
  const canChangeStaff = canCreate && canDelete && !!a.projectId && !!a.taskId && (!a.timeOff || (!!a.timeOff.therapistCancelled && a.timeOff.state === 'undecided'));
  const staffOptions = useQuery({
    queryKey: ['appointments', 'create-options'],
    queryFn: () => api<CreateOptions>('/appointments/create-options'),
    enabled: canChangeStaff,
    staleTime: 5 * 60_000,
  });
  const therapists = (staffOptions.data?.staff ?? []).filter((s) => s.workspaceId === a.workspaceId && (s.bookingStatus !== 'not_bookable' || s.name === a.staffName || s.id === form.staffId));
  // Services follow the client and the therapist: the one picked, else the session's own (found by name).
  const serviceStaffId = form.staffId ?? therapists.find((s) => s.name === a.staffName)?.id ?? null;
  const services = useQuery({
    queryKey: ['appointment-services', a.workspaceId, form.clientId, serviceStaffId, form.date],
    queryFn: () =>
      api<ServiceOptions>(
        `/appointments/edit-options/services?workspaceId=${encodeURIComponent(a.workspaceId)}&clientId=${encodeURIComponent(form.clientId)}${serviceStaffId ? `&staffId=${encodeURIComponent(serviceStaffId)}` : ''}${fromInputDate(form.date) ? `&date=${form.date}` : ''}`,
      ),
    enabled: !!form.clientId,
    staleTime: 5 * 60_000,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === form.clientId ? prev : undefined),
  });
  const narrowed = narrowServices(services.data, `${form.clientId}|${serviceStaffId}|${form.date}`);
  const servicesNarrow = narrowed && { ...narrowed, keep: (id: string) => id === NO_SERVICE || narrowed.keep(id) };

  // Another client or service: the location is filled in again, until it's picked by hand. Back to the session's own: as it was.
  const usual = services.data?.services.find((s) => s.id === form.serviceId)?.usualLocation;
  const [fillPlace, setFillPlace] = useState(false);
  const pickService = (clientId: string, serviceId: string | null) => {
    const same = clientId === initial.clientId && serviceId === initial.serviceId;
    setFillPlace(!same);
    set({ clientId, serviceId, ...(same ? { location: initial.location, room: initial.room } : {}) });
  };

  // A session of a recurring series asks which events the change reaches (a standing session's only with schedule.plan).
  const series = useSeries(a, 'appointments.edit');
  const scopeState = useScopeState(a.id);
  const [asking, setAsking] = useState(false);

  const save = useMutation({
    mutationFn: (v: { u: AppointmentUpdate; scope?: EditScope; ids?: string[] }) =>
      api<AppointmentSaved & { series?: ScopeResult }>(`/appointments/${a.id}`, {
        method: 'PATCH',
        body: v.scope && v.scope !== 'one' ? { ...v.u, type: undefined, coveringFor: undefined, scope: v.scope, ...(v.scope === 'chosen' ? { ids: v.ids } : {}) } : v.u,
      }),
    onSuccess: ({ series: result, cancellations, ...saved }) => {
      queryClient.setQueryData(['appointments', 'detail', a.id], saved);
      queryClient.setQueryData(['appointments', 'detail', saved.id], saved);
      // Other sessions may have changed too: their details are stale.
      void queryClient.invalidateQueries({ queryKey: ['appointments'], predicate: (q) => !!result || q.queryKey[1] !== 'detail' });
      void queryClient.invalidateQueries({ queryKey: ['calendar'] });
      // Its summary counts this week's sessions.
      void queryClient.invalidateQueries({ queryKey: ['clients', 'detail'] });
      void queryClient.invalidateQueries({ queryKey: ['standing-sessions'] });
      if (result) showScopeResult(result, 'changed');
      else toast.success('Saved to Clockify.');
      setAsking(false);
      showCancellations(cancellations, () => saved.clientName);
      onDone(saved);
    },
    onError: () => setAsking(false),
  });

  const start = startOf(form);
  const minutes = sessionMinutes(form.durationMinutes);
  const end = start && minutes !== null ? new Date(start.getTime() + minutes * 60_000) : null;
  useEffect(() => {
    if (start && end) onTimes?.({ start, end, staffId: form.staffId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start?.getTime(), end?.getTime(), form.staffId, onTimes]);
  useFillLocation({
    on: fillPlace && !!form.serviceId && !!services.data,
    existing: true,
    usual,
    staffId: serviceStaffId,
    start,
    end,
    location: form.location,
    fill: (location) => set({ location, room: '' }),
  });
  const times = pickerTimes([start], minutes);
  const pickerSlot = times && {
    ...times,
    projectId: form.clientId || null,
    serviceName: services.data?.services.find((s) => s.id === form.serviceId)?.name ?? (form.serviceId && form.serviceId === a.taskId ? a.serviceName : null),
    location: form.location.trim() || null,
    entryId: a.id,
  };
  const statuses = options.data?.statuses ?? [];
  // The session's own tags can be taken off; only a few can still be added.
  const tagOptions = (options.data?.tags ?? []).filter((t) => t.canAdd || a.tagIds.includes(t.id));
  const baseStatus = a.savedStatus ?? options.data?.defaultStatus ?? '';
  const manualBillingChange =
    form.clientId !== initial.clientId || form.serviceId !== initial.serviceId || form.billable !== initial.billable;
  // A new therapist gets a new session, which the policy never touches.
  const policySkipped = form.staffId !== null;
  const statusPreviewNote =
    form.status !== null && policySkipped
      ? statusPreview.data?.enabled
        ? { text: 'With a new therapist in the same save, the cancellation policy isn’t applied. Save the status on its own to use it.', tone: 'warning' as const }
        : null
      : form.status !== null
      ? statusPreviewMessage({
          data: statusPreview.data,
          isLoading: statusPreview.isPending,
          isError: statusPreview.isError,
          seesBilling,
          manualOverride: manualBillingChange,
          policyEnabled,
        })
      : null;
  const typesOn = !!options.data?.typesOn && !a.typeFixed;
  const update = toUpdate(form, typesOn ? initial : null);
  const waitingForSeries = series.isLoading;
  const err = save.error instanceof ApiRequestError ? save.error : null;
  const today = toInputDate(new Date());
  const yesterday = toInputDate(addDays(new Date(), -1));

  if (options.isError) return <ErrorState message={options.error.message} onRetry={() => void options.refetch()} />;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (!update || !dirty || roomBlocked || closedBlocked || waitingForSeries) return;
        // Moving it to another client changes only this session.
        if (series.data?.kind && form.clientId === initial.clientId) setAsking(true);
        else save.mutate({ u: update });
      }}
    >
      <div className="relative min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-4">
        <SessionCard a={a} next={start && end && (form.date !== initial.date || form.startTime !== initial.startTime || form.durationMinutes !== initial.durationMinutes) ? { start, end } : null} therapist={form.staffId ? options.data?.therapists.find((s) => s.id === form.staffId)?.name : undefined} />

        {err && (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden="true" />
            <AlertTitle>{err.code === 'changed_in_clockify' ? 'Changed in Clockify' : 'Not saved'}</AlertTitle>
            <AlertDescription>
              {err.message}
              {err.code === 'changed_in_clockify' && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => {
                    void queryClient.invalidateQueries({ queryKey: ['appointments'] });
                    onDone();
                  }}
                >
                  Reload this session
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}

        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-client`}>
            Client <span className="text-destructive">*</span>
          </Label>
          {options.isPending ? (
            <Skeleton className="h-9 w-full" />
          ) : (
            <Combobox
              id={`${ids}-client`}
              value={form.clientId}
              options={options.data!.clients}
              placeholder="Pick a client"
              onChange={(clientId) => clientId !== form.clientId && pickService(clientId, null)}
            />
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-service`}>Service</Label>
          {services.isPending && form.clientId ? (
            <Skeleton className="h-9 w-full" />
          ) : (
            <Combobox
              id={`${ids}-service`}
              value={form.serviceId ?? NO_SERVICE}
              options={[{ id: NO_SERVICE, name: 'No service' }, ...(services.data?.services ?? [])]}
              narrow={servicesNarrow}
              placeholder="Pick a service"
              searchPlaceholder="Search services…"
              onChange={(v) => pickService(form.clientId, v === NO_SERVICE ? null : v)}
            />
          )}
        </div>

        {canChangeStaff && (
          <div className="space-y-1.5">
            <HelpTarget help={APPOINTMENTS_HELP.changeTherapist}>
              <Label htmlFor={`${ids}-staff`}>Therapist</Label>
            </HelpTarget>
            {staffOptions.isPending ? (
              <Skeleton className="h-9 w-full" />
            ) : staffOptions.isError ? (
              <p className="text-xs text-muted-foreground">Couldn’t load therapists. The therapist stays as it is.</p>
            ) : (
              <TherapistPicker
                slot={pickerSlot}
                value={form.staffId ?? a.staffId ?? ''}
                currentStaffId={a.staffId}
                about={[options.data?.clients.find((c) => c.id === form.clientId)?.name, services.data?.services.find((s) => s.id === form.serviceId)?.name]}
                canPick={(id) => id === a.staffId || therapists.some((s) => s.id === id)}
                watch={moved || form.staffId !== null}
                onPick={(id) => set(withTherapist(id === a.staffId ? null : id, a.staffId ?? null))}
              >
                <Combobox
                  id={`${ids}-staff`}
                  value={form.staffId ?? CURRENT_STAFF}
                  options={[
                    { id: CURRENT_STAFF, name: a.staffName ?? 'Current therapist' },
                    ...therapists
                      .filter((s) => s.name !== a.staffName)
                      .map((s) => ({ id: s.id, name: s.name, note: s.bookingStatus === 'no_new_clients' ? 'no new clients' : undefined })),
                  ]}
                  placeholder="Pick a therapist"
                  searchPlaceholder="Search therapists…"
                  onChange={(v) => {
                    set(withTherapist(v === CURRENT_STAFF ? null : v, options.data?.therapists.find((s) => s.name === a.staffName)?.id ?? null));
                  }}
                />
              </TherapistPicker>
            )}
            {form.staffId && <p className="text-xs text-muted-foreground">Clockify can’t move a session to another therapist, so it is created for them and the old one deleted.</p>}
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <Label htmlFor={`${ids}-date`}>Date</Label>
            {start && <span className="text-xs font-medium text-primary">{longDate.format(start)}</span>}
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
                  onSelect={(d) => d && set({ date: toInputDate(d) })}
                />
              </PopoverContent>
            </Popover>
            <Button type="button" variant={form.date === yesterday ? 'secondary' : 'outline'} onClick={() => set({ date: yesterday })}>
              Yesterday
            </Button>
            <Button type="button" variant={form.date === today ? 'secondary' : 'outline'} onClick={() => set({ date: today })}>
              Today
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
              value={end ? hhmmOf(end) : ''}
              disabled={!start}
              onChange={(v) => {
                const durationMinutes = durationTo(form.startTime, v);
                if (durationMinutes !== null) set({ durationMinutes });
              }}
              required
            />
            {end && start && end.getDate() !== start.getDate() && <p className="text-xs text-muted-foreground">Next day</p>}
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

        <AvailabilityWarning
          appointmentId={a.id}
          start={start}
          end={end}
          location={form.location}
          // The form's setting once its lists are loaded (the service or tags may have changed); until then the session's own.
          setting={
            options.data
              ? sessionSetting(
                  services.data?.services.find((x) => x.id === form.serviceId)?.name ?? (form.serviceId === a.taskId ? a.serviceName : null),
                  options.data.tags.filter((t) => form.tagIds.includes(t.id)).map((t) => t.name),
                  rules,
                )
              : undefined
          }
          // The form's client: moving the session to a client on the avoid list is refused.
          projectId={form.clientId || null}
          service={services.data?.services.find((x) => x.id === form.serviceId)?.name ?? null}
          staffId={form.staffId}
          onConflict={setUnavailable}
          onClosed={setClosedName}
        />

        <PlacePicker
          idPrefix={ids}
          appointmentId={a.id}
          location={form.location}
          room={form.room}
          start={start}
          end={end}
          projectId={form.clientId || null}
          service={services.data?.services.find((x) => x.id === form.serviceId)?.name ?? (form.serviceId === a.taskId ? a.serviceName : null)}
          usual={usual}
          onChange={(patch) => {
            if (patch.location !== undefined) setFillPlace(false);
            set(patch);
          }}
          onBlocked={setRoomBlocked}
          suggestions={filterOptions}
        />

        {typesOn ? (
          <SessionTypeField
            type={form.type}
            coveringFor={form.coveringFor}
            therapists={options.data!.therapists}
            therapistId={form.staffId ?? options.data!.therapists.find((s) => s.name === a.staffName)?.id ?? null}
            onChange={set}
            keepStanding={initial.type === 'standing' && !form.staffId}
          />
        ) : (
          a.typeFixed && (
            <div className="space-y-1.5">
              <HelpTarget help={APPOINTMENTS_HELP.sessionType}>
                <span className="text-sm font-medium">Session type</span>
              </HelpTarget>
              <SessionTypeBadge t={a} />
              {form.staffId && <p className="text-xs text-muted-foreground">Changing only this event makes it coverage for the therapist who has the recurring session.</p>}
            </div>
          )
        )}

        {statuses.length > 0 && (
          <div className="space-y-1.5">
            <HelpTarget help={APPOINTMENTS_HELP.statusEdit}>
              <Label htmlFor={`${ids}-status`}>Status</Label>
            </HelpTarget>
            <StatusSelect
              id={`${ids}-status`}
              value={form.status ?? baseStatus}
              options={statuses}
              onChange={(v) => set({ status: v === baseStatus ? null : v, useFree: true })}
            />
            <p
              aria-live="polite"
              className={cn(
                'text-xs',
                statusPreviewNote
                  ? statusPreviewNote.tone === 'warning'
                    ? 'text-amber-700 dark:text-warning'
                    : 'text-muted-foreground'
                  : 'sr-only',
              )}
            >
              {statusPreviewNote?.text ?? ''}
            </p>
            {form.status !== null && !manualBillingChange && !policySkipped && (
              <FreeCancellationTick preview={statusPreview.data} checked={form.useFree} onChange={(useFree) => set({ useFree })} />
            )}
            {form.status && <TherapistCancelHint status={form.status} staffId={a.staffId} staffName={a.staffName} />}
          </div>
        )}

        {tagOptions.length > 0 && (
          <div className="space-y-1.5">
            <HelpTarget help={APPOINTMENTS_HELP.tags}>
              <Label htmlFor={`${ids}-tags`}>Tags</Label>
            </HelpTarget>
            <TagPicker id={`${ids}-tags`} value={form.tagIds} options={tagOptions} placeholder="Change tags" onChange={(tagIds) => set({ tagIds })} />
          </div>
        )}

        {form.billable !== null && (
          <label htmlFor={`${ids}-billable`} className="flex cursor-pointer items-center gap-3 rounded-lg border p-3">
            <span className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden="true">
              <ReceiptText className="size-4" />
            </span>
            <span className="flex-1">
              <HelpTarget help={APPOINTMENTS_HELP.billable}>
                <span className="text-sm font-medium">Billable</span>
              </HelpTarget>
            </span>
            <Switch id={`${ids}-billable`} aria-label="Billable" checked={form.billable} onCheckedChange={(billable) => set({ billable })} />
          </label>
        )}

      </div>

      <SheetFooter className="flex-row items-center gap-2 border-t max-md:flex-wrap">
        <span className="mr-auto flex items-center gap-1.5 text-xs text-muted-foreground max-md:basis-full" aria-live="polite">
          <span className={cn('size-1.5 rounded-full', closedBlocked ? 'bg-destructive' : dirty ? 'bg-warning' : 'bg-success')} aria-hidden="true" />
          {minutes === null ? 'Check the duration' : !update ? 'Pick a client, date and time' : closedBlocked ? 'The clinic is closed then' : dirty ? 'Unsaved changes' : 'No changes'}
        </span>
        <Button type="button" variant="outline" className="max-md:flex-1" onClick={() => onDone()} disabled={save.isPending}>
          Cancel
        </Button>
        <Button type="submit" className="max-md:flex-1" disabled={!update || !dirty || !!roomBlocked || closedBlocked || save.isPending || waitingForSeries}>
          <Check aria-hidden="true" />
          {save.isPending ? 'Saving…' : unavailable ? 'Save anyway' : 'Save changes'}
        </Button>
      </SheetFooter>
      {series.data?.kind && update && (
        <ScopeDialog
          open={asking}
          id={a.id}
          change={{ start: update.start, end: update.end, location: update.location ?? null }}
          series={series.data}
          pending={save.isPending}
          state={scopeState}
          onCancel={() => setAsking(false)}
          onConfirm={(c) => save.mutate({ u: update, scope: c.scope, ids: c.ids })}
        />
      )}
    </form>
  );
}

// ─── Viewing (inline pane) and editing (slide-over) ───

export const detailQuery = (id: string | null) => ({
  queryKey: ['appointments', 'detail', id],
  queryFn: () => api<AppointmentDetail>(`/appointments/${id}`),
  enabled: !!id,
});

/** Session details beside the table. Edit opens the slide-over form; Clockify-locked sessions can't be edited. */
export function AppointmentDetailsPane({ id, onClose, onEdit, onOpen, onDuplicate }: { id: string; onClose: () => void; onEdit: () => void; /** On a calendar: a copy to place there. */ onDuplicate?: () => void; /** Show another session here (the cover of this one, say). */ onOpen?: (id: string) => void }) {
  const seesAll = useCan('appointments.read');
  const canEdit = useCan('appointments.edit');
  const canDelete = useCan('appointments.delete');
  const canPlan = useCan('schedule.plan');
  const canSeeNotes = useCan(NOTE_READ_PERMISSION.appointment);
  const [deleting, setDeleting] = useState(false);
  const [adding, setAdding] = useState(false);
  const detail = useQuery(detailQuery(id));
  const a = detail.data;

  return (
    <SidePane
      label="Appointment details"
      icon={<CalendarDays />}
      title="Appointment details"
      description={a ? longDate.format(new Date(a.startAt)) : 'Loading…'}
      onClose={onClose}
      footer={
        <>
          {canDelete && (
            <Button
              variant="ghost"
              className="mr-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setDeleting(true)}
              disabled={!a || a.locked}
              title={a?.locked ? 'Locked in Clockify, so it can’t be deleted' : undefined}
            >
              <Trash2 aria-hidden="true" />
              Delete
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {canEdit && (
            <Button onClick={onEdit} disabled={!a || a.locked}>
              <Pencil aria-hidden="true" />
              Edit
            </Button>
          )}
        </>
      }
    >
      {detail.isError ? (
        <ErrorState message={detail.error.message} onRetry={() => void detail.refetch()} />
      ) : !a ? (
        <div className="space-y-4">
          <Skeleton className="h-28 w-full" />
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : (
        <div className={cn('transition-opacity duration-(--dur-fast)', detail.isFetching && detail.isPlaceholderData && 'opacity-60')}>
          <SessionCard a={a} />
          <TimeOffPanel a={a} onOpen={seesAll ? onOpen : undefined} />
          {canPlan && <SessionWarningsSection id={a.id} />}
          {a.recurring && (
            <p className="mt-3 flex items-center gap-1.5 text-sm text-muted-foreground">
              <Repeat className="size-3.5" aria-hidden="true" />
              <HelpTarget help={APPOINTMENTS_HELP.recurring} label="Repeats">
                {a.recurring === 'standing' ? 'Part of a recurring session' : 'Part of a weekly series booked together'}
              </HelpTarget>
            </p>
          )}
          {canPlan && a.recurring !== 'standing' && a.projectId && a.taskId && a.endAt && (
            <div className="mt-3">
              <HelpTarget help={APPOINTMENTS_HELP.addStanding}>
                <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
                  <Repeat aria-hidden="true" />
                  Add to recurring sessions
                </Button>
              </HelpTarget>
              <AddStandingDialog id={a.id} open={adding} onClose={() => setAdding(false)} />
            </div>
          )}
          {onDuplicate && (
            <div className="mt-3">
              <HelpTarget help={APPOINTMENTS_HELP.duplicateSession}>
                <Button variant="outline" size="sm" onClick={onDuplicate}>
                  <Copy aria-hidden="true" />
                  Duplicate
                </Button>
              </HelpTarget>
            </div>
          )}
          {a.assistantMissing && (
            <div className="mt-3 flex items-center">
              <HelpTarget help={APPOINTMENTS_HELP.assistantMissing} label={NEEDS_ASSISTANT_TEXT}>
                <AssistantMissingBadge />
              </HelpTarget>
            </div>
          )}
          {a.locked && (
            <Alert className="mt-4">
              <Lock aria-hidden="true" />
              <AlertTitle>Locked in Clockify</AlertTitle>
              <AlertDescription>This session is approved or in a locked period, so it can’t be edited or deleted.</AlertDescription>
            </Alert>
          )}
          <div className="mt-4">
            <DetailRow icon={<CalendarDays />} label="Date">
              {longDate.format(new Date(a.startAt))}
            </DetailRow>
            <DetailRow icon={<UserRound />} label="Staff">
              <span className="flex items-center gap-1">
                {a.staffName ?? <NotSet />}
                <OpenStaffProfile staffId={a.staffId} name={a.staffName ?? 'therapist'} className="ml-0.5 border text-primary" />
              </span>
            </DetailRow>
            <DetailRow icon={<MapPin />} label="Location">
              {a.location ?? <NotSet />}
            </DetailRow>
            <DetailRow icon={<DoorOpen />} label="Room">
              {a.room ?? <NotSet />}
            </DetailRow>
            <DetailRow icon={<Repeat />} label="Session type" help={APPOINTMENTS_HELP.sessionType}>
              <SessionTypeBadge t={a} />
            </DetailRow>
            <DetailRow icon={<CircleDot />} label="Status" help={APPOINTMENTS_HELP.status}>
              <SessionStatusBadge status={a.status} />
            </DetailRow>
            {a.billable !== null && (
              <DetailRow icon={<ReceiptText />} label="Billing" help={APPOINTMENTS_HELP.detailsBilling}>
                {a.billable ? (
                  <span className="flex items-center gap-2">
                    <Badge variant="outline" className="border-transparent bg-primary/10 font-normal text-primary">
                      Billable
                    </Badge>
                    {a.amountCents !== null && <span className="tabular-nums"><Money cents={a.amountCents} currency={a.currency} /></span>}
                  </span>
                ) : (
                  <Badge variant="outline" className="font-normal text-muted-foreground">
                    Non-billable
                  </Badge>
                )}
              </DetailRow>
            )}
            <DetailRow icon={<Tag />} label="Tags">
              {a.tags.length ? (
                <span className="flex flex-wrap gap-1">
                  {a.tags.map((t) => (
                    <Badge key={t} variant="secondary" className="font-normal">
                      {t}
                    </Badge>
                  ))}
                </span>
              ) : (
                <span className="text-muted-foreground">None</span>
              )}
            </DetailRow>
          </div>
          <div className="mt-4 border-t pt-4 empty:hidden">
            <RecordChats type="appointment" id={a.id} label={`${a.clientName ?? 'Appointment'} · ${longDate.format(new Date(a.startAt))}`} />
          </div>
          {canSeeNotes && (
            <div className="mt-4 border-t pt-4">
              <NotesSection entityType="appointment" entityId={a.id} recordName={a.clientName ?? 'this appointment'} />
            </div>
          )}
        </div>
      )}
      {a && canDelete && (
        <DeleteSessionDialog
          a={a}
          open={deleting}
          onClose={(deleted) => {
            setDeleting(false);
            if (deleted) onClose();
          }}
        />
      )}
    </SidePane>
  );
}

/**
 * The edit form, sliding over the page. Saves to Clockify. A therapist change replaces the session with
 * a new one (new id): `onReplaced` lets the page follow it.
 */
export function AppointmentEditSheet({
  id,
  open,
  onClose,
  onReplaced,
}: {
  id: string | null;
  open: boolean;
  onClose: () => void;
  onReplaced?: (oldId: string, newId: string) => void;
}) {
  const [dirty, setDirty] = useState(false);
  useEffect(() => setDirty(false), [id, open]);
  const detail = useQuery({ ...detailQuery(id), enabled: open && !!id });
  const a = detail.data;

  const requestClose = () => {
    if (dirty && !window.confirm('Discard your unsaved changes?')) return;
    onClose();
  };

  return (
    <Sheet open={open && !!id} onOpenChange={(o) => !o && requestClose()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md" aria-describedby={undefined}>
        <SheetHeader className="flex-row items-center gap-3 pr-12">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden="true">
            <Pencil className="size-4" />
          </span>
          <div className="min-w-0">
            <HelpTarget help={APPOINTMENTS_HELP.editSession}>
              <SheetTitle>Edit appointment</SheetTitle>
            </HelpTarget>
            <SheetDescription>Changes are saved to Clockify.</SheetDescription>
          </div>
        </SheetHeader>
        {detail.isError ? (
          <div className="p-4">
            <ErrorState message={detail.error.message} onRetry={() => void detail.refetch()} />
          </div>
        ) : !a ? (
          <div className="space-y-4 p-4">
            <Skeleton className="h-28 w-full" />
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : (
          <EditForm
            key={a.id}
            a={a}
            onDirty={setDirty}
            onDone={(saved) => {
              if (saved && saved.id !== a.id) onReplaced?.(a.id, saved.id);
              onClose();
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
