import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Bell, Cake, CalendarClock, CalendarDays, CalendarX2, History, Link2, Lock, Stethoscope, UserRound, UserX, Users, UsersRound } from 'lucide-react';
import { APPOINTMENT_READ_PERMISSIONS, clientSummary, DYAD_LABELS, type ClientDetail, type ClientMissing } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { SectionTabs } from '@/components/section-tabs';
import { ClientContactsSection } from '@/components/client-contacts';
import { RecordChats } from '@/components/chat/record-chats';
import { NotesSection, notesQuery } from '@/components/notes/notes-section';
import { SummaryCard } from '@/components/profile-summary';
import { draftWarningText } from '@/components/schedule/draft-week';
import { todayIso } from '@/components/staff-profile/time-off';
import { AvoidListCard } from '@/components/exclusions/avoid-list-card';
import { BirthDateValue } from '@/components/client-birth-date';
import { CareStatusMenu, ClientFlagsSection, LastDayValue, PriceGroupSection, StartDateValue, SessionDate, clientDetailQuery } from '@/components/client-panel';
import { ClientServicesSection } from '@/components/client-services';
import { AgreedScheduleBody, useAgreedScheduleQuery } from '@/components/schedule/agreed-schedule';
import { standingToCheck } from '@/components/schedule/standing-sessions';
import { RecurringLayoutSwitch, RecurringWeek, useRecurringLayout } from '@/components/schedule/person-recurring';
import { ProposalTab } from '@/components/schedule-proposals/proposal-tab';
import { HelpTarget } from '@/components/help/help-target';
import { CLIENTS_HELP } from '@/components/clients-help';
import { TherapistLeftCard } from '@/components/caseload/therapist-left-card';
import { ClientMissingCard, openFill } from '@/components/missing-info';
import { GenderValue } from '@/components/gender/gender-value';
import { GENDER_HELP } from '@/components/gender/help';
import { ScheduleCalendar } from '@/pages/calendar';
import type { HelpEntry } from '@/components/help/types';
import { ApiRequestError } from '@/lib/api';
import { takeClientHandoff, useProfileClientId, type ClientProfileTab } from '@/lib/client-profile';
import { cn } from '@/lib/utils';
import { OverviewWithAppointment, UpcomingWarningsCard, upcomingWarningsQuery } from '@/components/upcoming-warnings';
import { useClinicSettings } from '@/lib/clinic-settings';
import { useCan, useCanAny } from '@/lib/session';
import { listState, takeProfileList, useProfileList } from '@/lib/profile-list';
import { usePhone } from '@/lib/use-media';
import { ProfilePager } from '@/components/profile-pager';
import { DetailRows } from '@/components/profile-details';
import { useTabTitle } from '@/lib/tab-title';

/**
 * Client profile (/clients/profile): a compact header (who they are, last and next session, and chips
 * for the flags that are on), then tabs: Overview, Schedule (their sessions by day, week, month or
 * agenda), Goals and Services, Recurring sessions (a calendar or a list), Availability, Preferences, Proposal and
 * Billing. Someone who can't plan schedules gets the services on a tab of their own. Opened from the Clients
 * page (double-click a row, or "View profile" in its pane). The client id is in history state, never
 * the URL; the tab is a search param.
 */

const initials = (name: string) =>
  name
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || '?';

