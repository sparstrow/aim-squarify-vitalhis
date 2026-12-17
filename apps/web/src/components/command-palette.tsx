import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { CalendarCheck2, CalendarClock, CalendarDays, CalendarSearch, Repeat, House, MapPin, Keyboard, LogOut, Moon, NotebookPen, PanelLeft, ScrollText, Settings, ShieldCheck, Stethoscope, Sun, UserCog, UserRoundX, Users, KeyRound, Bell, TreePalm, type LucideIcon, BookOpen } from 'lucide-react';
import { allowedTo, APPOINTMENT_READ_PERMISSIONS, NOTE_READ_PERMISSION, type Permission } from '@vitalhis/shared';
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
import { useSession } from '@/lib/session';
import { OPEN_COMMAND_EVENT, openShortcutsDialog, toggleSidebarEvent } from '@/lib/shortcuts';
import { useTheme } from '@/lib/theme';

const NOTE_READ_PERMISSIONS = Object.values(NOTE_READ_PERMISSION);

interface PageEntry {
  to: '/' | '/calendar' | '/calendar/staff' | '/calendar/clients' | '/appointments' | '/standing-sessions' | '/slot-finder' | '/cover' | '/schedule-proposals' | '/clients' | '/services' | '/staff' | '/time-off' | '/locations' | '/notes' | '/notifications' | '/users' | '/roles' | '/settings' | '/audit-log' | '/knowledge';
  label: string;
  icon: LucideIcon;
  permission?: Permission | readonly Permission[];
}

const PAGES: PageEntry[] = [
  { to: '/', label: 'Home', icon: House },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays, permission: APPOINTMENT_READ_PERMISSIONS },
  { to: '/calendar/staff', label: 'Calendar: Staff view', icon: UserCog, permission: APPOINTMENT_READ_PERMISSIONS },
  { to: '/calendar/clients', label: 'Calendar: Client view', icon: Users, permission: APPOINTMENT_READ_PERMISSIONS },
  { to: '/appointments', label: 'Appointments', icon: CalendarClock, permission: APPOINTMENT_READ_PERMISSIONS },
  { to: '/standing-sessions', label: 'Standing sessions', icon: Repeat, permission: 'schedule.plan' },
  { to: '/slot-finder', label: 'Slot Finder', icon: CalendarSearch, permission: 'schedule.plan' },
  { to: '/cover', label: 'Sick-day cover', icon: UserRoundX, permission: 'schedule.plan' },
  { to: '/schedule-proposals', label: 'Schedule Proposals', icon: CalendarCheck2, permission: 'schedule.plan' },
  { to: '/clients', label: 'Clients', icon: Users, permission: 'clients.read' },
  { to: '/services', label: 'Services', icon: Stethoscope, permission: 'services.read' },
  { to: '/staff', label: 'Staff', icon: UserCog, permission: 'staff.read' },
  { to: '/time-off', label: 'Time off', icon: TreePalm, permission: ['time_off.request', 'time_off.approve'] },
  { to: '/locations', label: 'Locations', icon: MapPin, permission: 'locations.read' },
  { to: '/notes', label: 'Notes', icon: NotebookPen, permission: NOTE_READ_PERMISSIONS },
  { to: '/notifications', label: 'Notifications', icon: Bell, permission: ['clients.read', 'staff.read'] },
  { to: '/users', label: 'Users', icon: KeyRound, permission: 'users.manage' },
  { to: '/roles', label: 'Roles & access', icon: ShieldCheck, permission: 'users.manage' },
  { to: '/settings', label: 'Settings', icon: Settings, permission: 'users.manage' },
  { to: '/audit-log', label: 'Audit log', icon: ScrollText, permission: 'audit.read' },
  { to: '/knowledge', label: 'Knowledge center', icon: BookOpen },
];

/**
 * Global Command Palette (`Ctrl/⌘+K`): jump to any permitted page, toggle theme,
 * open keyboard shortcuts, toggle sidebar, or sign out.
 */
export function CommandPalette({ onSignOut }: { onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const { data } = useSession();
  const { resolved, setTheme } = useTheme();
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

  const accessiblePages = PAGES.filter((p) => !p.permission || (data && allowedTo(data.user.permissions, p.permission)));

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
