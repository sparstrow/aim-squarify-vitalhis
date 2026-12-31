import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { ArrowLeft, Award, Building2, CalendarCheck, CalendarDays, Clock, History, KeyRound, Loader2, MapPin, Pencil, ShieldCheck, Stethoscope, UserRound, UserX } from 'lucide-react';
import {
  APPOINTMENT_READ_PERMISSIONS,
  availabilityMinutes,
  ROLE_LABELS,
  staffMissing,
  staffSummary,
  staffToCheck,
  STAFF_RECENT_DAYS,
  TIME_OFF_LABELS,
  yearsOfExperience,
  type Availability,
  type CalendarSession,
  type Role,
  type StaffAccess,
  type StaffMember,
  type StaffMissing,
  type TimeOffList,
  notEnded,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { SectionTabs } from '@/components/section-tabs';
import { AccessSection } from '@/components/staff-access';
import { SessionDate } from '@/components/client-panel';
import { StaffStatusMenu, staffMemberQuery } from '@/components/staff-panel';
import { ServicesEditorBody, useServicesEditor } from '@/components/staff-profile/services-offered';
import { formatMinutes } from '@/components/hours/week-hours';
import { AvailabilityTab, availabilityQuery, currentSchedule } from '@/components/staff-profile/availability';
import { HoursBadge, StaffStatusBadges, hoursBadgeText } from '@/components/staff-profile/hours-badge';
import { TimeOffStatusBadge, TimeOffTab, timeOffQuery, todayIso, timeOffHoursText, upcomingTimeOff } from '@/components/staff-profile/time-off';
import { DetailsDialog, careerStartText, yearsSince, yearsText } from '@/components/staff-profile/details';
import { WeekHoursCard } from '@/components/staff-profile/week-hours';
import { CaseloadTab } from '@/components/caseload/caseload-tab';
import { StaffMissingCard, openFill } from '@/components/missing-info';
import { GenderValue } from '@/components/gender/gender-value';
import { GENDER_HELP } from '@/components/gender/help';
import { WhereTheyWorkCard } from '@/components/staff-profile/where-they-work';
import { AvoidListCard, avoidListQuery } from '@/components/exclusions/avoid-list-card';
import { RecordChats, useRecordChats } from '@/components/chat/record-chats';
import { notesQuery } from '@/components/notes/notes-section';
import { NotesAndChats, OverviewColumns, ToCheckButtons } from '@/components/profile-overview';
import { SummaryCard } from '@/components/profile-summary';
import { draftWarningText } from '@/components/schedule/draft-week';
import { caseloadQuery } from '@/components/caseload/switch-dialog';
import { useClinicSettings } from '@/lib/clinic-settings';
import { ScheduleCalendar } from '@/pages/calendar';
import { TherapistRecurringTab, personRecurringQuery } from '@/components/schedule/person-recurring';
import { ApiRequestError, api } from '@/lib/api';
import { isToday, useCalendar, weekStart } from '@/lib/calendar';
import { formatDate } from '@/lib/format';
import type { StaffProfileTab } from '@/lib/staff-profile';
import { cn } from '@/lib/utils';
import { OverviewWithAppointment, UpcomingWarningsCard, upcomingWarningsQuery } from '@/components/upcoming-warnings';
import { useCan, useCanAny } from '@/lib/session';
import { listState, takeProfileList, useProfileList } from '@/lib/profile-list';
import { usePhone } from '@/lib/use-media';
import { ProfilePager } from '@/components/profile-pager';
import { StaffSwitcher } from '@/components/staff-switcher';
import { BarFact, ProfileBar } from '@/components/profile-bar';
import { DetailRows, type ProfileFact } from '@/components/profile-details';
import { useTabTitle } from '@/lib/tab-title';
import { HelpTarget } from '@/components/help/help-target';
import { STAFF_HELP } from '@/components/staff-profile/help';
import type { HelpEntry } from '@/components/help/types';

/**
 * Staff profile (/staff/:id), laid out like the client profile: one row on top (who they are, what
 * limits booking them and how busy they are; the rest under All details), then tabs: Overview, Schedule (their sessions by day, week, month or
 * agenda), Availability (weekly hours they can work, per location), Services, Clients (their caseload
 * and the clients to avoid), Time off, Conversations and Access. Opened by double-clicking a row on the Staff page or "View profile" in its side pane.
 * The tab is in the URL (?tab=); a staff id is workforce data, not PHI.
 */

const initials = (name: string) =>
  name
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || '?';

export function StaffProfilePage() {
  const allowed = useCan('staff.read');
  const { staffId } = useParams({ from: '/app/staff/$staffId' });
  const search = useSearch({ from: '/app/staff/$staffId' });
  const navigate = useNavigate();
  const { listKey } = useProfileList();
  const member = useQuery({ ...staffMemberQuery(staffId), enabled: allowed, retry: (n, e) => !(e instanceof ApiRequestError && e.status === 404) && n < 2 });

  useTabTitle(member.data ? (member.data.fullName ?? member.data.name) : 'Staff profile');

  // Opened in a new tab from the Staff list: swap the one-time token for that list, in history state.
  const token = search.open;
  useEffect(() => {
    if (!token) return;
    void navigate({ to: '/staff/$staffId', params: { staffId }, search: search.tab ? { tab: search.tab } : {}, state: listState(takeProfileList(token) ?? listKey), replace: true });
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!allowed) return <NoAccess />;
  if (member.isError) {
    const gone = member.error instanceof ApiRequestError && member.error.status === 404;
    return (
      <>
        <BackLink />
        {gone ? (
          <EmptyState icon={<UserX />} title="This staff member doesn’t exist" action={<Button asChild variant="outline" size="sm"><Link to="/staff">All staff</Link></Button>}>
            They may have been removed, or the link is old.
          </EmptyState>
        ) : (
          <ErrorState message={member.error.message} onRetry={() => void member.refetch()} />
        )}
      </>
    );
  }
  if (!member.data) return <ProfileSkeleton />;

  const setTab = (tab: StaffProfileTab) => void navigate({ to: '/staff/$staffId', params: { staffId }, search: tab === 'overview' ? {} : { tab }, state: listState(listKey), replace: true });
  // Keyed, so nothing typed or opened for one person carries over to the next.
  return <Profile key={staffId} member={member.data} tab={search.tab ?? 'overview'} onTab={setTab} />;
}

function BackLink() {
  return (
    <Button asChild variant="outline" size="icon" className="shrink-0" aria-label="Back to all staff" title="Back to all staff">
      <Link to="/staff">
        <ArrowLeft aria-hidden="true" />
      </Link>
    </Button>
  );
}

function ProfileSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading staff profile">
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

function Profile({ member, tab: requested, onTab }: { member: StaffMember; tab: StaffProfileTab; onTab: (t: StaffProfileTab) => void }) {
  const canEdit = useCan('staff.edit');
  const canManage = useCan('users.manage');
  const canPlan = useCan('schedule.plan');
  const seesClients = useCan('clients.read');
  const seesSessions = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  const chats = useRecordChats('staff', member.id);
  const availability = useQuery(availabilityQuery(member.id));
  const timeOff = useQuery(timeOffQuery(member.id));
  const access = useQuery({
    queryKey: ['staff', 'access', member.id],
    queryFn: () => api<StaffAccess>(`/staff/${member.id}/access`),
    enabled: canManage,
  });

  // The Services tab opens one service's clients.
  const [clientsOf, setClientsOf] = useState<string | null>(null);
  const phone = usePhone();
  /** All details, in the top row. */
  const [details, setDetails] = useState(false);
  const tabs: { id: StaffProfileTab; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    ...(phone ? [{ id: 'details' as const, label: 'Details' }] : []),
    ...(seesSessions ? [{ id: 'schedule' as const, label: 'Schedule' }] : []),
    ...(canPlan ? [{ id: 'recurring' as const, label: 'Recurring sessions' }] : []),
    { id: 'availability', label: 'Availability' },
    { id: 'services', label: 'Services', count: notEnded(member.services, todayIso()).length },
    // The caseload needs schedule.plan; the clients to avoid, only clients.read.
    ...(canPlan || seesClients ? [{ id: 'clients' as const, label: 'Clients' }] : []),
    { id: 'timeoff', label: 'Time off', count: timeOff.data ? upcomingTimeOff(timeOff.data.timeOff).length : undefined },
    ...(chats.allowed ? [{ id: 'conversations' as const, label: 'Conversations', count: chats.query.data?.shares.length || undefined }] : []),
    ...(canManage ? [{ id: 'access' as const, label: 'Access' }] : []),
  ];
  // A tab this account can't use (e.g. an old link) falls back to Overview.
  const tab = tabs.some((t) => t.id === requested) ? requested : 'overview';

  return (
    <>
      {phone ? <PhoneHeader member={member} canEdit={canEdit} /> : <ProfileHeader member={member} availability={availability.data} role={access.data?.account?.role} canEdit={canEdit} open={details} onOpenChange={setDetails} />}
      <div className="sticky top-0 z-10 -mx-3 min-w-0 bg-background md:-mx-5 md:-mt-3.5">
        <SectionTabs tabs={tabs} active={tab} onChange={onTab} label="Staff profile sections" idPrefix="staff-tab" edge />
      </div>
      <div role="tabpanel" id={`staff-tab-${tab}`} aria-labelledby={`staff-tab-btn-${tab}`} className="flex min-h-0 min-w-0 flex-1 flex-col animate-in fade-in-0 duration-(--dur-base) ease-(--ease-decelerate)" key={tab}>
        {tab === 'overview' && <OverviewTab member={member} tabs={tabs.map((t) => t.id)} seesClients={seesClients} availabilityRead={availability} timeOffRead={timeOff} seesSessions={seesSessions} canEdit={canEdit} canPlan={canPlan} onTab={onTab} onDetails={() => (phone ? onTab('details') : setDetails(true))} />}
        {tab === 'details' && <DetailsTab member={member} availability={availability.data} role={access.data?.account?.role} canEdit={canEdit} />}
        {tab === 'schedule' && <ScheduleCalendar staffId={member.id} />}
        {tab === 'recurring' && <TherapistRecurringTab staffId={member.id} />}
        {tab === 'availability' && <AvailabilityTab member={member} canEdit={canEdit} />}
        {tab === 'services' && (
          <ServicesTab
            member={member}
            canEdit={canEdit}
            onClients={(id) => {
              setClientsOf(id);
              onTab('clients');
            }}
          />
        )}
        {tab === 'clients' && (
          <div className={cn('grid grid-cols-1 items-start gap-4', canPlan && seesClients ? 'xl:grid-cols-[minmax(0,56rem)_minmax(18rem,1fr)]' : 'max-w-4xl')}>
            {canPlan && <CaseloadTab member={member} service={clientsOf} onService={setClientsOf} />}
            <AvoidListCard side="staff" id={member.id} name={member.name} />
          </div>
        )}
        {tab === 'conversations' && (
          <Card className="max-w-4xl">
            <CardContent className="max-md:px-4">
              <RecordChats type="staff" id={member.id} label={member.fullName ?? member.name} full />
            </CardContent>
          </Card>
        )}
        {tab === 'timeoff' && <TimeOffTab member={member} canEdit={canEdit} />}
        {tab === 'access' && (
          <div className="max-w-xl">
            <AccessSection member={member} />
          </div>
        )}
      </div>
    </>
  );
}

// ─── Header ───

/** Locations with hours, primary first and tagged, and the one they prefer when they can work anywhere. */
export function LocationList({ availability }: { availability: Availability | undefined }) {
  if (!availability) return <Skeleton className="h-4 w-32" />;
  const blocks = availability.schedules.flatMap((s) => s.blocks);
  const names = [...new Set(blocks.map((b) => b.location).filter((l): l is string => !!l))];
  const anywhere = blocks.some((b) => b.location === null) && `Any location${availability.primaryLocation ? `, prefers ${availability.primaryLocation}` : ''}`;
  if (!names.length) return anywhere ? <span className="whitespace-normal">{anywhere}</span> : <span className="text-muted-foreground">None set</span>;
  names.sort((a, b) => (a === availability.primaryLocation ? -1 : b === availability.primaryLocation ? 1 : a.localeCompare(b)));
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 whitespace-normal">
      {names.map((n) => (
        <span key={n} className="inline-flex items-center gap-1.5">
          {n}
          {n === availability.primaryLocation && names.length > 1 && (
            <Badge variant="secondary" className="bg-primary/10 px-1.5 py-0 text-[9px] font-bold tracking-wide text-primary">
              PRIMARY
            </Badge>
          )}
        </span>
      ))}
      {anywhere && <span>{anywhere}</span>}
    </span>
  );
}

/** Where they work, their gender, when they started, their experience and account, and first and last session. */
function staffFacts(member: StaffMember, availability: Availability | undefined): ProfileFact[] {
  const notSet = <span className="text-muted-foreground">Not set</span>;
  return [
    { icon: <MapPin />, label: 'Locations', help: STAFF_HELP.locations, wide: true, value: <LocationList availability={availability} /> },
    { icon: <UserRound />, label: 'Gender', help: GENDER_HELP.gender, value: <GenderValue kind="staff" id={member.id} gender={member.gender} name={member.name} /> },
    {
      icon: <Building2 />,
      label: 'At the clinic',
      help: STAFF_HELP.clinicStart,
      value: member.clinicStartOn ? (
        <span>
          {yearsText(yearsSince(member.clinicStartOn))} <span className="text-muted-foreground">· since {format(new Date(`${member.clinicStartOn}T00:00:00`), 'MMM yyyy')}</span>
        </span>
      ) : (
        notSet
      ),
    },
    {
      icon: <Award />,
      label: 'Experience',
      help: STAFF_HELP.experience,
      value: member.careerStart ? (
        <span>
          {yearsText(yearsOfExperience(member.careerStart, new Date()))} <span className="text-muted-foreground">· since {careerStartText(member.careerStart)}</span>
        </span>
      ) : (
        notSet
      ),
    },
    { icon: <KeyRound />, label: 'App account', help: STAFF_HELP.appAccount, value: member.user ? member.user.name : <span className="text-muted-foreground">Not linked</span> },
    { icon: <CalendarCheck />, label: 'First session', value: member.firstSessionAt ? formatDate(member.firstSessionAt) : <span className="text-muted-foreground">None synced</span> },
    { icon: <History />, label: 'Last session', value: <SessionDate iso={member.lastSessionAt} empty="None synced" /> },
  ];
}

/** Phones: who they are and what limits booking them. The rest is on the Details tab, so the tabs sit near the top. */
function PhoneHeader({ member, canEdit }: { member: StaffMember; canEdit: boolean }) {
  const endsSoon = useClinicSettings().data?.hoursEndSoonDays ?? 0;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <BackLink />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <HelpTarget help={STAFF_HELP.profile}>
            <h1 className="text-lg leading-tight font-semibold tracking-tight">{member.fullName ?? member.name}</h1>
          </HelpTarget>
          <StaffSwitcher staffId={member.id} compact />
          <StaffStatusMenu member={member} canEdit={canEdit} />
          {hoursBadgeText(member, endsSoon) ? (
            <HelpTarget help={STAFF_HELP.hoursBadge}>
              <HoursBadge member={member} className="py-0.5 text-xs" />
            </HelpTarget>
          ) : null}
          <StaffStatusBadges member={member} className="py-0.5 text-xs" />
        </div>
        {member.jobTitle && <p className="truncate text-sm text-muted-foreground">{member.jobTitle}</p>}
      </div>
      <ProfilePager compact />
    </div>
  );
}

