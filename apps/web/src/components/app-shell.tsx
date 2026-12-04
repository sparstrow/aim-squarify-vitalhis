import { useEffect, useState } from 'react';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, House, LogOut, Menu, Monitor, Moon, ScrollText, Sun, X, type LucideIcon } from 'lucide-react';
import { can, ROLE_LABELS, type Permission } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Logo } from '@/components/logo';
import { api } from '@/lib/api';
import { useIdleLogout } from '@/lib/idle';
import { useSession } from '@/lib/session';
import { useTheme, type ThemePref } from '@/lib/theme';
import { cn } from '@/lib/utils';

interface NavItem {
  to: '/' | '/appointments' | '/audit-log';
  label: string;
  icon: LucideIcon;
  /** Hidden for roles without it. The API enforces it regardless. */
  permission?: Permission;
}

// Add a module here when it's built; keep the list short.
const NAV: NavItem[] = [
  { to: '/', label: 'Home', icon: House },
  { to: '/appointments', label: 'Appointments', icon: CalendarClock, permission: 'appointments.read' },
  { to: '/audit-log', label: 'Audit log', icon: ScrollText, permission: 'audit.read' },
];

function NavLink({ item, onNavigate }: { item: NavItem; onNavigate: () => void }) {
  const { data } = useSession();
  if (item.permission && !(data && can(data.user.role, item.permission))) return null;
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      onClick={onNavigate}
      activeOptions={{ exact: item.to === '/' }}
      className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm text-sidebar-foreground/80 outline-none transition-colors duration-(--dur-fast) hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50 data-[status=active]:bg-sidebar-accent data-[status=active]:font-medium data-[status=active]:text-sidebar-accent-foreground"
    >
      <Icon className="size-4" aria-hidden="true" />
      {item.label}
    </Link>
  );
}

function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async (reason: 'idle' | 'signed-out') => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    queryClient.clear();
    await navigate({ to: '/login', search: { reason } });
  };
}

const THEME_OPTIONS: { value: ThemePref; label: string; icon: LucideIcon }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

function UserMenu({ onSignOut }: { onSignOut: () => void }) {
  const { data } = useSession();
  const { theme, setTheme } = useTheme();
  if (!data) return null;
  const { user } = data;
  const initials = user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-auto w-full justify-start gap-2.5 px-2 py-1.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-medium text-primary">{initials}</span>
          <span className="min-w-0 text-left">
            <span className="block truncate text-sm font-medium">{user.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{ROLE_LABELS[user.role]}</span>
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <span className="block truncate font-medium">{user.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as ThemePref)}>
          {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <Icon aria-hidden="true" /> {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOut aria-hidden="true" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppShell() {
  const { data } = useSession();
  const signOut = useSignOut();
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useIdleLogout(data?.idleTimeoutSeconds ?? 900, () => void signOut('idle'));
  useEffect(() => setMobileOpen(false), [pathname]);

  return (
    <div className="flex h-svh overflow-hidden">
      {mobileOpen && (
        <div className="fixed inset-0 z-30 bg-black/40 animate-in fade-in-0 duration-(--dur-base) md:hidden" onClick={() => setMobileOpen(false)} aria-hidden="true" />
      )}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-sidebar-border bg-sidebar transition-transform duration-(--dur-slow) ease-(--ease-decelerate) md:sticky md:top-0 md:h-svh md:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
        aria-label="Main navigation"
      >
        <div className="flex h-14 items-center justify-between px-4">
          <Logo />
          <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setMobileOpen(false)} aria-label="Close menu">
            <X />
          </Button>
        </div>
        <nav className="flex-1 space-y-0.5 px-2 py-2">
          {NAV.map((item) => (
            <NavLink key={item.to} item={item} onNavigate={() => setMobileOpen(false)} />
          ))}
        </nav>
        <div className="border-t border-sidebar-border p-2">
          <UserMenu onSignOut={() => void signOut('signed-out')} />
        </div>
      </aside>

      <div className="flex h-svh min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4 md:hidden">
          <Button variant="ghost" size="icon" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <Menu />
          </Button>
          <Logo />
        </header>
        {/* main scrolls, not the window, so a page can pin its header and scroll only its table. */}
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex min-h-full w-full max-w-[96rem] flex-col gap-6 p-4 md:p-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
