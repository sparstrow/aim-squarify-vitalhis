import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { CalendarCheck, CalendarClock, Loader2, Pencil, Plus, Repeat, Target, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  GOAL_NOTE_MAX,
  clientGoalInputSchema,
  goalText,
  type AgreedSchedule,
  type ClientGoal,
  type ClientGoalInput,
  type GoalUnit,
  type StandingSession,
  perWeeks, type RepeatWeeks,
} from '@vitalhis/shared';
import { RepeatsSelect } from '@/components/schedule/repeats-field';
import { PastStandingSwitch, StandingForm, StandingList, StandingTally, StandingWarningsBadge } from '@/components/schedule/standing-sessions';
import { ClientAvailabilitySection } from '@/components/schedule/client-availability';
import { ClientTimeOffSection } from '@/components/schedule/client-time-off';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/states';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { useCanTouchMade, useMadePrompt } from '@/components/made-sessions-dialog';
import { cn } from '@/lib/utils';
import { Combobox } from '@/components/appointment-panel';
import { DurationField } from '@/components/duration-field';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';

/**
 * A client's agreed schedule: the weekly goal per discipline settled with the family (hours or sessions
 * a week, and the agreed session length). Kept in VitalHIS only. Needs `schedule.plan`.
 */

export const agreedScheduleKey = (clientId: string) => ['agreed-schedule', clientId] as const;

/**
 * Keep a saved agreed schedule, and read the client and the Clients table again: goals, standing
 * sessions, availability and locations decide what counts as missing on them.
 */
export function saveAgreedSchedule(qc: QueryClient, clientId: string, next: AgreedSchedule) {
  qc.setQueryData(agreedScheduleKey(clientId), next);
  void qc.invalidateQueries({ queryKey: ['clients'] });
  // Its sessions are where the services are.
  void qc.invalidateQueries({ queryKey: ['proposal', clientId] });
}