/** Everything about them that isn't on a tab: under All details, and on phones the Details tab. */
function allFacts(member: StaffMember, availability: Availability | undefined, role: Role | undefined): ProfileFact[] {
  return [
    ...(member.fullName && member.fullName !== member.name ? [{ icon: <Clock />, label: 'Clockify name', help: STAFF_HELP.fullName, value: member.name }] : []),
    ...staffFacts(member, availability),
    ...(role ? [{ icon: <ShieldCheck />, label: 'Role', value: ROLE_LABELS[role] }] : []),
    { icon: <CalendarDays />, label: `Last ${STAFF_RECENT_DAYS} days`, value: recentText(member) },
  ];
}

const recentText = (member: StaffMember) => `${member.recentSessions.toLocaleString()} ${member.recentSessions === 1 ? 'session' : 'sessions'} · ${(member.recentSeconds / 3600).toFixed(1)} h`;

/** Phones only: what All details holds on a wider screen. */
function DetailsTab({ member, availability, role, canEdit }: { member: StaffMember; availability: Availability | undefined; role: Role | undefined; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  return (
    <Card className="gap-3 py-3">
      <CardContent className="space-y-3 px-4">
        {member.statusNote && <p className="pt-1 text-sm text-muted-foreground italic">{member.statusNote}</p>}
        <DetailRows facts={allFacts(member, availability, role)} />
        {canEdit && (
          <Button variant="outline" className="w-full" onClick={() => setEditing(true)}>
            <Pencil aria-hidden="true" />
            Edit details
          </Button>
        )}
        {editing && <DetailsDialog member={member} onClose={() => setEditing(false)} />}
      </CardContent>
    </Card>
  );
}

/** "Main Clinic", "Main Clinic +1": the primary first, as in LocationList. */
function locationText(availability: Availability): string | null {
  const blocks = availability.schedules.flatMap((s) => s.blocks);
  const names = [...new Set(blocks.map((b) => b.location).filter((l): l is string => !!l))];
  names.sort((a, b) => (a === availability.primaryLocation ? -1 : b === availability.primaryLocation ? 1 : a.localeCompare(b)));
  if (!names.length) return blocks.length ? 'Any location' : null;
  return names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0]!;
}

