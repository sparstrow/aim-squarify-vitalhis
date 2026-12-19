import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { AlertTriangle, Bell, UserMinus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { formatRelative } from '@/lib/format';
import { describeNotification, useCanSeeNotifications, useDismissNotification, useNotifications, useNotificationsSummary } from '@/lib/notifications';
import { cn } from '@/lib/utils';

const PREVIEW = 6;

/**
 * The bell: a count of open notifications, and a short list with an X on each to close it.
 * Hidden for roles that can't see any. `variant="nav"` sits in the sidebar like a nav item.
 */
export function NotificationBell({ collapsed = false, variant = 'nav', onNavigate }: { collapsed?: boolean; variant?: 'nav' | 'icon'; onNavigate?: () => void }) {
  const allowed = useCanSeeNotifications();
  const [open, setOpen] = useState(false);
  const summary = useNotificationsSummary(allowed);
  const list = useNotifications('open', allowed && open);
  const dismiss = useDismissNotification();
  if (!allowed) return null;

  const count = summary.data?.open ?? 0;
  const countText = count > 99 ? '99+' : String(count);
  const label = count ? `Notifications, ${count} open` : 'Notifications';
  const items = list.data?.notifications.slice(0, PREVIEW) ?? [];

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
            className="text-xs font-medium text-primary hover:underline"
            onClick={() => {
              setOpen(false);
              onNavigate?.();
            }}
          >
            View all and history
          </Link>
        </div>
        <div className="max-h-[26rem] overflow-y-auto">
          {list.isError ? (
            <p className="px-3 py-6 text-center text-sm text-destructive">Couldn’t load notifications.</p>
          ) : !list.data ? (
            <div className="space-y-2 p-3">
              {Array.from({ length: 3 }, (_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : !items.length ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">You’re all caught up.</p>
          ) : (
            <ul className="divide-y">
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
                      onClick={() => {
                        setOpen(false);
                        onNavigate?.();
                      }}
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
      </PopoverContent>
    </Popover>
  );
}
