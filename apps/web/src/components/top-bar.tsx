import { useState } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { BellRing, ChevronDown, ChevronRight, Command, Eye, EyeOff, LogOut, Monitor, Moon, Pencil, Search, Sun, type LucideIcon } from 'lucide-react';
import { allowedTo, ROLE_LABELS } from '@vitalhis/shared';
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
import { ClientSwitcher } from '@/components/client-switcher';
import { CLIENTS_HELP } from '@/components/clients-help';
import { ProfilePager } from '@/components/profile-pager';
import { StaffSwitcher } from '@/components/staff-switcher';
import { HelpTarget } from '@/components/help/help-target';
import { STAFF_HELP } from '@/components/staff-profile/help';
import { NotificationBell } from '@/components/notification-bell';
import { OwnNameDialog } from '@/components/users/own-name-dialog';
import { SETTINGS_AREAS } from '@/components/settings/nav';
import { toggleAmountsHidden, useAmountsHidden } from '@/lib/amounts';
import { useCan, useSession } from '@/lib/session';
import { openCommandPalette, openShortcutsDialog } from '@/lib/shortcuts';
import { useCurrentTopBarHelp } from '@/lib/top-bar-help';
import { useTheme, type ThemePref } from '@/lib/theme';
import { cn } from '@/lib/utils';

type CrumbTo = '/' | '/calendar' | '/programs' | '/clients' | '/staff' | '/settings' | '/notifications';

interface Crumb {
  label: string;
  to?: CrumbTo;
}

const SETTINGS_PAGES = SETTINGS_AREAS.flatMap((a) => a.groups.flatMap((g) => g.pages));

const THEME_OPTIONS: { value: ThemePref; label: string; icon: LucideIcon }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const SEARCH_HINT = IS_MAC ? '⌘ K' : 'Ctrl K';

/** Static breadcrumbs for the current route. A client or staff profile's last one is swapped for the name and switcher. */
function breadcrumbsFor(pathname: string, nav: readonly { to: string; label: string }[]): Crumb[] {
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const labelOf = (to: string, fallback: string) => nav.find((n) => n.to === to)?.label ?? fallback;
  const root: Crumb = { label: 'VitalHIS', to: '/' };

  if (path === '/calendar/staff') return [root, { label: labelOf('/calendar', 'Calendar'), to: '/calendar' }, { label: 'Staff view' }];
  if (path === '/calendar/clients') return [root, { label: labelOf('/calendar', 'Calendar'), to: '/calendar' }, { label: 'Client view' }];
  if (path === '/clients/profile') return [root, { label: labelOf('/clients', 'Clients'), to: '/clients' }, { label: 'Client profile' }];
  if (path.startsWith('/programs/')) return [root, { label: labelOf('/programs', 'Programs & events'), to: '/programs' }, { label: 'Program' }];
  if (path.startsWith('/staff/')) return [root, { label: labelOf('/staff', 'Staff'), to: '/staff' }, { label: 'Staff profile' }];
  if (path === '/settings' || path.startsWith('/settings/')) {
    const page = SETTINGS_PAGES.find((p) => path === p.to || path.startsWith(`${p.to}/`));
    return page ? [root, { label: 'Settings', to: '/settings' }, { label: page.label }] : [root, { label: 'Settings' }];
  }
  if (path === '/notifications') return [root, { label: 'Notifications' }];
  if (path === '/notifications/settings') return [root, { label: 'Notifications', to: '/notifications' }, { label: 'My settings' }];

  const exact = nav.find((n) => n.to === path);
  if (exact) return [root, { label: exact.label }];
  const prefix = nav.find((n) => path.startsWith(`${n.to}/`));
  if (prefix) return [root, { label: prefix.label }];
  return [root];
}

/**
 * Account menu trigger and dropdown. `variant="topbar"` shows a chevron, hides name/role below lg,
 * and opens downwards aligned right; `variant="menu"` is the wide row under More on a phone.
 */