/** One row: who they are, what limits booking them, how busy they are and where they work. */
function ProfileHeader({ member, availability, role, canEdit, open, onOpenChange }: { member: StaffMember; availability: Availability | undefined; role: Role | undefined; canEdit: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
  const endsSoon = useClinicSettings().data?.hoursEndSoonDays ?? 0;
  const [editing, setEditing] = useState(false);
  const services = notEnded(member.services, todayIso());
  const where = availability && locationText(availability);
  const facts: ProfileFact[] = [
    ...allFacts(member, availability, role),
    {
      icon: <Stethoscope />,
      label: 'Services',
      wide: true,
      value: services.length ? (
        <span className="flex flex-wrap gap-1.5">
          {services.map((s) => (
            <ServiceChip key={s.id} title={s.name}>
              {s.name}
            </ServiceChip>
          ))}
        </span>
      ) : (
        <span className="text-muted-foreground">None yet</span>
      ),
    },
  ];
  return (
    <>
      <ProfileBar
        back={<BackLink />}
        initials={initials(member.name)}
        details={facts}
        open={open}
        onOpenChange={onOpenChange}
        actions={
          canEdit && (
            <Button variant="outline" size="sm" className="h-9" onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" />
              Edit details
            </Button>
          )
        }
      >
        <HelpTarget help={STAFF_HELP.profile}>
          <h1 className="min-w-0 text-lg leading-tight font-semibold tracking-tight">{member.fullName ?? member.name}</h1>
        </HelpTarget>
        <StaffStatusMenu member={member} canEdit={canEdit} />
        {hoursBadgeText(member, endsSoon) ? (
          <HelpTarget help={STAFF_HELP.hoursBadge}>
            <HoursBadge member={member} className="py-0.5 text-xs" />
          </HelpTarget>
        ) : null}
        <StaffStatusBadges member={member} className="py-0.5 text-xs" />
        {member.statusNote && (
          <span className="max-w-64 truncate text-sm text-muted-foreground italic" title={member.statusNote}>
            {member.statusNote}
          </span>
        )}
        {member.jobTitle && <span className="max-w-56 truncate text-sm text-muted-foreground" title={member.jobTitle}>{member.jobTitle}</span>}
        {/* A note or a booking limit matters more. */}
        <BarFact from={member.statusNote || member.bookingStatus !== 'open' ? 'xl' : 'md'}>
          <span className="font-medium tabular-nums">{recentText(member)}</span>
          <span className="text-muted-foreground">in the last {STAFF_RECENT_DAYS} days</span>
        </BarFact>
        {where && (
          <BarFact from="sm" title="Where they work">
            <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="font-medium">{where}</span>
          </BarFact>
        )}
      </ProfileBar>
      {editing && <DetailsDialog member={member} onClose={() => setEditing(false)} />}
    </>
  );
}

function ServiceChip({ title, children }: { title: string; children: ReactNode }) {
  return (
    <span title={title} className="inline-flex max-w-56 items-center rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">
      <span className="truncate">{children}</span>
    </span>
  );
}

// ─── Tabs ───

/** Underlined section tabs; ←/→ move between them (WAI-ARIA tabs pattern, automatic activation). */
// ─── Overview ───

/** One number in the strip under the Summary; the gaps between them draw the lines, as in the header. */
function Stat({ value, label, help }: { value: ReactNode; label: string; help?: HelpEntry }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 bg-card px-4 py-2 @xl:px-3">
      <span className="font-semibold tabular-nums">{value}</span>
      <span className="text-xs text-muted-foreground">{help ? <HelpTarget help={help}>{label}</HelpTarget> : label}</span>
    </div>
  );
}

