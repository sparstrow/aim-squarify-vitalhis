import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { CalendarCheck2, ChevronDown, ChevronRight, UserRoundX } from 'lucide-react';
import { dyadRefusal, dyadRefusedText, NOTICE_TEXT, type CoverDyad, type CoverResult, type CoverSession, type CoverStaff, type CoverTimeOff, type SlotCandidate } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Combobox } from '@/components/appointment-panel';
import { COVER_HELP } from '@/components/cover/help';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { OpenClientProfile, OpenStaffProfile } from '@/components/open-profile-button';
import { hours, problemText } from '@/components/slot-finder/problem-text';
import { TimeOffDecisionDialog } from '@/components/time-off-sessions/decision-dialog';
import { otherWayNote, outcomeText, outcomeTone } from '@/components/time-off-sessions/text';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { api } from '@/lib/api';
import { toInputDate } from '@/lib/date-ranges';
import { formatHm } from '@/lib/locations';
import { someNames } from '@/lib/names';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

/**
 * Sick-day cover: pick who's out and the day, see each of their sessions and who could take it.
 * Read-only.
 */

const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const asDate = (iso: string) => new Date(`${iso}T00:00:00`);
const span = (s: { start: string; end: string }) => `${formatHm(s.start)}–${formatHm(s.end)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const offText = (t: CoverTimeOff) => [t.hours.length ? t.hours.map(span).join(', ') : 'all day', ...(t.status === 'pending' ? ['not approved yet'] : [])].join(', ');

function Candidate({ c, showProblems }: { c: SlotCandidate; showProblems?: boolean }) {
  const wantsMore = c.minWeekHours !== null && c.weekHours < c.minWeekHours;
  return (
    <li className="space-y-1 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{c.name}</span>
        <OpenStaffProfile staffId={c.staffId} name={c.name} className="-ml-1" />
        {c.jobTitle && <span className="text-sm text-muted-foreground">{c.jobTitle}</span>}
        {c.preferred && <Badge variant="secondary">Preferred</Badge>}
        {c.coveredBefore ? (
          <Badge variant="secondary">
            Covered them {c.coveredBefore.count === 1 ? 'once' : `${c.coveredBefore.count} times`}, last {shortDate.format(asDate(c.coveredBefore.lastOn))}
          </Badge>
        ) : (
          c.seesClient && <Badge variant="secondary">Sees this client</Badge>
        )}
        {c.cancelledThis && (
          <Badge variant="outline" className="border-warning/50 text-amber-800 dark:text-warning">
            Cancelled this session
          </Badge>
        )}
        {wantsMore && <Badge variant="secondary">Wants more hours</Badge>}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
        <span>
          {hours(c.weekHours)} this week
          {c.minWeekHours !== null || c.maxWeekHours !== null ? ` (goal ${c.minWeekHours ?? 0}–${c.maxWeekHours ?? '∞'} h)` : ''}
        </span>
        {showProblems &&
          c.problems.map((p) => (
            <span key={p.kind} className="text-amber-700 dark:text-amber-400">
              {problemText(p, 1)}
            </span>
          ))}
      </div>
    </li>
  );
}

function DyadOption({ d, session }: { d: CoverDyad; session: CoverSession }) {
  const withSpan = span({ start: d.withStart, end: d.withEnd });
  return (
    <li className="px-4 py-2.5 text-sm">
      {d.kind === 'join' ? (
        <>
          <span className="font-medium">{d.staffName}</span> takes {session.clientName} together with {d.withClientName} ({withSpan}).
        </>
      ) : (
        <>
          <span className="font-medium">{d.helperName}</span> takes {d.movedClientName} ({span({ start: d.movedStart, end: d.movedEnd })}) together with {d.withClientName} ({withSpan}), so{' '}
          <span className="font-medium">{d.staffName}</span> is free for {session.clientName}.{d.movedNotice && ` Tell ${d.movedClientName}’s family first.`}
        </>
      )}
    </li>
  );
}

/** What the client's flags mean for covering this session. */
function FlagNotes({ s }: { s: CoverSession }) {
  if (!s.notice && s.keptOnly === null && !s.siblingsThen.length) return null;
  return (
    <div className="space-y-0.5 text-sm text-amber-700 dark:text-amber-400">
      {s.siblingsThen.length > 0 && (
        <p>
          <HelpTarget help={COVER_HELP.siblings}>{`${s.siblingsThen.join(', ')} also comes that day`}</HelpTarget>
        </p>
      )}
      {s.notice && (
        <p>
          <HelpTarget help={COVER_HELP.notice}>{NOTICE_TEXT}</HelpTarget>
        </p>
      )}
      {s.keptOnly !== null && (
        <p>
          <HelpTarget help={COVER_HELP.keep}>{s.keptOnly.length ? `Keeps their therapist: only ${s.keptOnly.join(', ')} can cover, unless the family agrees to someone else` : 'Keeps their therapist: someone else only if the family agrees'}</HelpTarget>
        </p>
      )}
    </div>
  );
}

/**
 * What to say when nobody is free, and why a dyad isn't suggested if it isn't.
 * `almost`: how many have one thing in the way; `ifAgreed`: how many of them only need the family to agree.
 */
function nobodyText(s: CoverSession, almost: number, ifAgreed: number) {
  if (s.keptOnly !== null) {
    const ask = ifAgreed ? ` ${plural(ifAgreed, 'other therapist is', 'other therapists are')} free if the family agrees to someone else: ask them first.` : '';
    if (s.dyads.length) return `Nobody they keep is free. A dyad with their therapist could cover it.${ask}`;
    if (ask) return `Nobody they keep is free.${ask} If they’d rather not, move it or cancel it.`;
    if (almost) return 'Nobody is free. See who almost fits, or move or cancel it, and tell the family.';
    return 'Nobody is free. Move this session or cancel it, and tell the family.';
  }
  if (s.dyads.length) return 'Nobody is free. A dyad could cover it, or take it yourself.';
  const next = almost ? 'See who almost fits, or take it yourself.' : 'Take it yourself, or ask the family about another time.';
  const refused = dyadRefusal(s.clientDyad);
  if (refused) return `Nobody is free. ${next} ${dyadRefusedText([refused])}.`;
  if (!s.clientDyad) return `Nobody is free. ${next} Joining another session isn’t suggested: dyad isn’t set for this client.`;
  return `Nobody is free. ${next}`;
}

/** People with something in the way, closed until opened. */
function MoreList({ title, help, list, startOpen = false }: { title: string; help: HelpEntry; list: SlotCandidate[]; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  if (!list.length) return null;
  return (
    <div className="border-t">
      <div className="flex items-center gap-1 px-2 py-1.5">
        <Button variant="ghost" size="sm" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
          {title} ({list.length})
        </Button>
        <HelpTarget help={help}>
          <span className="sr-only">{title}</span>
        </HelpTarget>
      </div>
      {open && (
        <ul className="divide-y border-t">
          {list.map((c) => (
            <Candidate key={c.staffId} c={c} showProblems />
          ))}
        </ul>
      )}
    </div>
  );
}

function SessionCard({ s }: { s: CoverSession }) {
  const [deciding, setDeciding] = useState(false);
  const canEdit = useCan('appointments.edit');
  const fits = s.candidates.filter((c) => c.group === 'fits');
  // The client keeps their therapist, and nothing else is in these people's way.
  const ifAgreed = s.others.filter((c) => c.group === 'almost');
  const almost = [...s.candidates.filter((c) => c.group === 'almost'), ...ifAgreed];
  const notMatch = s.others.filter((c) => c.group === 'cant');
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="gap-1 border-b px-4 py-3 [.border-b]:pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-base">
            <HelpTarget help={COVER_HELP.session}>
              <span className="tabular-nums">{span(s)}</span> · {s.clientName}
            </HelpTarget>
          </CardTitle>
          <OpenClientProfile clientId={s.clientId} name={s.clientName} className="-ml-1" />
          {s.source === 'draft' && (
            <HelpTarget help={COVER_HELP.draft}>
              <Badge variant="outline">Draft</Badge>
            </HelpTarget>
          )}
          {s.clientAway && (
            <HelpTarget help={COVER_HELP.clientAway}>
              <Badge variant="outline">Client away</Badge>
            </HelpTarget>
          )}
          {s.roomFull && (
            <HelpTarget help={COVER_HELP.roomFull}>
              <Badge variant="outline">Room full</Badge>
            </HelpTarget>
          )}
          {s.closed && (
            <HelpTarget help={COVER_HELP.clinicClosed}>
              <Badge variant="outline" title={s.closed}>
                Clinic closed
              </Badge>
            </HelpTarget>
          )}
          {s.outsideTimeOff && (
            <HelpTarget help={COVER_HELP.outsideTimeOff}>
              <Badge variant="outline">Outside their time off</Badge>
            </HelpTarget>
          )}
          {s.undecided && canEdit && (
            <Button size="sm" className="ml-auto h-7" onClick={() => setDeciding(true)}>
              Decide
            </Button>
          )}
          {deciding && <TimeOffDecisionDialog id={s.id} onClose={() => setDeciding(false)} />}
        </div>
        <p className="text-sm text-muted-foreground">{[s.serviceName ?? 'No service', s.location].filter(Boolean).join(' · ')}</p>
        <FlagNotes s={s} />
      </CardHeader>
      <CardContent className="p-0">
        {s.closed && !s.candidates.length && !s.dyads.length ? (
          <p className="px-4 py-4 text-sm text-muted-foreground">
            The clinic is closed then ({s.closed}), so there is nothing to cover.
          </p>
        ) : !s.serviceId ? (
          <p className="px-4 py-4 text-sm text-muted-foreground">
            This session’s service isn’t one of ours, so nobody can be checked. Set its service in Appointments.
          </p>
        ) : (
          <>
            <div className="px-4 pt-3 text-sm font-medium">
              <HelpTarget help={COVER_HELP.canTake}>Can take it ({fits.length})</HelpTarget>
            </div>
            {fits.length ? (
              <ul className="divide-y">
                {fits.map((c) => (
                  <Candidate key={c.staffId} c={c} />
                ))}
              </ul>
            ) : (
              <p className="px-4 pt-1 pb-3 text-sm">{s.closed ? `The clinic is closed then (${s.closed}).` : s.clientAway ? 'Nobody is free.' : nobodyText(s, almost.length, ifAgreed.length)}</p>
            )}
            {s.dyads.length > 0 && (
              <div className="border-t">
                <div className="px-4 pt-3 text-sm font-medium">
                  <HelpTarget help={COVER_HELP.dyads}>Dyad options ({s.dyads.length})</HelpTarget>
                </div>
                <ul className="divide-y">
                  {s.dyads.map((d) => (
                    <DyadOption key={`${d.kind}-${d.staffId}`} d={d} session={s} />
                  ))}
                </ul>
              </div>
            )}
            {s.otherWays.length > 0 && (
              <div className="border-t px-4 py-3 text-sm">
                <p className="font-medium">
                  <HelpTarget help={COVER_HELP.otherWays}>Or somewhere else that day, if the family agrees</HelpTarget>
                </p>
                <ul className="mt-1.5 space-y-2">
                  {s.otherWays.map((w) => (
                    <li key={w.serviceId}>
                      <p>
                        <span className="font-medium">{w.serviceName}</span>
                        {w.location && ` · ${w.location}`}: {someNames(w.candidates.map((c) => c.name))} {w.candidates.length === 1 ? 'is' : 'are'} free.
                      </p>
                      <p className="text-xs text-muted-foreground">{otherWayNote(w)}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <MoreList title="Almost fits" help={COVER_HELP.almost} list={almost} startOpen={!fits.length && !s.clientAway} />
            <MoreList title="Not a good match" help={COVER_HELP.notMatch} list={notMatch} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function CoverPage() {
  const allowed = useCan('schedule.plan');
  const ids = useId();
  // Opened from someone's time off: them, on that day.
  const from = useSearch({ from: '/app/cover' });
  const [staffId, setStaffId] = useState(from.staff ?? '');
  const [date, setDate] = useState(() => from.date ?? toInputDate(new Date()));

  const staff = useQuery({ queryKey: ['cover', 'staff'], queryFn: () => api<CoverStaff>('/cover/staff'), enabled: allowed, staleTime: 5 * 60_000 });
  const cover = useQuery({
    queryKey: ['cover', 'day', staffId, date],
    queryFn: () => api<CoverResult>('/cover', { method: 'POST', body: { staffId, date } }),
    enabled: allowed && !!staffId && !!date,
  });

  if (!allowed) return <NoAccess />;

  const result = cover.data;
  const toCover = result?.sessions.filter((s) => !s.clientAway && !s.closed && !s.outsideTimeOff) ?? [];
  const nobody = toCover.filter((s) => !s.candidates.some((c) => c.group === 'fits')).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Sick-day cover" description="Pick who’s out to see each of their sessions and who can take it." help={COVER_HELP.page} />

      <Card>
        <CardHeader className="max-md:px-4">
          <CardTitle>
            <HelpTarget help={COVER_HELP.pick}>Who’s out</HelpTarget>
          </CardTitle>
        </CardHeader>
        <CardContent className="max-md:px-4">
          {staff.isError ? (
            <ErrorState message={staff.error.message} onRetry={() => void staff.refetch()} />
          ) : !staff.data ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="min-w-0 space-y-1.5 lg:col-span-2">
                <Label htmlFor={`${ids}-staff`}>Therapist</Label>
                <Combobox id={`${ids}-staff`} value={staffId} options={staff.data.staff} placeholder="Pick a therapist" onChange={setStaffId} />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-date`}>Day</Label>
                <Input id={`${ids}-date`} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {!staffId || !date ? (
        <EmptyState icon={<UserRoundX />} title="Pick who’s out">
          Choose a therapist and a day. The day starts as today.
        </EmptyState>
      ) : cover.isError ? (
        <ErrorState message={cover.error.message} onRetry={() => void cover.refetch()} />
      ) : !result ? (
        <div className="space-y-3">
          <Skeleton className="h-8 w-64 max-w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-1 text-sm">
            <p className="font-medium">
              {longDate.format(asDate(result.date))}: {toCover.length ? `${plural(toCover.length, 'session')} to cover` : 'nothing to cover'}
              {nobody > 0 && ` · ${nobody} with nobody free`}
            </p>
            {result.timeOff.length ? (
              <p className="text-muted-foreground">
                {result.staffName}’s time off: {result.timeOff.map(offText).join('; ')}.
              </p>
            ) : (
              <p className="text-muted-foreground">
                No time off is recorded for {result.staffName} that day.{' '}
                <Link to="/staff/$staffId" params={{ staffId: result.staffId }} search={{ tab: 'timeoff' }} className="underline underline-offset-4 hover:text-foreground">
                  Record it
                </Link>{' '}
                so they aren’t suggested for other sessions.
              </p>
            )}
            {result.alsoOff.length > 0 && (
              <div className="text-muted-foreground">
                <HelpTarget help={COVER_HELP.alsoOff}>Also off:</HelpTarget> {result.alsoOff.map((o) => `${o.name} (${offText(o)})`).join(', ')}
              </div>
            )}
            {result.cancelled > 0 && <p className="text-muted-foreground">{plural(result.cancelled, 'cancelled session isn’t', 'cancelled sessions aren’t')} listed.</p>}
            {result.standingNotBooked > 0 && (
              <p className="text-muted-foreground">
                {plural(result.standingNotBooked, 'recurring session', 'recurring sessions')} of theirs on {weekdayFmt.format(asDate(result.date))}s {result.standingNotBooked === 1 ? 'isn’t' : 'aren’t'} booked or drafted for this day.{' '}
                <Link to="/standing-sessions" className="underline underline-offset-4 hover:text-foreground">
                  Recurring sessions
                </Link>
              </p>
            )}
          </div>

          {result.covered.length > 0 && (
            <Card className="gap-0 py-0">
              <CardHeader className="border-b px-4 py-3 [.border-b]:pb-3">
                <CardTitle className="text-base">
                  <HelpTarget help={COVER_HELP.covered}>Already covered ({result.covered.length})</HelpTarget>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <ul className="divide-y">
                  {result.covered.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm">
                      <span className="tabular-nums">{span(s)}</span>
                      <span className="font-medium">{s.clientName}</span>
                      <span className="text-muted-foreground">{[s.serviceName, `with ${s.staffName}`].filter(Boolean).join(' · ')}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {result.decided.length > 0 && (
            <Card className="gap-0 py-0">
              <CardHeader className="border-b px-4 py-3 [.border-b]:pb-3">
                <CardTitle className="text-base">
                  <HelpTarget help={COVER_HELP.decided}>Decided ({result.decided.length})</HelpTarget>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <ul className="divide-y">
                  {result.decided.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm">
                      <span className="tabular-nums">{span(s)}</span>
                      <span className="font-medium">{s.clientName}</span>
                      <span className="text-muted-foreground">{s.serviceName}</span>
                      <span className={cn('font-medium', outcomeTone(s.timeOff))}>{outcomeText(s.timeOff, `${result.date}T${s.start}:00`)}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {result.sessions.length === 0 ? (
            <EmptyState icon={<CalendarCheck2 />} title={result.covered.length || result.decided.length ? 'Nothing left to cover' : 'No sessions that day'}>
              {result.decided.length ? `Every session ${result.staffName} had that day is decided.` : result.covered.length ? `Somebody else has every session ${result.staffName} had that day.` : `${result.staffName} has no client sessions booked or drafted then.`}
            </EmptyState>
          ) : (
            <>
              {toCover.some((s) => s.candidates.length > 0) && (
                <p className="text-right text-xs text-muted-foreground">
                  <HelpTarget help={COVER_HELP.hours}>Hours this week</HelpTarget>
                </p>
              )}
              {result.sessions.map((s) => (
                <SessionCard key={s.id} s={s} />
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
