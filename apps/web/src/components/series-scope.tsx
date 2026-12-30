import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarX2, Clock, Loader2, Lock, Repeat } from 'lucide-react';
import { toast } from 'sonner';
import type { AppointmentSeries, EditScope, ScopeResult, SeriesKind, SeriesPreview, SeriesPreviewQuery, SeriesRisk } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { HelpTarget } from '@/components/help/help-target';
import { SCOPE_HELP } from '@/components/standing-scope-help';
import { formatTime, formatTimeRange } from '@/lib/format';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

/**
 * Sessions that are one of a recurring series (made from a standing session, or booked with "Repeats
 * weekly"): the symbol after the client's name, and "which events?" when one is changed or deleted.
 * See docs/recurring-appointments.
 */

/** "13:00" for 120 minutes on a day → "1:00 – 3:00 PM", as times read across the app. */
function clockRange(date: string, start: string, minutes: number): string {
  const from = new Date(`${date}T${start}:00`);
  return formatTimeRange(from.toISOString(), new Date(from.getTime() + minutes * 60_000).toISOString());
}

const plural = (n: number) => `${n} session${n === 1 ? '' : 's'}`;

const REASONS: Record<string, string> = {
  locked: 'locked in Clockify',
  changed_in_clockify: 'changed in Clockify since the last sync',
  clockify_failed: 'Clockify didn’t accept it',
  clinic_closed: 'the clinic is closed that day',
  service_paused: 'the service is paused that day',
  room_full: 'the room is full',
  not_found: 'no longer exists',
  service_not_on_project: 'the service isn’t on the client in Clockify',
  running: 'still running',
  client_excluded: 'a client to avoid',
  gender_rule: 'a male therapist with a female client',
  not_standing: 'not part of a recurring series',
  failed: 'something went wrong',
};

/** "4 sessions changed, 1 failed: locked in Clockify." */
export function scopeMessage(r: ScopeResult, verb: 'changed' | 'deleted'): string {
  const reasons = r.errors.map((e) => `${REASONS[e.code] ?? 'not accepted'}${e.count > 1 ? ` (${e.count})` : ''}`);
  const done = r.changed ? `${plural(r.changed)} ${verb}` : `No sessions ${verb}`;
  return r.failed ? `${done}, ${r.failed} failed: ${reasons.join(', ')}.` : `${done}.`;
}

export function showScopeResult(r: ScopeResult, verb: 'changed' | 'deleted') {
  const text = scopeMessage(r, verb);
  if (r.failed) toast.warning(text);
  else toast.success(verb === 'deleted' ? text.replace(/\.$/, ' in Clockify.') : `${text} Saved to Clockify.`);
}

export const MARK_TEXT: Record<SeriesKind, string> = {
  booked: 'Part of a weekly series booked together',
  standing: 'Repeats every week (recurring session)',
};

