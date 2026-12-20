import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { CalendarClock, Check, Clock, Link2Off, Loader2, Lock, Plus, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  WEEKDAY_LABELS,
  availabilityMinutes,
  myHoursInputSchema,
  type AvailabilityBlock,
  type HoursRequest,
  type HoursRequests,
  type MyHours,
  type MyHoursInput,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState, ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { EndTimeField, TimeField, offStep } from '@/components/time-field';
import { api } from '@/lib/api';
import { useClinicSettings } from '@/lib/clinic-settings';
import { cn } from '@/lib/utils';
import { HOURS_HELP } from './help';

/**
 * Notice rules and new hours (scheduling plan step 9): therapists send new weekly hours from a
 * date; the scheduling team approves them on the Time off page or the staff profile.
 */

const day = (iso: string) => format(new Date(`${iso}T00:00:00`), 'MMM d, yyyy');
const clock = (hhmm: string) => {
  if (hhmm === '24:00') return 'midnight';
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
};
const hoursText = (m: number) => (m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);
export const datesText = (r: { startsOn: string | null; endsOn: string | null }) =>
  r.startsOn && r.endsOn ? `${day(r.startsOn)} – ${day(r.endsOn)}` : r.startsOn ? `From ${day(r.startsOn)}` : r.endsOn ? `Until ${day(r.endsOn)}` : 'Ongoing';

/** "Mon, Wed 10 am – 2 pm · Main Clinic" lines: days with the same hours and place together. */
export function HoursLines({ blocks, className }: { blocks: AvailabilityBlock[]; className?: string }) {
  if (!blocks.length) return <p className={cn('text-sm text-muted-foreground', className)}>No hours.</p>;
  const groups = new Map<string, { days: number[]; b: AvailabilityBlock }>();
  for (const b of [...blocks].sort((x, y) => x.weekday - y.weekday || x.start.localeCompare(y.start))) {
    const key = `${b.start}|${b.end}|${b.location ?? ''}`;
    const g = groups.get(key) ?? { days: [], b };
    g.days.push(b.weekday);
    groups.set(key, g);
  }
  return (
    <ul className={cn('space-y-0.5 text-sm', className)}>
      {[...groups.values()].map(({ days, b }) => (
        <li key={`${b.start}${b.end}${b.location}${days.join()}`}>
          <span className="font-medium">{days.map((d) => WEEKDAY_LABELS[d as keyof typeof WEEKDAY_LABELS].slice(0, 3)).join(', ')}</span> {clock(b.start)} – {clock(b.end)}
          <span className="text-muted-foreground"> · {b.location ?? 'Any location'}</span>
        </li>
      ))}
    </ul>
  );
}

/** "Short notice (5 days)" when a request came in under the clinic's notice days. */
export function ShortNoticeBadge({ noticeDays, status }: { noticeDays: number; status: string }) {
  const settings = useClinicSettings();
  const rule = settings.data?.noticeDays ?? 14;
  if (status !== 'pending' || !rule || noticeDays >= rule) return null;
  return (
    <HelpTarget help={HOURS_HELP.shortNotice} label="short notice">
      <Badge variant="outline" className="border-destructive/40 bg-destructive/10 px-1.5 py-0 text-[10px] font-medium text-destructive">
        Short notice ({Math.max(noticeDays, 0)} {noticeDays === 1 ? 'day' : 'days'})
      </Badge>
    </HelpTarget>
  );
}

function OutsideBadge({ r }: { r: HoursRequest }) {
  if (r.status !== 'pending' || !r.outsideSessions) return null;
  return (
    <HelpTarget help={HOURS_HELP.outside} label="sessions outside the new hours">
      <Badge variant="outline" className="border-warning/40 bg-warning/10 px-1.5 py-0 text-[10px] font-medium text-warning">
        {r.outsideSessions} booked {r.outsideSessions === 1 ? 'session' : 'sessions'} outside the new hours
      </Badge>
    </HelpTarget>
  );
}

export function LockedBadge({ until }: { until: string | null }) {
  if (!until) return null;
  return (
    <HelpTarget help={HOURS_HELP.locked} label="locked">
      <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[10px] font-medium">
        <Lock className="size-2.5" aria-hidden="true" />
        Locked until {day(until)}
      </Badge>
    </HelpTarget>
  );
}

export function invalidateHours(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['hours'] }),
    queryClient.invalidateQueries({ queryKey: ['time-off', 'summary'] }),
    queryClient.invalidateQueries({ queryKey: ['staff'] }),
    queryClient.invalidateQueries({ queryKey: ['calendar'] }),
  ]);
}