export function ClientProfilePage() {
  const allowed = useCan('clients.read');
  const clientId = useProfileClientId();
  const { listKey } = useProfileList();
  const search = useSearch({ from: '/app/clients/profile' });
  const navigate = useNavigate();
  const detail = useQuery({
    ...clientDetailQuery(clientId ?? ''),
    enabled: allowed && !!clientId,
    retry: (n, e) => !(e instanceof ApiRequestError && e.status === 404) && n < 2,
  });

  useTabTitle(detail.data?.name ?? 'Client profile');

  // Opened in a new tab: swap the one-time token for the client and the list they came from, in history state.
  const token = search.open;
  useEffect(() => {
    if (!token) return;
    const id = clientId ?? takeClientHandoff(token);
    void navigate({ to: '/clients/profile', search: search.tab ? { tab: search.tab } : {}, state: id ? { clientId: id, ...listState(takeProfileList(token) ?? listKey) } : {}, replace: true });
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!allowed) return <NoAccess />;
  if (token && !clientId) return <ProfileSkeleton />;
  if (!clientId) {
    return (
      <>
        <BackLink />
        <EmptyState icon={<Users />} title="Pick a client" action={<Button asChild variant="outline" size="sm"><Link to="/clients">All clients</Link></Button>}>
          Open a client’s profile from the Clients page. Client profiles aren’t shared as links, to keep clients private.
        </EmptyState>
      </>
    );
  }
  if (detail.isError) {
    const gone = detail.error instanceof ApiRequestError && detail.error.status === 404;
    return (
      <>
        <BackLink />
        {gone ? (
          <EmptyState icon={<UserX />} title="This client doesn’t exist" action={<Button asChild variant="outline" size="sm"><Link to="/clients">All clients</Link></Button>}>
            They may have been removed in Clockify.
          </EmptyState>
        ) : (
          <ErrorState message={detail.error.message} onRetry={() => void detail.refetch()} />
        )}
      </>
    );
  }
  if (!detail.data) return <ProfileSkeleton />;

  // Replace the history entry, keeping the client in its state.
  const setTab = (tab: ClientProfileTab) => void navigate({ to: '/clients/profile', search: tab === 'overview' ? {} : { tab }, state: { clientId, ...listState(listKey) }, replace: true });
  // Keyed, so nothing typed or opened for one client carries over to the next.
  return <Profile key={clientId} c={detail.data} tab={search.tab ?? 'overview'} onTab={setTab} />;
}

function BackLink() {
  return (
    <Button asChild variant="outline" size="icon" className="shrink-0" aria-label="Back to all clients" title="Back to all clients">
      <Link to="/clients">
        <ArrowLeft aria-hidden="true" />
      </Link>
    </Button>
  );
}

function ProfileSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading client profile">
      <Card>
        <CardContent className="flex gap-4 max-md:px-4">
          <Skeleton className="size-16 shrink-0 rounded-full max-md:hidden" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-6 w-56 max-w-full" />
            <Skeleton className="h-4 w-40 max-w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </CardContent>
      </Card>
      <Skeleton className="h-9 w-full max-w-xl" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

const FLAGS_ID = 'client-flags-card';

function Profile({ c, tab: requested, onTab }: { c: ClientDetail; tab: ClientProfileTab; onTab: (t: ClientProfileTab) => void }) {
  const seesSessions = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  const canPlan = useCan('schedule.plan');
  const seesMoney = useCan('billing.read');
  // Already needed for the Overview, so the badge costs no extra read.
  const agreed = useAgreedScheduleQuery(canPlan ? c.id : null);
  const toCheck = agreed.data ? standingToCheck(agreed.data.standing) : 0;

  const [layout, setLayout] = useRecurringLayout('calendar');
  const phone = usePhone();
  const tabs: { id: ClientProfileTab; label: string; count?: number; attention?: boolean }[] = [
    { id: 'overview', label: 'Overview' },
    ...(phone ? [{ id: 'details' as const, label: 'Details' }] : []),
    ...(seesSessions ? [{ id: 'schedule' as const, label: 'Schedule' }] : []),
    ...(canPlan
      ? [
          { id: 'agreed' as const, label: 'Goals and Services' },
          { id: 'recurring' as const, label: 'Recurring sessions', count: toCheck || undefined, attention: true },
          { id: 'availability' as const, label: 'Availability' },
        ]
      : []),
    { id: 'preferences', label: 'Preferences' },
    ...(canPlan ? [{ id: 'proposal' as const, label: 'Proposal' }] : []),
    // With schedule.plan the services are on Goals and Services.
    ...(canPlan ? [] : [{ id: 'services' as const, label: 'Services', count: c.services.length }]),
    ...(seesMoney ? [{ id: 'billing' as const, label: 'Billing' }] : []),
  ];
  // A tab this account can't use (e.g. an old link) falls back to Overview.
  const tab = tabs.some((t) => t.id === requested) ? requested : 'overview';
  // Services are on Goals and Services for someone who can plan; phones have the header on Details.
  const toFill = (key: ClientMissing) => {
    const header = phone ? 'details' : tab;
    const tabs: Record<ClientMissing, ClientProfileTab> = {
      services: canPlan ? 'agreed' : 'services',
      serviceTherapist: 'agreed',
      therapistLeft: 'overview',
      serviceLocation: 'agreed',
      goal: 'agreed',
      standing: 'recurring',
      standingLocation: 'recurring',
      standingRoom: 'recurring',
      availability: 'availability',
      dyad: 'preferences',
      sessionDays: 'preferences',
      contact: header,
      gender: header,
      startDate: header,
    };
    // Filled in on the list's rows.
    if (key === 'standingLocation' || key === 'standingRoom') setLayout('list');
    if (tabs[key] !== tab) onTab(tabs[key]);
    openFill(key);
  };
  const toFlags = () => {
    onTab('preferences');
    setTimeout(() => document.getElementById(FLAGS_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  };

  return (
    <>
      {phone ? <PhoneHeader c={c} onFlags={toFlags} /> : <ProfileHeader c={c} onFlags={toFlags} />}
      <div className="sticky top-0 z-10 -mx-1 bg-background px-1 pt-1">
        <SectionTabs tabs={tabs} active={tab} onChange={onTab} label="Client profile sections" idPrefix="client-tab" />
      </div>
      <div role="tabpanel" id={`client-tab-${tab}`} aria-labelledby={`client-tab-btn-${tab}`} className="flex min-h-0 flex-1 flex-col animate-in fade-in-0 duration-(--dur-base) ease-(--ease-decelerate)" key={tab}>
        {tab === 'overview' && <OverviewTab c={c} toCheck={toCheck} canPlan={canPlan} tabs={tabs.map((t) => t.id)} onTab={onTab} onFill={toFill} />}
        {tab === 'details' && <DetailsTab c={c} />}
        {tab === 'schedule' && <ScheduleCalendar clientId={c.id} lastDay={c.lastDay} />}
        {tab === 'agreed' && <AgreedScheduleBody clientId={c.id} part="plan" top={<ServicesCard c={c} />} />}
        {tab === 'recurring' && (
          <AgreedScheduleBody
            clientId={c.id}
            part="recurring"
            tools={<RecurringLayoutSwitch value={layout} onChange={setLayout} />}
            calendar={layout === 'calendar' ? <RecurringWeek person={{ clientId: c.id }} /> : undefined}
          />
        )}
        {tab === 'availability' && <AgreedScheduleBody clientId={c.id} part="availability" />}
        {tab === 'preferences' && <PreferencesTab c={c} />}
        {tab === 'proposal' && (
          <Card className="flex max-w-5xl min-h-[28rem] flex-col gap-0 overflow-hidden py-0">
            <ProposalTab clientId={c.id} />
          </Card>
        )}
        {tab === 'services' && (
          <div className="max-w-4xl">
            <ServicesCard c={c} />
          </div>
        )}
        {tab === 'billing' && (
          <Card className="max-w-xl">
            <CardContent className="max-md:px-4">
              <PriceGroupSection c={c} />
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}

// ─── Header ───

const SERVICE_CHIPS = 3;

function Chip({ icon, children, onClick, title }: { icon?: ReactNode; children: ReactNode; onClick?: () => void; title?: string }) {
  const cls = 'inline-flex max-w-56 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs [&>svg]:size-3 [&>svg]:shrink-0';
  const body = (
    <>
      {icon}
      <span className="truncate">{children}</span>
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} title={title} className={cn(cls, 'transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none')}>
      {body}
    </button>
  ) : (
    <span title={title} className={cn(cls, 'border-transparent bg-muted text-muted-foreground')}>
      {body}
    </span>
  );
}

const keptNames = (c: ClientDetail) => (c.flags.keepTherapist ? c.flags.keptStaff.map((s) => s.name) : []);
const hasFlags = (c: ClientDetail) => c.flags.noticeBeforeChange || keptNames(c).length > 0 || !!c.dyad || c.grouping.siblings.length > 0;

/** A chip for each flag that is on; each goes to the Flags card. */
function FlagChips({ c, onFlags }: { c: ClientDetail; onFlags: () => void }) {
  const kept = keptNames(c);
  const siblings = c.grouping.siblings.length;
  return (
    <>
      {c.flags.noticeBeforeChange && (
        <Chip icon={<Bell aria-hidden="true" />} onClick={onFlags} title="Tell the family before changing their sessions">
          Notice first
        </Chip>
      )}
      {kept.length > 0 && (
        <Chip icon={<Lock aria-hidden="true" />} onClick={onFlags} title={`Keeps their therapist: ${c.flags.keptStaff.map((s) => `${s.name} (${s.services.join(', ')})`).join('; ')}`}>
          {kept.length === 1 ? `Keeps ${kept[0]}` : `Keeps ${kept.length} therapists`}
        </Chip>
      )}
      {c.dyad && (
        <Chip icon={<UsersRound aria-hidden="true" />} onClick={onFlags} title={DYAD_LABELS[c.dyad]}>
          {c.dyad === 'yes' ? 'Dyad: yes' : 'Dyad: no'}
        </Chip>
      )}
      {siblings > 0 && (
        <Chip icon={<Link2 aria-hidden="true" />} onClick={onFlags} title={c.grouping.siblings.map((s) => s.name).join(', ')}>
          {siblings === 1 ? '1 sibling' : `${siblings} siblings`}
        </Chip>
      )}
    </>
  );
}

/** Phones: who they are and the flags that are on. The rest is on the Details tab, so the tabs sit near the top. */
function PhoneHeader({ c, onFlags }: { c: ClientDetail; onFlags: () => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-center gap-3">
        <BackLink />
        <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight">{c.name}</h1>
        <div className="ml-auto shrink-0">
          <ProfilePager compact />
        </div>
      </div>
      <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0">
        <CareStatusMenu c={c} />
        {c.archived && (
          <HelpTarget help={CLIENTS_HELP.archived}>
            <Badge variant="outline">Archived in Clockify</Badge>
          </HelpTarget>
        )}
        <FlagChips c={c} onFlags={onFlags} />
      </div>
    </div>
  );
}

/** Phones only: what the header holds on a wider screen. */
function DetailsTab({ c }: { c: ClientDetail }) {
  return (
    <div className="space-y-4">
      <Card className="py-4">
        <CardContent className="px-4">
          <ClientContactsSection compact clientId={c.id} clientName={c.name} />
        </CardContent>
      </Card>
      <Card className="py-2">
        <CardContent className="px-4">
          <DetailRows
            facts={[
              { icon: <CalendarClock />, label: 'Next session', help: CLIENTS_HELP.nextSession, value: <SessionDate iso={c.nextSessionAt} empty="None booked" /> },
              { icon: <History />, label: 'Last session', help: CLIENTS_HELP.lastSession, value: <SessionDate iso={c.lastSessionAt} empty="None yet" /> },
              { icon: <CalendarDays />, label: 'Last 12 months', help: CLIENTS_HELP.sessionsLastYear, value: `${c.sessionsLastYear.toLocaleString()} sessions` },
              { icon: <UserRound />, label: 'Gender', help: GENDER_HELP.gender, value: <GenderValue kind="clients" id={c.id} gender={c.gender} name={c.name} /> },
              { icon: <Cake />, label: 'Date of birth', help: CLIENTS_HELP.dateOfBirth, value: <BirthDateValue c={c} /> },
              { icon: <CalendarDays />, label: 'Start date', help: CLIENTS_HELP.startDate, value: <StartDateValue c={c} /> },
              { icon: <CalendarX2 />, label: 'Last day', help: CLIENTS_HELP.lastDay, value: <LastDayValue c={c} /> },
              {
                icon: <Stethoscope />,
                label: 'Services',
                value: c.services.length ? (
                  <span className="flex flex-wrap justify-end gap-1.5">
                    {c.services.map((s) => (
                      <Chip key={s.id} title={s.name}>
                        {s.name}
                      </Chip>
                    ))}
                  </span>
                ) : (
                  <span className="text-muted-foreground">None yet</span>
                ),
              },
            ]}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function ProfileHeader({ c, onFlags }: { c: ClientDetail; onFlags: () => void }) {
  const more = c.services.length - SERVICE_CHIPS;
  return (
    <Card className="@container gap-0 overflow-hidden py-0">
      {/* Who they are, who to write to, and what to know about them. */}
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4">
        <div className="flex min-w-0 items-center gap-4">
          <BackLink />
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-base font-semibold text-primary" aria-hidden="true">
            {initials(c.name)}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="contents">
                <h1 className="text-xl font-semibold tracking-tight">{c.name}</h1>
                <CareStatusMenu c={c} />
              </div>
              {c.archived && (
                <HelpTarget help={CLIENTS_HELP.archived}>
                  <Badge variant="outline">Archived in Clockify</Badge>
                </HelpTarget>
              )}
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">
              <HelpTarget help={CLIENTS_HELP.sessionsLastYear}>{c.sessionsLastYear.toLocaleString()} sessions in the last 12 months</HelpTarget>
            </p>
          </div>
        </div>
        <div className="min-w-0 @6xl:flex-1 @6xl:border-l @6xl:pl-6 @max-6xl:order-last @max-6xl:w-full">
          <ClientContactsSection compact clientId={c.id} clientName={c.name} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 @4xl:ml-auto @4xl:max-w-1/2 @4xl:justify-end @6xl:max-w-1/4">
          <FlagChips c={c} onFlags={onFlags} />
          {c.services.slice(0, SERVICE_CHIPS).map((s) => (
            <Chip key={s.id} title={s.name}>
              {s.name}
            </Chip>
          ))}
          {more > 0 && <Chip title={c.services.slice(SERVICE_CHIPS).map((s) => s.name).join(', ')}>{`+${more}`}</Chip>}
          {!hasFlags(c) && !c.services.length && <span className="text-xs text-muted-foreground">No flags or services yet</span>}
        </div>
      </div>
      {/* The gaps show the border colour through, so the lines follow however the cells wrap. */}
      <div className="grid grid-cols-2 gap-px border-t bg-border @lg:grid-cols-4 @5xl:grid-cols-6">
        <Fact icon={<UserRound />} label="Gender" help={GENDER_HELP.gender} className="@lg:col-span-2 @5xl:col-span-1">
          <GenderValue kind="clients" id={c.id} gender={c.gender} name={c.name} />
        </Fact>
        <Fact icon={<Cake />} label="Date of birth" help={CLIENTS_HELP.dateOfBirth} className="@lg:col-span-2 @5xl:col-span-1">
          <BirthDateValue c={c} />
        </Fact>
        <Fact icon={<CalendarDays />} label="Start date" help={CLIENTS_HELP.startDate}>
          <StartDateValue c={c} />
        </Fact>
        <Fact icon={<CalendarX2 />} label="Last day" help={CLIENTS_HELP.lastDay}>
          <LastDayValue c={c} />
        </Fact>
        <Fact icon={<History />} label="Last session" help={CLIENTS_HELP.lastSession}>
          <SessionDate iso={c.lastSessionAt} empty="None yet" />
        </Fact>
        <Fact icon={<CalendarClock />} label="Next session" help={CLIENTS_HELP.nextSession}>
          <SessionDate iso={c.nextSessionAt} empty="None booked" />
        </Fact>
      </div>
    </Card>
  );
}

function Fact({ icon, label, help, className, children }: { icon: ReactNode; label: string; help?: HelpEntry; className?: string; children: ReactNode }) {
  return (
    <div className={cn('flex min-w-0 items-start gap-2.5 bg-card px-5 py-3', className)}>
      <span className="mt-0.5 text-muted-foreground [&>svg]:size-3.5" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">
          {help ? <HelpTarget help={help}>{label}</HelpTarget> : label}
        </p>
        <div className="mt-0.5 text-sm">{children}</div>
      </div>
    </div>
  );
}

// ─── Tabs ───

/** What needs a look on this client, each item taking you to where it's fixed. Nothing shows when all is well. */
function AttentionStrip({ c, toCheck, canPlan, onTab }: { c: ClientDetail; toCheck: number; canPlan: boolean; onTab: (t: ClientProfileTab) => void }) {
  const review = c.services.filter((s) => s.needsReview).length;
  if (!toCheck && !review) return null;
  const link = 'font-medium underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none';
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
      <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
      {toCheck > 0 && (
        <button type="button" className={link} onClick={() => onTab('recurring')}>
          {toCheck} recurring {toCheck === 1 ? 'session' : 'sessions'} to check
        </button>
      )}
      {review > 0 && (
        <button type="button" className={link} onClick={() => onTab(canPlan ? 'agreed' : 'services')}>
          {review} {review === 1 ? 'service needs' : 'services need'} review
        </button>
      )}
    </div>
  );
}

/** The profile in plain English, from what this Overview reads anyway. */
function ClientSummaryCard({ c, canPlan, tabs, onTab }: { c: ClientDetail; canPlan: boolean; tabs: readonly ClientProfileTab[]; onTab: (t: ClientProfileTab) => void }) {
  const agreed = useAgreedScheduleQuery(canPlan ? c.id : null);
  const warnings = useQuery({ ...upcomingWarningsQuery({ kind: 'client', id: c.id }), enabled: canPlan });
  const notes = useQuery(notesQuery('client', c.id));
  const settings = useClinicSettings();
  return (
    <SummaryCard
      reads={[agreed, warnings, notes, settings]}
      tabs={tabs}
      onTab={onTab}
      lines={() => clientSummary({ client: c, agreed: agreed.data ?? null, warnings: warnings.data ?? null, notes: notes.data?.notes ?? null, today: todayIso(), goalTolerance: settings.data?.goalToleranceMinutes, warningWords: draftWarningText })}
    />
  );
}

function OverviewTab({ c, toCheck, canPlan, tabs, onTab, onFill }: { c: ClientDetail; toCheck: number; canPlan: boolean; tabs: readonly ClientProfileTab[]; onTab: (t: ClientProfileTab) => void; onFill: (key: ClientMissing) => void }) {
  // Has a card of its own, naming who left.
  const missing = c.missing.filter((k) => k !== 'therapistLeft');
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <OverviewWithAppointment openId={openId} onClose={() => setOpenId(null)}>
      <ClientSummaryCard c={c} canPlan={canPlan} tabs={tabs} onTab={onTab} />
      <TherapistLeftCard c={c} />
      <AttentionStrip c={c} toCheck={toCheck} canPlan={canPlan} onTab={onTab} />
      {canPlan && <UpcomingWarningsCard person={{ kind: 'client', id: c.id }} openId={openId} onOpen={setOpenId} />}
      {missing.length > 0 && <ClientMissingCard missing={missing} onFill={onFill} />}
      <Card className="has-[[data-slot=card-content]:empty]:hidden">
        <CardContent className="max-md:px-4">
          <RecordChats type="client" id={c.id} label={c.name} />
        </CardContent>
      </Card>
      <Card>
        <CardContent className="max-md:px-4">
          <NotesSection entityType="client" entityId={c.id} recordName={c.name} />
        </CardContent>
      </Card>
    </OverviewWithAppointment>
  );
}

/** How the clinic schedules them: the flags on the left, and who to avoid on the right. */
function PreferencesTab({ c }: { c: ClientDetail }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <Card id={FLAGS_ID} className="scroll-mt-16">
        <CardContent className="max-md:px-4">
          <ClientFlagsSection key={c.id} c={c} />
        </CardContent>
      </Card>
      <AvoidListCard side="client" id={c.id} name={c.name} />
    </div>
  );
}

/** The services, in a card: on Goals and Services, or on their own tab for someone who can't plan. */
function ServicesCard({ c }: { c: ClientDetail }) {
  return (
    <Card>
      <CardContent className="max-md:px-4">
        <ClientServicesSection c={c} />
      </CardContent>
    </Card>
  );
}
