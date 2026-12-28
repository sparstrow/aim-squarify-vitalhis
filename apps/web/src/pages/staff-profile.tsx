import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { ArrowLeft, Award, Building2, CalendarCheck, CalendarClock, CalendarDays, Clock, History, KeyRound, Loader2, MapPin, Pencil, ShieldCheck, Stethoscope, UserRound, UserX } from 'lucide-react';
import {
  APPOINTMENT_READ_PERMISSIONS,
  availabilityMinutes,
  ROLE_LABELS,
  staffMissing,
  staffSummary,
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
import { AvailabilityTab, availabilityQuery, currentSchedule, formatMinutes } from '@/components/staff-profile/availability';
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
import { NotesSection, notesQuery } from '@/components/notes/notes-section';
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
import { DetailRows, type ProfileFact } from '@/components/profile-details';
import { useTabTitle } from '@/lib/tab-title';
import { HelpTarget } from '@/components/help/help-target';
import { STAFF_HELP } from '@/components/staff-profile/help';
import type { HelpEntry } from '@/components/help/types';

/**
 * Staff profile (/staff/:id), laid out like the client profile: a compact header (who they are, with
 * the facts in a row under it), then tabs: Overview, Schedule (their sessions by day, week, month or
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
      <Card>
        <CardContent className="flex gap-4">
          <Skeleton className="size-11 shrink-0 rounded-full max-md:hidden" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-6 w-56" />
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-10 w-full" />
          </div>
        </CardContent>
      </Card>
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
      {phone ? <PhoneHeader member={member} canEdit={canEdit} /> : <ProfileHeader member={member} availability={availability.data} role={access.data?.account?.role} canEdit={canEdit} />}
      <div className="sticky top-0 z-10 -mx-1 min-w-0 bg-background px-1 pt-1">
        <SectionTabs tabs={tabs} active={tab} onChange={onTab} label="Staff profile sections" idPrefix="staff-tab" />
      </div>
      <div role="tabpanel" id={`staff-tab-${tab}`} aria-labelledby={`staff-tab-btn-${tab}`} className="flex min-h-0 min-w-0 flex-1 flex-col animate-in fade-in-0 duration-(--dur-base) ease-(--ease-decelerate)" key={tab}>
        {tab === 'overview' && <OverviewTab member={member} tabs={tabs.map((t) => t.id)} seesClients={seesClients} availabilityRead={availability} timeOffRead={timeOff} seesSessions={seesSessions} canEdit={canEdit} canPlan={canPlan} onTab={onTab} />}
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

function Fact({ icon, label, help, className, children }: { icon: ReactNode; label: string; help?: HelpEntry; className?: string; children: ReactNode }) {
  return (
    <div className={cn('flex min-w-0 items-start gap-2.5 bg-card px-5 py-3', className)}>
      <span className="mt-0.5 text-muted-foreground [&>svg]:size-3.5" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="flex min-h-4.5 items-center text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">{help ? <HelpTarget help={help}>{label}</HelpTarget> : label}</p>
        <div className="mt-0.5 text-sm break-words">{children}</div>
      </div>
    </div>
  );
}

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
    { icon: <MapPin />, label: 'Locations', help: STAFF_HELP.locations, value: <LocationList availability={availability} /> },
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

/** Phones only: what the header holds on a wider screen. */
function DetailsTab({ member, availability, role, canEdit }: { member: StaffMember; availability: Availability | undefined; role: Role | undefined; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const facts: ProfileFact[] = [
    ...(member.fullName && member.fullName !== member.name ? [{ icon: <Clock />, label: 'Clockify name', help: STAFF_HELP.fullName, value: member.name }] : []),
    ...staffFacts(member, availability),
    ...(role ? [{ icon: <ShieldCheck />, label: 'Role', value: ROLE_LABELS[role] }] : []),
    {
      icon: <CalendarDays />,
      label: `Last ${STAFF_RECENT_DAYS} days`,
      value: `${member.recentSessions.toLocaleString()} sessions · ${(member.recentSeconds / 3600).toFixed(1)} h`,
    },
  ];
  return (
    <Card className="gap-3 py-3">
      <CardContent className="space-y-3 px-4">
        {member.statusNote && <p className="pt-1 text-sm text-muted-foreground italic">{member.statusNote}</p>}
        <DetailRows facts={facts} />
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

const SERVICE_CHIPS = 3;

function ServiceChip({ title, children }: { title: string; children: ReactNode }) {
  return (
    <span title={title} className="inline-flex max-w-56 items-center rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">
      <span className="truncate">{children}</span>
    </span>
  );
}

function ProfileHeader({ member, availability, role, canEdit }: { member: StaffMember; availability: Availability | undefined; role: Role | undefined; canEdit: boolean }) {
  const endsSoon = useClinicSettings().data?.hoursEndSoonDays ?? 0;
  const [editing, setEditing] = useState(false);
  const services = notEnded(member.services, todayIso());
  const more = services.slice(SERVICE_CHIPS);
  return (
    <Card className="@container gap-0 overflow-hidden py-0">
      {/* Who they are, and what they offer. */}
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4">
        <div className="flex min-w-0 items-center gap-4">
          <BackLink />
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-base font-semibold text-primary" aria-hidden="true">
            {initials(member.name)}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <HelpTarget help={STAFF_HELP.profile}>
                <h1 className="text-xl font-semibold tracking-tight">{member.fullName ?? member.name}</h1>
              </HelpTarget>
              <StaffStatusMenu member={member} canEdit={canEdit} />
              {hoursBadgeText(member, endsSoon) ? (
                <HelpTarget help={STAFF_HELP.hoursBadge}>
                  <HoursBadge member={member} className="py-0.5 text-xs" />
                </HelpTarget>
              ) : null}
              <StaffStatusBadges member={member} className="py-0.5 text-xs" />
              {role && (
                <Badge variant="outline" className="font-normal">
                  {ROLE_LABELS[role]}
                </Badge>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
              {member.jobTitle && <span className="font-medium text-foreground/80">{member.jobTitle}</span>}
              {member.fullName && member.fullName !== member.name && <HelpTarget help={STAFF_HELP.fullName}>Clockify name: {member.name}</HelpTarget>}
              <span>
                {member.recentSessions.toLocaleString()} sessions · {(member.recentSeconds / 3600).toFixed(1)} h in the last {STAFF_RECENT_DAYS} days
              </span>
            </div>
            {member.statusNote && <p className="mt-0.5 text-sm text-muted-foreground italic">{member.statusNote}</p>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 @4xl:ml-auto @4xl:max-w-1/2 @4xl:justify-end">
          {services.slice(0, SERVICE_CHIPS).map((s) => (
            <ServiceChip key={s.id} title={s.name}>
              {s.name}
            </ServiceChip>
          ))}
          {more.length > 0 && <ServiceChip title={more.map((s) => s.name).join(', ')}>{`+${more.length}`}</ServiceChip>}
          {!services.length && <span className="text-xs text-muted-foreground">No services yet</span>}
          {canEdit && (
            <Button variant="outline" size="sm" className="@4xl:ml-1.5" onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" />
              Edit details
            </Button>
          )}
        </div>
      </div>
      {/* The gaps show the border colour through, so the lines follow however the cells wrap. */}
      <div className="grid grid-cols-2 gap-px border-t bg-border @lg:grid-cols-4 @7xl:grid-cols-7">
        {staffFacts(member, availability).map((f, i) => (
          <Fact key={f.label} icon={f.icon} label={f.label} help={f.help} className={i === 0 ? 'col-span-2 @7xl:col-span-1' : undefined}>
            {f.value}
          </Fact>
        ))}
      </div>
      {editing && <DetailsDialog member={member} onClose={() => setEditing(false)} />}
    </Card>
  );
}

// ─── Tabs ───

/** Underlined section tabs; ←/→ move between them (WAI-ARIA tabs pattern, automatic activation). */
// ─── Overview ───

/** One number in the strip on top of Overview; the gaps between them draw the lines, as in the header. */
function Stat({ icon, value, label, help }: { icon: ReactNode; value: ReactNode; label: string; help?: HelpEntry }) {
  return (
    <div className="flex min-w-0 items-center gap-3 bg-card px-5 py-3 max-md:px-4">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary max-md:hidden [&>svg]:size-4" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0">
        <div className="text-lg leading-tight font-semibold tabular-nums">{value}</div>
        <p className="text-xs text-muted-foreground">{help ? <HelpTarget help={help}>{label}</HelpTarget> : label}</p>
      </div>
    </div>
  );
}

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
}) {
  const availability = availabilityRead.data;
  const timeOff = timeOffRead.data;
  const [openId, setOpenId] = useState<string | null>(null);
  const phone = usePhone();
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
    // Gender is in the header, which phones have on Details.
    if (key === 'gender' && phone) onTab('details');
    openFill(key);
  };
  // For the summary; each is also read by a card or tab of this profile.
  const caseload = useQuery({ ...caseloadQuery(member.id), enabled: canPlan });
  const warnings = useQuery({ ...upcomingWarningsQuery({ kind: 'staff', id: member.id }), enabled: canPlan });
  const avoid = useQuery({ ...avoidListQuery('staff', member.id), enabled: seesClients });
  const notes = useQuery(notesQuery('staff', member.id));
  const recurring = useQuery({ ...personRecurringQuery({ staffId: member.id }), enabled: canPlan });
  const loading = <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Loading" />;

  return (
    <OverviewWithAppointment openId={openId} onClose={() => setOpenId(null)}>
      <SummaryCard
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
      <Card className="@container gap-0 overflow-hidden py-0">
        <div className={cn('grid grid-cols-2 gap-px bg-border', seesSessions && '@3xl:grid-cols-4')}>
        {seesSessions && <Stat icon={<Clock />} value={week.data ? today : week.isError ? '—' : loading} label="Sessions today" />}
        {seesSessions && <Stat icon={<CalendarDays />} value={week.data ? sessions.length : week.isError ? '—' : loading} label="Sessions this week" />}
        <Stat icon={<Stethoscope />} value={notEnded(member.services, todayIso()).length} label="Services offered" />
        <Stat icon={<CalendarClock />} value={availability ? formatMinutes(availabilityMinutes(currentSchedule(availability)?.blocks ?? [])) : loading} label="Available per week" help={STAFF_HELP.availablePerWeek} />
        </div>
      </Card>
      {canPlan && <UpcomingWarningsCard person={{ kind: 'staff', id: member.id }} openId={openId} onOpen={setOpenId} />}
      {missing.length > 0 && <StaffMissingCard missing={missing} onFill={toFill} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardContent className="max-md:px-4">
              <NotesSection entityType="staff" entityId={member.id} recordName={member.fullName ?? member.name} />
            </CardContent>
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          <WeekHoursCard member={member} canEdit={canEdit} weekSeconds={!seesSessions ? null : week.data ? finishedSeconds(sessions) : undefined} />
          <Card className="gap-3">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-sm">
                <HelpTarget help={STAFF_HELP.upcomingTimeOff}>Upcoming time off</HelpTarget>
              </CardTitle>
              <Button variant="link" size="sm" className="h-auto p-0" onClick={() => onTab('timeoff')}>
                See all
              </Button>
            </CardHeader>
            <CardContent>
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
        </div>
      </div>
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
