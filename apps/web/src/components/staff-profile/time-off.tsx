import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { AlertTriangle, Check, Loader2, MoreHorizontal, Pencil, Plus, Sun, Trash2, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  TIME_OFF_KINDS,
  TIME_OFF_LABELS,
  TIME_OFF_MAX_BLOCKS,
  TIME_OFF_STATUS_LABELS,
  noticeDaysBetween,
  timeOffInputSchema,
  type StaffMember,
  type TimeOff,
  type TimeOffInput,
  type TimeOffKind,
  type TimeOffList,
  type TimeOffStatus,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { EmptyState, ErrorState } from '@/components/states';
import { EndTimeField, TimeField, offStep } from '@/components/time-field';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { useClinicSettings } from '@/lib/clinic-settings';
import { cn } from '@/lib/utils';
import { HelpTarget } from '@/components/help/help-target';
import { useTimeOffChange } from '@/components/time-off-sessions/plan-dialog';
import { STAFF_HELP } from './help';
import type { HelpEntry } from '@/components/help/types';

/**
 * Time off tab of a staff profile: vacation, sick leave and so on, by date. Staff editors and the
 * scheduling team (staff.edit or time_off.approve) add, change and remove entries; removing keeps
 * the record (soft delete). An entry is added as already approved, or as a request waiting for the
 * owner's OK, with the day it was asked for (therapists often ask by email): under the clinic's
 * notice days it shows "Short notice". Therapists' own requests (Time off page) show here as
 * waiting too, and the scheduling team approves or declines them in place. The note is never
 * written to the audit log.
 */

export const timeOffQuery = (staffId: string) => ({
  queryKey: ['staff', 'time-off', staffId],
  queryFn: () => api<TimeOffList>(`/staff/${staffId}/time-off`),
});

/** Everything that shows time off: profiles, the Time off page, its nav count, and the calendars. */
export function invalidateTimeOff(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['staff', 'time-off'] }),
    queryClient.invalidateQueries({ queryKey: ['time-off'] }),
    queryClient.invalidateQueries({ queryKey: ['calendar'] }),
  ]);
}

export const todayIso = () => format(new Date(), 'yyyy-MM-dd');

/** Entries that haven't ended yet and weren't declined, soonest first. */
export const upcomingTimeOff = (list: TimeOff[]) =>
  list.filter((t) => t.endsOn >= todayIso() && t.status !== 'declined').sort((a, b) => a.startsOn.localeCompare(b.startsOn));

const fmt = (isoDate: string) => format(new Date(`${isoDate}T00:00:00`), 'EEE, MMM d, yyyy');
/** "9:00 AM", "2:30 PM"; "24:00" reads "end of day". */
export const clockText = (hhmm: string) => {
  if (hhmm === '24:00') return 'end of day';
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, h, m));
};

/** "9:00 AM – 11:00 AM, 2:00 PM – end of day", or null for whole days. */
export const timeOffHoursText = (t: { hours: readonly { start: string; end: string }[] }) =>
  t.hours.length ? t.hours.map((h) => `${clockText(h.start)} – ${clockText(h.end)}`).join(', ') : null;

/** Away right now: today and, for part of a day, inside one of its time blocks (approved only). */
export function awayNow(t: Pick<TimeOff, 'status' | 'startsOn' | 'endsOn' | 'hours'>, now = new Date()): boolean {
  const today = format(now, 'yyyy-MM-dd');
  if (t.status !== 'approved' || t.startsOn > today || t.endsOn < today) return false;
  if (!t.hours.length) return true;
  const hhmm = format(now, 'HH:mm');
  return t.hours.some((h) => h.start <= hhmm && hhmm < h.end);
}

const plusHour = (hhmm: string) => `${String(Math.min(24, Number(hhmm.slice(0, 2)) + 1)).padStart(2, '0')}:${hhmm.slice(3)}`;
/** A free hour for "Add another time": the first one from 9 AM that doesn't overlap the others. */
function nextBlock(blocks: readonly { start: string; end: string }[]) {
  for (let h = 9; h < 23; h++) {
    const start = `${String(h).padStart(2, '0')}:00`;
    const end = plusHour(start);
    if (!blocks.some((b) => b.start < end && start < b.end)) return { start, end };
  }
  return { start: '09:00', end: '10:00' };
}

