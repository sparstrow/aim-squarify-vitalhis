import { useEffect, type ReactNode } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CalendarClock, CalendarDays, History, Layers, Loader2, Stethoscope, UserX, Users } from 'lucide-react';
import { APPOINTMENT_READ_PERMISSIONS, type ClientDetail } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { SectionTabs } from '@/components/section-tabs';
import { ClientContactsSection } from '@/components/client-contacts';
import { NotesSection } from '@/components/notes/notes-section';
import { AvoidListCard } from '@/components/exclusions/avoid-list-card';
import { CareStatusBadge } from '@/components/care-status';
import { CareStatusSection, ClientFlagsSection, PriceGroupSection, RecentSessions, SessionDate, clientDetailQuery, useClientServicesEditor } from '@/components/client-panel';
import { AgreedScheduleBody, AgreedScheduleSection } from '@/components/schedule/agreed-schedule';
import { ProposalTab } from '@/components/schedule-proposals/proposal-tab';
import { HelpTarget } from '@/components/help/help-target';
import { CLIENTS_HELP } from '@/components/clients-help';
import { ScheduleCalendar } from '@/pages/calendar';
import type { HelpEntry } from '@/components/help/types';
import { ApiRequestError } from '@/lib/api';
import { takeClientHandoff, useProfileClientId, type ClientProfileTab } from '@/lib/client-profile';
import { useCan, useCanAny } from '@/lib/session';
import { useTabTitle } from '@/lib/tab-title';

