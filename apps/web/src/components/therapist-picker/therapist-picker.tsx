import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Check, ChevronDown, ChevronRight, Loader2, Search, SearchX, UserRoundSearch, Users } from 'lucide-react';
import { toast } from 'sonner';
import {
  dyadRefusedText,
  SLOT_FINDER_MAX_WEEKS,
  SLOT_HARD_PROBLEMS,
  type AppointmentDetail,
  type DraftSessionUpdate,
  type DraftWeek,
  type EditOptions,
  type PickSession,
  type SessionCoverQuery,
  type SessionCoverResult,
  type SlotProblem,
  type SlotGroup,
  type TherapistPick,
  type TherapistPickQuery,
  type TherapistPickResult,
  type WeeklyFit,
} from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { detailQuery, hhmmOf, therapistChange } from '@/components/appointment-panel';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile, OpenStaffProfile } from '@/components/open-profile-button';
import { day, hours, problemText } from '@/components/slot-finder/problem-text';
import { EmptyState, ErrorState } from '@/components/states';
import { api } from '@/lib/api';
import { toInputDate } from '@/lib/date-ranges';
import { formatHm } from '@/lib/locations';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { PICKER_HELP } from './help';

/** The session in a form, as far as it's filled in; null until it has a day and a time. */
export type PickerSlot = TherapistPickQuery;

/** The session is part of a weekly schedule the family hasn't agreed to yet: said before another one is changed for it. */
const NotAgreed = createContext(false);

/** The days and times to check. A session past midnight is checked up to midnight. */
export function pickerTimes(starts: readonly (Date | null)[], minutes: number | null): Pick<PickerSlot, 'dates' | 'start' | 'end'> | null {
  const days = starts.filter((d): d is Date => !!d && !Number.isNaN(d.getTime()));
  const first = days[0];
  if (!first || !minutes || minutes < 1) return null;
  const end = new Date(first.getTime() + minutes * 60_000);
  return {
    dates: [...new Set(days.map(toInputDate))].slice(0, SLOT_FINDER_MAX_WEEKS),
    start: hhmmOf(first),
    end: toInputDate(end) === toInputDate(first) ? hhmmOf(end) : '24:00',
  };
}

function useDebounced<T>(value: T, ms: number): T {
  const [held, setHeld] = useState(value);
  const key = JSON.stringify(value);
  useEffect(() => {
    const t = setTimeout(() => setHeld(value), ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ms]);
  return held;
}

const pickQuery = (slot: PickerSlot | null, enabled: boolean) => ({
  queryKey: ['therapist-picker', 'who', slot],
  queryFn: () => api<TherapistPickResult>('/therapist-picker', { method: 'POST', body: slot }),
  enabled: enabled && !!slot,
  staleTime: 30_000,
});

const weekdayName = (d: string) => new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(`${d}T00:00:00`));
const time = (s: Pick<PickSession, 'start' | 'end'>) => `${formatHm(s.start)}–${formatHm(s.end)}`;
/** What they have then, in words. */
function sessionText(s: PickSession, days: number): string {
  const what = s.clientName ? `Has ${s.clientName}` : `Busy with ${s.serviceName ?? 'other work'}`;
  const kind = s.kind === 'draft' ? ' (draft)' : s.kind === 'recurring' ? (s.until ? ` (every week until ${day(s.until)})` : ' (every week)') : '';
  return `${what}, ${days > 1 && s.kind !== 'recurring' ? `${day(s.date)}, ` : ''}${time(s)}${kind}`;
}
/** Sessions named before "and N more". */
const SESSIONS_SHOWN = 3;
/** For a weekly session: how many people's one-off sessions are looked up without asking (each is a check of its own). */
const SORTED_AHEAD = 3;
/** People listed for a cover before "Show all". */
const COVERS_SHOWN = 6;

/**
 * Goes around a form's therapist dropdown: a button beside it opens every therapist in the order to
 * ask them, and a line under it says when the one picked already has a session then.
 */
