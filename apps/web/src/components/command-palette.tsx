import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Bell, BellRing, Eye, EyeOff, Keyboard, LogOut, Moon, PanelLeft, Sun, UserCog, Users, type LucideIcon } from 'lucide-react';
import { allowedTo, APPOINTMENT_READ_PERMISSIONS, type Permission } from '@vitalhis/shared';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import { toggleAmountsHidden, useAmountsHidden } from '@/lib/amounts';
import { useCan, useSession } from '@/lib/session';
import { SETTINGS_AREAS, type SettingsPath } from '@/components/settings/nav';
import { OPEN_COMMAND_EVENT, openShortcutsDialog, toggleSidebarEvent } from '@/lib/shortcuts';
import { useTheme } from '@/lib/theme';

type NavPath =
  | '/'
  | '/calendar'
  | '/appointments'
  | '/standing-sessions'
  | '/programs'
  | '/slot-finder'
  | '/cover'
  | '/schedule-proposals'
  | '/clients'
  | '/services'
  | '/invoices'
  | '/amounts-check'
  | '/staff'
  | '/time-off'
  | '/locations'
  | '/notes'
  | '/chat'
  | '/procedures'
  | '/knowledge';

interface PageEntry {
  to: NavPath | '/calendar/staff' | '/calendar/clients' | '/notifications' | '/notifications/settings' | SettingsPath;
  label: string;
  icon: LucideIcon;
  permission?: Permission | readonly Permission[];
}

const EXTRA_PAGES: PageEntry[] = [
  { to: '/notifications', label: 'Notifications', icon: Bell, permission: ['clients.read', 'staff.read', 'appointments.read_own', 'time_off.request'] },
  { to: '/notifications/settings', label: 'My notification settings', icon: BellRing },
  // Every settings page (components/settings/nav.ts); configuration pages read "Settings: …".
  ...SETTINGS_AREAS.flatMap((a) =>
    a.groups.flatMap((g) => g.pages.map((pg) => ({ to: pg.to, label: a.id === 'configuration' ? `Settings: ${pg.label}` : pg.label, icon: pg.icon, permission: pg.permission }))),
  ),
];

/**
 * Global Command Palette (`Ctrl/⌘+K`): jump to any permitted page, toggle theme,
 * open keyboard shortcuts, toggle sidebar, or sign out.
 */
export function CommandPalette({ nav, onSignOut }: { nav: readonly PageEntry[]; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const { data } = useSession();
  const { resolved, setTheme } = useTheme();
  const seesMoney = useCan('billing.read');
  const amountsHidden = useAmountsHidden();
  const navigate = useNavigate();

  useEffect(() => {
    const onOpen = () => setOpen(true);
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener(OPEN_COMMAND_EVENT, onOpen);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(OPEN_COMMAND_EVENT, onOpen);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const pages = useMemo(
    () =>
      nav.flatMap<PageEntry>((p) => {
        if (p.to === '/calendar') {
          return [
            p,
            { to: '/calendar/staff', label: `${p.label}: Staff view`, icon: UserCog, permission: 'appointments.read' },
            { to: '/calendar/clients', label: `${p.label}: Client view`, icon: Users, permission: 'appointments.read' },
          ];
        }
        if (p.to === '/knowledge') return [...EXTRA_PAGES, p];
        return [p];
      }),
    [nav],
  );

  const accessiblePages = pages.filter((p) => !p.permission || (data && allowedTo(data.user.permissions, p.permission)));

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Command palette"
      description="Jump to a page or run an action."
    >
      <CommandInput placeholder="Type a command or page…" />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandGroup heading="Pages">
          {accessiblePages.map((p) => {
            const Icon = p.icon;
            return (
              <CommandItem key={p.to} onSelect={() => run(() => void navigate({ to: p.to }))}>
                <Icon aria-hidden="true" />
                <span>{p.label}</span>
              </CommandItem>
            );
          })}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Actions">
          <CommandItem onSelect={() => run(() => setTheme(resolved === 'dark' ? 'light' : 'dark'))}>
            {resolved === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
            <span>Switch to {resolved === 'dark' ? 'light' : 'dark'} theme</span>
            <CommandShortcut>⇧D</CommandShortcut>
          </CommandItem>
          {seesMoney && (
            <CommandItem onSelect={() => run(toggleAmountsHidden)}>
              {amountsHidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
              <span>{amountsHidden ? 'Show amounts' : 'Hide amounts'}</span>
              <CommandShortcut>⇧H</CommandShortcut>
            </CommandItem>
          )}
          <CommandItem onSelect={() => run(openShortcutsDialog)}>
            <Keyboard aria-hidden="true" />
            <span>Keyboard shortcuts</span>
            <CommandShortcut>?</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={() => run(toggleSidebarEvent)}>
            <PanelLeft aria-hidden="true" />
            <span>Toggle sidebar</span>
            <CommandShortcut>⌘B</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={() => run(onSignOut)}>
            <LogOut aria-hidden="true" />
            <span>Sign out</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