/** "Wed, Dec 2, 2026 · 2:00 PM – end of day", "Mon, Dec 21 – Fri, Dec 25, 2026 · 5 days". */
export const rangeText = (t: Pick<TimeOff, 'startsOn' | 'endsOn' | 'days' | 'hours'>) =>
  `${fmt(t.startsOn)}${t.endsOn !== t.startsOn ? ` – ${fmt(t.endsOn)}` : ''} · ${timeOffHoursText(t) ?? `${t.days} ${t.days === 1 ? 'day' : 'days'}`}`;

/** "2 sessions to decide, 3 covered, 1 not covered": sessions to move before (or because of) this time off. Not for declined ones. */
export function BookedSessionsBadge({ t }: { t: Pick<TimeOff, 'bookedSessions' | 'coveredSessions' | 'declinedSessions' | 'status'> }) {
  if (t.status === 'declined') return null;
  const settled = [t.coveredSessions && `${t.coveredSessions} covered`, t.declinedSessions && `${t.declinedSessions} not covered`].filter(Boolean).join(', ');
  if (!t.bookedSessions)
    return settled ? (
      <Badge variant="outline" className="border-transparent bg-success/15 px-1.5 py-0 text-[10px] font-medium text-success" title="Every session of theirs during this time off is decided.">
        {t.declinedSessions ? `All decided: ${settled}` : t.coveredSessions === 1 ? 'Session covered' : `All ${t.coveredSessions} sessions covered`}
      </Badge>
    ) : null;
  return (
    <Badge
      variant="outline"
      className="border-warning/40 bg-warning/10 px-1.5 py-0 text-[10px] font-medium text-warning"
      title="Sessions in Clockify during this time off with nothing decided yet."
    >
      {t.bookedSessions} {t.bookedSessions === 1 ? 'session' : 'sessions'} {settled ? `to decide, ${settled}` : 'booked then'}
    </Badge>
  );
}

/** To the sick-day cover page, on the next day they still have a session. */
export function FindCoverLink({ staffId, t }: { staffId: string; t: Pick<TimeOff, 'nextBookedOn' | 'status'> }) {
  const canPlan = useCan('schedule.plan');
  if (!canPlan || !t.nextBookedOn || t.status === 'declined') return null;
  return (
    <Link to="/cover" search={{ staff: staffId, date: t.nextBookedOn }} className="text-xs font-normal text-primary underline-offset-4 hover:underline">
      Find cover
    </Link>
  );
}

/** "Short notice (5 days)": asked fewer days ahead than the clinic's notice days. Not on declined or finished time off. */
export function NoticeBadge({ t }: { t: Pick<TimeOff, 'noticeDays' | 'status' | 'endsOn'> }) {
  const rule = useClinicSettings().data?.noticeDays ?? 14;
  if (!rule || t.noticeDays >= rule || t.status === 'declined' || t.endsOn < todayIso()) return null;
  return (
    <HelpTarget help={STAFF_HELP.shortNotice} reveal="hover" label="short notice">
      <Badge variant="outline" className="border-destructive/40 bg-destructive/10 px-1.5 py-0 text-[10px] font-medium text-destructive">
        Short notice ({Math.max(t.noticeDays, 0)} {t.noticeDays === 1 ? 'day' : 'days'})
      </Badge>
    </HelpTarget>
  );
}

/** Waiting / Declined; approved entries need no badge. */
export function TimeOffStatusBadge({ status }: { status: TimeOffStatus }) {
  if (status === 'approved') return null;
  return (
    <Badge
      variant="outline"
      className={cn('px-1.5 py-0 text-[10px] font-medium', status === 'pending' ? 'border-warning/40 bg-warning/10 text-warning' : 'text-muted-foreground')}
    >
      {TIME_OFF_STATUS_LABELS[status]}
    </Badge>
  );
}

