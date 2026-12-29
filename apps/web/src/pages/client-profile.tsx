import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Bell, Cake, CalendarClock, CalendarDays, CalendarX2, ChevronDown, History, Link2, Lock, MessageCircle, NotebookPen, Stethoscope, UserRound, UserX, Users, UsersRound } from 'lucide-react';
import { APPOINTMENT_READ_PERMISSIONS, clientSummary, DYAD_LABELS, type ClientDetail, type ClientMissing } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { SectionTabs } from '@/components/section-tabs';
import { ClientContactsSection, MainContact } from '@/components/client-contacts';
import { RecordChats, useRecordChats } from '@/components/chat/record-chats';
import { CHAT_HELP } from '@/components/chat/help';
import { NotesSection, notesQuery } from '@/components/notes/notes-section';
import { NOTES_HELP } from '@/components/notes/help';
import { SummaryCard } from '@/components/profile-summary';
import { draftWarningText } from '@/components/schedule/draft-week';
import { todayIso } from '@/components/staff-profile/time-off';
import { AvoidListCard } from '@/components/exclusions/avoid-list-card';
import { ageToday, BirthDateValue } from '@/components/client-birth-date';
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
import { formatWhen } from '@/lib/format';
import { cn } from '@/lib/utils';
import { OverviewWithAppointment, UpcomingWarningsCard, upcomingWarningsQuery } from '@/components/upcoming-warnings';
import { useClinicSettings } from '@/lib/clinic-settings';
import { useCan, useCanAny } from '@/lib/session';
import { listState, takeProfileList, useProfileList } from '@/lib/profile-list';
import { useMedia, usePhone } from '@/lib/use-media';
import { ProfilePager } from '@/components/profile-pager';
import { BarFact, ProfileBar } from '@/components/profile-bar';
import { DetailRows, type ProfileFact } from '@/components/profile-details';
import { useTabTitle } from '@/lib/tab-title';