export function TherapistPicker({
  slot,
  value,
  currentStaffId,
  about,
  canPick,
  watch,
  disabled,
  notAgreed = false,
  onPick,
  children,
}: {
  slot: PickerSlot | null;
  /** The therapist in the form. */
  value: string;
  /** Who has the session now, when the form changes one: they're free once it moves. */
  currentStaffId?: string | null;
  /** The client and service in the form, to say what is being filled. */
  about?: readonly (string | null | undefined)[];
  /** Whether the form's own dropdown would let them be picked. */
  canPick: (staffId: string) => boolean;
  /** Check the therapist in the form too (something about the session changed, or it's new). */
  watch: boolean;
  disabled?: boolean;
  /** A proposal's session: the family hasn't said yes yet. */
  notAgreed?: boolean;
  onPick: (staffId: string) => void;
  children: ReactNode;
}) {
  const plans = useCan('schedule.plan');
  const creates = useCan('appointments.create');
  const edits = useCan('appointments.edit');
  const seesStaff = useCan('staff.read');
  const allowed = seesStaff && (plans || creates || edits);
  const [open, setOpen] = useState<{ cover: string | null } | null>(null);
  // Typing a time changes the slot with every key.
  const settled = useDebounced(slot, 500);
  const check = useQuery(pickQuery(settled, allowed && watch && !!value && !disabled));
  const same = JSON.stringify(settled) === JSON.stringify(slot);
  const picked = watch && same ? check.data?.candidates.find((c) => c.staffId === value) : undefined;
  if (!allowed) return <>{children}</>;
  const busyWith = picked?.sessions.filter((s) => s.clientId) ?? [];
  return (
    <div className="space-y-1.5">
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">{children}</div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="outline" size="icon" className="shrink-0 text-primary" aria-label="See who is available" disabled={disabled} onClick={() => setOpen({ cover: null })}>
              <UserRoundSearch aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>See who is available</TooltipContent>
        </Tooltip>
      </div>
      {picked && busyWith.length > 0 && (
        <p className={cn('text-xs', picked.dyadWith ? 'text-muted-foreground' : 'text-warning')} role="status">
          {picked.name}: {sessionText(busyWith[0]!, slot?.weekly ? 2 : check.data!.dates.length).replace(/^Has/, 'has')}
          {busyWith.length > 1 ? ` and ${busyWith.length - 1} more` : ''}.{picked.dyadWith ? ' Could be a dyad.' : ''}{' '}
          <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setOpen({ cover: value })}>
            See who could cover it
          </Button>
        </p>
      )}
      {open && (
        <NotAgreed value={notAgreed}>
          <PickerDialog
            slot={slot}
            value={value}
            currentStaffId={currentStaffId ?? null}
            about={about}
            canPick={canPick}
            cover={open.cover}
            onPick={(id) => {
              onPick(id);
              setOpen(null);
            }}
            onClose={() => setOpen(null)}
          />
        </NotAgreed>
      )}
    </div>
  );
}

interface PickGroup {
  key: string;
  title: string;
  help: (typeof PICKER_HELP)[keyof typeof PICKER_HELP];
  none: string;
  has: (c: TherapistPick) => boolean;
}
const WEEKLY_GROUPS: PickGroup[] = [
  ...(
    [
      ['free', 'Free every week', PICKER_HELP.weeklyFree],
      ['sort', 'Free every week, once these are sorted out', PICKER_HELP.weeklySort],
      ['busy', 'Has another session every week', PICKER_HELP.weeklyBusy],
    ] as const
  ).map(([fit, title, help]) => ({ key: fit, title, help, none: 'Nobody is free every week with nothing in the way. The people below are the closest.', has: (c: TherapistPick) => c.weekly === (fit satisfies WeeklyFit) })),
  { key: 'almost', title: 'One thing in the way', help: PICKER_HELP.weeklyAlmost, none: 'No one.', has: (c) => !c.weekly && c.group === 'almost' },
  { key: 'cant', title: 'Not a good match', help: PICKER_HELP.cant, none: 'No one.', has: (c) => !c.weekly && c.group === 'cant' },
];
const DAY_GROUPS: { group: SlotGroup; title: string; help: (typeof PICKER_HELP)[keyof typeof PICKER_HELP]; none: string }[] = [
  { group: 'fits', title: 'Available', help: PICKER_HELP.available, none: 'Nobody is free with nothing in the way. The people below are the closest.' },
  { group: 'almost', title: 'One thing in the way', help: PICKER_HELP.almost, none: 'No one.' },
  { group: 'cant', title: 'Not a good match', help: PICKER_HELP.cant, none: 'No one.' },
];