/** Approve or decline a request, or (`pending`) put a decided one back to waiting (time_off.approve). */
export function useDecideTimeOff() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approved' | 'declined' | 'pending' }) =>
      api<TimeOff>(`/time-off/${id}/decision`, { method: 'POST', body: { decision } }),
    onSuccess: async (_d, v) => {
      await invalidateTimeOff(queryClient);
      toast.success(v.decision === 'approved' ? 'Time off approved' : v.decision === 'declined' ? 'Time off declined' : 'Back to waiting for approval');
    },
    onError: (err) => toast.error(err.message),
  });
}

type Dated = Pick<TimeOff, 'id' | 'startsOn' | 'endsOn' | 'hours'>;
const periodOf = (t: Pick<TimeOff, 'startsOn' | 'endsOn' | 'hours'>) => ({ startsOn: t.startsOn, endsOn: t.endsOn, hours: t.hours });

/** Approving asks what happens to the sessions booked then. */
export function DecisionButtons({ entry, staffId, label }: { entry: Dated; staffId: string; label: string }) {
  const decide = useDecideTimeOff();
  const change = useTimeOffChange();
  const busy = decide.isPending || change.checking;
  const approve = () =>
    change.start({ query: { staffId, timeOffId: entry.id, to: periodOf(entry) }, verb: 'Approve', save: () => decide.mutateAsync({ id: entry.id, decision: 'approved' }) });
  return (
    <div className="flex shrink-0 items-center gap-1.5 max-md:flex-1 max-md:*:flex-1">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => decide.mutate({ id: entry.id, decision: 'declined' })} aria-label={`Decline ${label}`}>
        {busy && decide.variables?.decision === 'declined' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <X aria-hidden="true" />}
        Decline
      </Button>
      <Button size="sm" disabled={busy} onClick={approve} aria-label={`Approve ${label}`}>
        {change.checking || (busy && decide.variables?.decision === 'approved') ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
        Approve
      </Button>
      {change.dialog}
    </div>
  );
}

/** Back to waiting: sessions marked for it are offered back as normal sessions. */
function useBackToWaiting(staffId: string) {
  const decide = useDecideTimeOff();
  const change = useTimeOffChange();
  return {
    back: (entry: Pick<TimeOff, 'id'>) =>
      change.start({ query: { staffId, timeOffId: entry.id, to: null }, verb: 'Move back to waiting', removing: true, save: () => decide.mutateAsync({ id: entry.id, decision: 'pending' }) }),
    busy: decide.isPending || change.checking,
    dialog: change.dialog,
  };
}

/** Undo an approval or decline made by mistake: the entry waits for approval again. */
export function BackToWaitingButton({ entry, staffId, label }: { entry: Dated; staffId: string; label: string }) {
  const { back, busy, dialog } = useBackToWaiting(staffId);
  return (
    <span className="inline-flex items-center gap-0.5">
      <Button
        size="sm"
        variant="ghost"
        className="h-7 px-2 text-xs"
        disabled={busy}
        onClick={() => back(entry)}
        aria-label={`Move ${label} back to waiting`}
      >
        {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Undo2 aria-hidden="true" />}
        Back to waiting
      </Button>
      <HelpTarget help={STAFF_HELP.backToWaiting}>{null}</HelpTarget>
      {dialog}
    </span>
  );
}

