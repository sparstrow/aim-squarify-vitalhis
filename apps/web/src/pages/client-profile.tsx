import { useEffect, type ReactNode } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Bell, CalendarClock, CalendarDays, History, Link2, Loader2, Lock, UserX, Users, UsersRound } from 'lucide-react';
import { APPOINTMENT_READ_PERMISSIONS, DYAD_LABELS, type ClientDetail } from '@vitalhis/shared';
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
import { AgreedScheduleBody, useAgreedScheduleQuery } from '@/components/schedule/agreed-schedule';
import { standingToCheck } from '@/components/schedule/standing-sessions';
import { ProposalTab } from '@/components/schedule-proposals/proposal-tab';
import { HelpTarget } from '@/components/help/help-target';
import { CLIENTS_HELP } from '@/components/clients-help';
import { ScheduleCalendar } from '@/pages/calendar';
import type { HelpEntry } from '@/components/help/types';
import { ApiRequestError } from '@/lib/api';
import { PLAN_SECTIONS, takeClientHandoff, useProfileClientId, type ClientProfileTab, type PlanSection } from '@/lib/client-profile';
import { cn } from '@/lib/utils';
import { useCan, useCanAny } from '@/lib/session';
import { useTabTitle } from '@/lib/tab-title';

/**
 * Client profile (/clients/profile): a compact header (who they are, last and next session, and chips
 * for the flags that are on), then four tabs: Overview, Schedule (their sessions by day, week, month or
 * agenda), Plan (agreed schedule and proposal) and Services and billing. Opened from the Clients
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
  const setTab = (tab: ClientProfileTab, section?: PlanSection) =>
    void navigate({ to: '/clients/profile', search: tab === 'overview' ? {} : { tab, ...(tab === 'plan' && section && section !== 'agreed' ? { section } : {}) }, state: { clientId }, replace: true });
  return <Profile c={detail.data} tab={search.tab ?? 'overview'} section={search.section ?? 'agreed'} onTab={setTab} />;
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

const FLAGS_ID = 'client-flags-card';

function Profile({ c, tab: requested, section, onTab }: { c: ClientDetail; tab: ClientProfileTab; section: PlanSection; onTab: (t: ClientProfileTab, section?: PlanSection) => void }) {
  const seesSessions = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  const canPlan = useCan('schedule.plan');
  const seesMoney = useCan('billing.read');
  // Already needed for the Overview, so the Plan badge costs no extra read.
  const agreed = useAgreedScheduleQuery(canPlan ? c.id : null);
  const toCheck = agreed.data ? standingToCheck(agreed.data.standing) : 0;

  const tabs: { id: ClientProfileTab; label: string; count?: number; attention?: boolean }[] = [
    { id: 'overview', label: 'Overview' },
    ...(seesSessions ? [{ id: 'schedule' as const, label: 'Schedule' }] : []),
    ...(canPlan ? [{ id: 'plan' as const, label: 'Plan', count: toCheck || undefined, attention: true }] : []),
    { id: 'services', label: seesMoney ? 'Services and billing' : 'Services', count: c.services.length },
  ];
  // A tab this account can't use (e.g. an old link) falls back to Overview.
  const tab = tabs.some((t) => t.id === requested) ? requested : 'overview';
  const toFlags = () => {
    onTab('overview');
    setTimeout(() => document.getElementById(FLAGS_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  };

  return (
    <>
      <ProfileHeader c={c} onFlags={toFlags} />
      <div className="sticky top-0 z-10 -mx-1 bg-background px-1 pt-1">
        <SectionTabs tabs={tabs} active={tab} onChange={(t) => onTab(t)} label="Client profile sections" idPrefix="client-tab" />
      </div>
      <div role="tabpanel" id={`client-tab-${tab}`} aria-labelledby={`client-tab-btn-${tab}`} className="flex min-h-0 flex-1 flex-col animate-in fade-in-0 duration-(--dur-base) ease-(--ease-decelerate)" key={tab}>
        {tab === 'overview' && <OverviewTab c={c} toCheck={toCheck} onTab={onTab} />}
        {tab === 'schedule' && <ScheduleCalendar clientId={c.id} lastDay={c.lastDay} />}
        {tab === 'plan' && <PlanTab c={c} section={section} onSection={(s) => onTab('plan', s)} />}
        {tab === 'services' && <ServicesTab c={c} seesMoney={seesMoney} />}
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

function ProfileHeader({ c, onFlags }: { c: ClientDetail; onFlags: () => void }) {
  const kept = c.flags.keepTherapist ? c.flags.keptStaff.map((s) => s.name) : [];
  const siblings = c.grouping.siblings.length;
  const hasFlags = c.flags.noticeBeforeChange || kept.length > 0 || !!c.dyad || siblings > 0;
  const more = c.services.length - SERVICE_CHIPS;
  return (
    <Card className="py-4">
      <CardContent className="space-y-3 px-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-3">
            <BackLink />
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary" aria-hidden="true">
              {initials(c.name)}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight">{c.name}</h1>
                <CareStatusBadge status={c.careStatus} />
                {c.archived && (
                  <HelpTarget help={CLIENTS_HELP.archived}>
                    <Badge variant="outline">Archived in Clockify</Badge>
                  </HelpTarget>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                <HelpTarget help={CLIENTS_HELP.sessionsLastYear}>{c.sessionsLastYear.toLocaleString()} sessions in the last 12 months</HelpTarget>
              </p>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap gap-x-6 gap-y-2">
            <Fact icon={<History />} label="Last session" help={CLIENTS_HELP.lastSession}>
              <SessionDate iso={c.lastSessionAt} empty="None yet" />
            </Fact>
            <Fact icon={<CalendarClock />} label="Next session" help={CLIENTS_HELP.nextSession}>
              <SessionDate iso={c.nextSessionAt} empty="None booked" />
            </Fact>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {c.flags.noticeBeforeChange && (
            <Chip icon={<Bell aria-hidden="true" />} onClick={onFlags} title="Tell the family before changing their sessions">
              Notice first
            </Chip>
          )}
          {kept.length > 0 && (
            <Chip icon={<Lock aria-hidden="true" />} onClick={onFlags} title={`Keeps their therapist: ${kept.join(', ')}`}>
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
          {hasFlags && c.services.length > 0 && <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />}
          {c.services.slice(0, SERVICE_CHIPS).map((s) => (
            <Chip key={s.id} title={s.name}>
              {s.name}
            </Chip>
          ))}
          {more > 0 && <Chip title={c.services.slice(SERVICE_CHIPS).map((s) => s.name).join(', ')}>{`+${more}`}</Chip>}
          {!c.services.length && <span className="text-xs text-muted-foreground">No services picked</span>}
        </div>
      </CardContent>
    </Card>
  );
}

function Fact({ icon, label, help, children }: { icon: ReactNode; label: string; help?: HelpEntry; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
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

// ─── Tabs ───

/** What needs a look on this client, each item taking you to where it's fixed. Nothing shows when all is well. */
function AttentionStrip({ c, toCheck, onTab }: { c: ClientDetail; toCheck: number; onTab: (t: ClientProfileTab, section?: PlanSection) => void }) {
  const review = c.services.filter((s) => s.needsReview).length;
  if (!toCheck && !review) return null;
  const link = 'font-medium underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none';
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
      <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
      {toCheck > 0 && (
        <button type="button" className={link} onClick={() => onTab('plan', 'agreed')}>
          {toCheck} standing {toCheck === 1 ? 'session' : 'sessions'} to check
        </button>
      )}
      {review > 0 && (
        <button type="button" className={link} onClick={() => onTab('services')}>
          {review} {review === 1 ? 'service needs' : 'services need'} review
        </button>
      )}
    </div>
  );
}