function HoursDecision({ r }: { r: HoursRequest }) {
  const queryClient = useQueryClient();
  const decide = useMutation({
    mutationFn: (decision: 'approved' | 'declined') => api<HoursRequest>(`/hours/${r.id}/decision`, { method: 'POST', body: { decision } }),
    onSuccess: async (_d, decision) => {
      await invalidateHours(queryClient);
      toast.success(decision === 'approved' ? 'New hours approved' : 'New hours declined');
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const label = `${r.staff.name}’s new hours from ${r.startsOn}`;
  return (
    <div className="flex shrink-0 items-center gap-1.5 max-md:w-full max-md:*:flex-1">
      <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate('declined')} aria-label={`Decline ${label}`}>
        {decide.isPending && decide.variables === 'declined' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <X aria-hidden="true" />}
        Decline
      </Button>
      <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate('approved')} aria-label={`Approve ${label}`}>
        {decide.isPending && decide.variables === 'approved' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
        Approve
      </Button>
    </div>
  );
}

/** One request: who, dates, hours, badges, and the decision or its result. */
export function HoursRequestRow({ r, showStaff = true, action }: { r: HoursRequest; showStaff?: boolean; action?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-start gap-3 px-3 py-2.5 max-md:flex-col max-md:items-stretch">
      <div className="min-w-0 flex-1 space-y-1 max-md:w-full">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          {showStaff && <span className="font-medium">{r.staff.name}</span>}
          {showStaff && <span className="text-muted-foreground">·</span>}
          <span className={cn(!showStaff && 'font-medium')}>{r.label ?? 'New hours'}</span>
          <span className="text-xs text-muted-foreground tabular-nums">{datesText(r)}</span>
          {r.status === 'pending' && (
            <Badge variant="outline" className="border-warning/40 bg-warning/10 px-1.5 py-0 text-[10px] font-medium text-warning">
              Waiting for approval
            </Badge>
          )}
          {r.status === 'declined' && (
            <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-medium text-muted-foreground">
              Declined
            </Badge>
          )}
          {r.status === 'approved' && (
            <Badge variant="outline" className="border-success/40 bg-success/10 px-1.5 py-0 text-[10px] font-medium text-success">
              Approved
            </Badge>
          )}
          <ShortNoticeBadge noticeDays={r.noticeDays} status={r.status} />
          <OutsideBadge r={r} />
          {r.status === 'pending' && <LockedBadge until={r.lockedUntil} />}
        </p>
        <HoursLines blocks={r.blocks} className="text-xs" />
        <p className="text-xs text-muted-foreground">
          {hoursText(availabilityMinutes(r.blocks))} a week · sent {format(new Date(r.createdAt), 'MMM d')}
          {r.decidedBy && r.status !== 'pending' && ` · ${r.status === 'approved' ? 'approved' : 'declined'} by ${r.decidedBy}`}
        </p>
        {r.note && (
          <p className="text-xs text-muted-foreground" title={r.note}>
            “{r.note}”
          </p>
        )}
      </div>
      {action}
    </li>
  );
}

// ─── The scheduling team: Time off page ───

export function HoursRequestsCard() {
  const query = useQuery({ queryKey: ['hours', 'requests'], queryFn: () => api<HoursRequests>('/hours/requests') });
  return (
    <Card className="gap-3 max-md:*:data-[slot=card-content]:px-4 max-md:*:data-[slot=card-header]:px-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarClock className="size-4 text-muted-foreground" aria-hidden="true" />
          <HelpTarget help={HOURS_HELP.hoursRequests}>New hours</HelpTarget>
          {!!query.data?.pending.length && (
            <Badge variant="secondary" className="bg-primary/10 text-primary tabular-nums">
              {query.data.pending.length} waiting
            </Badge>
          )}
        </CardTitle>
        <CardDescription>Weekly hours therapists sent. They count only once approved, and replace the old hours from their first day.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
        ) : !query.data ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <>
            {query.data.pending.length === 0 ? (
              <p className="text-sm text-muted-foreground">No new hours are waiting.</p>
            ) : (
              <ul className="divide-y rounded-lg border" aria-label="New hours waiting">
                {query.data.pending.map((r) => (
                  <HoursRequestRow key={r.id} r={r} action={<HoursDecision r={r} />} />
                ))}
              </ul>
            )}
            {query.data.decided.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">Decided recently</h3>
                <ul className="divide-y rounded-lg border">
                  {query.data.decided.map((r) => (
                    <HoursRequestRow key={r.id} r={r} />
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** The staff profile's Availability tab: new hours this person sent, waiting. */
export function WaitingHours({ requests, canDecide }: { requests: HoursRequest[]; canDecide: boolean }) {
  if (!requests.length) return null;
  return (
    <Card className="gap-2 border-warning/40 py-3">
      <CardHeader className="px-4">
        <CardTitle className="text-sm">
          <HelpTarget help={HOURS_HELP.waiting}>Waiting for approval</HelpTarget>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4">
        <ul className="divide-y rounded-lg border bg-background">
          {requests.map((r) => (
            <HoursRequestRow key={r.id} r={r} showStaff={false} action={canDecide ? <HoursDecision r={r} /> : undefined} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

// ─── One's own: My hours ───

export function MyHoursCard() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['hours', 'mine'], queryFn: () => api<MyHours>('/hours/mine') });
  const [sending, setSending] = useState(false);
  const withdraw = useMutation({
    mutationFn: (id: string) => api<void>(`/hours/mine/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await invalidateHours(queryClient);
      toast.success('New hours withdrawn');
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const data = query.data;
  const waiting = data?.requests.some((r) => r.status === 'pending');
  const today = format(new Date(), 'yyyy-MM-dd');

  const sendButton = !!data?.staff.length && (
    <Button size="sm" onClick={() => setSending(true)} disabled={waiting} title={waiting ? 'Withdraw the hours waiting first' : undefined}>
      <Plus aria-hidden="true" />
      Send new hours
    </Button>
  );

  return (
    <Card className="gap-3 max-md:*:data-[slot=card-content]:px-4 max-md:*:data-[slot=card-header]:px-4">
      <CardHeader className="flex flex-row items-start justify-between gap-3 max-md:flex-col">
        <div className="min-w-0 space-y-1.5">
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="size-4 text-muted-foreground" aria-hidden="true" />
            <HelpTarget help={HOURS_HELP.myHours}>My hours</HelpTarget>
          </CardTitle>
          <CardDescription>
            {data ? `New hours need ${data.noticeDays} days’ notice and wait for the scheduling team.` : 'The hours you can work.'}
          </CardDescription>
        </div>
        {sendButton}
      </CardHeader>
      <CardContent>
        {query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
        ) : !data ? (
          <Skeleton className="h-24 w-full" />
        ) : data.staff.length === 0 ? (
          <EmptyState icon={<Link2Off />} title="Your account isn’t linked to Clockify yet">
            Ask a clinic owner or admin to link your account to your name on the Staff page. Then you can send new hours here.
          </EmptyState>
        ) : (
          <div className="space-y-4">
            {data.staff.map((s) => {
              const upcoming = s.schedules.filter((x) => x.endsOn === null || x.endsOn >= today);
              return (
                <div key={s.id} className="space-y-2">
                  {data.staff.length > 1 && <h3 className="text-sm font-medium">{s.name}</h3>}
                  <LockedBadge until={s.lockedUntil} />
                  {upcoming.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No hours set yet. Send your hours so the team can book you.</p>
                  ) : (
                    <ul className="divide-y rounded-lg border">
                      {upcoming.map((x) => (
                        <li key={x.id} className="space-y-1 px-3 py-2.5">
                          <p className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-medium">{x.label ?? 'Hours'}</span>
                            <span className="text-xs text-muted-foreground tabular-nums">{datesText(x)}</span>
                            <span className="text-xs text-muted-foreground">· {hoursText(availabilityMinutes(x.blocks))} a week</span>
                          </p>
                          <HoursLines blocks={x.blocks} className="text-xs" />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
            {data.requests.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">Sent</h3>
                <ul className="divide-y rounded-lg border">
                  {data.requests.map((r) => (
                    <HoursRequestRow
                      key={r.id}
                      r={r}
                      showStaff={data.staff.length > 1}
                      action={
                        r.status === 'pending' ? (
                          <Button size="sm" variant="ghost" onClick={() => withdraw.mutate(r.id)} disabled={withdraw.isPending}>
                            {withdraw.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Undo2 aria-hidden="true" />}
                            Withdraw
                          </Button>
                        ) : undefined
                      }
                    />
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </CardContent>
      {sending && data && <SendHoursDialog data={data} onClose={() => setSending(false)} />}
    </Card>
  );
}

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const ANY = '__any__';
type Row = { on: boolean; start: string; end: string; location: string };

function SendHoursDialog({ data, onClose }: { data: MyHours; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [staffId, setStaffId] = useState(data.staff[0]!.id);
  const staff = data.staff.find((s) => s.id === staffId)!;
  const lockEnd = staff.lockedUntil ? format(new Date(`${staff.lockedUntil}T00:00:00`).getTime() + 86_400_000, 'yyyy-MM-dd') : null;
  const earliest = lockEnd && lockEnd > data.earliestStart ? lockEnd : data.earliestStart;
  // Start from the hours that apply on the earliest start (one span a day).
  const base = staff.schedules.find((s) => (s.startsOn === null || s.startsOn <= earliest) && (s.endsOn === null || earliest <= s.endsOn));
  const [rows, setRows] = useState<Record<number, Row>>(() =>
    Object.fromEntries(
      DAYS.map((d) => {
        const b = base?.blocks.find((x) => x.weekday === d);
        return [d, { on: !!b, start: b?.start ?? '09:00', end: b?.end ?? '17:00', location: b?.location ?? ANY }];
      }),
    ),
  );
  const [label, setLabel] = useState('');
  const [startsOn, setStartsOn] = useState(earliest);
  const [endsOn, setEndsOn] = useState('');
  const [note, setNote] = useState('');
  const locations = data.knownLocations;

  const body: MyHoursInput = {
    staffId,
    label: label || null,
    startsOn,
    endsOn: endsOn || null,
    note: note || null,
    blocks: DAYS.filter((d) => rows[d]!.on).map((d) => ({ weekday: d, start: rows[d]!.start, end: rows[d]!.end, location: rows[d]!.location === ANY ? null : rows[d]!.location })),
  };
  const check = myHoursInputSchema.safeParse(body);
  const hasOffStep = DAYS.some((d) => rows[d]!.on && (offStep(rows[d]!.start, 15) || offStep(rows[d]!.end, 15)));
  const tooSoon = startsOn < earliest;
  const send = useMutation({
    mutationFn: () => api<HoursRequest>('/hours/mine', { method: 'POST', body }),
    onSuccess: async () => {
      await invalidateHours(queryClient);
      toast.success('New hours sent to the scheduling team');
      onClose();
    },
  });
  const set = (d: number, patch: Partial<Row>) => setRows((r) => ({ ...r, [d]: { ...r[d]!, ...patch } }));

  return (
    <Dialog open onOpenChange={(o) => !o && !send.isPending && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (check.success && !tooSoon && !send.isPending) send.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <HelpTarget help={HOURS_HELP.sendHours}>Send new hours</HelpTarget>
            </DialogTitle>
            <DialogDescription>
              The hours you can work from a date. They wait for the scheduling team, and replace your hours from that day once approved.
            </DialogDescription>
          </DialogHeader>
          {data.staff.length > 1 && (
            <div className="space-y-2">
              <Label htmlFor="hours-staff">For</Label>
              <Select value={staffId} onValueChange={setStaffId}>
                <SelectTrigger id="hours-staff" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {data.staff.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="hours-from">Starts on</Label>
              <Input id="hours-from" type="date" min={earliest} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} aria-invalid={tooSoon} />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="hours-to">Ends on (optional)</Label>
              <Input id="hours-to" type="date" min={startsOn || undefined} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
            </div>
            <div className="min-w-0 space-y-2 max-sm:col-span-2">
              <Label htmlFor="hours-label">Name (optional)</Label>
              <Input id="hours-label" maxLength={60} placeholder="e.g. Winter term" value={label} onChange={(e) => setLabel(e.target.value)} />
            </div>
          </div>
          <p className={cn('text-xs', tooSoon ? 'text-destructive' : 'text-muted-foreground')} aria-live="polite">
            {tooSoon
              ? `The earliest start is ${day(earliest)}${lockEnd && earliest === lockEnd ? ' (your hours are locked until then)' : ` (${data.noticeDays} days’ notice)`}.`
              : `Earliest start: ${day(earliest)}.`}
          </p>
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-sm font-medium">Weekly hours</legend>
            {DAYS.map((d) => {
              const r = rows[d]!;
              return (
                <div key={d} className="grid grid-cols-[7rem_1fr_1fr_1.4fr] items-center gap-2 max-md:grid-cols-2 max-md:gap-y-1.5 max-md:border-b max-md:py-2 max-md:last:border-b-0">
                  <label className="flex min-w-0 items-center gap-2 text-sm max-md:order-1">
                    <Checkbox checked={r.on} onCheckedChange={(v) => set(d, { on: v === true })} />
                    {WEEKDAY_LABELS[d]}
                  </label>
                  <TimeField
                    id={`hours-start-${d}`}
                    stepMinutes={15}
                    value={r.start}
                    disabled={!r.on}
                    onChange={(start) => set(d, { start })}
                    className="min-w-0 max-md:order-3"
                    aria-label={`${WEEKDAY_LABELS[d]} from`}
                    aria-describedby={hasOffStep ? 'hours-error' : undefined}
                  />
                  {r.end === '24:00' ? (
                    <EndTimeField
                      id={`hours-end-${d}`}
                      stepMinutes={15}
                      start={r.start}
                      value={r.end}
                      disabled={!r.on}
                      onChange={(end) => set(d, { end })}
                      className="min-w-0 max-md:order-4"
                      aria-label={`${WEEKDAY_LABELS[d]} to`}
                      aria-describedby={hasOffStep ? 'hours-error' : undefined}
                    />
                  ) : (
                    <TimeField
                      id={`hours-end-${d}`}
                      stepMinutes={15}
                      value={r.end}
                      disabled={!r.on}
                      onChange={(end) => set(d, { end })}
                      className="min-w-0 max-md:order-4"
                      aria-label={`${WEEKDAY_LABELS[d]} to`}
                      aria-describedby={hasOffStep ? 'hours-error' : undefined}
                    />
                  )}
                  <Select value={r.location} onValueChange={(location) => set(d, { location })} disabled={!r.on}>
                    <SelectTrigger className="w-full min-w-0 max-md:order-2" aria-label={`${WEEKDAY_LABELS[d]} location`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ANY}>Any location</SelectItem>
                      {locations.map((l) => (
                        <SelectItem key={l} value={l}>
                          {l}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              );
            })}
          </fieldset>
          <div className="space-y-2">
            <Label htmlFor="hours-note">Note for the team (optional)</Label>
            <Textarea id="hours-note" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: classes on Tuesday afternoons this term." />
          </div>
          {(send.isError || hasOffStep || (!check.success && body.blocks.length > 0)) && (
            <p id="hours-error" className="text-sm text-destructive" role="alert">
              {send.error?.message ?? (hasOffStep ? 'Use times on a 15-minute step.' : !check.success ? check.error.issues[0]?.message : '')}
            </p>
          )}
          <DialogFooter>
            <span className="mr-auto self-center text-xs text-muted-foreground">{hoursText(availabilityMinutes(body.blocks))} a week</span>
            <Button type="button" variant="outline" onClick={onClose} disabled={send.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!check.success || tooSoon || send.isPending}>
              {send.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Send for approval
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
