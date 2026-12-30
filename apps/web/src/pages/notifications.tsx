import { useState } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { AlertTriangle, BellOff, Check, CheckCircle2, History, Loader2, Plus, Stethoscope, Trash2, UserCog, UserMinus, UserRound, X } from 'lucide-react';
import type { Notification, NotificationStatus } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusTabs } from '@/components/data-table';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile, OpenStaffProfile } from '@/components/open-profile-button';
import { ADMIN_HELP } from '@/components/locations/help';
import { formatDate, formatRelative, formatTime } from '@/lib/format';
import {
  describeNotification,
  useCanSeeNotifications,
  useDismissNotification,
  useNotOfferedAction,
  useNotifications,
  useNotificationsSummary,
  useReviewFromNotification,
} from '@/lib/notifications';
import { MY_NOTIFICATIONS_HELP } from '@/components/my-notifications/help';
import { MyNotificationList, MySettingsLink } from '@/components/my-notifications/list';
import { useMyNotificationSettings, useMyUnread } from '@/lib/my-notifications';
import { ResumeDialog } from '@/components/service-resume';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

const when = (iso: string) => `${formatDate(iso)}, ${formatTime(iso)}`;

/** How a closed notification was closed, for the History tab. */
function closedLine(n: Notification): string {
  if (n.resolved) {
    const by = n.resolved.by ? ` by ${n.resolved.by}` : '';
    switch (n.resolved.resolution) {
      case 'removed':
        return `Service removed${by} · ${when(n.resolved.at)}`;
      case 'kept':
        return `Service kept${by} · ${when(n.resolved.at)}`;
      case 'in_use_again':
        return `Resolved by itself: a session uses the service again · ${when(n.resolved.at)}`;
      case 'added':
        return `Services updated${by} · ${when(n.resolved.at)}`;
      case 'ignored':
        return `Ignored as a one-off${by} · ${when(n.resolved.at)}`;
      case 'not_used':
        return `Resolved by itself: the sessions were changed or cancelled · ${when(n.resolved.at)}`;
      case 'resumed':
        return `Service resumed${by} · ${when(n.resolved.at)}`;
      case 'rescheduled':
        return `Return date changed${by}, so this reminder was replaced · ${when(n.resolved.at)}`;
      case 'gone':
        return `Resolved: the profile no longer exists · ${when(n.resolved.at)}`;
    }
  }
  return `Closed by you · ${when(n.dismissedAt!)}.${n.kind === 'service_review' ? ' The service still needs review.' : ''}`;
}