/** The small muted repeat symbol after a client's name, with what it means on hover or focus. */
export function RecurringMark({ kind, className }: { kind: SeriesKind | undefined; className?: string }) {
  if (!kind) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={MARK_TEXT[kind]} className={cn('inline-flex shrink-0 text-muted-foreground', className)}>
          <Repeat className="size-3.5" aria-hidden="true" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{MARK_TEXT[kind]}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The series of a session, for one that is part of one: a booked series with the right to change
 * sessions, a standing session's series also with schedule.plan (the change can reach the standing session).
 */
export function useSeries(a: { id: string; recurring?: SeriesKind }, wanted: 'appointments.edit' | 'appointments.delete') {
  const canPlan = useCan('schedule.plan');
  const canDo = useCan(wanted);
  const asks = canDo && (a.recurring === 'booked' || (a.recurring === 'standing' && canPlan));
  return useQuery({
    queryKey: ['appointments', 'series', a.id],
    queryFn: () => api<AppointmentSeries>(`/appointments/${a.id}/series`),
    enabled: asks,
    retry: false,
  });
}

/** The scope picked and the sessions ticked (this one to start with). */
export function useScopeState(thisId: string) {
  const [scope, setScope] = useState<EditScope>('one');
  const [ticked, setTicked] = useState<Set<string>>(() => new Set([thisId]));
  return { scope, setScope, ticked, setTicked, reset: () => (setScope('one'), setTicked(new Set([thisId]))) };
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const dayOf = (iso: string) => dayFmt.format(new Date(`${iso}T00:00:00`));

/** The made sessions as a tickable list. `nameClients` adds the client's name (the standing sessions page). */
export function MadeList({
  sessions,
  ticked,
  onTicked,
  disabled,
  nameClients,
  label,
}: {
  sessions: AppointmentSeries['sessions'];
  ticked: ReadonlySet<string>;
  onTicked: (next: Set<string>) => void;
  disabled?: boolean;
  nameClients?: boolean;
  label: string;
}) {
  const toggle = (id: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(id);
    else next.delete(id);
    onTicked(next);
  };
  return (
    <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border" aria-label={label}>
      {sessions.map((s) => (
        <li key={s.id}>
          <label className="flex cursor-pointer items-start gap-2 px-3 py-2 text-sm">
            <Checkbox className="mt-0.5" checked={ticked.has(s.id)} onCheckedChange={(v) => toggle(s.id, v === true)} disabled={disabled} />
            <span className="min-w-0">
              <span className="block font-medium">
                {dayOf(s.date)} · {clockRange(s.date, s.start, s.minutes)}
                {s.isThis && <span className="font-normal text-muted-foreground"> · this one</span>}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {[nameClients ? s.clientName : null, s.staffName, s.status].filter(Boolean).join(' · ') || 'No therapist'}
              </span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

export interface ScopeChoice {
  scope: EditScope;
  ids: string[];
}

/** This event / This and following events / All events / Selected appointments, with the list when choosing. */
export function ScopePicker({
  series,
  scope,
  onScope,
  ticked,
  onTicked,
  disabled,
  mode = 'update',
}: {
  series: AppointmentSeries;
  scope: EditScope;
  onScope: (s: EditScope) => void;
  ticked: ReadonlySet<string>;
  onTicked: (next: Set<string>) => void;
  disabled?: boolean;
  mode?: 'update' | 'delete';
}) {
  const standing = series.kind === 'standing';
  const { later, upcoming } = useMemo(() => {
    const self = series.sessions.find((s) => s.isThis);
    const at = (s: { date: string; start: string }) => `${s.date} ${s.start}`;
    const others = series.sessions.filter((s) => !s.isThis);
    return { later: self ? others.filter((s) => at(s) > at(self)).length : 0, upcoming: others.length };
  }, [series]);
  const options: { value: EditScope; label: string; note: string }[] = [
    { value: 'one', label: 'This event', note: standing ? 'Only this occurrence. The client’s recurring session stays as it is.' : 'Only this occurrence.' },
    {
      value: 'following',
      label: 'This and following events',
      note: `This occurrence and every one after it${later ? `: ${later} more session${later === 1 ? '' : 's'}` : ''}.${standing ? (mode === 'delete' ? ' The recurring session ends here.' : ' The recurring session changes from this date.') : ''}`,
    },
    {
      value: 'all',
      label: 'All events',
      note: `Every occurrence in the series that hasn’t happened yet${upcoming ? `: ${upcoming} more session${upcoming === 1 ? '' : 's'}` : ''}.${standing ? (mode === 'delete' ? ' The recurring session ends today.' : ' The recurring session changes from today.') : ''}`,
    },
    { value: 'chosen', label: 'Selected appointments', note: `Pick the dates to ${mode === 'delete' ? 'delete' : 'change'}.${standing ? ' The recurring session stays as it is.' : ''}` },
  ];
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">
        <HelpTarget help={SCOPE_HELP.choice} label="Which events to change">
          Which events?
        </HelpTarget>
      </legend>
      {options.map((o) => (
        <label
          key={o.value}
          className={cn(
            'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors duration-(--dur-fast)',
            scope === o.value ? 'border-primary/60 bg-primary/[0.06]' : 'hover:bg-muted/50',
          )}
        >
          <input type="radio" name="scope" className="mt-1 accent-[var(--primary)]" checked={scope === o.value} onChange={() => onScope(o.value)} />
          <span>
            <span className="block font-medium">{o.label}</span>
            <span className="block text-xs text-muted-foreground">{o.note}</span>
          </span>
        </label>
      ))}
      {scope === 'chosen' && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium">
            <HelpTarget help={SCOPE_HELP.list} label="Occurrences to come">
              Occurrences to come
            </HelpTarget>
          </p>
          <MadeList sessions={series.sessions} ticked={ticked} onTicked={onTicked} label={mode === 'delete' ? 'Sessions to delete' : 'Sessions to change'} />
        </div>
      )}
    </fieldset>
  );
}

const RISK: Record<SeriesRisk, { label: (hours: number) => string; outcome: string; icon: typeof Lock }> = {
  locked: { label: () => 'Locked in Clockify', outcome: 'will be refused', icon: Lock },
  clinic_closed: { label: () => 'Clinic closed that day', outcome: 'will be refused', icon: CalendarX2 },
  late: { label: (h) => `Inside the ${h}-hour notice`, outcome: 'a late change', icon: Clock },
};

/**
 * What the chosen scope reaches, checked on the server before saving: how many sessions, where they
 * end up, and the risky ones (locked, late, clinic closed) with what will happen to each.
 */
export function SeriesImpact({ id, query, enabled = true }: { id: string; query: SeriesPreviewQuery; enabled?: boolean }) {
  const ready = enabled && (query.scope !== 'chosen' || (query.ids?.length ?? 0) > 0);
  const preview = useQuery({
    queryKey: ['appointments', 'series-preview', id, query],
    queryFn: () => api<SeriesPreview>(`/appointments/${id}/series-preview`, { method: 'POST', body: query }),
    enabled: ready,
    retry: false,
  });
  if (!ready) return null;
  if (preview.isPending)
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Checking the sessions">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  if (preview.isError)
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 px-3 py-2 text-sm" role="alert">
        <span className="text-destructive">Couldn’t check the sessions: {preview.error.message}</span>
        <Button type="button" size="sm" variant="outline" onClick={() => void preview.refetch()}>
          Retry
        </Button>
      </div>
    );
  const { sessions, noticeHours } = preview.data;
  const risky = sessions.filter((s) => s.risks.length);
  const refused = risky.filter((s) => s.risks.includes('locked') || s.risks.includes('clinic_closed')).length;
  const verb = query.mode === 'delete' ? 'deleted' : 'changed';
  return (
    <div className="space-y-2 rounded-lg bg-muted/50 px-3 py-2.5 text-sm" aria-live="polite">
      <p className="font-medium">
        <HelpTarget help={SCOPE_HELP.impact} label="Sessions affected">
          {plural(sessions.length)} will be {verb}
          {refused ? `, ${refused} refused` : ''}
        </HelpTarget>
      </p>
      {risky.length ? (
        <ul className="space-y-1.5" aria-label="Risky sessions">
          {risky.map((s) => (
            <li key={s.id} className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block font-medium">
                  {dayOf(s.date)} · {clockRange(s.date, s.start, s.minutes)}
                  {s.isThis && <span className="font-normal text-muted-foreground"> · this one</span>}
                  {s.newDate && s.newStart && (s.newDate !== s.date || s.newStart !== s.start) && (
                    <span className="font-normal text-muted-foreground"> → {dayOf(s.newDate)} {formatTime(new Date(`${s.newDate}T${s.newStart}:00`).toISOString())}</span>
                  )}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {s.risks.map((r) => `${RISK[r].label(noticeHours)}: ${r === 'late' && query.mode === 'delete' ? 'a late cancellation' : RISK[r].outcome}`).join(' · ')}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          {sessions.length === 1 ? 'It isn’t' : 'None of them is'} locked, inside the {noticeHours}-hour notice, or on a day the clinic is closed.
        </p>
      )}
    </div>
  );
}

/** "Edit recurring appointment", asked on Save of an edit to a session that is part of a series. */
export function ScopeDialog({
  open,
  id,
  series,
  pending,
  change,
  onConfirm,
  onCancel,
  state,
}: {
  open: boolean;
  id: string;
  series: AppointmentSeries;
  pending: boolean;
  /** The edit's new start, end and location, so the check sees where each session ends up. */
  change: { start: string; end: string; location: string | null };
  onConfirm: (c: ScopeChoice) => void;
  onCancel: () => void;
  state: { scope: EditScope; setScope: (s: EditScope) => void; ticked: Set<string>; setTicked: (t: Set<string>) => void };
}) {
  const { scope, setScope, ticked, setTicked } = state;
  const bad = scope === 'chosen' && ticked.size === 0;
  const query: SeriesPreviewQuery = { mode: 'update', scope, ...(scope === 'chosen' ? { ids: [...ticked].sort() } : {}), ...change };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onCancel()}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => pending && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Repeat className="size-4" aria-hidden="true" />
            </span>
            Edit recurring appointment
          </DialogTitle>
          <DialogDescription>This appointment is part of a recurring series. Which events should this apply to?</DialogDescription>
        </DialogHeader>
        <ScopePicker series={series} scope={scope} onScope={setScope} ticked={ticked} onTicked={setTicked} disabled={pending} />
        <SeriesImpact id={id} query={query} enabled={open} />
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={() => onConfirm({ scope, ids: scope === 'chosen' ? [...ticked] : [] })} disabled={bad || pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Continue
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