const today = () => format(new Date(), 'yyyy-MM-dd');
const dateText = (iso: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${iso}T00:00:00`));
export const goalDates = (g: Pick<ClientGoal, 'startsOn' | 'endsOn'>) => (g.endsOn ? `${dateText(g.startsOn)} – ${dateText(g.endsOn)}` : `From ${dateText(g.startsOn)}`);
const dayBefore = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() - 1);
  return format(d, 'yyyy-MM-dd');
};

/** Goals ended before today are "past"; the rest (current or starting later) are shown first. */
const isPast = (g: ClientGoal, on: string) => g.endsOn !== null && g.endsOn < on;

export function useAgreedScheduleQuery(clientId: string | null) {
  return useQuery({
    queryKey: agreedScheduleKey(clientId ?? ''),
    queryFn: () => api<AgreedSchedule>(`/clients/${clientId}/agreed-schedule`),
    enabled: !!clientId,
  });
}

/** Open the agreed schedule of a client in a side sheet. `sheet` must be rendered by the caller. */
export function useAgreedSchedule(opts: { defaultFrom?: string } = {}): { open: (client: { id: string; name: string }) => void; sheet: ReactNode } {
  const [client, setClient] = useState<{ id: string; name: string } | null>(null);
  return {
    open: setClient,
    sheet: <AgreedScheduleSheet client={client} defaultFrom={opts.defaultFrom} onClose={() => setClient(null)} />,
  };
}

function AgreedScheduleSheet({ client, defaultFrom, onClose }: { client: { id: string; name: string } | null; defaultFrom?: string; onClose: () => void }) {
  return (
    <Sheet open={!!client} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md">
        <SheetHeader className="flex-row items-center gap-3 pr-12">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden="true">
            <Target className="size-4" />
          </span>
          <div className="min-w-0">
            <SheetTitle className="truncate">{client?.name ?? 'Agreed schedule'}</SheetTitle>
            <SheetDescription>Agreed schedule: the weekly goal per discipline, and the recurring sessions that book it.</SheetDescription>
          </div>
        </SheetHeader>
        {client && <AgreedScheduleBody key={client.id} clientId={client.id} defaultFrom={defaultFrom} />}
      </SheetContent>
    </Sheet>
  );
}

/** Remove a goal entered by mistake. */
export function useRemoveGoal(clientId: string, onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (goal: ClientGoal) => api<AgreedSchedule>(`/clients/${clientId}/goals/${goal.id}`, { method: 'DELETE' }),
    onSuccess: (next) => {
      saveAgreedSchedule(queryClient, clientId, next);
      void queryClient.invalidateQueries({ queryKey: ['week-goals'] });
      toast.success('Goal removed');
      onDone?.();
    },
    onError: (err) => toast.error(err.message),
  });
}
export const confirmRemoveGoal = () => window.confirm('Remove this goal? Use an end date instead if the agreement just changed.');

/** The client's goals that haven't ended, and the ones that have. */
export function splitGoals(goals: readonly ClientGoal[]) {
  const on = today();
  return { current: goals.filter((g) => !isPast(g, on)), past: goals.filter((g) => isPast(g, on)) };
}
export const isUpcoming = (g: ClientGoal) => g.startsOn > today();

type Editing = { mode: 'add' } | { mode: 'edit'; goal: ClientGoal } | { mode: 'add-standing' } | { mode: 'edit-standing'; standing: StandingSession } | null;

/**
 * The whole agreed schedule in one column (the side sheet), or, with `part`, one half of it in cards
 * (tabs of the profile): `plan` is `top` (Goals and Services: the services and their weekly goals);
 * `recurring` is the standing sessions, as a list or as the `calendar` given, with `tools` beside its buttons;
 * `availability` is when the client can come; `timeoff` the days they're away.
 * Goals and standing sessions are added and changed in a pop-up.
 */
export type AgreedPart = 'plan' | 'recurring' | 'availability' | 'timeoff';

export function AgreedScheduleBody({ clientId, defaultFrom, part, top, tools, calendar }: { clientId: string; defaultFrom?: string; part?: AgreedPart; top?: ReactNode; tools?: ReactNode; calendar?: ReactNode }) {
  const canPlan = useCan('schedule.plan');
  const query = useAgreedScheduleQuery(canPlan ? clientId : null);
  const [editing, setEditing] = useState<Editing>(null);
  const [showPast, setShowPast] = useState(false);
  const [showPastStanding, setShowPastStanding] = useState(false);
  const queryClient = useQueryClient();

  const remove = useRemoveGoal(clientId);
  const canDeleteMade = useCanTouchMade('delete');
  const madePrompt = useMadePrompt();
  const removeStanding = useMutation({
    mutationFn: (row: StandingSession) => api<AgreedSchedule>(`/clients/${clientId}/standing-sessions/${row.id}`, { method: 'DELETE' }),
    onSuccess: (next, removed) => {
      saveAgreedSchedule(queryClient, clientId, next);
      void queryClient.invalidateQueries({ queryKey: ['standing-sessions'] });
      toast.success('Recurring session removed');
      // Sessions already made from it stay in Clockify unless the person deletes them too.
      if (canDeleteMade && removed) madePrompt.ask({ standingSessionIds: [removed.id], from: today(), mode: 'delete' });
    },
    onError: (err) => toast.error(err.message),
  });

  if (!canPlan) return <div className="p-4"><EmptyState title="You don’t have access to agreed schedules">Ask an owner or admin if you need it.</EmptyState></div>;
  if (query.isError) return <div className="p-4"><ErrorState message={query.error.message} onRetry={() => void query.refetch()} /></div>;
  if (!query.data) {
    return (
      <div className="space-y-3 p-4" aria-label="Loading agreed schedule">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  const data = query.data;
  const close = () => setEditing(null);
  const goalMode = editing?.mode === 'add' || editing?.mode === 'edit';
  const form = editing && goalMode ? (
    <GoalDialog clientId={clientId} schedule={data} goal={editing.mode === 'edit' ? editing.goal : null} defaultFrom={defaultFrom} onClose={close} />
  ) : editing && (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="px-6 pt-6 pb-1 max-md:px-4 max-md:pt-4">
          <DialogTitle>{editing.mode === 'edit-standing' ? 'Change the recurring session' : 'Add a recurring session'}</DialogTitle>
          <DialogDescription>A session that repeats at the same time.</DialogDescription>
        </DialogHeader>
        <StandingForm
          inDialog
          clientId={clientId}
          schedule={data}
          standing={editing.mode === 'edit-standing' ? editing.standing : null}
          onSaved={(next) => {
            saveAgreedSchedule(queryClient, clientId, next);
            void queryClient.invalidateQueries({ queryKey: ['standing-sessions'] });
          }}
          onDone={close}
        />
      </DialogContent>
    </Dialog>
  );

  const { current, past } = splitGoals(data.goals);

  const onSaved = (next: AgreedSchedule) => saveAgreedSchedule(queryClient, clientId, next);
  const goals = (
    <section className="space-y-3" aria-labelledby={`${clientId}-goals`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${clientId}-goals`} className="flex items-center gap-2 text-sm font-medium">
          <Target className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={SCHEDULE_HELP.weeklyGoals}>Goals</HelpTarget>
        </h3>
        <Button variant="outline" size="sm" className="h-7" data-fill="goal" onClick={() => setEditing({ mode: 'add' })}>
          <Plus aria-hidden="true" />
          Add goal
        </Button>
      </div>
      {current.length === 0 ? (
        <EmptyState icon={<CalendarCheck />} title="No goals yet">
          Add the weekly goal agreed with the family for each discipline, in hours or sessions.
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {current.map((g) => (
            <GoalCard
              key={g.id}
              goal={g}
              standing={data.standing}
              upcoming={isUpcoming(g)}
              onEdit={() => setEditing({ mode: 'edit', goal: g })}
              onDelete={() => remove.mutate(g)}
              deleting={remove.isPending && remove.variables?.id === g.id}
            />
          ))}
        </ul>
      )}
      {past.length > 0 && (
        <div className="space-y-2">
          <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" onClick={() => setShowPast((v) => !v)} aria-expanded={showPast}>
            {showPast ? 'Hide' : 'Show'} past goals ({past.length})
          </Button>
          {showPast && (
            <ul className="space-y-2 opacity-75">
              {past.map((g) => (
                <GoalCard key={g.id} goal={g} onEdit={() => setEditing({ mode: 'edit', goal: g })} onDelete={() => remove.mutate(g)} deleting={remove.isPending && remove.variables?.id === g.id} />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
  const standing = (
    <section className={calendar ? 'flex min-h-0 flex-1 flex-col gap-3' : 'space-y-3'} aria-labelledby={`${clientId}-standing`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${clientId}-standing`} className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <Repeat className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={part ? SCHEDULE_HELP.clientRecurring : SCHEDULE_HELP.standingSessions}>Recurring sessions</HelpTarget>
          {/* The calendar's totals say it. */}
          {!calendar && <StandingWarningsBadge standing={data.standing} />}
        </h3>
        <div className="flex flex-wrap items-center gap-3">
          {!calendar && <PastStandingSwitch standing={data.standing} on={showPastStanding} onChange={setShowPastStanding} />}
          {tools}
          <Button variant="outline" size="sm" className="h-7" data-fill="standing" onClick={() => setEditing({ mode: 'add-standing' })} disabled={!data.services.length}>
            <Plus aria-hidden="true" />
            Add
          </Button>
        </div>
      </div>
      {calendar ?? (
        <StandingList
          schedule={data}
          showPast={showPastStanding}
          onEdit={(row) => setEditing({ mode: 'edit-standing', standing: row })}
          onDelete={(row) => removeStanding.mutate(row)}
          deletingId={removeStanding.isPending ? (removeStanding.variables?.id ?? null) : null}
        />
      )}
    </section>
  );
  const availability = <ClientAvailabilitySection clientId={clientId} schedule={data} onSaved={onSaved} />;
  const timeOff = <ClientTimeOffSection clientId={clientId} schedule={data} onSaved={onSaved} />;

  if (part) {
    const card = (node: ReactNode, key: string) => (
      <Card key={key}>
        <CardContent className="max-md:px-4">{node}</CardContent>
      </Card>
    );
    return (
      <div className={part === 'recurring' && calendar ? 'flex min-h-0 flex-1 flex-col' : 'space-y-4'}>
        {form}
        {madePrompt.element}
        {part === 'plan' ? (
          top
        ) : part === 'recurring' ? (
          calendar ? standing : card(standing, 'standing')
        ) : part === 'availability' ? (
          availability
        ) : (
          card(timeOff, 'time-off')
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {form}
      {madePrompt.element}
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
        {goals}
        {standing}
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <CalendarClock className="size-4 text-primary" aria-hidden="true" />
          Client availability
        </h3>
        {availability}
        {timeOff}
      </div>
    </div>
  );
}

export function GoalCard({
  goal,
  standing,
  upcoming,
  onEdit,
  onDelete,
  deleting,
}: {
  goal: ClientGoal;
  /** Current goals: tally the standing sessions against it. */
  standing?: readonly StandingSession[];
  upcoming?: boolean;
  onEdit: () => void;
  onDelete: () => void;
  deleting: boolean;
}) {
  return (
    <li className="rounded-lg border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            {goal.name}
            {upcoming && (
              <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                Upcoming
              </Badge>
            )}
          </p>
          <p className="text-sm">
            <HelpTarget help={SCHEDULE_HELP.sessionShape}>{goalText(goal)}{goal.sessionMinutes === null ? ' · any length' : ''}</HelpTarget>
          </p>
          <p className="text-xs text-muted-foreground">{goalDates(goal)}</p>
          {goal.note && <p className="text-xs text-muted-foreground italic">{goal.note}</p>}
          {standing && <StandingTally goal={goal} standing={standing} />}
        </div>
        <div className="flex shrink-0 gap-1">
          <Button variant="ghost" size="icon" className="size-8" onClick={onEdit} aria-label={`Edit the ${goal.name} goal`}>
            <Pencil aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground hover:text-destructive"
            disabled={deleting}
            onClick={() => confirmRemoveGoal() && onDelete()}
            aria-label={`Remove the ${goal.name} goal`}
          >
            {deleting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
          </Button>
        </div>
      </div>
    </li>
  );
}

/** What a client's goal can be for: each discipline the clinic offers, and each service of theirs that has none. */
function goalTargets(schedule: AgreedSchedule) {
  const out = new Map(schedule.disciplines.filter((d) => d.goal).map((d) => [d.id, { id: d.id, name: d.name, discipline: true }]));
  for (const s of schedule.services) {
    const id = s.disciplineId ?? s.id;
    out.set(id, { id, name: s.disciplineId ? (s.discipline ?? s.name) : s.name, discipline: !!s.disciplineId });
  }
  return [...out.values()].sort((a, b) => Number(b.discipline) - Number(a.discipline) || a.name.localeCompare(b.name));
}

/** Add a weekly goal (`goal` null), for `target` (a discipline, or a service with none) when it's known, or change one. */
export function GoalDialog({ clientId, schedule, goal, target, defaultFrom, onClose }: { clientId: string; schedule: AgreedSchedule; goal: ClientGoal | null; target?: string; defaultFrom?: string; onClose: () => void }) {
  // From a goal: agree a new amount from a date, which ends this one the day before.
  const [renew, setRenew] = useState(false);
  const editing = renew ? null : goal;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="px-6 pt-6 pb-1 max-md:px-4 max-md:pt-4">
          <DialogTitle>{editing ? 'Change the goal' : renew ? 'New goal from a date' : 'Add a goal'}</DialogTitle>
          <DialogDescription>How much therapy the family agreed to, wherever they have it.</DialogDescription>
        </DialogHeader>
        <GoalForm
          key={String(renew)}
          clientId={clientId}
          schedule={schedule}
          goal={editing}
          like={renew ? goal : null}
          target={goal ? targetOf(goal) : target}
          defaultFrom={defaultFrom}
          onRenew={editing && goalTargets(schedule).some((x) => x.id === targetOf(editing)) ? () => setRenew(true) : undefined}
          onDone={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

const targetOf = (g: ClientGoal) => g.disciplineId ?? g.serviceId ?? '';

function GoalForm({ clientId, schedule, goal, like, target: forTarget, defaultFrom, onRenew, onDone }: { clientId: string; schedule: AgreedSchedule; goal: ClientGoal | null; /** The goal a new one follows: starts with its unit and session length. */ like?: ClientGoal | null; target?: string; defaultFrom?: string; onRenew?: () => void; onDone: () => void }) {
  const queryClient = useQueryClient();
  const known = goalTargets(schedule);
  // What a goal is for may no longer be taken; keep it selectable while editing that goal.
  const targets = goal && !known.some((x) => x.id === targetOf(goal)) ? [...known, { id: targetOf(goal), name: goal.name, discipline: !!goal.disciplineId }] : known;
  const [target, setTarget] = useState(goal ? targetOf(goal) : (forTarget ?? (targets.length === 1 ? targets[0]!.id : '')));
  const byDiscipline = !!targets.find((x) => x.id === target)?.discipline;
  const [unit, setUnit] = useState<GoalUnit>((goal ?? like)?.unit ?? 'hours');
  const [amount, setAmount] = useState(goal ? String(goal.amount) : '');
  const [everyWeeks, setEveryWeeks] = useState<RepeatWeeks>((goal ?? like)?.everyWeeks ?? 1);
  const often = perWeeks(everyWeeks);
  const [length, setLength] = useState<number | null>((goal ?? like)?.sessionMinutes ?? null);
  const [startsOn, setStartsOn] = useState(goal?.startsOn ?? defaultFrom ?? today());
  const [endsOn, setEndsOn] = useState(goal?.endsOn ?? '');
  const [note, setNote] = useState(goal?.note ?? '');

  const body: ClientGoalInput = {
    disciplineId: byDiscipline ? target : null,
    serviceId: byDiscipline ? null : target,
    unit,
    amount: Number(amount),
    everyWeeks,
    sessionMinutes: length,
    startsOn,
    endsOn: endsOn || null,
    note: note.trim() || null,
  };
  const check = clientGoalInputSchema.safeParse(body);
  const amountBad = amount.trim() !== '' && !check.success && check.error.issues.some((i) => i.path[0] === 'amount');
  const lengthBad = check.success ? undefined : check.error.issues.find((i) => i.path[0] === 'sessionMinutes')?.message;
  const datesBad = !check.success && check.error.issues.some((i) => i.path[0] === 'endsOn');

  // Adding a goal for a discipline that has an ongoing one from earlier: that one ends the day before.
  const replaces =
    !goal && check.success
      ? schedule.goals.find((g) => targetOf(g) === target && g.startsOn < startsOn && (g.endsOn === null || g.endsOn >= startsOn) && (body.endsOn === null || (g.endsOn !== null && g.endsOn <= body.endsOn)))
      : undefined;

  const save = useMutation({
    mutationFn: () =>
      goal
        ? api<AgreedSchedule>(`/clients/${clientId}/goals/${goal.id}`, { method: 'PUT', body })
        : api<AgreedSchedule>(`/clients/${clientId}/goals`, { method: 'POST', body }),
    onSuccess: (next) => {
      saveAgreedSchedule(queryClient, clientId, next);
      void queryClient.invalidateQueries({ queryKey: ['week-goals'] });
      toast.success(goal ? 'Goal saved' : 'Goal added');
      onDone();
    },
  });
  const remove = useRemoveGoal(clientId, onDone);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (check.success && !save.isPending) save.mutate();
  };

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-4 max-md:px-4">
        {onRenew && (
          <p className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-xs">
            Did the family agree to a different amount from a date?
            <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={onRenew}>
              New goal from a date
            </Button>
          </p>
        )}
        <div className="space-y-2">
          <HelpTarget help={SCHEDULE_HELP.weeklyGoals}>
            <Label htmlFor="goal-for">Discipline</Label>
          </HelpTarget>
          <Combobox
            id="goal-for"
            value={target}
            options={targets}
            placeholder="Pick a discipline"
            searchPlaceholder="Search…"
            onChange={setTarget}
          />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm leading-none font-medium">Goal</legend>
          <div role="radiogroup" aria-label="Count the goal in" className="inline-flex rounded-lg border bg-muted/50 p-0.5">
            {(
              [
                ['hours', 'Hours'],
                ['sessions', 'Sessions'],
              ] as const
            ).map(([u, label]) => (
              <button
                key={u}
                type="button"
                role="radio"
                aria-checked={unit === u}
                onClick={() => setUnit(u)}
                className={cn(
                  'h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-9',
                  unit === u && 'bg-background text-foreground shadow-sm',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="goal-amount"
              type="number"
              inputMode="decimal"
              min={unit === 'hours' ? 0.25 : 1}
              step={unit === 'hours' ? 0.25 : 1}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-28"
              aria-label={`${unit === 'hours' ? 'Hours' : 'Sessions'} ${often}`}
              aria-invalid={amountBad || undefined}
            />
            <span className="text-sm text-muted-foreground">{unit === 'hours' ? 'hours' : 'sessions'}</span>
            <div className="w-40">
              <Label htmlFor="goal-every" className="sr-only">
                How often
              </Label>
              <RepeatsSelect id="goal-every" value={everyWeeks} onChange={setEveryWeeks} />
            </div>
          </div>
          {amountBad && <p className="text-xs text-destructive">{unit === 'hours' ? 'Use quarter hours, up to 80.' : 'Use a whole number, up to 40.'}</p>}
        </fieldset>

        <div className="space-y-2">
          <HelpTarget help={SCHEDULE_HELP.sessionShape}>
            <Label htmlFor="goal-length">Session length (optional)</Label>
          </HelpTarget>
          <DurationField
            id="goal-length"
            label="Session length"
            value={length}
            onChange={setLength}
            className="w-48 max-md:w-full"
            aria-invalid={!!lengthBad}
            aria-describedby={lengthBad ? 'goal-length-error' : undefined}
          />
          {lengthBad && <p id="goal-length-error" className="text-xs text-destructive">{lengthBad}</p>}
        </div>

        <div className="flex flex-wrap gap-4 max-md:grid max-md:grid-cols-1 max-md:gap-3">
          <div className="space-y-2">
            <Label htmlFor="goal-from">From</Label>
            <Input id="goal-from" type="date" required value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className="w-44 max-md:w-full" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="goal-until">Until (optional)</Label>
            <Input id="goal-until" type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} className="w-44 max-md:w-full" aria-invalid={datesBad || undefined} />
          </div>
        </div>
        {datesBad && <p className="text-xs text-destructive">The end date is before the start date.</p>}
        {replaces && (
          <p className="rounded-md bg-muted px-3 py-2 text-xs">
            The current {replaces.name} goal ({goalText(replaces)}) will end on {dateText(dayBefore(startsOn))}.
          </p>
        )}

        <div className="space-y-2">
          <Label htmlFor="goal-note">Note</Label>
          <Input id="goal-note" maxLength={GOAL_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Agreed at intake, renew in June" />
          <p className="text-xs text-muted-foreground">For the team. Never clinical details.</p>
        </div>

        {check.success && <p className="text-sm font-medium">{goalText({ ...body, everyWeeks })}</p>}
        {save.isError && (
          <p className="text-sm text-destructive" role="alert">
            {save.error.message}
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t px-6 py-4 max-md:px-4">
        {goal && (
          <Button type="button" variant="ghost" className="mr-auto text-destructive hover:text-destructive" disabled={save.isPending || remove.isPending} onClick={() => confirmRemoveGoal() && remove.mutate(goal)}>
            {remove.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
            Remove
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onDone} disabled={save.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={!check.success || save.isPending || remove.isPending}>
          {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          {goal ? 'Save goal' : 'Add goal'}
        </Button>
      </div>
    </form>
  );
}

/** Clients page details pane, under the services: how many recurring sessions, and the way into the agreed schedule. Only with schedule.plan. */
export function AgreedScheduleSection({ client }: { client: { id: string; name: string } }) {
  const canPlan = useCan('schedule.plan');
  const query = useAgreedScheduleQuery(canPlan ? client.id : null);
  const agreed = useAgreedSchedule();
  if (!canPlan) return null;
  const on = today();
  const standingNow = query.data?.standing.filter((x) => x.endsOn === null || x.endsOn >= on).length ?? 0;
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <Target className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={SCHEDULE_HELP.agreedSchedule}>Agreed schedule</HelpTarget>
        </h3>
        <Button variant="outline" size="sm" className="h-7" onClick={() => agreed.open(client)} disabled={!query.data}>
          Edit
        </Button>
      </div>
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <Skeleton className="h-5 w-full" aria-label="Loading agreed schedule" />
      ) : standingNow > 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          {standingNow} recurring {standingNow === 1 ? 'session' : 'sessions'}
          <StandingWarningsBadge standing={query.data.standing} />
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">No recurring sessions yet.</p>
      )}
      {agreed.sheet}
    </section>
  );
}