function OverviewTab({ c, toCheck, onTab }: { c: ClientDetail; toCheck: number; onTab: (t: ClientProfileTab, section?: PlanSection) => void }) {
  // Left: how we schedule them (status and last day, flags). Right: the people and what happened.
  // On a narrow screen the people come first.
  return (
    <div className="space-y-4">
      <AttentionStrip c={c} toCheck={toCheck} onTab={onTab} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Card>
            <CardContent>
              <CareStatusSection c={c} />
            </CardContent>
          </Card>
          <Card id={FLAGS_ID} className="scroll-mt-16">
            <CardContent>
              <ClientFlagsSection key={c.id} c={c} />
            </CardContent>
          </Card>
        </div>
        <div className="space-y-4 max-lg:order-first">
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
          <AvoidListCard side="client" id={c.id} name={c.name} />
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
    </div>
  );
}

const PLAN_LABELS: Record<PlanSection, string> = { agreed: 'Agreed schedule', preferences: 'Away and preferences', proposal: 'Proposal' };

/** The planning parts: the agreed schedule, the family's away days and preferences, then a proposal for them. */
function PlanTab({ c, section, onSection }: { c: ClientDetail; section: PlanSection; onSection: (s: PlanSection) => void }) {
  return (
    <div className="space-y-3">
      <div role="group" aria-label="Plan parts" className="inline-flex rounded-lg border bg-muted/40 p-0.5">
        {PLAN_SECTIONS.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={s === section}
            onClick={() => onSection(s)}
            className={cn(
              'rounded-md px-3 py-1 text-sm transition-colors duration-(--dur-fast) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              s === section ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {PLAN_LABELS[s]}
          </button>
        ))}
      </div>
      {section === 'agreed' ? (
        <AgreedScheduleBody clientId={c.id} part="plan" />
      ) : section === 'preferences' ? (
        <AgreedScheduleBody clientId={c.id} part="preferences" />
      ) : (
        <Card className="flex max-w-5xl min-h-[28rem] flex-col gap-0 overflow-hidden py-0">
          <ProposalTab clientId={c.id} />
        </Card>
      )}
    </div>
  );
}

/** Services taken, and with billing access the price group and rates beside them. */
function ServicesTab({ c, seesMoney }: { c: ClientDetail; seesMoney: boolean }) {
  const editor = useClientServicesEditor(c.id, c);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card>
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
      {seesMoney && (
        <Card>
          <CardContent>
            <PriceGroupSection c={c} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