export function TimeOffTab({ member, canEdit: canEditStaff }: { member: StaffMember; canEdit: boolean }) {
  const query = useQuery(timeOffQuery(member.id));
  const canApprove = useCan('time_off.approve');
  // The scheduling team manages time off without editing the rest of the profile.
  const canEdit = canEditStaff || canApprove;
  const [editing, setEditing] = useState<TimeOff | 'new' | null>(null);
  const [removing, setRemoving] = useState<TimeOff | null>(null);

  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  if (!query.data) {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Loading time off">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-14 w-full max-w-3xl" />
        ))}
      </div>
    );
  }

  const today = todayIso();
  const all = query.data.timeOff;
  const waiting = all.filter((t) => t.status === 'pending').sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  const upcoming = upcomingTimeOff(all).filter((t) => t.status === 'approved');
  const past = all.filter((t) => t.status === 'declined' || (t.status === 'approved' && t.endsOn < today));
  const addButton = canEdit && (
    <Button size="sm" onClick={() => setEditing('new')}>
      <Plus aria-hidden="true" />
      Add time off
    </Button>
  );
  const sectionProps = { staffId: member.id, today, canEdit, canApprove, onEdit: setEditing, onRemove: setRemoving };

  return (
    <div className="max-w-3xl space-y-4">
      {all.length === 0 ? (
        <EmptyState icon={<Sun />} title="No time off on file" action={addButton}>
          {canEdit ? 'Add vacation, sick leave and other days away, so everyone knows when they’re out.' : 'Nobody has added time off for this person.'}
        </EmptyState>
      ) : (
        <>
          {waiting.length > 0 && <Section title="Waiting for approval" help={STAFF_HELP.timeOffWaiting} entries={waiting} {...sectionProps} />}
          <Section
            title="Now and upcoming"
            help={STAFF_HELP.timeOffUpcoming}
            action={addButton}
            entries={upcoming}
            empty="Nothing planned."
            {...sectionProps}
          />
          {past.length > 0 && <Section title="Past and declined" help={STAFF_HELP.timeOffPast} entries={past} {...sectionProps} />}
        </>
      )}
      {editing && (
        <TimeOffDialog
          entry={editing === 'new' ? null : editing}
          title={editing === 'new' ? `Add time off for ${member.name}` : 'Edit time off'}
          description="Days away from work, first and last day included."
          request={editing === 'new' ? 'new' : 'edit'}
          about={{ staffId: member.id, ...(editing === 'new' ? {} : { timeOffId: editing.id }) }}
          submitLabel={editing === 'new' ? 'Add time off' : 'Save'}
          save={(body) =>
            editing === 'new'
              ? api<TimeOff>(`/staff/${member.id}/time-off`, { method: 'POST', body })
              : api<TimeOff>(`/staff/${member.id}/time-off/${editing.id}`, { method: 'PUT', body })
          }
          savedMessage={editing === 'new' ? 'Time off added' : 'Time off changed'}
          onClose={() => setEditing(null)}
        />
      )}
      {removing && <RemoveDialog member={member} entry={removing} onClose={() => setRemoving(null)} />}
    </div>
  );
}