/**
 * Client profile (/clients/profile): header, then Overview, Schedule (their sessions by day, week,
 * month or agenda), Agreed schedule (weekly goals), Services and Billing. Opened from the Clients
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
  const search = useSearch({ from: '/app/clients/profile' });
  const navigate = useNavigate();
  const detail = useQuery({
    ...clientDetailQuery(clientId ?? ''),
    enabled: allowed && !!clientId,
    retry: (n, e) => !(e instanceof ApiRequestError && e.status === 404) && n < 2,
  });

  useTabTitle(detail.data?.name ?? 'Client profile');

  // Opened in a new tab from the calendar: swap the one-time token for the client, in history state.
  const token = search.open;
  useEffect(() => {
    if (!token) return;
    const id = clientId ?? takeClientHandoff(token);
    void navigate({ to: '/clients/profile', search: search.tab ? { tab: search.tab } : {}, state: id ? { clientId: id } : {}, replace: true });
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
  const setTab = (tab: ClientProfileTab) =>
    void navigate({ to: '/clients/profile', search: tab === 'overview' ? {} : { tab }, state: { clientId }, replace: true });
  return <Profile c={detail.data} tab={search.tab ?? 'overview'} onTab={setTab} />;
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

function Profile({ c, tab: requested, onTab }: { c: ClientDetail; tab: ClientProfileTab; onTab: (t: ClientProfileTab) => void }) {
  const seesSessions = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  const canPlan = useCan('schedule.plan');
  const seesMoney = useCan('billing.read');

  const tabs: { id: ClientProfileTab; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    ...(seesSessions ? [{ id: 'schedule' as const, label: 'Schedule' }] : []),
    ...(canPlan ? [{ id: 'goals' as const, label: 'Agreed schedule' }, { id: 'proposal' as const, label: 'Proposal' }] : []),
    { id: 'services', label: 'Services', count: c.services.length },
    ...(seesMoney ? [{ id: 'billing' as const, label: 'Billing' }] : []),
  ];
  // A tab this account can't use (e.g. an old link) falls back to Overview.
  const tab = tabs.some((t) => t.id === requested) ? requested : 'overview';

  return (
    <>
      <ProfileHeader c={c} seesMoney={seesMoney} />
      <SectionTabs tabs={tabs} active={tab} onChange={onTab} label="Client profile sections" idPrefix="client-tab" />
      <div role="tabpanel" id={`client-tab-${tab}`} aria-labelledby={`client-tab-btn-${tab}`} className="flex min-h-0 flex-1 flex-col animate-in fade-in-0 duration-(--dur-base) ease-(--ease-decelerate)" key={tab}>
        {tab === 'overview' && <OverviewTab c={c} canPlan={canPlan} onTab={onTab} />}
        {tab === 'schedule' && <ScheduleCalendar clientId={c.id} lastDay={c.lastDay} />}
        {tab === 'goals' && (
          <Card className="flex max-w-2xl min-h-[28rem] flex-col gap-0 overflow-hidden py-0">
            <AgreedScheduleBody clientId={c.id} />
          </Card>
        )}
        {tab === 'proposal' && (
          <Card className="flex max-w-5xl min-h-[28rem] flex-col gap-0 overflow-hidden py-0">
            <ProposalTab clientId={c.id} />
          </Card>
        )}
        {tab === 'services' && <ServicesTab c={c} />}
        {tab === 'billing' && (
          <Card className="max-w-xl">
            <CardContent>
              <PriceGroupSection c={c} />
            </CardContent>
          </Card>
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
        <p className="text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">{help ? <HelpTarget help={help}>{label}</HelpTarget> : label}</p>
        <div className="truncate text-sm">{children}</div>
      </div>
    </div>
  );
}

function ProfileHeader({ c, seesMoney }: { c: ClientDetail; seesMoney: boolean }) {
  return (
    <Card className="py-5">
      <CardContent className="flex flex-wrap items-start gap-4 px-5">
        <div className="flex items-start gap-3">
          <div className="mt-3">
            <BackLink />
          </div>
          <span className="flex size-16 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xl font-semibold text-primary" aria-hidden="true">
            {initials(c.name)}
          </span>
        </div>
        <div className="min-w-52 flex-1 space-y-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{c.name}</h1>
              <CareStatusBadge status={c.careStatus} />
              {c.archived && (
                <HelpTarget help={CLIENTS_HELP.archived}>
                  <Badge variant="outline">Archived in Clockify</Badge>
                </HelpTarget>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              <HelpTarget help={CLIENTS_HELP.sessionsLastYear}>{c.sessionsLastYear.toLocaleString()} sessions in the last 12 months</HelpTarget>
            </p>
          </div>
          <div className="grid gap-x-5 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
            <Fact icon={<Stethoscope />} label="Services" help={CLIENTS_HELP.servicesTaken}>
              {c.services.length ? c.services.map((s) => s.name).join(', ') : <span className="text-muted-foreground">None picked</span>}
            </Fact>
            <Fact icon={<History />} label="Last session" help={CLIENTS_HELP.lastSession}>
              <SessionDate iso={c.lastSessionAt} empty="None yet" />
            </Fact>
            <Fact icon={<CalendarClock />} label="Next session" help={CLIENTS_HELP.nextSession}>
              <SessionDate iso={c.nextSessionAt} empty="None booked" />
            </Fact>
            {seesMoney && (
              <Fact icon={<Layers />} label="Price group" help={CLIENTS_HELP.priceGroup}>
                {c.priceGroup?.name ?? <span className="text-muted-foreground">Not assigned</span>}
              </Fact>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Tabs ───

function OverviewTab({ c, canPlan, onTab }: { c: ClientDetail; canPlan: boolean; onTab: (t: ClientProfileTab) => void }) {
  // Left: how we schedule them (status, flags and dyad, who to avoid). Right: the people and what happened.
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <Card>
          <CardContent>
            <CareStatusSection c={c} />
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <ClientFlagsSection key={c.id} c={c} />
          </CardContent>
        </Card>
        <AvoidListCard side="client" id={c.id} name={c.name} />
      </div>
      <div className="space-y-4">
        <Card>
          <CardContent>
            <ClientContactsSection clientId={c.id} clientName={c.name} />
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <NotesSection entityType="client" entityId={c.id} recordName={c.name} />
          </CardContent>
        </Card>
        {canPlan && (
          <Card>
            <CardContent>
              <AgreedScheduleSection client={c} onEdit={() => onTab('goals')} />
            </CardContent>
          </Card>
        )}
        <Card>
          <CardContent className="space-y-3">
            <RecentSessions c={c} />
            <Button variant="outline" size="sm" onClick={() => onTab('schedule')}>
              <CalendarDays aria-hidden="true" />
              Open schedule
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function ServicesTab({ c }: { c: ClientDetail }) {
  const editor = useClientServicesEditor(c.id, c);
  return (
    <Card className="max-w-2xl">
      <CardContent className="space-y-4">
        {editor.body}
        {editor.canEdit && (
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={editor.reset} disabled={!editor.dirty || editor.saving}>
              Reset
            </Button>
            <Button onClick={editor.save} disabled={!editor.dirty || editor.saving}>
              {editor.saving && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save services
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