function PickerDialog({
  slot,
  value,
  currentStaffId,
  about,
  canPick,
  cover,
  onPick,
  onClose,
}: {
  slot: PickerSlot | null;
  value: string;
  currentStaffId: string | null;
  about?: readonly (string | null | undefined)[];
  canPick: (staffId: string) => boolean;
  /** Open with who could cover this therapist's session. */
  cover: string | null;
  onPick: (staffId: string) => void;
  onClose: () => void;
}) {
  const who = useQuery(pickQuery(slot, true));
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(cover);
  const r = who.data;
  const wanted = search.trim().toLowerCase();
  const shown = useMemo(() => (r?.candidates ?? []).filter((c) => !wanted || c.name.toLowerCase().includes(wanted)), [r, wanted]);
  const when = slot && `${slot.weekly ? `Every ${weekdayName(slot.dates[0]!)} from ${day(slot.dates[0]!)}` : slot.dates.length > 1 ? `${slot.dates.length} days from ${day(slot.dates[0]!)}` : day(slot.dates[0]!)}, ${formatHm(slot.start)}–${formatHm(slot.end)}`;
  const weekly = !!slot?.weekly;
  const groups: PickGroup[] = weekly ? WEEKLY_GROUPS : DAY_GROUPS.map(({ group, ...g }) => ({ ...g, key: group, has: (c: TherapistPick) => c.group === group }));
  const sortFirst = (r?.candidates ?? []).filter((c) => c.weekly === 'sort').slice(0, SORTED_AHEAD).map((c) => c.staffId);
  const missing = r && [...(r.clientChecked ? [] : ['client']), ...(r.serviceChecked ? [] : ['service'])];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="flex max-h-[90dvh] flex-col gap-3 overflow-hidden sm:max-w-2xl"
        // Not the first ⓘ: its help would open over the list.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={PICKER_HELP.picker}>Pick a therapist</HelpTarget>
          </DialogTitle>
          <DialogDescription>{[when, ...(about ?? [])].filter(Boolean).join(' · ') || 'Best match first'}</DialogDescription>
        </DialogHeader>
        {!slot ? (
          <EmptyState icon={<SearchX />} title="Fill in the day and time first">
            Then this shows who is free, and what is in the way for everyone else.
          </EmptyState>
        ) : who.isError ? (
          <ErrorState message={who.error.message} onRetry={() => void who.refetch()} />
        ) : !r ? (
          <div className="space-y-3" aria-label="Checking who can take it">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : (
          <>
            <div className="relative">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input aria-label="Search therapists" placeholder="Search therapists…" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-1">
              {r.closed.length > 0 && (
                <Alert>
                  <AlertTitle>The clinic is closed</AlertTitle>
                  <AlertDescription>
                    {r.closed.map((c) => `${day(c.date)} (${c.name})`).join(', ')}
                    {r.closed.some((c) => r.dates.includes(c.date)) ? '.' : ': not counted below.'}
                  </AlertDescription>
                </Alert>
              )}
              {weekly && r.bookedUntil && (
                <p className="text-xs text-muted-foreground">
                  Hours, time off and limits are checked for {r.dates.length === 1 ? 'the first week' : `the first ${r.dates.length} weeks`}, and sessions already booked until {day(r.bookedUntil)}.
                </p>
              )}
              {missing!.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  No {missing!.join(' or ')} to check yet, so {missing!.includes('service') ? 'who offers it' : ''}
                  {missing!.length > 1 ? ' and ' : ''}
                  {missing!.includes('client') ? 'who suits them' : ''} isn’t counted.
                </p>
              )}
              {r.candidates.length === 0 ? (
                <EmptyState icon={<SearchX />} title="No active therapists">
                  There are no active staff to check.
                </EmptyState>
              ) : shown.length === 0 ? (
                <EmptyState icon={<SearchX />} title="No match">
                  No therapist has that name.
                </EmptyState>
              ) : (
                groups.map((g, at) => {
                  const list = shown.filter(g.has);
                  // While searching, only the groups with someone in them.
                  if (!list.length && (wanted || at > 0)) return null;
                  return (
                    <section key={g.key} aria-label={g.title}>
                      <h3 className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">
                        {at === 0 && <Check className="size-4 text-success" aria-hidden="true" />}
                        <HelpTarget help={g.help}>
                          {g.title} ({list.length})
                        </HelpTarget>
                        {at === 0 && (
                          <span className="ml-auto text-xs font-normal text-muted-foreground">
                            <HelpTarget help={PICKER_HELP.hours}>Hours this week</HelpTarget>
                          </span>
                        )}
                      </h3>
                      {list.length === 0 ? (
                        <p className="rounded-md border px-3 py-2.5 text-sm text-muted-foreground">{g.none}</p>
                      ) : (
                        <ul className="divide-y rounded-md border">
                          {list.map((c) => (
                            <Person
                              key={c.staffId}
                              c={c}
                              days={r.dates.length}
                              weekly={weekly}
                              toSort={sortFirst.includes(c.staffId) || (c.weekly === 'sort' && c.staffId === value) ? slot : undefined}
                              picked={c.staffId === value}
                              badge={c.staffId === currentStaffId ? 'Has this session now' : undefined}
                              action={
                                c.staffId === value ? (
                                  <span className="text-xs text-muted-foreground">Picked</span>
                                ) : canPick(c.staffId) && !c.problems.some((p) => p.kind === 'excluded' || p.kind === 'gender_rule') ? (
                                  <Button type="button" size="sm" variant={at === 0 ? 'default' : 'outline'} aria-label={`Choose ${c.name}`} onClick={() => onPick(c.staffId)}>
                                    Choose
                                  </Button>
                                ) : (
                                  <span className="text-xs text-muted-foreground">Can’t be picked</span>
                                )
                              }
                            >
                              {/* Freeing them is no use when something else rules them out. */}
                              {c.sessions.some((s) => s.clientId) && !c.problems.some((p) => SLOT_HARD_PROBLEMS.includes(p.kind) && !p.dates.length) && (
                                <Covers c={c} slot={slot} currentStaffId={currentStaffId} open={open === c.staffId} onToggle={() => setOpen((o) => (o === c.staffId ? null : c.staffId))} />
                              )}
                            </Person>
                          ))}
                        </ul>
                      )}
                    </section>
                  );
                })
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** One therapist: who they are to this client, their hours, and what is in the way. */
function Person({
  c,
  days,
  weekly,
  toSort,
  picked,
  badge,
  action,
  children,
}: {
  c: TherapistPick;
  days: number;
  /** For a session that repeats every week. */
  weekly?: boolean;
  /** The session in the form: say who could take each session in the way. */
  toSort?: PickerSlot;
  picked?: boolean; badge?: string;
  action: ReactNode;
  children?: ReactNode;
}) {
  const wantsMore = c.minWeekHours !== null && c.weekHours < c.minWeekHours;
  const others = c.problems.filter((p) => p.kind !== 'booked');
  const more = c.sessions.length - SESSIONS_SHOWN;
  return (
    <li className={cn('px-3 py-2.5', picked && 'bg-primary/5')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-medium">{c.name}</span>
            <OpenStaffProfile staffId={c.staffId} name={c.name} />
            {badge && <Badge variant="outline">{badge}</Badge>}
            {c.preferred && <Badge variant="secondary">Preferred</Badge>}
            {c.seesClient && <Badge variant="secondary">Sees this client</Badge>}
            {c.coveredBefore && <Badge variant="secondary">Covered them before</Badge>}
            {wantsMore && <Badge variant="secondary">Wants more hours</Badge>}
            {days > 1 && c.fitsDays > 0 && c.fitsDays < days && (
              <Badge variant="outline">
                Free {c.fitsDays} of {weekly ? `the first ${days} weeks` : `${days} days`}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            <span>
              {hours(c.weekHours)}
              {c.minWeekHours !== null || c.maxWeekHours !== null ? ` (goal ${c.minWeekHours ?? 0}–${c.maxWeekHours ?? '∞'} h)` : ''}
            </span>
            {c.sessions.slice(0, SESSIONS_SHOWN).map((s) => (
              <span key={s.id} className={cn('text-warning', toSort && 'basis-full')}>
                {sessionText(s, weekly ? 2 : days)}
                {toSort && s.clientId && <WhoCould s={s} slot={toSort} />}
              </span>
            ))}
            {more > 0 && <span className="text-warning">and {more} more</span>}
            {c.dyadWith && (
              <span className="flex items-center gap-1 font-medium text-foreground">
                <Users className="size-3.5" aria-hidden="true" />
                Could be a dyad with {c.dyadWith.clientName}
              </span>
            )}
            {c.dyadRefused.length > 0 && <span>{dyadRefusedText(c.dyadRefused)}</span>}
            {others.map((p) => (
              <span key={p.kind} className="text-warning">
                {problemText(p, days)}
                {c.weekly === 'sort' && p.kind === 'time_off' && <span className="text-muted-foreground"> (find cover for the new session then)</span>}
              </span>
            ))}
          </div>
        </div>
        <div className="shrink-0">{action}</div>
      </div>
      {children}
    </li>
  );
}

/** Short: whether somebody else could take a session that is in the way. */
function WhoCould({ s, slot }: { s: PickSession; slot: PickerSlot }) {
  const covers = useQuery(coverQuery(s, slot));
  const r = covers.data;
  if (covers.isError) return <span className="text-muted-foreground"> · couldn’t check who could take it</span>;
  if (!r) return <span className="text-muted-foreground"> · checking who could take it…</span>;
  const free = r.candidates.filter((c) => c.group === 'fits').map((c) => c.name);
  return free.length ? (
    <span className="text-foreground"> · {namesText(free)} could take it</span>
  ) : (
    <span className="text-muted-foreground"> · nobody is free to take it: move it, or start later</span>
  );
}
const namesText = (names: string[]) => (names.length > 2 ? `${names[0]}, ${names[1]} or ${names.length - 2} more` : names.join(' or '));

const monthDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const shortDay = (d: string) => monthDay.format(new Date(`${d}T00:00:00`));
/** "Jan 11", "Jan 11 and Feb 1", "Jan 11 and 2 more days". Said after the weekday. */
export const daysText = (days: readonly string[]) => (days.length > 2 ? `${shortDay(days[0]!)} and ${days.length - 1} more days` : days.map(shortDay).join(' and '));

/**
 * Outside the list: a therapist who is free every week except a few single days, what each is, who
 * could take the session that day, and the button that gives it to them.
 */
export function DaysToSort({ name, days, sessions, problems, slot, notAgreed = false }: { name: string; days: readonly string[]; sessions: readonly PickSession[]; problems: readonly SlotProblem[]; slot: PickerSlot; notAgreed?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const seesStaff = useCan('staff.read');
  return (
    <NotAgreed value={notAgreed}>
      <div className="space-y-1.5 text-xs">
        <p className="text-sm">
          <span className="font-medium">{name}</span> is free every {weekdayName(slot.dates[0]!)} except {daysText(days)}.
        </p>
        <ul className="space-y-1.5">
          {sessions.map((s) => (
            <li key={s.id} className="space-y-1">
              <p className="text-warning">
                {sessionText(s, 2)}
                {seesStaff && s.clientId && <WhoCould s={s} slot={slot} />}
              </p>
              {seesStaff && s.clientId && (
                <>
                  <Button type="button" variant="ghost" size="sm" className="-ml-2 h-7 px-2 text-xs text-primary" aria-expanded={open === s.id} onClick={() => setOpen((o) => (o === s.id ? null : s.id))}>
                    {open === s.id ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                    Who could take {s.clientName}’s session?
                  </Button>
                  {open === s.id && <CoverList s={s} freeing={name} slot={slot} currentStaffId={null} />}
                </>
              )}
            </li>
          ))}
          {problems
            .filter((p) => p.kind !== 'booked')
            .map((p) => (
              <li key={p.kind} className="text-warning">
                {problemText(p, Infinity)}
                {p.kind === 'time_off' && <span className="text-muted-foreground"> · find cover for the new session then</span>}
              </li>
            ))}
        </ul>
      </div>
    </NotAgreed>
  );
}

/** What to do about a session in the way of one that will repeat every week. */
function nextStep(s: PickSession, freeing: string, free: string[]): string {
  if (s.kind === 'recurring' && s.until)
    return `It ends on ${day(s.until)}: start the new weekly session after that${free.length ? `, or ${namesText(free)} could take it until then` : ''}.`;
  if (s.kind === 'recurring')
    return free.length
      ? `${namesText(free)} could take it over every week. Then ${freeing} is free for good.`
      : `Nobody else is free for it every week. Pick another therapist, or another day or time.`;
  return free.length
    ? `This one day only: ${namesText(free)} could take it.`
    : `This one day only, and nobody else is free for it. Move it to another time, or start the new weekly session after ${day(s.date)}.`;
}

/** The sessions a busy therapist has then, and who could take each. */
function Covers({ c, slot, currentStaffId, open, onToggle }: { c: TherapistPick; slot: PickerSlot; currentStaffId: string | null; open: boolean; onToggle: () => void }) {
  const sessions = c.sessions.filter((s) => s.clientId);
  return (
    <div className="mt-1.5">
      <Button type="button" variant="ghost" size="sm" className="-ml-2 h-7 px-2 text-xs text-primary" aria-expanded={open} onClick={onToggle}>
        {open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
        {c.weekly ? 'What to do about' : 'Who could cover'} {sessions.length === 1 ? `${sessions[0]!.clientName}’s session` : `their ${sessions.length} sessions`}?
      </Button>
      {open && (
        <div className="mt-1 space-y-3">
          {sessions.map((s) => (
            <CoverList key={s.id} s={s} freeing={c.name} slot={slot} currentStaffId={currentStaffId} />
          ))}
        </div>
      )}
    </div>
  );
}

const ignoreOf = (slot: PickerSlot) => ({ ...(slot.entryId ? { entryId: slot.entryId } : {}), ...(slot.draftId ? { draftId: slot.draftId } : {}), ...(slot.standingId ? { standingId: slot.standingId } : {}) });
const weekdayOf = (d: string) => new Date(`${d}T00:00:00`).getDay();

const coverQuery = (s: PickSession, slot: PickerSlot) => {
  const ignore = ignoreOf(slot);
  // A recurring one is in the way on its own weekday only. One that starts after the days checked: its first day.
  const weeks = slot.dates.filter((d) => d >= s.date && (!s.until || d <= s.until) && weekdayOf(d) === weekdayOf(s.date));
  const body: SessionCoverQuery = {
    kind: s.kind,
    id: s.id,
    dates: s.kind === 'recurring' && weeks.length ? weeks : [s.date],
    ...(Object.keys(ignore).length ? { ignore } : {}),
  };
  return {
    queryKey: ['therapist-picker', 'cover', body],
    queryFn: () => api<SessionCoverResult>('/therapist-picker/cover', { method: 'POST', body }),
    staleTime: 30_000,
  };
};

function CoverList({ s, freeing, slot, currentStaffId }: { s: PickSession; freeing: string; slot: PickerSlot; currentStaffId: string | null }) {
  const [all, setAll] = useState(false);
  const notAgreed = useContext(NotAgreed);
  const ignore = ignoreOf(slot);
  const covers = useQuery(coverQuery(s, slot));
  const plans = useCan('schedule.plan');
  const creates = useCan('appointments.create');
  const edits = useCan('appointments.edit');
  const deletes = useCan('appointments.delete');
  const canGive = s.kind === 'draft' ? plans : s.kind === 'booked' && creates && edits && deletes;
  const give = useGiveSession(s);
  const r = covers.data;
  const list = r?.candidates ?? [];
  const freePeople = list.filter((c) => c.group === 'fits').map((c) => c.name);
  const free = freePeople.length;
  return (
    <div className="rounded-md border bg-muted/30">
      <div className="space-y-1 border-b px-3 py-2 text-xs">
        <p className="flex flex-wrap items-center gap-1.5">
          <HelpTarget help={PICKER_HELP.cover}>
            <span className="font-medium">
              {s.clientName}, {s.kind === 'recurring' ? 'every week' : day(s.date)}, {time(s)}
            </span>
          </HelpTarget>
          <OpenClientProfile clientId={s.clientId} name={s.clientName ?? ''} tab={s.kind === 'recurring' ? 'recurring' : undefined} />
          {s.serviceName && <span className="text-muted-foreground">{s.serviceName}</span>}
        </p>
        {slot.weekly && r && <p className="font-medium">{nextStep(s, freeing, freePeople)}</p>}
        {r?.notice && <p className="text-warning">This family wants to hear before a session is changed.</p>}
        {s.kind === 'recurring' && <p className="text-muted-foreground">It repeats every week: change its therapist on the client’s profile, under Recurring sessions.</p>}
      </div>
      {covers.isError ? (
        <div className="p-3">
          <ErrorState message={covers.error.message} onRetry={() => void covers.refetch()} />
        </div>
      ) : !r ? (
        <div className="space-y-2 p-3">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : (
        <>
          {r.keptOnly ? (
            <p className="px-3 py-2.5 text-xs text-muted-foreground">{r.keptOnly.length ? `The family keeps their therapist. Only ${r.keptOnly.join(', ')} could take it.` : 'The family keeps this therapist, so nobody else covers.'}</p>
          ) : (
            !free && <p className="px-3 py-2.5 text-xs text-muted-foreground">Nobody is free for it with nothing in the way.{list.length ? ' These come closest.' : ''}</p>
          )}
          {list.length > 0 && (
            <ul className={cn('divide-y', (!free || r.keptOnly) && 'border-t')}>
              {(all ? list : list.slice(0, COVERS_SHOWN)).map((c) => (
                <Person
                  key={c.staffId}
                  c={c}
                  days={r.dates.length}
                  badge={c.staffId === currentStaffId && c.group === 'fits' ? `Swap with ${freeing}` : undefined}
                  action={
                    canGive ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={give.isPending}
                        aria-label={`Give ${s.clientName}’s session to ${c.name}`}
                        onClick={() => {
                          const swap = c.staffId === currentStaffId && Object.keys(ignore).length > 0;
                          const warnings = c.dyadWith ? [`They would have both clients (a dyad with ${c.dyadWith.clientName})`] : [...c.sessions.map((x) => sessionText(x, 1)), ...c.problems.filter((p) => p.kind !== 'booked').map((p) => problemText(p, 1))];
                          const lines = [
                            `Give ${s.clientName}’s session (${day(s.date)}, ${time(s)}) to ${c.name}?`,
                            ...(warnings.length ? [`To check: ${warnings.join('. ')}.`] : []),
                            ...(r.notice ? ['This family wants to hear before a session is changed.'] : []),
                            ...(notAgreed ? ['The family hasn’t agreed to this schedule yet. You can also do this once they say yes.'] : []),
                            ...(swap ? [`They also have the session you’re changing, until you give it to ${freeing} and save.`] : []),
                            s.kind === 'draft' ? 'This changes the draft now.' : 'This is saved to Clockify now.',
                          ];
                          if (window.confirm(lines.join('\n\n'))) give.mutate({ staffId: c.staffId, name: c.name, from: r.session.staffId });
                        }}
                      >
                        {give.isPending && give.variables.staffId === c.staffId ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ArrowLeftRight aria-hidden="true" />}
                        Give it to them
                      </Button>
                    ) : null
                  }
                />
              ))}
            </ul>
          )}
          {((!all && list.length > COVERS_SHOWN) || (r.cantCount > 0 && !r.keptOnly)) && (
            <div className="flex flex-wrap items-center gap-2 border-t px-3 py-1.5 text-xs text-muted-foreground">
              {!all && list.length > COVERS_SHOWN && (
                <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setAll(true)}>
                  Show all {list.length}
                </Button>
              )}
              {r.cantCount > 0 && !r.keptOnly && <span>{r.cantCount} more can’t take it.</span>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Gives a session in the way to somebody else, through the same routes as its own form. That one only, not its series. */
function useGiveSession(s: PickSession) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ staffId, from }: { staffId: string; name: string; from: string }) => {
      if (s.kind === 'draft') {
        const url = `/schedule/weeks/${s.weekStart}`;
        const d = (await api<DraftWeek>(url)).sessions.find((x) => x.id === s.id);
        if (!d) throw new Error('This draft session is no longer there. Look again.');
        const body: DraftSessionUpdate = { serviceId: d.serviceId, staffId, date: d.date, start: d.start, minutes: d.minutes, location: d.location, room: d.room, scope: 'week' };
        const next = await api<DraftWeek>(`${url}/sessions/${s.id}`, { method: 'PUT', body });
        queryClient.setQueryData(['draft-week', s.weekStart], next);
        return;
      }
      const a = await api<AppointmentDetail>(`/appointments/${s.id}`);
      const options = await api<EditOptions>(`/appointments/edit-options?workspaceId=${encodeURIComponent(a.workspaceId)}`);
      const body = therapistChange(a, staffId, from, options.typesOn);
      if (!body) throw new Error('This session can’t be given to someone else here. Open it to change it.');
      const saved = await api<AppointmentDetail>(`/appointments/${s.id}`, { method: 'PATCH', body });
      queryClient.setQueryData(detailQuery(saved.id).queryKey, saved);
    },
    onSuccess: (_, { name }) => toast.success(`${s.clientName}’s session is ${name}’s now`),
    onError: (e: Error) => toast.error(e.message),
    // Also after an error: what was shown may be out of date.
    onSettled: (_, failed) => {
      // Once given away it isn't in the way (a booked one has a new id): don't look it up again while it's still on screen.
      const given = (key: readonly unknown[]) => !failed && key[1] === 'cover' && (key[2] as SessionCoverQuery).id === s.id;
      void queryClient.invalidateQueries({ queryKey: ['therapist-picker'], predicate: (q) => !given(q.queryKey) });
      void queryClient.invalidateQueries({ queryKey: ['therapist-picker'], predicate: (q) => given(q.queryKey), refetchType: 'none' });
      for (const key of ['calendar', 'draft-weeks', 'draft-week', 'standing-sessions', 'staff-availability', 'proposal-slot', 'proposal', 'proposal-accept-check']) void queryClient.invalidateQueries({ queryKey: [key] });
      void queryClient.invalidateQueries({ queryKey: ['appointments'], predicate: (q) => q.queryKey[1] !== 'detail' });
    },
  });
}