function NotificationCard({ n, status }: { n: Notification; status: NotificationStatus }) {
  const canEditClients = useCan('clients.edit');
  const canEditStaff = useCan('staff.edit');
  const canEdit = n.subject.type === 'client' ? canEditClients : canEditStaff;
  const dismiss = useDismissNotification();
  const review = useReviewFromNotification();
  const d = describeNotification(n);
  const offer = useNotOfferedAction();
  const busy = dismiss.isPending || review.isPending || offer.isPending;
  const open = status === 'open';
  // A closed-by-me notification can still be acted on while the service needs review.
  const [resuming, setResuming] = useState(false);
  const resumable = canEditClients && n.kind === 'service_resume' && !n.resolved && !!n.pause;
  const actionable = canEdit && n.kind === 'service_review' && !n.resolved && n.link?.source === 'sessions';
  const unoffered = n.kind === 'service_not_offered';
  const left = n.kind === 'staff_left' || n.kind === 'client_left';
  const SubjectIcon = n.subject.type === 'client' ? UserRound : UserCog;

  return (
    <li>
      <Card className={cn('gap-0 py-0', !open && 'bg-muted/40')}>
        <div className="flex gap-3 p-4">
          <span
            className={cn(
              'flex size-9 shrink-0 items-center justify-center rounded-md',
              open ? 'bg-warning/15 text-amber-700 dark:text-warning' : 'bg-muted text-muted-foreground',
            )}
            aria-hidden="true"
          >
            {open ? (
              left ? (
                <UserMinus className="size-4" />
              ) : (
                <AlertTriangle className="size-4" />
              )
            ) : n.resolved ? (
              <CheckCircle2 className="size-4" />
            ) : (
              <BellOff className="size-4" />
            )}
          </span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 className="font-medium">{d.title}</h3>
              <Badge variant="outline" className="max-w-full gap-1 font-normal">
                <SubjectIcon className="size-3 shrink-0" aria-hidden="true" />
                <span className="min-w-0 truncate">
                  {n.subject.type === 'client' ? 'Client' : 'Staff'}: {n.subject.name}
                </span>
              </Badge>
              {n.subject.type === 'client' ? <OpenClientProfile clientId={n.subject.id} name={n.subject.name} className="-ml-1" /> : <OpenStaffProfile staffId={n.subject.id} name={n.subject.name} className="-ml-1" />}
            </div>
            <p className="text-sm text-muted-foreground">{d.problem}</p>
            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs break-words text-muted-foreground">
              {left && n.left && (
                <>
                  <div className="flex gap-1">
                    <dt>Last day:</dt>
                    <dd className="font-medium text-foreground">{formatDate(`${n.left.lastDay}T12:00:00`)}</dd>
                  </div>
                  {n.kind === 'staff_left' && (
                    <div className="flex gap-1">
                      <dt>App account:</dt>
                      <dd>{n.left.account === 'turned_off' ? 'turned off' : n.left.account === 'kept' ? 'left on (an owner, or already off)' : 'none'}</dd>
                    </div>
                  )}
                </>
              )}
              {n.service && n.kind === 'service_resume' && (
                <>
                  <div className="flex gap-1">
                    <dt className="flex items-center gap-1">
                      <Stethoscope className="size-3" aria-hidden="true" />
                      Service:
                    </dt>
                    <dd className="font-medium text-foreground">{n.service.name}</dd>
                  </div>
                  {n.resumeOn && (
                    <div className="flex gap-1">
                      <dt>Back on:</dt>
                      <dd className="font-medium text-foreground">{formatDate(`${n.resumeOn}T12:00:00`)}</dd>
                    </div>
                  )}
                </>
              )}
              {n.service && unoffered && n.notOffered && (
                <>
                  <div className="flex gap-1">
                    <dt className="flex items-center gap-1">
                      <Stethoscope className="size-3" aria-hidden="true" />
                      Service:
                    </dt>
                    <dd className="font-medium text-foreground">{n.service.name}</dd>
                  </div>
                  <div className="flex gap-1">
                    <dt>Sessions:</dt>
                    <dd>
                      {n.notOffered.sessions}
                      {n.notOffered.lastOn === n.notOffered.firstOn
                        ? ` on ${formatDate(`${n.notOffered.firstOn}T12:00:00`)}`
                        : `, from ${formatDate(`${n.notOffered.firstOn}T12:00:00`)} to ${formatDate(`${n.notOffered.lastOn}T12:00:00`)}`}
                    </dd>
                  </div>
                </>
              )}
              {n.service && n.kind === 'service_review' && (
                <>
                  <div className="flex gap-1">
                    <dt className="flex items-center gap-1">
                      <Stethoscope className="size-3" aria-hidden="true" />
                      Service:
                    </dt>
                    <dd className="font-medium text-foreground">{n.service.name}</dd>
                  </div>
                  {n.link && (
                    <div className="flex gap-1">
                      <dt>Added from sessions:</dt>
                      <dd>{formatDate(n.link.addedAt)}</dd>
                    </div>
                  )}
                  <div className="flex gap-1">
                    <dt>Sessions using it now:</dt>
                    <dd>{n.link ? n.link.sessions : 'removed from profile'}</dd>
                  </div>
                </>
              )}
              <div className="flex gap-1">
                <dt>Raised:</dt>
                <dd title={when(n.createdAt)}>{formatRelative(n.createdAt)}</dd>
              </div>
            </dl>
            {!open && (
              <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <History className="size-3" aria-hidden="true" />
                {closedLine(n)}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {actionable && (
                <>
                  <Button size="sm" variant="outline" className="h-8 max-md:flex-1" disabled={busy} onClick={() => review.mutate({ n, action: 'remove' })}>
                    {review.isPending && review.variables?.action === 'remove' ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 aria-hidden="true" />
                    )}
                    Remove service
                  </Button>
                  <Button size="sm" variant="outline" className="h-8 max-md:flex-1" disabled={busy} onClick={() => review.mutate({ n, action: 'keep' })}>
                    {review.isPending && review.variables?.action === 'keep' ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Check aria-hidden="true" />
                    )}
                    Keep service
                  </Button>
                  <HelpTarget help={ADMIN_HELP.serviceReviewActions}>
                    <span className="text-xs text-muted-foreground">Remove or keep?</span>
                  </HelpTarget>
                </>
              )}
              {canEditStaff && unoffered && !n.resolved && (
                <>
                  <Button size="sm" variant="outline" className="h-8 max-md:flex-1" disabled={busy} onClick={() => offer.mutate({ n, action: 'add' })}>
                    {offer.isPending && offer.variables?.action === 'add' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
                    Add to their services
                  </Button>
                  <Button size="sm" variant="outline" className="h-8 max-md:flex-1" disabled={busy} onClick={() => offer.mutate({ n, action: 'ignore' })}>
                    {offer.isPending && offer.variables?.action === 'ignore' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
                    Ignore, one-off
                  </Button>
                  <HelpTarget help={ADMIN_HELP.notOfferedActions}>
                    <span className="text-xs text-muted-foreground">Add or ignore?</span>
                  </HelpTarget>
                </>
              )}
              {unoffered && (
                <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" asChild>
                  <Link to="/staff/$staffId" params={{ staffId: n.subject.id }} search={{ tab: 'services' }}>
                    Open their services
                  </Link>
                </Button>
              )}
              {resumable && (
                <Button size="sm" variant="outline" className="h-8 max-md:flex-1" disabled={busy} onClick={() => setResuming(true)}>
                  <Check aria-hidden="true" />
                  Resume service
                </Button>
              )}
              {resuming && n.pause && <ResumeDialog clientId={n.subject.id} service={n.service!} pause={n.pause} onClose={() => setResuming(false)} />}
              {(left || n.kind === 'service_resume') && (
                <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" asChild>
                  <Link to={n.subject.type === 'client' ? '/clients' : '/staff'}>Open {n.subject.type === 'client' ? 'Clients' : 'Staff'}</Link>
                </Button>
              )}
              {n.kind === 'service_review' && !n.resolved && (
                <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" asChild>
                  <Link to={n.subject.type === 'client' ? '/clients' : '/staff'} search={{ services: 'review' }}>
                    Show {n.subject.type === 'client' ? 'clients' : 'staff'} to review
                  </Link>
                </Button>
              )}
            </div>
          </div>
          {open && (
            <Button
              variant="ghost"
              size="icon"
              className="-mt-1 -mr-1 size-8 shrink-0 text-muted-foreground"
              aria-label={`Close notification: ${d.title}, ${n.subject.name}`}
              title="Close (moves to History)"
              disabled={busy}
              onClick={() => dismiss.mutate(n.id)}
            >
              <X />
            </Button>
          )}
        </div>
      </Card>
    </li>
  );
}

export const NOTIFICATION_TABS = ['mine', 'open', 'closed'] as const;
type NotificationTab = (typeof NOTIFICATION_TABS)[number];

/** What changed for the signed-in person (linked to a staff member), and the clinic's things to check (who can see clients or staff). */
export function NotificationsPage() {
  const clinic = useCanSeeNotifications();
  const settings = useMyNotificationSettings();
  const mine = settings.data?.linked ?? false;
  const search = useSearch({ from: '/app/notifications' });
  const navigate = useNavigate();
  const unread = useMyUnread(mine);
  const summary = useNotificationsSummary(clinic);
  if (!clinic && !settings.data)
    return (
      <>
        <PageHeader help={MY_NOTIFICATIONS_HELP.mine} title="Notifications" />
        {settings.isError ? <ErrorState message={settings.error.message} onRetry={() => void settings.refetch()} /> : <Skeleton className="h-28 w-full rounded-xl" />}
      </>
    );
  if (!clinic && !mine) return <NoAccess />;

  const tabs: { id: NotificationTab; label: string; count?: number }[] = [
    ...(mine ? [{ id: 'mine' as const, label: 'For you', count: unread }] : []),
    ...(clinic ? [{ id: 'open' as const, label: mine ? 'To check' : 'Open', count: summary.data?.open }, { id: 'closed' as const, label: 'History' }] : []),
  ];
  const tab: NotificationTab = tabs.find((t) => t.id === search.tab)?.id ?? (clinic ? 'open' : 'mine');
  return (
    <>
      <PageHeader
        help={clinic ? ADMIN_HELP.notifications : MY_NOTIFICATIONS_HELP.mine}
        title="Notifications"
        description={
          tab === 'mine'
            ? 'Changes to your sessions, time off and weekly hours.'
            : 'Things to check: sessions for a service a therapist doesn’t offer, services no session uses any more, and clients and therapists whose last day has passed. Close one with X; closed ones stay in History.'
        }
        actions={<MySettingsLink />}
      />
      <section className="flex flex-col gap-3">
        {tabs.length > 1 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 self-start">
            <StatusTabs items={tabs} value={tab} onChange={(t) => void navigate({ to: '/notifications', search: { tab: t }, replace: true })} />
            <HelpTarget help={tab === 'mine' ? MY_NOTIFICATIONS_HELP.mine : ADMIN_HELP.notificationsHistory} label={tab === 'mine' ? 'For you' : 'Open and History'}>
              <span className="sr-only">{tab === 'mine' ? 'For you' : 'Open and History'}</span>
            </HelpTarget>
          </div>
        )}
        {tab === 'mine' ? <MyNotificationList /> : <ClinicNotifications status={tab} />}
      </section>
    </>
  );
}

function ClinicNotifications({ status }: { status: NotificationStatus }) {
  const list = useNotifications(status);
  const items = list.data?.notifications ?? [];
  return (
    <>
        {list.isError ? (
          <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />
        ) : !list.data ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-36 w-full rounded-xl" />
            ))}
          </div>
        ) : !items.length ? (
          status === 'open' ? (
            <EmptyState icon={<CheckCircle2 />} title="You’re all caught up">
              Nothing to check. Sessions for a service a therapist doesn’t offer, services no session uses any more, and clients and therapists whose last day has passed, show up here.
            </EmptyState>
          ) : (
            <EmptyState icon={<History />} title="No history yet">
              Notifications you close, and ones resolved by a button or by themselves, are kept here.
            </EmptyState>
          )
        ) : (
          <>
            <ul className="space-y-3">
              {items.map((n) => (
                <NotificationCard key={n.id} n={n} status={status} />
              ))}
            </ul>
            {list.data.truncated && <p className="text-center text-xs text-muted-foreground">Showing the newest {items.length}.</p>}
          </>
        )}
    </>
  );
}
