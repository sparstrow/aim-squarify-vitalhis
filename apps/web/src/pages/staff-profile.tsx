import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { ArrowLeft, Award, Building2, CalendarCheck, CalendarClock, CalendarDays, CircleDot, Clock, History, KeyRound, Loader2, MapPin, Pencil, ShieldCheck, Stethoscope, UserX } from 'lucide-react';
import {
  APPOINTMENT_READ_PERMISSIONS,
  availabilityMinutes,
  ROLE_LABELS,
  staffMissing,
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
import { StatusBadge, StatusCell, staffMemberQuery } from '@/components/staff-panel';
import { ServicesEditorBody, useServicesEditor } from '@/components/staff-profile/services-offered';
import { AvailabilityTab, availabilityQuery, currentSchedule, formatMinutes } from '@/components/staff-profile/availability';
import { HoursBadge, StaffStatusBadges, hoursBadgeText } from '@/components/staff-profile/hours-badge';
import { TimeOffStatusBadge, TimeOffTab, timeOffQuery, todayIso, timeOffHoursText, upcomingTimeOff } from '@/components/staff-profile/time-off';
import { DetailsDialog, careerStartText, yearsSince, yearsText } from '@/components/staff-profile/details';
import { WeekHoursCard } from '@/components/staff-profile/week-hours';
import { CaseloadTab } from '@/components/caseload/caseload-tab';
import { StaffMissingCard, openFill } from '@/components/missing-info';
import { GenderCard } from '@/components/gender/gender-value';
import { WhereTheyWorkCard } from '@/components/staff-profile/where-they-work';
import { AvoidListCard } from '@/components/exclusions/avoid-list-card';
import { RecordChats } from '@/components/chat/record-chats';
import { NotesSection } from '@/components/notes/notes-section';
import { useClinicSettings } from '@/lib/clinic-settings';
import { ScheduleCalendar } from '@/pages/calendar';
import { ApiRequestError, api } from '@/lib/api';
import { isToday, useCalendar, weekStart } from '@/lib/calendar';
import { formatDate, formatRelative } from '@/lib/format';
import { OverviewWithAppointment, UpcomingWarningsCard } from '@/components/upcoming-warnings';
import { useCan, useCanAny } from '@/lib/session';
import { listState, useProfileList } from '@/lib/profile-list';
import { usePhone } from '@/lib/use-media';
import { ProfilePager } from '@/components/profile-pager';
import { DetailRows, type ProfileFact } from '@/components/profile-details';
import { useTabTitle } from '@/lib/tab-title';
import { HelpTarget } from '@/components/help/help-target';
import { STAFF_HELP } from '@/components/staff-profile/help';
import type { HelpEntry } from '@/components/help/types';

/**
 * Staff profile (/staff/:id): identity header, then Overview, Schedule (their sessions by day, week,
 * month or agenda), Availability (weekly hours they can work, per location), Services, Time off and
 * Access. Opened by double-clicking a row on the Staff page or "View profile" in its side pane.
 * The tab is in the URL (?tab=); a staff id is workforce data, not PHI.
 */

/** 'details' is offered on phones only; a wider screen has those facts in the header. */
export const STAFF_PROFILE_TABS = ['overview', 'details', 'schedule', 'availability', 'services', 'clients', 'timeoff', 'access'] as const;
type ProfileTab = (typeof STAFF_PROFILE_TABS)[number];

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

  const setTab = (tab: ProfileTab) => void navigate({ to: '/staff/$staffId', params: { staffId }, search: tab === 'overview' ? {} : { tab }, state: listState(listKey), replace: true });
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
          <Skeleton className="size-16 rounded-full" />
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

function Profile({ member, tab: requested, onTab }: { member: StaffMember; tab: ProfileTab; onTab: (t: ProfileTab) => void }) {
  const canEdit = useCan('staff.edit');
  const canManage = useCan('users.manage');
  const canPlan = useCan('schedule.plan');
  const seesSessions = useCanAny(APPOINTMENT_READ_PERMISSIONS);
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
  const tabs: { id: ProfileTab; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    ...(phone ? [{ id: 'details' as const, label: 'Details' }] : []),
    ...(seesSessions ? [{ id: 'schedule' as const, label: 'Schedule' }] : []),
    { id: 'availability', label: 'Availability' },
    { id: 'services', label: 'Services', count: notEnded(member.services, todayIso()).length },
    ...(canPlan ? [{ id: 'clients' as const, label: 'Clients' }] : []),
    { id: 'timeoff', label: 'Time off', count: timeOff.data ? upcomingTimeOff(timeOff.data.timeOff).length : undefined },
    ...(canManage ? [{ id: 'access' as const, label: 'Access' }] : []),
  ];
  // A tab this account can't use (e.g. an old link) falls back to Overview.
  const tab = tabs.some((t) => t.id === requested) ? requested : 'overview';

  return (
    <>
      {phone ? <PhoneHeader member={member} /> : <ProfileHeader member={member} availability={availability.data} role={access.data?.account?.role} canEdit={canEdit} />}
      <div className="min-w-0 max-md:sticky max-md:top-0 max-md:z-10 max-md:-mx-1 max-md:bg-background max-md:px-1 max-md:pt-1">
        <SectionTabs tabs={tabs} active={tab} onChange={onTab} label="Staff profile sections" idPrefix="staff-tab" />
      </div>
      <div role="tabpanel" id={`staff-tab-${tab}`} aria-labelledby={`staff-tab-btn-${tab}`} className="flex min-h-0 min-w-0 flex-1 flex-col animate-in fade-in-0 duration-(--dur-base) ease-(--ease-decelerate)" key={tab}>
        {tab === 'overview' && <OverviewTab member={member} availability={availability.data} timeOff={timeOff.data} seesSessions={seesSessions} canEdit={canEdit} canPlan={canPlan} onTab={onTab} />}
        {tab === 'details' && <DetailsTab member={member} availability={availability.data} role={access.data?.account?.role} canEdit={canEdit} />}
        {tab === 'schedule' && <ScheduleCalendar staffId={member.id} />}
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
        {tab === 'clients' && <CaseloadTab member={member} service={clientsOf} onService={setClientsOf} />}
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

function Fact({ icon, label, help, children }: { icon: ReactNode; label: string; help?: HelpEntry; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <span className="mt-0.5 text-muted-foreground [&>svg]:size-3.5" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="min-w-0 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">{help ? <HelpTarget help={help}>{label}</HelpTarget> : label}</p>
        <div className="truncate text-sm">{children}</div>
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

/** When they started, their experience, account, locations and first and last session. */
function staffFacts(member: StaffMember, availability: Availability | undefined): ProfileFact[] {
  const notSet = <span className="text-muted-foreground">Not set</span>;
  const none = <span className="text-muted-foreground">None synced</span>;
  return [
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
    { icon: <MapPin />, label: 'Locations', help: STAFF_HELP.locations, value: <LocationList availability={availability} /> },
    { icon: <CalendarCheck />, label: 'First session', value: member.firstSessionAt ? formatDate(member.firstSessionAt) : none },
    { icon: <History />, label: 'Last session', value: member.lastSessionAt ? `${formatDate(member.lastSessionAt)} · ${formatRelative(member.lastSessionAt)}` : none },
  ];
}

/** Phones: who they are and what limits booking them. The rest is on the Details tab, so the tabs sit near the top. */
function PhoneHeader({ member }: { member: StaffMember }) {
  const endsSoon = useClinicSettings().data?.hoursEndSoonDays ?? 0;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <BackLink />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <HelpTarget help={STAFF_HELP.profile}>
            <h1 className="text-lg leading-tight font-semibold tracking-tight">{member.fullName ?? member.name}</h1>
          </HelpTarget>
          <StatusBadge active={member.active} />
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
    ...(canEdit ? [{ icon: <CircleDot />, label: 'Status', value: <StatusCell member={member} canEdit /> }] : []),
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

function ProfileHeader({ member, availability, role, canEdit }: { member: StaffMember; availability: Availability | undefined; role: Role | undefined; canEdit: boolean }) {
  const endsSoon = useClinicSettings().data?.hoursEndSoonDays ?? 0;
  const [editing, setEditing] = useState(false);
  return (
    <Card className="py-5">
      <CardContent className="flex flex-wrap items-start gap-4 px-5">
        <div className="flex items-start gap-3">
          <div className="mt-3">
            <BackLink />
          </div>
          <span className="flex size-16 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xl font-semibold text-primary" aria-hidden="true">
            {initials(member.name)}
          </span>
        </div>
        <div className="min-w-52 flex-1 space-y-3">
          <div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <HelpTarget help={STAFF_HELP.profile}>
                <h1 className="text-xl font-semibold tracking-tight">{member.fullName ?? member.name}</h1>
              </HelpTarget>
              <StatusBadge active={member.active} />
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
            <div>
            {member.fullName && member.fullName !== member.name && (
              <p className="text-xs text-muted-foreground">
                <HelpTarget help={STAFF_HELP.fullName}>Clockify name: {member.name}</HelpTarget>
              </p>
            )}
            {member.jobTitle && <p className="text-sm font-medium text-foreground/80">{member.jobTitle}</p>}
            {member.statusNote && <p className="text-sm text-muted-foreground italic">{member.statusNote}</p>}
            <p className="text-sm text-muted-foreground">
              {member.recentSessions.toLocaleString()} sessions · {(member.recentSeconds / 3600).toFixed(1)} h in the last {STAFF_RECENT_DAYS} days
            </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
            {staffFacts(member, availability).map((f) => (
              <Fact key={f.label} icon={f.icon} label={f.label} help={f.help}>
                {f.value}
              </Fact>
            ))}
          </div>
        </div>
        {canEdit && (
          <div className="flex items-center gap-3">
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" />
              Edit details
            </Button>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Status</span>
              <StatusCell member={member} canEdit />
            </div>
          </div>
        )}
        {editing && <DetailsDialog member={member} onClose={() => setEditing(false)} />}
      </CardContent>
    </Card>
  );
}

// ─── Tabs ───

/** Underlined section tabs; ←/→ move between them (WAI-ARIA tabs pattern, automatic activation). */
// ─── Overview ───

function Stat({ icon, value, label, help }: { icon: ReactNode; value: ReactNode; label: string; help?: HelpEntry }) {
  return (
    <Card className="gap-1 py-4">
      <CardContent className="flex min-w-0 items-center gap-3 px-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary [&>svg]:size-4" aria-hidden="true">
          {icon}
        </span>
        <div className="min-w-0">
          <p className="text-xl font-semibold tabular-nums">{value}</p>
          <p className="truncate text-xs text-muted-foreground max-md:whitespace-normal">{help ? <HelpTarget help={help}>{label}</HelpTarget> : label}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function OverviewTab({
  member,
  availability,
  timeOff,
  seesSessions,
  canEdit,
  canPlan,
  onTab,
}: {
  member: StaffMember;
  availability: Availability | undefined;
  timeOff: TimeOffList | undefined;
  seesSessions: boolean;
  canEdit: boolean;
  canPlan: boolean;
  onTab: (t: ProfileTab) => void;
}) {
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
    openFill(key);
  };
  const loading = <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Loading" />;

  return (
    <OverviewWithAppointment openId={openId} onClose={() => setOpenId(null)}>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {seesSessions && <Stat icon={<Clock />} value={week.data ? today : week.isError ? '—' : loading} label="Sessions today" />}
        {seesSessions && <Stat icon={<CalendarDays />} value={week.data ? sessions.length : week.isError ? '—' : loading} label="Sessions this week" />}
        <Stat icon={<Stethoscope />} value={notEnded(member.services, todayIso()).length} label="Services offered" />
        <Stat icon={<CalendarClock />} value={availability ? formatMinutes(availabilityMinutes(currentSchedule(availability)?.blocks ?? [])) : loading} label="Available per week" help={STAFF_HELP.availablePerWeek} />
      </div>
      {missing.length > 0 && <StaffMissingCard missing={missing} onFill={toFill} />}
      {canPlan && <UpcomingWarningsCard person={{ kind: 'staff', id: member.id }} openId={openId} onOpen={setOpenId} />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="min-w-0 space-y-4">
          <Card className="has-[[data-slot=card-content]:empty]:hidden">
            <CardContent>
              <RecordChats type="staff" id={member.id} label={member.fullName ?? member.name} />
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <NotesSection entityType="staff" entityId={member.id} recordName={member.fullName ?? member.name} />
            </CardContent>
          </Card>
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
        </div>
        <div className="min-w-0 space-y-4">
        <WeekHoursCard member={member} canEdit={canEdit} weekSeconds={!seesSessions ? null : week.data ? finishedSeconds(sessions) : undefined} />
        {whereTheyWork && <WhereTheyWorkCard member={member} canEdit={canEdit} locations={<LocationList availability={availability} />} onHours={() => onTab('availability')} />}
        <GenderCard id={member.id} gender={member.gender} name={member.name} />
        <AvoidListCard side="staff" id={member.id} name={member.name} />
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