/** What to act on, then what never to forget, then their week, then who they are; as on a client. */
const SUMMARY_ORDER = ['look', 'mind', 'week', 'ahead', 'plan', 'hours', 'clients', 'about', 'note'];

function OverviewTab({
  member,
  tabs,
  seesClients,
  availabilityRead,
  timeOffRead,
  seesSessions,
  canEdit,
  canPlan,
  onTab,
  onDetails,
}: {
  member: StaffMember;
  tabs: readonly StaffProfileTab[];
  seesClients: boolean;
  availabilityRead: UseQueryResult<Availability>;
  timeOffRead: UseQueryResult<TimeOffList>;
  seesSessions: boolean;
  canEdit: boolean;
  canPlan: boolean;
  onTab: (t: StaffProfileTab) => void;
  /** Opens All details (phones: the Details tab). */
  onDetails: () => void;
}) {
  const availability = availabilityRead.data;
  const timeOff = timeOffRead.data;
  const [openId, setOpenId] = useState<string | null>(null);
  const from = weekStart(new Date());
  const week = useCalendar('profile', from, addDays(from, 7), seesSessions, member.id);
  const sessions = week.data?.sessions ?? [];
  const today = sessions.filter((s) => isToday(new Date(s.startAt))).length;
  const upcoming = timeOff ? upcomingTimeOff(timeOff.timeOff) : [];
  // Shown only while the feature is on (Settings page).
  const settings = useClinicSettings();
  const whereTheyWork = settings.data?.whereTheyWork ?? false;
  // Wait for the settings, so an item doesn't appear late; without them, the switch counts as off.
  const missing = settings.isPending ? [] : staffMissing(member, { today: todayIso(), whereTheyWork });
  const toFill = (key: StaffMissing) => {
    if (key === 'services' || key === 'hours') onTab(key === 'hours' ? 'availability' : 'services');
    if (key === 'gender') onDetails();
    openFill(key);
  };
  // For the summary; each is also read by a card or tab of this profile.
  const caseload = useQuery({ ...caseloadQuery(member.id), enabled: canPlan });
  const warnings = useQuery({ ...upcomingWarningsQuery({ kind: 'staff', id: member.id }), enabled: canPlan });
  const avoid = useQuery({ ...avoidListQuery('staff', member.id), enabled: seesClients });
  const notes = useQuery(notesQuery('staff', member.id));
  const recurring = useQuery({ ...personRecurringQuery({ staffId: member.id }), enabled: canPlan });
  // Phones have gender on the Details tab. The other two are filled in on this tab, in their own card.
  const fillPlace = (key: StaffMissing) => ({ services: 'Services', hours: 'Availability', gender: tabs.includes('details') ? 'Details' : 'All details', weekHours: 'Set goal', workSettings: 'Set settings' })[key];
  const check = staffToCheck({ member, availability: availability ?? null, timeOff: timeOff?.timeOff ?? null, recurring: recurring.data?.rows ?? null, caseload: caseload.data ?? null, today: todayIso() });
  const loading = <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />;

  return (
    <OverviewWithAppointment openId={openId} onClose={() => setOpenId(null)}>
      <OverviewColumns
        summary={
          <SummaryCard
            first={SUMMARY_ORDER}
            action={
              <ToCheckButtons
                onTab={onTab}
                items={[
                  { count: check.orphans, one: 'client needs someone else', many: 'clients need someone else', tab: 'clients' },
                  { count: check.undecided, one: 'time off session to decide', many: 'time off sessions to decide', tab: 'timeoff' },
                  { count: check.recurring, one: 'recurring session to check', many: 'recurring sessions to check', tab: 'recurring' },
                  { count: check.requests, one: 'change of hours to approve', many: 'changes of hours to approve', tab: 'availability' },
                  { count: check.review, one: 'service needs review', many: 'services need review', tab: 'services' },
                ]}
              />
            }
            reads={[availabilityRead, timeOffRead, week, recurring, caseload, warnings, avoid, notes, settings]}
            tabs={tabs}
            onTab={onTab}
            lines={() =>
              staffSummary({
                member,
                availability: availability ?? null,
                timeOff: timeOff?.timeOff ?? null,
                week: seesSessions ? (week.data?.sessions ?? null) : null,
                recurring: recurring.data?.rows ?? null,
                caseload: caseload.data ?? null,
                warnings: warnings.data ?? null,
                avoid: avoid.data?.exclusions ?? null,
                notes: notes.data?.notes ?? null,
                missing,
                today: todayIso(),
                warningWords: draftWarningText,
              })
            }
          />
        }
        beside={
          <>
            {canPlan && <UpcomingWarningsCard person={{ kind: 'staff', id: member.id }} openId={openId} onOpen={setOpenId} />}
            {missing.length > 0 && <StaffMissingCard missing={missing} onFill={toFill} where={fillPlace} />}
            <WeekHoursCard member={member} canEdit={canEdit} weekSeconds={!seesSessions ? null : week.data ? finishedSeconds(sessions) : undefined} />
            <Card className="gap-2 py-3">
              <CardHeader className="flex flex-row items-center justify-between px-4">
                <CardTitle className="text-sm">
                  <HelpTarget help={STAFF_HELP.upcomingTimeOff}>Upcoming time off</HelpTarget>
                </CardTitle>
                <Button variant="link" size="sm" className="h-auto p-0" onClick={() => onTab('timeoff')}>
                  See all
                </Button>
              </CardHeader>
              <CardContent className="px-4">
                {!timeOff ? (
                  <Skeleton className="h-11 w-full" />
                ) : upcoming.length === 0 ? (
                  <p className="text-sm text-muted-foreground">None planned.</p>
                ) : (
                  <ul className="space-y-2">
                    {upcoming.slice(0, 5).map((t) => (
                      <li key={t.id} className="rounded-md bg-muted/60 px-3 py-2 text-sm">
                        <span className="flex flex-wrap items-center gap-2 font-medium">
                          {TIME_OFF_LABELS[t.kind]}
                          <TimeOffStatusBadge status={t.status} />
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {formatDay(t.startsOn)}
                          {t.endsOn !== t.startsOn && ` – ${formatDay(t.endsOn)}`} · {timeOffHoursText(t) ?? `${t.days} ${t.days === 1 ? 'day' : 'days'}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
            {whereTheyWork && <WhereTheyWorkCard member={member} canEdit={canEdit} locations={<LocationList availability={availability} />} onHours={() => onTab('availability')} />}
          </>
        }
      >
        <Card className="@container gap-0 overflow-hidden py-0">
          <div className={cn('grid grid-cols-2 gap-px bg-border', seesSessions && '@xl:grid-cols-[auto_auto_auto_auto]')}>
          {seesSessions && <Stat value={week.data ? today : week.isError ? '—' : loading} label="Sessions today" />}
          {seesSessions && <Stat value={week.data ? sessions.length : week.isError ? '—' : loading} label="Sessions this week" />}
          <Stat value={notEnded(member.services, todayIso()).length} label="Services offered" />
          <Stat value={availability ? formatMinutes(availabilityMinutes(currentSchedule(availability)?.blocks ?? [])) : loading} label="Available per week" help={STAFF_HELP.availablePerWeek} />
          </div>
        </Card>
        <NotesAndChats type="staff" id={member.id} name={member.fullName ?? member.name} />
      </OverviewColumns>
    </OverviewWithAppointment>
  );
}

/** Finished session time in seconds; running timers (no end) add nothing. */
function finishedSeconds(sessions: CalendarSession[]): number {
  let total = 0;
  for (const s of sessions) {
    if (!s.endAt) continue;
    const d = (new Date(s.endAt).getTime() - new Date(s.startAt).getTime()) / 1000;
    if (d > 0) total += d;
  }
  return total;
}

export const formatDay = (isoDate: string) => format(new Date(`${isoDate}T00:00:00`), 'EEE, MMM d, yyyy');

// ─── Services ───

function ServicesTab({ member, canEdit, onClients }: { member: StaffMember; canEdit: boolean; onClients: (serviceId: string) => void }) {
  const editor = useServicesEditor(member, canEdit);
  return (
    <Card className="max-w-3xl gap-3">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Stethoscope className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={STAFF_HELP.services}>Services offered</HelpTarget>
        </CardTitle>
        {canEdit && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={editor.reset} disabled={!editor.dirty || editor.saving}>
              Reset
            </Button>
            <Button size="sm" onClick={editor.save} disabled={!editor.canSave}>
              {editor.saving && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save services
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <ServicesEditorBody editor={editor} id="staff-profile-services" onClients={onClients} />
      </CardContent>
    </Card>
  );
}