export function UserMenu({
  variant = 'menu',
  onSignOut,
}: {
  variant?: 'menu' | 'topbar';
  onSignOut: () => void;
}) {
  const { data } = useSession();
  const { theme, setTheme } = useTheme();
  const seesMoney = useCan('billing.read');
  const amountsHidden = useAmountsHidden();
  const [naming, setNaming] = useState(false);
  if (!data) return null;
  const { user } = data;
  const initials = user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  // Roles are shown only to people who manage access; everyone else sees their email.
  const subline = allowedTo(user.permissions, 'users.manage') ? ROLE_LABELS[user.role] : user.email;
  const topbar = variant === 'topbar';

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {topbar ? (
            <Button
              variant="ghost"
              className="group h-auto shrink-0 gap-2 px-1.5 py-1"
              aria-label={`Account: ${user.name}`}
              title={user.name}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-medium text-primary">
                {initials}
              </span>
              <span className="hidden max-w-40 min-w-0 text-left leading-tight lg:block">
                <span className="block truncate text-sm font-medium">{user.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{subline}</span>
              </span>
              <ChevronDown
                className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--dur-fast) group-data-[state=open]:rotate-180"
                aria-hidden="true"
              />
            </Button>
          ) : (
            <Button variant="ghost" className="h-auto w-full justify-start gap-2.5 overflow-hidden px-1.5 py-1.5" aria-label={`Account: ${user.name}`}>
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-medium text-primary">{initials}</span>
              <span className="min-w-0 text-left">
                <span className="block truncate text-sm font-medium">{user.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{subline}</span>
              </span>
            </Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align={topbar ? 'end' : 'start'} side={topbar ? 'bottom' : 'top'} className="w-56" onCloseAutoFocus={(e) => naming && e.preventDefault()}>
          <DropdownMenuLabel className="font-normal">
            <span className="block truncate font-medium">{user.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{user.email}</span>
          </DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => setNaming(true)}>
            <Pencil aria-hidden="true" /> Change name
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/notifications/settings">
              <BellRing aria-hidden="true" /> My notification settings
            </Link>
          </DropdownMenuItem>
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
          {seesMoney && (
            <>
              <DropdownMenuItem onSelect={toggleAmountsHidden}>
                {amountsHidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />} {amountsHidden ? 'Show amounts' : 'Hide amounts'}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onSelect={onSignOut}>
            <LogOut aria-hidden="true" /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {naming && <OwnNameDialog current={user.name} onClose={() => setNaming(false)} />}
    </>
  );
}

/**
 * Hides every dollar value on screen, for sharing it. Stays clearly on while amounts are hidden, so
 * nobody wonders where they went. Only for people who can see them.
 */
function AmountsButton() {
  const seesMoney = useCan('billing.read');
  const hidden = useAmountsHidden();
  if (!seesMoney) return null;
  const label = hidden ? 'Show amounts' : 'Hide amounts';
  return (
    <Button
      type="button"
      variant={hidden ? 'secondary' : 'ghost'}
      size={hidden ? 'default' : 'icon'}
      onClick={toggleAmountsHidden}
      aria-label={label}
      title={`${label} (Shift+H)`}
      className={cn(hidden && 'gap-2 px-2.5')}
    >
      {hidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      {hidden && <span className="hidden text-xs font-medium xl:inline">Amounts hidden</span>}
    </Button>
  );
}

/** Desktop-only top bar (md+): breadcrumb on the left, global utilities and account on the right. */
export function TopBar({ nav, onSignOut }: { nav: readonly { to: string; label: string }[]; onSignOut: () => void }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { resolved, setTheme } = useTheme();
  const crumbs = breadcrumbsFor(pathname, nav);
  const pageHelp = useCurrentTopBarHelp();
  const staffId = /^\/staff\/([^/]+)\/?$/.exec(pathname)?.[1];
  const onClient = /^\/clients\/profile\/?$/.test(pathname);
  const onProfile = !!staffId || onClient;
  const themeLabel = resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';

  return (
    <header className="hidden h-14 shrink-0 items-center justify-between gap-3 border-b bg-background px-5 md:flex">
      <nav aria-label="Breadcrumb" className="min-w-0">
        <ol className="flex min-w-0 items-center gap-1.5 text-sm">
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1;
            return (
              <li key={`${c.label}-${i}`} className={cn('flex items-center gap-1.5', last ? 'min-w-0' : 'shrink-0', onProfile && i === 0 && 'max-xl:hidden', onProfile && i === 1 && 'max-lg:hidden')}>
                {i > 0 && <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground', onProfile && i === 1 && 'max-xl:hidden', onProfile && i === 2 && 'max-lg:hidden')} aria-hidden="true" />}
                {last && staffId ? (
                  <>
                    <StaffSwitcher staffId={staffId} />
                    <HelpTarget help={STAFF_HELP.switcher} className="max-xl:hidden">{null}</HelpTarget>
                  </>
                ) : last && onClient ? (
                  <>
                    <ClientSwitcher />
                    <HelpTarget help={CLIENTS_HELP.switcher} className="max-xl:hidden">{null}</HelpTarget>
                  </>
                ) : last || !c.to ? (
                  <>
                    <span aria-current={last ? 'page' : undefined} className="truncate font-medium text-foreground">
                      {c.label}
                    </span>
                    {last && pageHelp && <HelpTarget help={pageHelp}>{null}</HelpTarget>}
                  </>
                ) : (
                  <Link
                    to={c.to}
                    className="shrink-0 text-muted-foreground transition-colors duration-(--dur-fast) hover:text-foreground focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {c.label}
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="flex shrink-0 items-center gap-1.5">
        <div className="mr-2 empty:hidden">
          <ProfilePager />
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={openCommandPalette}
          aria-label="Search pages"
          title={`Search pages (${SEARCH_HINT})`}
          className={cn(
            'size-9 shrink-0 justify-center px-0 text-muted-foreground',
            // A profile needs the room for the name and Prev / Next, so the field waits for a wider window.
            onProfile
              ? 'max-2xl:border-transparent max-2xl:bg-transparent max-2xl:shadow-none max-2xl:dark:border-transparent max-2xl:dark:bg-transparent 2xl:w-52 2xl:justify-start 2xl:gap-2 2xl:px-2.5'
              : 'max-lg:border-transparent max-lg:bg-transparent max-lg:shadow-none max-lg:dark:border-transparent max-lg:dark:bg-transparent lg:w-52 lg:justify-start lg:gap-2 lg:px-2.5',
          )}
        >
          <Search className="size-4 shrink-0" aria-hidden="true" />
          <span className={cn('hidden flex-1 truncate text-left text-sm font-normal', onProfile ? '2xl:inline' : 'lg:inline')}>Search pages…</span>
          <kbd className={cn('hidden shrink-0 rounded-sm border bg-muted px-1.5 py-0.5 font-mono text-[11px] leading-none font-medium text-muted-foreground', onProfile ? '2xl:inline-flex' : 'lg:inline-flex')}>
            {SEARCH_HINT}
          </kbd>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={openShortcutsDialog}
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
        >
          <Command aria-hidden="true" />
        </Button>
        <AmountsButton />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}
          aria-label={themeLabel}
          title={`${themeLabel} (Shift+D)`}
        >
          {resolved === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
        </Button>
        <NotificationBell />
        <UserMenu variant="topbar" onSignOut={onSignOut} />
      </div>
    </header>
  );
}
