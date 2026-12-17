import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { addDays, format, startOfDay } from 'date-fns';
import { ArrowLeft, Award, Building2, CalendarCheck, CalendarClock, CalendarDays, Clock, History, KeyRound, Loader2, MapPin, Pencil, Stethoscope, UserX } from 'lucide-react';
import {
  APPOINTMENT_READ_PERMISSIONS,
  availabilityMinutes,
  ROLE_LABELS,
  STAFF_RECENT_DAYS,
  TIME_OFF_LABELS,
  yearsOfExperience,
  type Availability,
  type CalendarSession,
  type Role,
  type StaffAccess,
  type StaffMember,
  type TimeOffList,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { SectionTabs } from '@/components/section-tabs';
import { AccessSection } from '@/components/staff-access';
import { ServicesEditorBody, StatusBadge, StatusCell, staffMemberQuery, useServicesEditor } from '@/components/staff-panel';
import { AvailabilityTab, availabilityQuery, currentSchedule, formatMinutes } from '@/components/staff-profile/availability';
import { HoursBadge, StaffStatusBadges, hoursBadgeText } from '@/components/staff-profile/hours-badge';
import { TimeOffStatusBadge, TimeOffTab, timeOffQuery, timeOffHoursText, upcomingTimeOff } from '@/components/staff-profile/time-off';
import { DetailsDialog, careerStartText, yearsSince, yearsText } from '@/components/staff-profile/details';
import { WeekHoursCard } from '@/components/staff-profile/week-hours';
import { WhereTheyWorkCard } from '@/components/staff-profile/where-they-work';
import { AvoidListCard } from '@/components/exclusions/avoid-list-card';
import { NotesSection } from '@/components/notes/notes-section';
import { useClinicSettings } from '@/lib/clinic-settings';
import { ScheduleCalendar } from '@/pages/calendar';
import { ApiRequestError, api } from '@/lib/api';
import { dayKey, isToday, sessionsByDay, useCalendar, weekStart } from '@/lib/calendar';
import { formatDate, formatRelative, formatTimeRange } from '@/lib/format';
import { useCan, useCanAny } from '@/lib/session';
import { cn } from '@/lib/utils';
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

export const STAFF_PROFILE_TABS = ['overview', 'schedule', 'availability', 'services', 'timeoff', 'access'] as const;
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

  const setTab = (tab: ProfileTab) => void navigate({ to: '/staff/$staffId', params: { staffId }, search: tab === 'overview' ? {} : { tab }, replace: true });
  return <Profile member={member.data} tab={search.tab ?? 'overview'} onTab={setTab} />;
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
  const seesSessions = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  const availability = useQuery(availabilityQuery(member.id));
  const timeOff = useQuery(timeOffQuery(member.id));
  const access = useQuery({
    queryKey: ['staff', 'access', member.id],
    queryFn: () => api<StaffAccess>(`/staff/${member.id}/access`),
    enabled: canManage,
  });

  const tabs: { id: ProfileTab; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    ...(seesSessions ? [{ id: 'schedule' as const, label: 'Schedule' }] : []),
    { id: 'availability', label: 'Availability' },
    { id: 'services', label: 'Services', count: member.services.length },
    { id: 'timeoff', label: 'Time off', count: timeOff.data ? upcomingTimeOff(timeOff.data.timeOff).length : undefined },
    ...(canManage ? [{ id: 'access' as const, label: 'Access' }] : []),
  ];
  // A tab this account can't use (e.g. an old link) falls back to Overview.
  const tab = tabs.some((t) => t.id === requested) ? requested : 'overview';

  return (
    <>
      <ProfileHeader member={member} availability={availability.data} role={access.data?.account?.role} canEdit={canEdit} />
      <SectionTabs tabs={tabs} active={tab} onChange={onTab} label="Staff profile sections" idPrefix="staff-tab" />
      <div role="tabpanel" id={`staff-tab-${tab}`} aria-labelledby={`staff-tab-btn-${tab}`} className="flex min-h-0 min-w-0 flex-1 flex-col animate-in fade-in-0 duration-(--dur-base) ease-(--ease-decelerate)" key={tab}>
        {tab === 'overview' && <OverviewTab member={member} availability={availability.data} timeOff={timeOff.data} seesSessions={seesSessions} canEdit={canEdit} onTab={onTab} />}
        {tab === 'schedule' && <ScheduleCalendar staffId={member.id} />}
        {tab === 'availability' && <AvailabilityTab member={member} canEdit={canEdit} />}
        {tab === 'services' && <ServicesTab member={member} canEdit={canEdit} />}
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
    <div className="flex min-w-0 items-start gap-2.5 max-md:grid max-md:grid-cols-[auto_1fr] max-md:gap-x-2 max-md:gap-y-0">
      <span className="mt-0.5 text-muted-foreground max-md:mt-0 max-md:self-center [&>svg]:size-3.5" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0 max-md:contents">
        <p className="min-w-0 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">{help ? <HelpTarget help={help}>{label}</HelpTarget> : label}</p>
        <div className="truncate text-sm max-md:col-start-2 max-md:break-words max-md:whitespace-normal">{children}</div>
      </div>
    </div>
  );
}

