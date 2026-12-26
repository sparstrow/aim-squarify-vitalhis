import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarOff, CalendarPlus, CalendarSearch, ChevronDown, ChevronRight, ClipboardPlus, SearchX } from 'lucide-react';
import { toast } from 'sonner';
import {
  CLIENT_AWAY_REASON_LABELS,
  SLOT_FINDER_MAX_WEEKS,
  type DraftSessionCreate,
  type DraftWeek,
  type SlotCandidate,
  type SlotFinderOptions,
  type SlotFinderQuery,
  type SlotFinderResult,
  type SlotGroup,
} from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Combobox } from '@/components/appointment-panel';
import { useNewSession } from '@/components/appointment-create';
import { draftWeekKey } from '@/components/schedule/draft-week';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile, OpenStaffProfile } from '@/components/open-profile-button';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { TimeField, offStep } from '@/components/time-field';
import { SLOT_FINDER_HELP } from '@/components/slot-finder/help';
import { day, hours, problemText } from '@/components/slot-finder/problem-text';
import { api } from '@/lib/api';
import { toInputDate } from '@/lib/date-ranges';
import { formatHm, weekOf } from '@/lib/locations';
import { useCan } from '@/lib/session';
import { takeSlotFinderPrefill } from '@/lib/slot-finder';

/**
 * Slot Finder (scheduling plan step 10): pick a time and a service, see who can take it. Fits /
 * Almost fits (one thing in the way) / Can't. Read-only until Book or Add to draft.
 */

const ANY = '__any__';
const REPEATS = [1, 4, 8, 12, SLOT_FINDER_MAX_WEEKS] as const;
const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

interface Form {
  date: string;
  weeks: number;
  start: string;
  end: string;
  serviceId: string;
  location: string;
  clientId: string;
}

function initialForm(): Form {
  const p = takeSlotFinderPrefill();
  return { date: p?.date ?? toInputDate(new Date()), weeks: 1, start: p?.start ?? '16:00', end: p?.end ?? '17:00', serviceId: '', location: ANY, clientId: p?.clientId ?? '' };
}

