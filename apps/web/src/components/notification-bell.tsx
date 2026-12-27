import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { AlertTriangle, Bell, UserMinus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { formatRelative } from '@/lib/format';
import { describeNotification, useCanSeeNotifications, useDismissNotification, useNotifications, useNotificationsSummary } from '@/lib/notifications';
import { describeMine, sessionWhen, useHasMyNotifications, useMyNotifications, useMyUnread, useReadMine } from '@/lib/my-notifications';
import { MY_ICONS } from '@/components/my-notifications/list';
import { cn } from '@/lib/utils';

const PREVIEW = 6;

/**
 * The bell: a count of open notifications, and a short list with an X on each to close it.
 * The person's own news comes first (lib/my-notifications). Hidden for people with neither. `variant="nav"` sits in the sidebar like a nav item.
 */
export function NotificationBell({ collapsed = false, variant = 'nav', onNavigate }: { collapsed?: boolean; variant?: 'nav' | 'icon'; onNavigate?: () => void }) {
  const clinic = useCanSeeNotifications();
  const mine = useHasMyNotifications();
  const [open, setOpen] = useState(false);
  const summary = useNotificationsSummary(clinic);
  const unread = useMyUnread(mine);
  const list = useNotifications('open', clinic && open);
  const own = useMyNotifications(mine && open);
  const read = useReadMine();
  const dismiss = useDismissNotification();
  if (!clinic && !mine) return null;

  const count = (clinic ? (summary.data?.open ?? 0) : 0) + unread;
  const countText = count > 99 ? '99+' : String(count);
  const label = count ? `Notifications, ${count} new or open` : 'Notifications';
  const news = own.data?.notifications.filter((n) => !n.readAt).slice(0, PREVIEW) ?? [];
  const items = list.data?.notifications.slice(0, PREVIEW) ?? [];
  const loading = (clinic && !list.data) || (mine && !own.data);
  const close = () => {
    setOpen(false);
    onNavigate?.();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {variant === 'icon' ? (
          <Button variant="ghost" size="icon" className="relative" aria-label={label} title={label}>
            <Bell aria-hidden="true" />
            {count > 0 && (
              <span
                className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white"
                aria-hidden="true"
              >
                {countText}
              </span>
            )}
          </Button>
        ) : (
          <button
            type="button"
            aria-label={label}
            title={collapsed ? label : undefined}
            className={cn(
              'relative flex h-9 w-full items-center gap-3 rounded-md px-2.5 text-sm text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              open && 'bg-sidebar-accent text-sidebar-accent-foreground',
            )}
          >
            <span className="relative shrink-0">
              <Bell className="size-4" aria-hidden="true" />
              {count > 0 && collapsed && <span className="absolute -top-1 -right-1 size-2 rounded-full bg-destructive" aria-hidden="true" />}
            </span>
            <span className={cn('flex-1 truncate text-left transition-opacity duration-(--dur-fast)', collapsed && 'pointer-events-none opacity-0')}>Notifications</span>
            {count > 0 && !collapsed && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[11px] font-semibold text-white" aria-hidden="true">
                {countText}
              </span>
            )}
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent side={variant === 'nav' ? 'right' : 'bottom'} align={variant === 'nav' ? 'end' : 'end'} className="w-96 max-w-[calc(100vw-1rem)] p-0">
        <div className="flex items-center justify-between border-b px-3 py-2.5">
          <h2 className="text-sm font-semibold">Notifications</h2>
          <Link
            to="/notifications"
            search={clinic ? {} : { tab: 'mine' }}
            className="text-xs font-medium text-primary hover:underline"
            onClick={close}
          >
            {clinic ? 'View all and history' : 'View all'}
          </Link>
        </div>
        <div className="max-h-[26rem] overflow-y-auto">
          {list.isError || own.isError ? (
            <p className="px-3 py-6 text-center text-sm text-destructive">Couldn’t load notifications.</p>
          ) : loading ? (
            <div className="space-y-2 p-3">
              {Array.from({ length: 3 }, (_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : !items.length && !news.length ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">You’re all caught up.</p>
          ) : (
            <ul className="divide-y">
              {news.map((n) => {
                const d = describeMine(n);
                const Icon = MY_ICONS[n.kind];
                const first = n.sessions[0];
                return (
                  <li key={n.id} className="flex gap-2.5 px-3 py-2.5">
                    <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                    <Link
                      to="/notifications"
                      search={{ tab: 'mine' }}
                      className="min-w-0 flex-1 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      onClick={close}
                    >
                      <p className="truncate text-sm font-medium">{d.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{[first ? sessionWhen(first) : d.text, formatRelative(n.createdAt)].filter(Boolean).join(' · ')}</p>
                    </Link>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 shrink-0 text-muted-foreground"
                      aria-label={`Mark as read: ${d.title}`}
                      title="Mark as read"
                      disabled={read.isPending}
                      onClick={() => read.mutate([n.id])}
                    >
                      <X />
                    </Button>
                  </li>
                );
              })}
              {items.map((n) => {
                const d = describeNotification(n);
                return (
                  <li key={n.id} className="flex gap-2.5 px-3 py-2.5">
                    {n.kind === 'staff_left' || n.kind === 'client_left' ? (
                      <UserMinus className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-warning" aria-hidden="true" />
                    )}
                    <Link
                      to="/notifications"
                      className="min-w-0 flex-1 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      search={{ tab: 'open' }}
                      onClick={close}
                    >
                      <p className="truncate text-sm font-medium">{d.title}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {n.subject.type === 'client' ? 'Client' : 'Staff'}: {n.subject.name} · {formatRelative(n.createdAt)}
                      </p>
                    </Link>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 shrink-0 text-muted-foreground"
                      aria-label={`Close notification: ${d.title}, ${n.subject.name}`}
                      title="Close (moves to History)"
                      disabled={dismiss.isPending}
                      onClick={() => dismiss.mutate(n.id)}
                    >
                      <X />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {list.data && list.data.notifications.length > PREVIEW && (
            <p className="border-t px-3 py-2 text-center text-xs text-muted-foreground">
              {list.data.notifications.length - PREVIEW} more on the Notifications page
            </p>
          )}
        </div>
        <Link to="/notifications/settings" onClick={close} className="block border-t px-3 py-2 text-xs font-medium text-primary hover:underline">
          My notification settings
        </Link>
      </PopoverContent>
    </Popover>
  );
}