function Section({
  staffId,
  title,
  help,
  action,
  entries,
  empty,
  today,
  canEdit,
  canApprove,
  onEdit,
  onRemove,
}: {
  staffId: string;
  title: string;
  help: HelpEntry;
  action?: ReactNode;
  entries: TimeOff[];
  empty?: string;
  today: string;
  canEdit: boolean;
  canApprove: boolean;
  onEdit: (t: TimeOff) => void;
  onRemove: (t: TimeOff) => void;
}) {
  return (
    <Card className="gap-3 max-md:*:data-[slot=card-content]:px-4 max-md:*:data-[slot=card-header]:px-4">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Sun className="size-4 text-muted-foreground" aria-hidden="true" />
          <HelpTarget help={help}>{title}</HelpTarget>
        </CardTitle>
        {action}
      </CardHeader>
      <CardContent>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="divide-y">
            {entries.map((t) => {
              const now = awayNow(t);
              const label = `${TIME_OFF_LABELS[t.kind]} ${fmt(t.startsOn)}`;
              return (
                <li key={t.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1 max-md:basis-full">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {TIME_OFF_LABELS[t.kind]}
                      {t.status !== 'approved' && (
                        <HelpTarget help={STAFF_HELP.timeOffStatus} reveal="hover" label={TIME_OFF_STATUS_LABELS[t.status]}>
                          <TimeOffStatusBadge status={t.status} />
                        </HelpTarget>
                      )}
                      <NoticeBadge t={t} />
                      {!!(t.bookedSessions || t.coveredSessions || t.declinedSessions) && t.status !== 'declined' && (
                        <HelpTarget help={STAFF_HELP.bookedSessions} reveal="hover">
                          <BookedSessionsBadge t={t} />
                        </HelpTarget>
                      )}
                      <FindCoverLink staffId={staffId} t={t} />
                      {now && (
                        <HelpTarget help={STAFF_HELP.awayNow} reveal="hover">
                          <Badge variant="secondary" className="bg-primary/10 px-1.5 py-0 text-[10px] text-primary">
                            Away now
                          </Badge>
                        </HelpTarget>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums">{rangeText(t)}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      Asked {fmt(t.requestedOn)}
                      {t.status === 'approved' && t.approvedOn && ` · Approved ${fmt(t.approvedOn)}`}
                    </p>
                    {t.note && (
                      <p className="mt-0.5 truncate text-xs text-muted-foreground" title={t.note}>
                        {t.note}
                      </p>
                    )}
                    {t.status === 'pending' && t.createdBy && <p className="mt-0.5 text-xs text-muted-foreground">Added by {t.createdBy}</p>}
                    {t.status === 'declined' && t.decidedBy && <p className="mt-0.5 text-xs text-muted-foreground">Declined by {t.decidedBy}</p>}
                  </div>
                  {t.status === 'pending' && canApprove && <DecisionButtons entry={t} staffId={staffId} label={label} />}
                  {canEdit && <RowMenu staffId={staffId} t={t} label={label} canApprove={canApprove} onEdit={onEdit} onRemove={onRemove} />}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** Add or change one entry: type, first and last day, short note. `save` does the request. */
function RowMenu({
  staffId,
  t,
  label,
  canApprove,
  onEdit,
  onRemove,
}: {
  staffId: string;
  t: TimeOff;
  label: string;
  canApprove: boolean;
  onEdit: (t: TimeOff) => void;
  onRemove: (t: TimeOff) => void;
}) {
  const waiting = useBackToWaiting(staffId);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${label}`}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onEdit(t)}>
            <Pencil aria-hidden="true" />
            Edit
          </DropdownMenuItem>
          {canApprove && t.status !== 'pending' && (
            <DropdownMenuItem onSelect={() => waiting.back(t)}>
              <Undo2 aria-hidden="true" />
              Move back to waiting
            </DropdownMenuItem>
          )}
          <DropdownMenuItem variant="destructive" onSelect={() => onRemove(t)}>
            <Trash2 aria-hidden="true" />
            Remove
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {waiting.dialog}
    </>
  );
}

export function TimeOffDialog({
  entry,
  title,
  description,
  submitLabel,
  save: saveFn,
  savedMessage,
  onClose,
  request,
  about,
  children,
}: {
  entry:
    | (Pick<TimeOff, 'kind' | 'startsOn' | 'endsOn' | 'hours' | 'note' | 'requestedOn'> & Partial<Pick<TimeOff, 'status' | 'approvedOn' | 'approvedOnEntered'>>)
    | null;
  title: string;
  description: string;
  submitLabel: string;
  save: (body: TimeOffInput) => Promise<unknown>;
  savedMessage: string;
  onClose: () => void;
  /**
   * Entered by the team on a profile: the day it was asked for, and (when adding) whether the
   * owner already approved it. Left out: a therapist's own request, asked today.
   */
  request?: 'new' | 'edit';
  /** Whose it is and which entry: approved time off asks what happens to the sessions booked then. Left out: a therapist's own request. */
  about?: { staffId: string; timeOffId?: string };
  /** Extra fields above the type (e.g. which staff member). */
  children?: ReactNode;
}) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<TimeOffKind>(entry?.kind ?? 'vacation');
  const [startsOn, setStartsOn] = useState(entry?.startsOn ?? todayIso());
  const [endsOn, setEndsOn] = useState(entry?.endsOn ?? todayIso());
  const [note, setNote] = useState(entry?.note ?? '');
  const [requestedOn, setRequestedOn] = useState(entry?.requestedOn ?? todayIso());
  const [status, setStatus] = useState<'pending' | 'approved'>('pending');
  /** Optional: the day the owner said yes. Shown for approved entries entered by the team. */
  const [approvedOn, setApprovedOn] = useState(entry?.approvedOnEntered ? (entry.approvedOn ?? '') : '');
  const showApprovedOn = (request === 'new' && status === 'approved') || (request === 'edit' && entry?.status === 'approved');
  const rule = useClinicSettings().data?.noticeDays ?? 14;
  const asked = request ? requestedOn : todayIso();
  const notice = asked ? noticeDaysBetween(asked, startsOn) : null;
  /** Part of the day (only for a single day): one or more time blocks, e.g. "off after 2 PM" is 14:00 – 24:00. */
  const [partDay, setPartDay] = useState(!!entry?.hours.length);
  const [blocks, setBlocks] = useState<{ start: string; end: string }[]>(entry?.hours.length ? entry.hours : [{ start: '14:00', end: '24:00' }]);
  const setBlock = (i: number, patch: Partial<{ start: string; end: string }>) => setBlocks((x) => x.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const oneDay = startsOn === endsOn;
  const withTimes = oneDay && partDay;

  const body: TimeOffInput = {
    kind,
    startsOn,
    endsOn,
    hours: withTimes ? [...blocks].sort((a, b) => a.start.localeCompare(b.start)) : [],
    note: note.trim() || null,
    ...(request ? { requestedOn } : {}),
    ...(request === 'new' ? { status } : {}),
    // Added: only when given. Edited: always, so emptying it goes back to the day approved in the app.
    ...(showApprovedOn && (approvedOn || request === 'edit') ? { approvedOn: approvedOn || null } : {}),
  };
  const check = timeOffInputSchema.safeParse(body);
  const anyBlank = withTimes && blocks.some((b) => !b.start || !b.end);
  const anyOffStep = withTimes && blocks.some((b) => offStep(b.start, 15) || offStep(b.end, 15));
  const anyBadRange = withTimes && blocks.some((b) => b.start && b.end && !offStep(b.start, 15) && !offStep(b.end, 15) && b.start >= b.end);
  const blockTimeError = anyOffStep
    ? 'Use times on a 15-minute step.'
    : anyBlank
      ? 'Enter both a start and end time.'
      : anyBadRange
        ? 'Each start time must be before its end.'
        : null;
  const askedLate = !!request && requestedOn > todayIso();
  const approvedBad = showApprovedOn && !!approvedOn && (approvedOn > todayIso() || (!!requestedOn && approvedOn < requestedOn));
  const save = useMutation({
    mutationFn: () => saveFn(body),
    onSuccess: async () => {
      await invalidateTimeOff(queryClient);
      toast.success(savedMessage);
      onClose();
    },
  });
  const change = useTimeOffChange();
  const moved = !entry || entry.startsOn !== body.startsOn || entry.endsOn !== body.endsOn || JSON.stringify(entry.hours) !== JSON.stringify(body.hours);
  const asks = !!about && moved && (request === 'new' ? status : entry?.status) === 'approved';
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (blockTimeError || !check.success || askedLate || approvedBad || save.isPending || change.checking) return;
    if (asks) change.start({ query: { ...about, to: { startsOn, endsOn, hours: body.hours ?? [] } }, verb: submitLabel, save: () => save.mutateAsync() });
    else save.mutate();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {children}
          <div className="space-y-2">
            <Label htmlFor="timeoff-kind">
              <HelpTarget help={STAFF_HELP.timeOffType}>Type</HelpTarget>
            </Label>
            <Select value={kind} onValueChange={(v) => setKind(v as TimeOffKind)}>
              <SelectTrigger id="timeoff-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIME_OFF_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {TIME_OFF_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="timeoff-from">First day</Label>
              <Input
                id="timeoff-from"
                type="date"
                value={startsOn}
                onChange={(e) => {
                  setStartsOn(e.target.value);
                  if (e.target.value > endsOn) setEndsOn(e.target.value);
                }}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="timeoff-to">Last day</Label>
              <Input
                id="timeoff-to"
                type="date"
                value={endsOn}
                min={startsOn}
                onChange={(e) => setEndsOn(e.target.value)}
                aria-invalid={!check.success && endsOn < startsOn}
              />
            </div>
          </div>
          {request && (
            <div className={cn('grid gap-3', request === 'new' && 'grid-cols-2 max-sm:grid-cols-1')}>
              <div className="space-y-2">
                <Label htmlFor="timeoff-asked">
                  <HelpTarget help={STAFF_HELP.requestedOn}>Asked on</HelpTarget>
                </Label>
                <Input
                  id="timeoff-asked"
                  aria-label="Asked on"
                  type="date"
                  value={requestedOn}
                  max={todayIso()}
                  onChange={(e) => setRequestedOn(e.target.value)}
                  aria-invalid={askedLate}
                />
              </div>
              {request === 'new' && (
                <div className="space-y-2">
                  <Label htmlFor="timeoff-approval">
                    <HelpTarget help={STAFF_HELP.ownerApproval}>Owner’s approval</HelpTarget>
                  </Label>
                  <Select value={status} onValueChange={(v) => setStatus(v as 'pending' | 'approved')}>
                    <SelectTrigger id="timeoff-approval" aria-label="Owner’s approval" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pending">Waiting for approval</SelectItem>
                      <SelectItem value="approved">Already approved</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}
          {showApprovedOn && (
            <div className="space-y-2">
              <Label htmlFor="timeoff-approved-on">
                <HelpTarget help={STAFF_HELP.approvedOn}>Approved on (optional)</HelpTarget>
              </Label>
              <Input
                id="timeoff-approved-on"
                type="date"
                value={approvedOn}
                min={requestedOn || undefined}
                max={todayIso()}
                onChange={(e) => setApprovedOn(e.target.value)}
                aria-invalid={approvedBad}
                aria-describedby="timeoff-approved-on-hint"
              />
              <p id="timeoff-approved-on-hint" className={cn('text-xs', approvedBad ? 'text-destructive' : 'text-muted-foreground')}>
                {approvedBad
                  ? 'Pick a day from when it was asked for up to today.'
                  : request === 'edit' && entry?.approvedOn && !approvedOn
                    ? `Left empty: the day it was approved in the app (${fmt(entry.approvedOn)}).`
                    : 'Left empty: the day it’s approved in the app.'}
              </p>
            </div>
          )}
          {rule > 0 && notice !== null && requestedOn && notice < rule && (
            <p role="status" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span>
                Short notice: {notice < 0 ? 'asked after the first day' : `asked ${notice} ${notice === 1 ? 'day' : 'days'} before the first day`}. The clinic
                asks for {rule} days.
                {request ? ' If they asked earlier (by email, say), change Asked on.' : ' The team may not be able to approve it.'}
              </span>
            </p>
          )}
          {oneDay && (
            <div className="space-y-3 rounded-md border px-3 py-2.5">
              <div className="flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0 space-y-0.5">
                  <HelpTarget help={STAFF_HELP.partOfDay}>
                    <Label htmlFor="timeoff-part-day">Part of the day</Label>
                  </HelpTarget>
                  <p className="text-xs text-muted-foreground">Only some hours, e.g. off 9–11 AM and after 2 PM.</p>
                </div>
                <Switch id="timeoff-part-day" checked={partDay} onCheckedChange={setPartDay} />
              </div>
              {partDay && (
                <div className="space-y-2">
                  {blocks.map((b, i) => {
                    const badRange = !!b.start && !!b.end && !offStep(b.start, 15) && !offStep(b.end, 15) && b.start >= b.end;
                    return (
                      <div key={i} className="grid grid-cols-1 gap-2 rounded-md border p-2.5 sm:grid-cols-[1fr_1fr_auto] sm:items-start sm:border-0 sm:p-0">
                        <div className="min-w-0 space-y-1.5">
                          <Label htmlFor={`timeoff-start-${i}`} className={cn(i > 0 && 'sm:sr-only')}>
                            From
                          </Label>
                          <TimeField
                            id={`timeoff-start-${i}`}
                            stepMinutes={15}
                            value={b.start}
                            onChange={(v) => setBlock(i, { start: v })}
                            aria-invalid={!b.start || badRange || undefined}
                            aria-describedby={blockTimeError ? 'timeoff-times-error' : undefined}
                          />
                        </div>
                        <div className="min-w-0 space-y-1.5">
                          <Label htmlFor={`timeoff-end-${i}`} className={cn(i > 0 && 'sm:sr-only')}>
                            To
                          </Label>
                          <EndTimeField
                            id={`timeoff-end-${i}`}
                            stepMinutes={15}
                            start={b.start}
                            value={b.end}
                            onChange={(v) => setBlock(i, { end: v })}
                            aria-invalid={!b.end || badRange || undefined}
                            aria-describedby={blockTimeError ? 'timeoff-times-error' : undefined}
                          />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className={cn('shrink-0 justify-self-end', i === 0 && 'sm:mt-5')}
                          disabled={blocks.length === 1}
                          onClick={() => setBlocks((x) => x.filter((_, j) => j !== i))}
                          aria-label={b.start && b.end ? `Remove ${clockText(b.start)} – ${clockText(b.end)}` : `Remove time block ${i + 1}`}
                        >
                          <X aria-hidden="true" />
                        </Button>
                      </div>
                    );
                  })}
                  {blockTimeError && (
                    <p id="timeoff-times-error" role="alert" className="text-xs text-destructive">
                      {blockTimeError}
                    </p>
                  )}
                  {blocks.length < TIME_OFF_MAX_BLOCKS && (
                    <Button type="button" variant="outline" size="sm" onClick={() => setBlocks((x) => [...x, nextBlock(x)])}>
                      <Plus aria-hidden="true" />
                      Add another time
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="timeoff-note">
              <HelpTarget help={STAFF_HELP.timeOffNote}>Note (optional)</HelpTarget>
            </Label>
            <Input id="timeoff-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} aria-describedby="timeoff-note-hint" />
            <p id="timeoff-note-hint" className="text-xs text-muted-foreground">
              For the clinic, e.g. “covering: Sam”. Don’t add health details.
            </p>
          </div>
          {((!check.success && !blockTimeError) || askedLate || save.isError) && (
            <p role="alert" className="text-sm text-destructive">
              {save.isError ? save.error.message : askedLate ? 'The day it was asked for can’t be after today.' : check.error?.issues[0]?.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!!blockTimeError || !check.success || askedLate || approvedBad || save.isPending || change.checking}>
              {(save.isPending || change.checking) && <Loader2 className="animate-spin" aria-hidden="true" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
        {change.dialog}
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({ member, entry, onClose }: { member: StaffMember; entry: TimeOff; onClose: () => void }) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api<void>(`/staff/${member.id}/time-off/${entry.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await invalidateTimeOff(queryClient);
      toast.success('Time off removed');
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });
  const change = useTimeOffChange();
  const start = () =>
    entry.status === 'approved' ? change.start({ query: { staffId: member.id, timeOffId: entry.id, to: null }, verb: 'Remove', removing: true, save: () => remove.mutateAsync() }) : remove.mutate();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Remove this time off?</DialogTitle>
          <DialogDescription>
            {TIME_OFF_LABELS[entry.kind]}, {rangeText(entry)}. It stops showing on the profile; the audit log keeps a record.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep it
          </Button>
          <Button variant="destructive" onClick={start} disabled={remove.isPending || change.checking}>
            {(remove.isPending || change.checking) && <Loader2 className="animate-spin" aria-hidden="true" />}
            Remove
          </Button>
        </DialogFooter>
        {change.dialog}
      </DialogContent>
    </Dialog>
  );
}