export function SlotFinderPage() {
  const allowed = useCan('schedule.plan');
  const ids = useId();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Form>(initialForm);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const [showCant, setShowCant] = useState(false);
  const booking = useNewSession();

  const options = useQuery({ queryKey: ['slot-finder', 'options'], queryFn: () => api<SlotFinderOptions>('/slot-finder/options'), enabled: allowed, staleTime: 5 * 60_000 });
  const search = useMutation({
    mutationFn: (body: SlotFinderQuery) => api<SlotFinderResult>('/slot-finder', { method: 'POST', body }),
    onSuccess: () => setShowCant(false),
  });
  const asked = search.variables;
  const result = search.data;

  const addDraft = useMutation({
    mutationFn: ({ week, body }: { week: string; body: DraftSessionCreate }) => api<DraftWeek>(`/schedule/weeks/${week}/sessions`, { method: 'POST', body }),
    onSuccess: (next, { week }) => {
      queryClient.setQueryData(draftWeekKey(week), next);
      void queryClient.invalidateQueries({ queryKey: ['draft-weeks'] });
      toast.success('Added to the draft');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!allowed) return <NoAccess />;

  const timesOk = /^\d\d:\d\d$/.test(form.start) && /^\d\d:\d\d$/.test(form.end) && toMin(form.start) < toMin(form.end);
  const quarter = timesOk && toMin(form.start) % 15 === 0 && toMin(form.end) % 15 === 0;
  const canSearch = !!form.date && !!form.serviceId && timesOk && quarter && !search.isPending;
  const run = () =>
    search.mutate({
      date: form.date,
      weeks: form.weeks,
      start: form.start,
      end: form.end,
      serviceId: form.serviceId,
      location: form.location === ANY ? null : form.location,
      clientId: form.clientId || null,
    });

  const client = options.data?.clients.find((c) => c.id === asked?.clientId);
  const firstOpenDate = result?.dates[0] ?? asked?.date;
  const draftWeek = firstOpenDate ? weekOf(new Date(`${firstOpenDate}T00:00:00`)) : null;
  const canDraft = !!client && !!draftWeek && !!options.data?.draftWeeks.includes(draftWeek);
  const minutes = asked ? toMin(asked.end) - toMin(asked.start) : 0;
  const closedLine =
    result && result.closed.length > 0
      ? `Closed on ${result.closed.map((c) => `${day(c.date)} (${c.name})`).join(', ')}, so ${result.closed.length === 1 ? 'it isn’t' : 'they aren’t'} offered.`
      : null;
  const groups: { group: SlotGroup; title: string; help: (typeof SLOT_FINDER_HELP)[keyof typeof SLOT_FINDER_HELP]; list: SlotCandidate[] }[] = result
    ? [
        { group: 'fits', title: 'Fits', help: SLOT_FINDER_HELP.fits, list: result.candidates.filter((c) => c.group === 'fits') },
        { group: 'almost', title: 'Almost fits', help: SLOT_FINDER_HELP.almost, list: result.candidates.filter((c) => c.group === 'almost') },
        { group: 'cant', title: 'Can’t', help: SLOT_FINDER_HELP.cant, list: result.candidates.filter((c) => c.group === 'cant') },
      ]
    : [];

  const actions = (c: SlotCandidate) => {
    if (!asked || !result || c.group === 'cant') return null;
    return (
      <div className="flex shrink-0 flex-wrap gap-2 max-md:w-full">
        {booking.openAt && (
          <Button
            size="sm"
            variant={c.group === 'fits' ? 'default' : 'outline'}
            className="max-md:flex-1"
            onClick={() =>
              booking.openAt!({
                staffId: c.staffId,
                ...(client ? { clientId: client.projectId } : {}),
                date: firstOpenDate ?? asked.date,
                startTime: asked.start,
                durationMinutes: minutes,
                repeatWeeks: asked.weeks,
                serviceName: result.service.name,
              })
            }
          >
            <CalendarPlus aria-hidden="true" />
            Book
          </Button>
        )}
        {canDraft && (
          <Button
            size="sm"
            variant="outline"
            className="max-md:flex-1"
            disabled={addDraft.isPending}
            onClick={() =>
              addDraft.mutate({
                week: draftWeek!,
                body: {
                  clientId: client!.id,
                  serviceId: asked.serviceId,
                  staffId: c.staffId,
                  date: firstOpenDate ?? asked.date,
                  start: asked.start,
                  minutes,
                  location: asked.location ?? null,
                  room: null,
                },
              })
            }
          >
            <ClipboardPlus aria-hidden="true" />
            Add to draft
          </Button>
        )}
      </div>
    );
  };

  const row = (c: SlotCandidate) => {
    const total = result!.dates.length;
    const wantsMore = c.minWeekHours !== null && c.weekHours < c.minWeekHours;
    return (
      <li key={c.staffId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 max-md:flex-col max-md:items-stretch max-md:gap-2.5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{c.name}</span>
            <OpenStaffProfile staffId={c.staffId} name={c.name} className="-ml-1" />
            {c.jobTitle && <span className="text-sm text-muted-foreground">{c.jobTitle}</span>}
            {c.preferred && <Badge variant="secondary">Preferred</Badge>}
            {c.seesClient && <Badge variant="secondary">Sees this client</Badge>}
            {wantsMore && <Badge variant="secondary">Wants more hours</Badge>}
            {total > 1 && c.group !== 'cant' && (
              <Badge variant="outline">
                Fits {c.fitsDays} of {total} weeks
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
            <span>
              {hours(c.weekHours)} this week
              {c.minWeekHours !== null || c.maxWeekHours !== null ? ` (goal ${c.minWeekHours ?? 0}–${c.maxWeekHours ?? '∞'} h)` : ''}
            </span>
            {c.problems.map((p) => (
              <span key={p.kind} className={c.group === 'cant' ? '' : 'text-amber-700 dark:text-amber-400'}>
                {problemText(p, total, c.dyadWith)}
              </span>
            ))}
          </div>
        </div>
        {actions(c)}
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Slot Finder" description="Pick a time and a service to see who can take it." help={SLOT_FINDER_HELP.page} />
      {booking.sheet}

      <Card>
        <CardHeader className="max-md:px-4">
          <CardTitle>
            <HelpTarget help={SLOT_FINDER_HELP.slot}>The slot</HelpTarget>
          </CardTitle>
        </CardHeader>
        <CardContent className="max-md:px-4">
          {options.isError ? (
            <ErrorState message={options.error.message} onRetry={() => void options.refetch()} />
          ) : !options.data ? (
            <div className="grid gap-4 max-md:grid-cols-2 max-md:gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 7 }, (_, i) => (
                <Skeleton key={i} className="h-14" />
              ))}
            </div>
          ) : (
            <form
              className="grid gap-4 max-md:grid-cols-2 max-md:gap-3 sm:grid-cols-2 lg:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (canSearch) run();
              }}
            >
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-date`} className="max-md:flex max-md:min-h-7 max-md:items-center">
                  {form.weeks > 1 ? 'First day' : 'Day'}
                </Label>
                <Input id={`${ids}-date`} type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />
              </div>
              <div className="min-w-0 space-y-1.5">
                <HelpTarget help={SLOT_FINDER_HELP.repeat}>
                  <Label htmlFor={`${ids}-repeat`}>Repeat</Label>
                </HelpTarget>
                <Select value={String(form.weeks)} onValueChange={(v) => set({ weeks: Number(v) })}>
                  <SelectTrigger id={`${ids}-repeat`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REPEATS.map((w) => (
                      <SelectItem key={w} value={String(w)}>
                        {w === 1 ? 'Just this day' : `Every week for ${w} weeks`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-start`}>Start</Label>
                <TimeField
                  id={`${ids}-start`}
                  stepMinutes={15}
                  value={form.start}
                  onChange={(start) => set({ start })}
                  aria-invalid={!timesOk || offStep(form.start, 15) || undefined}
                  aria-describedby={!timesOk || !quarter ? `${ids}-time-error` : undefined}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-end`}>End</Label>
                <TimeField
                  id={`${ids}-end`}
                  stepMinutes={15}
                  value={form.end}
                  onChange={(end) => set({ end })}
                  aria-invalid={!timesOk || !quarter || undefined}
                  aria-describedby={!timesOk || !quarter ? `${ids}-time-error` : undefined}
                />
                {!timesOk ? (
                  <p id={`${ids}-time-error`} className="text-xs text-destructive">The end must be after the start.</p>
                ) : (
                  !quarter && <p id={`${ids}-time-error`} className="text-xs text-destructive">Use times on the quarter hour.</p>
                )}
              </div>
              <div className="min-w-0 space-y-1.5 max-md:col-span-2">
                <HelpTarget help={SLOT_FINDER_HELP.service}>
                  <Label htmlFor={`${ids}-service`}>Service</Label>
                </HelpTarget>
                <Combobox id={`${ids}-service`} value={form.serviceId} options={options.data.services} placeholder="Pick a service" onChange={(id) => set({ serviceId: id })} />
              </div>
              <div className="min-w-0 space-y-1.5 max-md:col-span-2">
                <HelpTarget help={SLOT_FINDER_HELP.location}>
                  <Label htmlFor={`${ids}-location`}>Location</Label>
                </HelpTarget>
                <Select value={form.location} onValueChange={(v) => set({ location: v })}>
                  <SelectTrigger id={`${ids}-location`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ANY}>Any</SelectItem>
                    {options.data.locations.map((l) => (
                      <SelectItem key={l.value} value={l.value}>
                        {l.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5 max-md:col-span-2">
                <HelpTarget help={SLOT_FINDER_HELP.client}>
                  <Label htmlFor={`${ids}-client`}>Client (optional)</Label>
                </HelpTarget>
                <div className="flex gap-2">
                  <div className="min-w-0 flex-1">
                    <Combobox id={`${ids}-client`} value={form.clientId} options={options.data.clients} placeholder="Any client" onChange={(id) => set({ clientId: id })} />
                  </div>
                  {form.clientId && (
                    <Button type="button" variant="ghost" size="sm" className="h-9" onClick={() => set({ clientId: '' })}>
                      Clear
                    </Button>
                  )}
                </div>
              </div>
              <div className="flex items-end max-md:col-span-2">
                <Button type="submit" className="w-full" disabled={!canSearch}>
                  <CalendarSearch aria-hidden="true" />
                  {search.isPending ? 'Finding…' : 'Find who can take it'}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {search.isError ? (
        <ErrorState message={search.error.message} onRetry={run} />
      ) : search.isPending ? (
        <div className="space-y-3">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : !result ? (
        <EmptyState icon={<CalendarSearch />} title="Pick a slot to start">
          Choose a day, a time and a service, then press Find. Add a client to check their therapists to avoid and their own time off.
        </EmptyState>
      ) : result.dates.length === 0 ? (
        <EmptyState icon={<CalendarOff />} title={result.closed.length === 1 ? 'The clinic is closed that day' : 'The clinic is closed on every day asked'}>
          {closedLine ?? 'There are no open days left in the range asked.'} Pick another day or time.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">
              {result.service.name}, {formatHm(asked!.start)}–{formatHm(asked!.end)},{' '}
              {result.dates.length > 1 ? `every ${weekdayFmt.format(new Date(`${result.dates[0]}T00:00:00`))} for ${result.dates.length} weeks from ${day(result.dates[0]!)}` : longDate.format(new Date(`${result.dates[0]}T00:00:00`))}
              {result.client ? ` · ${result.client.name}` : ''}
              {result.client && <OpenClientProfile clientId={result.client.id} name={result.client.name} className="ml-1 align-middle" />}
            </p>
            {closedLine && <p className="text-sm text-muted-foreground">{closedLine}</p>}
          </div>

          {result.noRoom.length > 0 && (
            <Alert>
              <AlertTitle>
                <HelpTarget help={SLOT_FINDER_HELP.noRoom}>No room free then</HelpTarget>
              </AlertTitle>
              <AlertDescription>
                Every room for this service at {options.data?.locations.find((l) => l.value === asked!.location)?.name ?? asked!.location} is full{result.dates.length > 1 && result.noRoom.length < result.dates.length ? `: ${result.noRoom.map(day).join(', ')}` : ''}. Pick another time or location.
              </AlertDescription>
            </Alert>
          )}

          {result.client && (!result.client.takesService || result.client.away.length > 0 || result.client.booked.length > 0 || result.client.outside.length > 0 || result.client.grouping.length > 0) && (
            <Alert>
              <AlertTitle>
                <HelpTarget help={SLOT_FINDER_HELP.clientNotes}>About the client</HelpTarget>
              </AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4">
                  {!result.client.takesService && <li>This isn’t one of the client’s services.</li>}
                  {result.client.away.length > 0 && (
                    <li>
                      Away {result.client.away.map((a) => `${day(a.date)} (${CLIENT_AWAY_REASON_LABELS[a.reason]})`).join(', ')}
                    </li>
                  )}
                  {result.client.outside.length > 0 && (
                    <li>
                      Outside when they can come{result.client.outside.length < result.dates.length ? `: ${result.client.outside.map(day).join(', ')}` : ''}
                    </li>
                  )}
                  {result.client.grouping.map((g) => (
                    <li key={g.text}>
                      {g.text}
                      {g.dates.length < result.dates.length ? `: ${g.dates.map(day).join(', ')}` : ''}
                    </li>
                  ))}
                  {result.client.booked.length > 0 && <li>Already has a session then: {result.client.booked.map(day).join(', ')}</li>}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          {result.candidates.length === 0 ? (
            <EmptyState icon={<SearchX />} title="No active therapists">
              There are no active staff to check.
            </EmptyState>
          ) : (
            groups.map((g) => (
              <Card key={g.group} className="gap-0 py-0">
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b px-4 py-3 [.border-b]:pb-3">
                  <CardTitle className="text-base">
                    <HelpTarget help={g.help}>
                      {g.title} ({g.list.length})
                    </HelpTarget>
                  </CardTitle>
                  {g.group === 'fits' && (
                    <span className="text-xs text-muted-foreground">
                      <HelpTarget help={SLOT_FINDER_HELP.hours}>Hours this week</HelpTarget>
                    </span>
                  )}
                  {g.group === 'cant' && g.list.length > 0 && (
                    <Button variant="ghost" size="sm" onClick={() => setShowCant((s) => !s)} aria-expanded={showCant}>
                      {showCant ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                      {showCant ? 'Hide' : 'Show'}
                    </Button>
                  )}
                </CardHeader>
                {(g.group !== 'cant' || showCant) && (
                  <CardContent className="p-0">
                    {g.list.length === 0 ? (
                      <p className="px-4 py-4 text-sm text-muted-foreground">{g.group === 'fits' ? 'No one is free with nothing in the way. Look at Almost fits.' : 'No one.'}</p>
                    ) : (
                      <ul className="divide-y">{g.list.map(row)}</ul>
                    )}
                  </CardContent>
                )}
              </Card>
            ))
          )}
        </div>
      )}
    </div>
  );
}
