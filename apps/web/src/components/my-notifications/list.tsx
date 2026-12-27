import { Link } from '@tanstack/react-router';
import { format } from 'date-fns';
import { CalendarMinus, CalendarPlus, CalendarSync, CheckCheck, CheckCircle2, Clock, Settings2, TreePalm, type LucideIcon } from 'lucide-react';
import type { MyNotification, MyNotificationKind, MySessionNotice } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/states';
import { formatDate, formatRelative, formatTime } from '@/lib/format';
import { describeMine, sessionWas, sessionWhen, sessionWhere, useMyNotifications, useReadMine } from '@/lib/my-notifications';
import { cn } from '@/lib/utils';

export const MY_ICONS: Record<MyNotificationKind, LucideIcon> = { session_booked: CalendarPlus, session_changed: CalendarSync, session_cancelled: CalendarMinus, time_off: TreePalm, hours: Clock };

function SessionLine({ s, onOpen }: { s: MySessionNotice; onOpen: () => void }) {
  const was = sessionWas(s);
  const gone = s.change === 'cancelled' || s.change === 'removed';
  return (
    <li>
      <Link
        to="/calendar"
        state={{ scheduleDay: format(new Date(s.start), 'yyyy-MM-dd') }}
        onClick={onOpen}
        className="block px-3 py-2 transition-colors duration-(--dur-fast) hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
      >
        <p className={cn('text-sm font-medium tabular-nums', gone && 'line-through decoration-muted-foreground')}>{sessionWhen(s)}</p>
        <p className="text-xs break-words text-muted-foreground">
          {[s.client, s.service, sessionWhere(s)].filter(Boolean).join(' · ')}
          {s.change === 'removed' && ' · no longer on your schedule'}
        </p>
        {was && <p className="text-xs break-words text-muted-foreground">{was}</p>}
      </Link>
    </li>
  );
}

function MyCard({ n }: { n: MyNotification }) {
  const read = useReadMine();
  const Icon = MY_ICONS[n.kind];
  const d = describeMine(n);
  const unread = !n.readAt;
  const markRead = () => unread && read.mutate([n.id]);
  return (
    <li>
      <Card className={cn('gap-0 py-0', !unread && 'bg-muted/40')}>
        <div className="flex gap-3 p-4">
          <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-md', unread ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')} aria-hidden="true">
            <Icon className="size-4" />
          </span>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-medium">
                  {unread && <span className="sr-only">Unread: </span>}
                  {d.title}
                </h3>
                {d.text && <p className="text-sm text-muted-foreground">{d.text}</p>}
                <p className="text-xs text-muted-foreground" title={`${formatDate(n.createdAt)}, ${formatTime(n.createdAt)}`}>
                  {formatRelative(n.createdAt)}
                </p>
              </div>
              {unread && (
                <Button variant="ghost" size="sm" className="-mt-1 -mr-2 h-8 shrink-0 text-muted-foreground" disabled={read.isPending} onClick={markRead}>
                  Mark as read
                </Button>
              )}
            </div>
            {n.sessions.length > 0 && (
              <ul className="divide-y overflow-hidden rounded-lg border bg-card">
                {n.sessions.map((s) => (
                  <SessionLine key={s.id} s={s} onOpen={markRead} />
                ))}
              </ul>
            )}
            {n.total > n.sessions.length && <p className="text-xs text-muted-foreground">And {n.total - n.sessions.length} more, on your calendar.</p>}
            {(n.timeOff || n.hours) && (
              <Button size="sm" variant="outline" className="h-8" asChild>
                <Link to="/time-off" search={{ tab: 'mine' }} onClick={markRead}>
                  Open {n.timeOff ? 'my time off' : 'my hours'}
                </Link>
              </Button>
            )}
          </div>
        </div>
      </Card>
    </li>
  );
}

export function MySettingsLink({ onClick, className }: { onClick?: () => void; className?: string }) {
  return (
    <Button variant="outline" size="sm" className={className} asChild>
      <Link to="/notifications/settings" onClick={onClick}>
        <Settings2 aria-hidden="true" /> My notification settings
      </Link>
    </Button>
  );
}

/** Changes to one's own sessions, time off and hours. */
export function MyNotificationList() {
  const list = useMyNotifications(true);
  const read = useReadMine();
  if (list.isError) return <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />;
  if (!list.data)
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading notifications">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-28 w-full rounded-xl" />
        ))}
      </div>
    );
  const items = list.data.notifications;
  if (!items.length)
    return (
      <EmptyState icon={<CheckCircle2 />} title="Nothing new">
        When someone changes your sessions, time off or weekly hours, it shows up here.
      </EmptyState>
    );
  return (
    <>
      {items.some((n) => !n.readAt) && (
        <Button variant="ghost" size="sm" className="self-end" disabled={read.isPending} onClick={() => read.mutate(undefined)}>
          <CheckCheck aria-hidden="true" /> Mark all as read
        </Button>
      )}
      <ul className="space-y-3">
        {items.map((n) => (
          <MyCard key={n.id} n={n} />
        ))}
      </ul>
      {list.data.truncated && <p className="text-center text-xs text-muted-foreground">Showing the newest {items.length}.</p>}
    </>
  );
}
