import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { AppointmentSeries, EditScope, ScopeResult } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { HelpTarget } from '@/components/help/help-target';
import { SCOPE_HELP } from '@/components/standing-scope-help';
import { formatTimeRange } from '@/lib/format';

/** "13:00" for 120 minutes on a day → "1:00 – 3:00 PM", as times read across the app. */
function clockRange(date: string, start: string, minutes: number): string {
  const from = new Date(`${date}T${start}:00`);
  return formatTimeRange(from.toISOString(), new Date(from.getTime() + minutes * 60_000).toISOString());
}
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

const plural = (n: number) => `${n} session${n === 1 ? '' : 's'}`;

const REASONS: Record<string, string> = {
  locked: 'locked in Clockify',
  changed_in_clockify: 'changed in Clockify since the last sync',
  clockify_failed: 'Clockify didn’t accept it',
  clinic_closed: 'the clinic is closed that day',
  room_full: 'the room is full',
  not_found: 'no longer exists',
  service_not_on_project: 'the service isn’t on the client in Clockify',
  running: 'still running',
  client_excluded: 'a client to avoid',
  gender_rule: 'a male therapist with a female client',
  not_standing: 'not from a standing session',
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

/** The sessions made from the same standing session as this one; standingSessionId null when it isn't from one. */
export function useSeries(id: string, wanted: 'appointments.edit' | 'appointments.delete') {
  const canPlan = useCan('schedule.plan');
  const canDo = useCan(wanted);
  return useQuery({
    queryKey: ['appointments', 'series', id],
    queryFn: () => api<AppointmentSeries>(`/appointments/${id}/series`),
    enabled: canPlan && canDo,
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
                {dayOf(s.date)} · {clockRange(s.date, s.start, s.minutes)}{s.isThis && <span className="font-normal text-muted-foreground"> · this one</span>}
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

/** Only this session / This and following / Choose sessions, with the list when choosing. */
export function ScopePicker({
  series,
  scope,
  onScope,
  ticked,
  onTicked,
  disabled,
}: {
  series: AppointmentSeries;
  scope: EditScope;
  onScope: (s: EditScope) => void;
  ticked: ReadonlySet<string>;
  onTicked: (next: Set<string>) => void;
  disabled?: boolean;
}) {
  const later = useMemo(() => series.sessions.filter((s) => !s.isThis && series.fromDate !== null && s.date > series.fromDate).length, [series]);
  const options: { value: EditScope; label: string; note: string }[] = [
    { value: 'one', label: 'Only this session', note: 'The client’s standing session stays as it is.' },
    {
      value: 'following',
      label: 'This and following',
      note: later ? `Also changes the standing session from this date, and ${plural(later)} already made.` : 'Also changes the standing session from this date, so future weeks follow it.',
    },
    { value: 'chosen', label: 'Choose sessions', note: 'Tick the sessions to change. The standing session stays as it is.' },
  ];
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">
        <HelpTarget help={SCOPE_HELP.choice} label="Which sessions to change">
          Which sessions?
        </HelpTarget>
      </legend>
      {options.map((o) => (
        <label key={o.value} className={cn('flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm', scope === o.value && 'border-primary/50 bg-primary/[0.04]')}>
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
            <HelpTarget help={SCOPE_HELP.list} label="Sessions already made">
              Sessions already made
            </HelpTarget>
          </p>
          <MadeList sessions={series.sessions} ticked={ticked} onTicked={onTicked} label="Sessions to change" />
        </div>
      )}
    </fieldset>
  );
}

/** Asked on Save of an edit to a session that came from a standing session. */
export function ScopeDialog({
  open,
  series,
  pending,
  onConfirm,
  onCancel,
  state,
}: {
  open: boolean;
  series: AppointmentSeries;
  pending: boolean;
  onConfirm: (c: ScopeChoice) => void;
  onCancel: () => void;
  state: { scope: EditScope; setScope: (s: EditScope) => void; ticked: Set<string>; setTicked: (t: Set<string>) => void };
}) {
  const { scope, setScope, ticked, setTicked } = state;
  const bad = scope === 'chosen' && ticked.size === 0;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onCancel()}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => pending && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Change which sessions?</DialogTitle>
          <DialogDescription>This session was made from a standing session. Other weeks can follow your change.</DialogDescription>
        </DialogHeader>
        <ScopePicker series={series} scope={scope} onScope={setScope} ticked={ticked} onTicked={setTicked} disabled={pending} />
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={pending}>
            Back
          </Button>
          <Button onClick={() => onConfirm({ scope, ids: scope === 'chosen' ? [...ticked] : [] })} disabled={bad || pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