/**
 * Client profile (/clients/profile): one row on top (who they are, chips for the flags that are on, next and
 * last session, who to call; the rest under All details), then tabs: Overview, Schedule (their sessions by day, week, month or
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
      <div className="flex items-center gap-3">
        <Skeleton className="size-9 shrink-0" />
        <Skeleton className="size-8 shrink-0 rounded-full max-md:hidden" />
        <Skeleton className="h-6 w-56 max-w-full" />
      </div>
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
  /** All details, in the top row. */
  const [details, setDetails] = useState(false);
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
  // Services are on Goals and Services for someone who can plan; contacts, gender and start date are under All details, which phones have as the Details tab.
  const header = phone ? 'details' : tab;
  const fillTabs: Record<ClientMissing, ClientProfileTab> = {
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
  const ofDetails = (key: ClientMissing) => key === 'contact' || key === 'gender' || key === 'startDate';
  const fillPlace = (key: ClientMissing) => (ofDetails(key) && !phone ? 'All details' : (tabs.find((t) => t.id === fillTabs[key])?.label ?? ''));
  const toFill = (key: ClientMissing) => {
    // Filled in on the list's rows.
    if (key === 'standingLocation' || key === 'standingRoom') setLayout('list');
    if (fillTabs[key] !== tab) onTab(fillTabs[key]);
    if (ofDetails(key) && !phone) setDetails(true);
    openFill(key);
  };
  const toFlags = () => {
    onTab('preferences');
    setTimeout(() => document.getElementById(FLAGS_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  };

  return (
    <>
      {phone ? <PhoneHeader c={c} onFlags={toFlags} /> : <ProfileHeader c={c} onFlags={toFlags} open={details} onOpenChange={setDetails} />}
      <div className="sticky top-0 z-10 -mx-1 bg-background px-1 pt-1 md:-mt-3">
        <SectionTabs tabs={tabs} active={tab} onChange={onTab} label="Client profile sections" idPrefix="client-tab" />
      </div>
      <div role="tabpanel" id={`client-tab-${tab}`} aria-labelledby={`client-tab-btn-${tab}`} className="flex min-h-0 flex-1 flex-col animate-in fade-in-0 duration-(--dur-base) ease-(--ease-decelerate)" key={tab}>
        {tab === 'overview' && <OverviewTab c={c} toCheck={toCheck} canPlan={canPlan} tabs={tabs.map((t) => t.id)} onTab={onTab} onFill={toFill} fillPlace={fillPlace} />}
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
const flagCount = (c: ClientDetail) => [c.flags.noticeBeforeChange, keptNames(c).length > 0, !!c.dyad, c.grouping.siblings.length > 0].filter(Boolean).length;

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

const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;

/** Everything about them that isn't on a tab: under All details, and on phones the Details tab. */
const clientFacts = (c: ClientDetail): ProfileFact[] => [
  { icon: <CalendarClock />, label: 'Next session', help: CLIENTS_HELP.nextSession, value: <SessionDate iso={c.nextSessionAt} empty="None booked" /> },
  { icon: <History />, label: 'Last session', help: CLIENTS_HELP.lastSession, value: <SessionDate iso={c.lastSessionAt} empty="None yet" /> },
  { icon: <UserRound />, label: 'Gender', help: GENDER_HELP.gender, value: <GenderValue kind="clients" id={c.id} gender={c.gender} name={c.name} /> },
  { icon: <Cake />, label: 'Date of birth', help: CLIENTS_HELP.dateOfBirth, value: <BirthDateValue c={c} /> },
  { icon: <CalendarDays />, label: 'Start date', help: CLIENTS_HELP.startDate, value: <StartDateValue c={c} /> },
  { icon: <CalendarX2 />, label: 'Last day', help: CLIENTS_HELP.lastDay, value: <LastDayValue c={c} /> },
  { icon: <CalendarDays />, label: 'Last 12 months', help: CLIENTS_HELP.sessionsLastYear, value: plural(c.sessionsLastYear, 'session') },
  {
    icon: <Stethoscope />,
    label: 'Services',
    wide: true,
    value: c.services.length ? (
      <span className="flex flex-wrap gap-1.5 max-md:justify-end">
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
];

/** Phones only: what All details holds on a wider screen. */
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
          <DetailRows facts={clientFacts(c)} />
        </CardContent>
      </Card>
    </div>
  );
}

/** One row: who they are, the flags that are on, the next and last session, and who to call. */
function ProfileHeader({ c, onFlags, open, onOpenChange }: { c: ClientDetail; onFlags: () => void; open: boolean; onOpenChange: (open: boolean) => void }) {
  // Flags are never left out, so the rest gets shorter.
  const flags = flagCount(c);
  return (
    <ProfileBar back={<BackLink />} initials={initials(c.name)} details={clientFacts(c)} extra={<ClientContactsSection compact clientId={c.id} clientName={c.name} />} open={open} onOpenChange={onOpenChange}>
      <h1 className="min-w-0 text-lg leading-tight font-semibold tracking-tight">{c.name}</h1>
      <CareStatusMenu c={c} />
      {c.archived && (
        <HelpTarget help={CLIENTS_HELP.archived}>
          <Badge variant="outline">Archived in Clockify</Badge>
        </HelpTarget>
      )}
      <FlagChips c={c} onFlags={onFlags} />
      {flags < 2 && ageToday(c.dateOfBirth) && <span className="text-sm whitespace-nowrap text-muted-foreground @max-5xl:hidden">{ageToday(c.dateOfBirth)}</span>}
      <BarFact label="Next" from="sm">
        <span className="font-medium">{c.nextSessionAt ? formatWhen(c.nextSessionAt) : 'None booked'}</span>
      </BarFact>
      <BarFact label="Last" from={flags ? 'xl' : 'lg'}>
        <span className="font-medium">{c.lastSessionAt ? formatWhen(c.lastSessionAt) : 'None yet'}</span>
      </BarFact>
      <BarFact from={flags > 1 ? 'lg' : 'md'}>
        <MainContact short={flags > 1} clientId={c.id} onMore={() => onOpenChange(true)} />
      </BarFact>
    </ProfileBar>
  );
}

// ─── Tabs ───

/** Beside the Summary's title: what to go and check, each opening its tab. Nothing when all is well. */
function ToCheck({ c, toCheck, canPlan, onTab }: { c: ClientDetail; toCheck: number; canPlan: boolean; onTab: (t: ClientProfileTab) => void }) {
  const review = c.services.filter((s) => s.needsReview).length;
  const chip = (text: string, tab: ClientProfileTab) => (
    <Button variant="outline" size="sm" className="h-7 border-warning/40 bg-warning/10 px-2.5 text-xs text-warning hover:bg-warning/20 hover:text-warning" onClick={() => onTab(tab)}>
      <AlertTriangle className="size-3.5" aria-hidden="true" />
      {text}
    </Button>
  );
  if (!toCheck && !review) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {toCheck > 0 && chip(`${toCheck} recurring ${toCheck === 1 ? 'session' : 'sessions'} to check`, 'recurring')}
      {review > 0 && chip(`${review} ${review === 1 ? 'service needs' : 'services need'} review`, canPlan ? 'agreed' : 'services')}
    </div>
  );
}

/** What to act on, then what never to forget, then their week, then who they are. */
const SUMMARY_ORDER = ['look', 'mind', 'week', 'ahead', 'plan', 'about', 'note'];

/** The profile in plain English, from what this Overview reads anyway. */
function ClientSummaryCard({ c, toCheck, canPlan, tabs, onTab }: { c: ClientDetail; toCheck: number; canPlan: boolean; tabs: readonly ClientProfileTab[]; onTab: (t: ClientProfileTab) => void }) {
  const agreed = useAgreedScheduleQuery(canPlan ? c.id : null);
  const warnings = useQuery({ ...upcomingWarningsQuery({ kind: 'client', id: c.id }), enabled: canPlan });
  const notes = useQuery(notesQuery('client', c.id));
  const settings = useClinicSettings();
  return (
    <SummaryCard
      first={SUMMARY_ORDER}
      action={<ToCheck c={c} toCheck={toCheck} canPlan={canPlan} onTab={onTab} />}
      reads={[agreed, warnings, notes, settings]}
      tabs={tabs}
      onTab={onTab}
      lines={() => clientSummary({ client: c, agreed: agreed.data ?? null, warnings: warnings.data ?? null, notes: notes.data?.notes ?? null, today: todayIso(), goalTolerance: settings.data?.goalToleranceMinutes, warningWords: draftWarningText })}
    />
  );
}

/** One line until it's opened, so what comes after stays in sight. It isn't closed again: a note being typed would be lost. */
function FoldedSection({ icon, title, count, text, help, open: startOpen, children }: { icon: ReactNode; title: string; count?: number; text: string; help: HelpEntry; open: boolean; children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (opened) box.current?.focus({ preventScroll: true });
  }, [opened]);
  if (startOpen || opened)
    return (
      <div ref={box} tabIndex={-1} className="p-4 outline-none">
        {children}
      </div>
    );
  return (
    <div className="flex items-center pr-3">
      <button
        type="button"
        aria-expanded={false}
        onClick={() => setOpened(true)}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-4 text-left text-sm transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset [&>svg]:size-4 [&>svg]:shrink-0"
      >
        {icon}
        <span className="font-medium">{title}</span>
        {!!count && <span className="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums">{count}</span>}
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{text}</span>
        <ChevronDown className="text-muted-foreground" aria-hidden="true" />
      </button>
      <HelpTarget help={help} label={title}>
        {null}
      </HelpTarget>
    </div>
  );
}

/** Notes and conversations: open where the screen is tall enough, else a line each. */
function NotesAndChats({ c }: { c: ClientDetail }) {
  const tall = useMedia('(min-width: 768px) and (min-height: 800px)');
  const [open] = useState(tall);
  const notes = useQuery(notesQuery('client', c.id));
  const chats = useRecordChats('client', c.id);
  const valid = (notes.data?.notes ?? []).filter((n) => n.status === 'valid').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const shares = chats.query.data?.shares.length ?? 0;
  return (
    <Card className="gap-0 divide-y overflow-hidden py-0">
      <FoldedSection open={open} icon={<NotebookPen className="text-primary" aria-hidden="true" />} title="Notes" count={valid.length} text={valid[0] ? valid[0].body.trim() : notes.data ? 'None yet. Click to add one.' : ''} help={NOTES_HELP.notesSection}>
        <NotesSection entityType="client" entityId={c.id} recordName={c.name} />
      </FoldedSection>
      {chats.allowed && (
        <FoldedSection open={open} icon={<MessageCircle className="text-primary" aria-hidden="true" />} title="Conversations" count={shares} text={shares ? 'Chats where they were shared' : chats.query.data ? 'Not shared in any of your chats yet' : ''} help={CHAT_HELP.conversations}>
          <RecordChats type="client" id={c.id} label={c.name} />
        </FoldedSection>
      )}
    </Card>
  );
}

/** The Summary with what to act on beside it, so both are in sight; one under the other where it's narrow. */
function OverviewTab({ c, toCheck, canPlan, tabs, onTab, onFill, fillPlace }: { c: ClientDetail; toCheck: number; canPlan: boolean; tabs: readonly ClientProfileTab[]; onTab: (t: ClientProfileTab) => void; onFill: (key: ClientMissing) => void; fillPlace: (key: ClientMissing) => string }) {
  // Has a card of its own, naming who left.
  const missing = c.missing.filter((k) => k !== 'therapistLeft');
  const [openId, setOpenId] = useState<string | null>(null);
  const beside = canPlan || missing.length > 0;
  return (
    <OverviewWithAppointment openId={openId} onClose={() => setOpenId(null)}>
      <TherapistLeftCard c={c} />
      <div className="@container">
        <div className={cn('grid grid-cols-1 items-start gap-4 *:min-w-0', beside && '@5xl:grid-cols-[minmax(0,1.75fr)_minmax(20rem,1fr)] @5xl:grid-rows-[auto_1fr]')}>
          <ClientSummaryCard c={c} toCheck={toCheck} canPlan={canPlan} tabs={tabs} onTab={onTab} />
          {beside && (
            <div className="space-y-4 @5xl:row-span-2">
              {canPlan && <UpcomingWarningsCard dense person={{ kind: 'client', id: c.id }} openId={openId} onOpen={setOpenId} />}
              {missing.length > 0 && <ClientMissingCard missing={missing} onFill={onFill} where={fillPlace} />}
            </div>
          )}
          <NotesAndChats c={c} />
        </div>
      </div>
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