/** Locations with hours, primary first and tagged. */
export function LocationList({ availability }: { availability: Availability | undefined }) {
  if (!availability) return <Skeleton className="h-4 w-32" />;
  const blocks = availability.schedules.flatMap((s) => s.blocks);
  const names = [...new Set(blocks.map((b) => b.location).filter((l): l is string => !!l))];
  if (!names.length) return <span className="text-muted-foreground">{blocks.length ? 'Any location' : 'None set'}</span>;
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
    </span>
  );
}

function ProfileHeader({ member, availability, role, canEdit }: { member: StaffMember; availability: Availability | undefined; role: Role | undefined; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const notSet = <span className="text-muted-foreground">Not set</span>;
  return (
    <Card className="py-5">
      <CardContent className="flex flex-wrap items-start gap-4 px-5 max-md:grid max-md:grid-cols-[auto_1fr] max-md:gap-3 max-md:px-4">
        <div className="flex items-start gap-3 max-md:items-center">
          <div className="mt-3 max-md:mt-0">
            <BackLink />
          </div>
          <span className="flex size-16 shrink-0 max-md:size-11 items-center justify-center rounded-full bg-primary/10 text-xl font-semibold text-primary max-md:text-base" aria-hidden="true">
            {initials(member.name)}
          </span>
        </div>
        <div className="min-w-52 flex-1 space-y-3 max-md:contents max-md:space-y-0">
          <div className="max-md:contents">
            <div className="flex min-w-0 flex-wrap items-center gap-2 max-md:col-start-2 max-md:self-center">
              <HelpTarget help={STAFF_HELP.profile}>
                <h1 className="text-xl font-semibold tracking-tight">{member.fullName ?? member.name}</h1>
              </HelpTarget>
              <StatusBadge active={member.active} />
              {hoursBadgeText(member) ? (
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
            <div className="max-md:col-span-2 max-md:min-w-0">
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
          <div className="grid grid-cols-2 gap-x-5 gap-y-3 max-md:col-span-2 max-md:gap-x-3 sm:grid-cols-2 xl:grid-cols-3">
            <Fact icon={<Building2 />} label="At the clinic" help={STAFF_HELP.clinicStart}>
              {member.clinicStartOn ? (
                <>
                  {yearsText(yearsSince(member.clinicStartOn))} <span className="text-muted-foreground">· since {format(new Date(`${member.clinicStartOn}T00:00:00`), 'MMM yyyy')}</span>
                </>
              ) : (
                notSet
              )}
            </Fact>
            <Fact icon={<Award />} label="Experience" help={STAFF_HELP.experience}>
              {member.careerStart ? (
                <>
                  {yearsText(yearsOfExperience(member.careerStart, new Date()))} <span className="text-muted-foreground">· since {careerStartText(member.careerStart)}</span>
                </>
              ) : (
                notSet
              )}
            </Fact>
            <Fact icon={<KeyRound />} label="App account" help={STAFF_HELP.appAccount}>
              {member.user ? member.user.name : <span className="text-muted-foreground">Not linked</span>}
            </Fact>
            <Fact icon={<MapPin />} label="Locations" help={STAFF_HELP.locations}>
              <LocationList availability={availability} />
            </Fact>
            <Fact icon={<CalendarCheck />} label="First session">
              {member.firstSessionAt ? formatDate(member.firstSessionAt) : <span className="text-muted-foreground">None synced</span>}
            </Fact>
            <Fact icon={<History />} label="Last session">
              {member.lastSessionAt ? `${formatDate(member.lastSessionAt)} · ${formatRelative(member.lastSessionAt)}` : <span className="text-muted-foreground">None synced</span>}
            </Fact>
          </div>
        </div>
        {canEdit && (
          <div className="flex items-center gap-3 max-md:col-span-2 max-md:flex-wrap max-md:justify-between">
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
          <p className="truncate text-xs text-muted-foreground">{help ? <HelpTarget help={help}>{label}</HelpTarget> : label}</p>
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
  onTab,
}: {
  member: StaffMember;
  availability: Availability | undefined;
  timeOff: TimeOffList | undefined;
  seesSessions: boolean;
  canEdit: boolean;
  onTab: (t: ProfileTab) => void;
}) {
  const from = weekStart(new Date());
  const week = useCalendar('profile', from, addDays(from, 7), seesSessions, member.id);
  const sessions = week.data?.sessions ?? [];
  const today = sessions.filter((s) => isToday(new Date(s.startAt))).length;
  const upcoming = timeOff ? upcomingTimeOff(timeOff.timeOff) : [];
  // Shown only while the feature is on (Settings page).
  const whereTheyWork = useClinicSettings().data?.whereTheyWork ?? false;
  const loading = <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Loading" />;

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {seesSessions && <Stat icon={<Clock />} value={week.data ? today : loading} label="Sessions today" />}
        {seesSessions && <Stat icon={<CalendarDays />} value={week.data ? sessions.length : loading} label="Sessions this week" />}
        <Stat icon={<Stethoscope />} value={member.services.length} label="Services offered" />
        <Stat icon={<CalendarClock />} value={availability ? formatMinutes(availabilityMinutes(currentSchedule(availability)?.blocks ?? [])) : loading} label="Available per week" help={STAFF_HELP.availablePerWeek} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="min-w-0 space-y-4">
          {seesSessions && (
            <Card className="gap-3">
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-sm">
                  <HelpTarget help={STAFF_HELP.thisWeek}>This week</HelpTarget>
                </CardTitle>
                <Button variant="link" size="sm" className="h-auto p-0" onClick={() => onTab('schedule')}>
                  Open schedule
                </Button>
              </CardHeader>
              <CardContent>
                {week.isError ? (
                  <ErrorState message="This week’s sessions could not be loaded." onRetry={() => void week.refetch()} />
                ) : !week.data ? (
                  <div className="space-y-2">
                    {Array.from({ length: 4 }, (_, i) => (
                      <Skeleton key={i} className="h-11 w-full" />
                    ))}
                  </div>
                ) : sessions.length === 0 ? (
                  <p className="py-4 text-sm text-muted-foreground">No sessions this week.</p>
                ) : (
                  <WeekList sessions={sessions} />
                )}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardContent>
              <NotesSection entityType="staff" entityId={member.id} recordName={member.fullName ?? member.name} />
            </CardContent>
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
        <WeekHoursCard member={member} canEdit={canEdit} weekSeconds={!seesSessions ? null : week.data ? finishedSeconds(sessions) : undefined} />
        {whereTheyWork && <WhereTheyWorkCard member={member} canEdit={canEdit} locations={<LocationList availability={availability} />} onHours={() => onTab('availability')} />}
        <AvoidListCard side="staff" id={member.id} name={member.name} />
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
      </div>
    </div>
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

/** This week's sessions, by day; today highlighted. */
function WeekList({ sessions }: { sessions: CalendarSession[] }) {
  return (
    <ul className="space-y-1.5">
      {[...sessionsByDay(sessions)].flatMap(([key, list]) =>
        list.map((s) => {
          const day = new Date(`${key}T00:00:00`);
          const today = dayKey(startOfDay(new Date())) === key;
          return (
            <li key={s.id} className={cn('flex items-center gap-3 rounded-md px-3 py-2 text-sm', today ? 'bg-primary/10' : 'bg-muted/60')}>
              <span className="w-24 shrink-0 leading-tight max-md:w-20">
                <span className={cn('block text-[11px] font-semibold tracking-wide uppercase', today ? 'text-primary' : 'text-muted-foreground')}>
                  {today ? 'Today' : format(day, 'EEE MMM d')}
                </span>
                <span className="block text-xs text-muted-foreground tabular-nums">{formatTimeRange(s.startAt, s.endAt)}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{s.clientName ?? 'No client'}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {[s.serviceName, s.location, s.room].filter(Boolean).join(' · ') || 'No service'}
                </span>
              </span>
            </li>
          );
        }),
      )}
    </ul>
  );
}

// ─── Services ───

function ServicesTab({ member, canEdit }: { member: StaffMember; canEdit: boolean }) {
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
            <Button size="sm" onClick={editor.save} disabled={!editor.dirty || editor.saving}>
              {editor.saving && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save services
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <ServicesEditorBody editor={editor} id="staff-profile-services" />
      </CardContent>
    </Card>
  );
}
