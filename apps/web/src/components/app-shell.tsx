import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, Outlet, useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck2, BookOpen, CalendarClock, CalendarDays, CalendarSearch, Repeat, House, MapPin, Menu, MessagesSquare, NotebookPen, PanelLeftClose, PanelLeftOpen, Receipt, Scale, Settings, ChevronRight, Stethoscope, Tent, TreePalm, UserCog, UserRoundX, Users, Workflow, X, type LucideIcon } from 'lucide-react';
import { allowedTo, APPOINTMENT_READ_PERMISSIONS, DEFAULT_IDLE_SIGN_OUT, NOTE_READ_PERMISSION, type Permission } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AppContextMenu } from '@/components/app-context-menu';
import { AskIcon, AskPanel } from '@/components/ai-chat/ask-panel';
import { NotificationBell } from '@/components/notification-bell';
import { CommandPalette } from '@/components/command-palette';
import { TopBar, UserMenu } from '@/components/top-bar';
import { Logo, LogoMark } from '@/components/logo';
import { ShortcutsDialog } from '@/components/shortcuts-dialog';
import { useCanAsk } from '@/lib/ai-chat';
import { api } from '@/lib/api';
import { useChatLive, useUnreadChats } from '@/lib/chat';
import { stopAlertsHere } from '@/lib/chat-alerts';
import { usePhoneAlertTaps } from '@/lib/my-notifications';
import { AlertsPrompt } from '@/components/chat/alerts-prompt';
import { useIdleLogout } from '@/lib/idle';
import { toggleAmountsHidden } from '@/lib/amounts';
import { announceSessionChange, leaveForSignIn, useRememberTabUser, useSessionChange, type SignOutReason } from '@/lib/return-to';
import { useCan, useSession } from '@/lib/session';
import { timeOffSummaryQuery } from '@/pages/time-off';
import { hasOpenOverlay, isTypingTarget, TOGGLE_SIDEBAR_EVENT } from '@/lib/shortcuts';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { firstPage, visibleAreas } from '@/components/settings/nav';

const NOTE_READ_PERMISSIONS = Object.values(NOTE_READ_PERMISSION);

interface NavItem {
  to: '/' | '/calendar' | '/appointments' | '/standing-sessions' | '/programs' | '/slot-finder' | '/cover' | '/schedule-proposals' | '/clients' | '/services' | '/invoices' | '/amounts-check' | '/staff' | '/time-off' | '/locations' | '/notes' | '/chat' | '/procedures' | '/knowledge';
  label: string;
  icon: LucideIcon;
  /** Hidden for roles without it. The API enforces it regardless. */
  permission?: Permission | readonly Permission[];
}

// Add a module here when it's built; keep the list short.
const NAV: NavItem[] = [
  { to: '/', label: 'Home', icon: House },
  { to: '/chat', label: 'Team chat', icon: MessagesSquare, permission: 'chat.use' },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays, permission: APPOINTMENT_READ_PERMISSIONS },
  { to: '/appointments', label: 'Appointments', icon: CalendarClock, permission: APPOINTMENT_READ_PERMISSIONS },
  { to: '/standing-sessions', label: 'Weekly recurring sessions', icon: Repeat, permission: ['schedule.plan', 'appointments.read_own'] },
  { to: '/programs', label: 'Programs & events', icon: Tent, permission: APPOINTMENT_READ_PERMISSIONS },
  { to: '/slot-finder', label: 'Slot Finder', icon: CalendarSearch, permission: 'schedule.plan' },
  { to: '/cover', label: 'Sick-day cover', icon: UserRoundX, permission: 'schedule.plan' },
  { to: '/clients', label: 'Clients', icon: Users, permission: 'clients.read' },
  { to: '/schedule-proposals', label: 'Schedule Proposals', icon: CalendarCheck2, permission: 'schedule.plan' },
  { to: '/services', label: 'Services', icon: Stethoscope, permission: 'services.read' },
  { to: '/invoices', label: 'Invoices', icon: Receipt, permission: 'invoices.read' },
  { to: '/amounts-check', label: 'Amounts check', icon: Scale, permission: 'billing.read' },
  { to: '/staff', label: 'Staff', icon: UserCog, permission: 'staff.read' },
  { to: '/time-off', label: 'Time off', icon: TreePalm, permission: ['time_off.request', 'time_off.approve'] },
  { to: '/locations', label: 'Locations', icon: MapPin, permission: 'locations.read' },
  { to: '/notes', label: 'Notes', icon: NotebookPen, permission: NOTE_READ_PERMISSIONS },
  { to: '/procedures', label: 'Scheduling procedures', icon: Workflow, permission: 'procedures.read' },
  { to: '/knowledge', label: 'Knowledge center', icon: BookOpen, permission: 'knowledge.read' },
];

/** Labels fade out on the collapsed rail but stay in the DOM, so links keep their accessible names. */
const fade = (collapsed: boolean) =>
  cn('truncate transition-opacity duration-(--dur-fast) ease-(--ease-standard)', collapsed && 'pointer-events-none opacity-0');

function NavLink({ item, collapsed, onNavigate }: { item: NavItem; collapsed: boolean; onNavigate: () => void }) {
  const { data } = useSession();
  if (item.permission && !(data && allowedTo(data.user.permissions, item.permission))) return null;
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      onClick={onNavigate}
      activeOptions={{ exact: item.to === '/' }}
      title={collapsed ? item.label : undefined}
      className="relative flex h-9 items-center gap-2.5 overflow-hidden rounded-md px-2.5 text-sm text-sidebar-foreground/80 outline-none transition-colors duration-(--dur-fast) hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50 data-[status=active]:bg-sidebar-accent data-[status=active]:font-medium data-[status=active]:text-sidebar-accent-foreground"
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      <span className={fade(collapsed)}>{item.label}</span>
      {item.to === '/time-off' && <PendingTimeOff collapsed={collapsed} />}
      {item.to === '/chat' && <UnreadChats collapsed={collapsed} />}
    </Link>
  );
}

/** Requests waiting for the scheduling team, on the Time off link. */
function PendingTimeOff({ collapsed }: { collapsed: boolean }) {
  const canApprove = useCan('time_off.approve');
  const { data } = useQuery({ ...timeOffSummaryQuery, enabled: canApprove });
  if (!data?.pending) return null;
  return <NavCount n={data.pending} label={`${data.pending} waiting for approval`} collapsed={collapsed} />;
}

/** Chats with something new, on the Team chat link. */
function UnreadChats({ collapsed }: { collapsed: boolean }) {
  const n = useUnreadChats();
  return n ? <NavCount n={n} label={n === 1 ? '1 chat with new messages' : `${n} chats with new messages`} collapsed={collapsed} /> : null;
}

function NavCount({ n, label, collapsed }: { n: number; label: string; collapsed: boolean }) {
  return (
    <span
      className={cn(
        'ml-auto rounded-full bg-primary px-1.5 text-[10.5px] leading-4 font-semibold text-primary-foreground tabular-nums',
        collapsed && 'absolute top-1 left-6 ml-0 px-1',
      )}
      aria-label={label}
    >
      {n}
    </span>
  );
}

/** Phones: Team chat in the top bar, one tap away from any page. */
function PhoneChatLink() {
  const allowed = useCan('chat.use');
  const n = useUnreadChats();
  if (!allowed) return null;
  return (
    <Button asChild variant="ghost" size="icon" className="relative">
      <Link to="/chat" aria-label={n ? `Team chat, ${n} with new messages` : 'Team chat'}>
        <MessagesSquare />
        {n > 0 && <span className="absolute top-0.5 right-0 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-primary-foreground tabular-nums">{n}</span>}
      </Link>
    </Button>
  );
}

/**
 * Settings, at the foot of the sidebar: a menu of its areas (Organization, Configuration), each
 * opening its own second menu beside the page. Shown when the person can open any settings page.
 */
function SettingsMenu({ collapsed, onNavigate }: { collapsed: boolean; onNavigate: () => void }) {
  const { data } = useSession();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const areas = visibleAreas(data?.user.permissions ?? []);
  if (!areas.length) return null;
  const active = pathname === '/settings' || pathname.startsWith('/settings/');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        title={collapsed ? 'Settings' : undefined}
        data-status={active ? 'active' : undefined}
        className="relative flex h-9 w-full items-center gap-2.5 overflow-hidden rounded-md px-2.5 text-sm text-sidebar-foreground/80 outline-none transition-colors duration-(--dur-fast) hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50 data-[status=active]:bg-sidebar-accent data-[status=active]:font-medium data-[status=active]:text-sidebar-accent-foreground"
      >
        <Settings className="size-4 shrink-0" aria-hidden="true" />
        <span className={cn('flex-1 text-left', fade(collapsed))}>Settings</span>
        <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground', fade(collapsed))} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end" sideOffset={8} className="w-52">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Settings</DropdownMenuLabel>
        {areas.map((a) => {
          const Icon = a.icon;
          return (
            <DropdownMenuItem
              key={a.id}
              onSelect={() => {
                onNavigate();
                void navigate({ to: firstPage(a) });
              }}
            >
              <Icon aria-hidden="true" /> {a.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function useSignOut() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return async (reason: SignOutReason) => {
    if (reason === 'signed-out') await stopAlertsHere().catch(() => {});
    // Expired: already over, and another tab may have signed in again since.
    if (reason !== 'expired') await api('/auth/logout', { method: 'POST' }).catch(() => {});
    await leaveForSignIn(router, queryClient, reason);
    if (reason === 'signed-out') announceSessionChange();
  };
}

const PINNED_KEY = 'vitalhis.sidebar.pinned';
const DESKTOP = '(min-width: 768px)';

function useDesktop() {
  const [desktop, setDesktop] = useState(() => window.matchMedia(DESKTOP).matches);
  useEffect(() => {
    const m = window.matchMedia(DESKTOP);
    const on = () => setDesktop(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return desktop;
}

/**
 * Desktop: the sidebar is pinned open (content sits beside it) or collapsed to an icon rail that
 * widens over the content while hovered or focused. Ctrl/⌘+B toggles. Mobile: an off-canvas drawer.
 */
export function AppShell() {
  const { data } = useSession();
  const { resolved, setTheme } = useTheme();
  const seesMoney = useCan('billing.read');
  const signOut = useSignOut();
  const desktop = useDesktop();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pinned, setPinned] = useState(() => localStorage.getItem(PINNED_KEY) !== '0');
  const [peek, setPeek] = useState(false);
  const [asking, setAsking] = useState(false);
  const canAsk = useCanAsk();
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useChatLive();
  usePhoneAlertTaps();
  useIdleLogout(data ? data.idleTimeoutSeconds : DEFAULT_IDLE_SIGN_OUT * 60, (reason) => void signOut(reason));
  useRememberTabUser(data?.user.id);
  // Signed out in another tab: this one too. Someone else signed in there: nothing of the last person stays here.
  useSessionChange((session, was) => {
    if (!session) void signOut('expired');
    else if (was && was.user.id !== session.user.id) window.location.assign('/');
  });
  useEffect(() => setMobileOpen(false), [pathname]);
  useEffect(() => localStorage.setItem(PINNED_KEY, pinned ? '1' : '0'), [pinned]);
  useEffect(() => {
    const onToggleSidebar = () => {
      setPinned((p) => !p);
      setPeek(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        onToggleSidebar();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.shiftKey && e.key.toLowerCase() === 'd') {
        if (isTypingTarget(e.target) || hasOpenOverlay()) return;
        e.preventDefault();
        setTheme(resolved === 'dark' ? 'light' : 'dark');
      }
      // Works with a dialog or panel open too: that is when an amount may need hiding fast.
      if (seesMoney && !e.ctrlKey && !e.metaKey && !e.altKey && e.shiftKey && e.key.toLowerCase() === 'h') {
        if (isTypingTarget(e.target)) return;
        e.preventDefault();
        toggleAmountsHidden();
      }
    };
    window.addEventListener(TOGGLE_SIDEBAR_EVENT, onToggleSidebar);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(TOGGLE_SIDEBAR_EVENT, onToggleSidebar);
      window.removeEventListener('keydown', onKey);
    };
  }, [resolved, setTheme, seesMoney]);
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  const open = !desktop || pinned || peek;
  const collapsed = !open;
  // A short close delay so brushing past the edge doesn't flicker the rail.
  const showPeek = () => {
    clearTimeout(closeTimer.current);
    if (!pinned) setPeek(true);
  };
  const hidePeek = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setPeek(false), 160);
  };
  const togglePin = () => {
    setPinned((p) => !p);
    setPeek(false);
  };

  return (
    <AppContextMenu className="relative flex h-svh overflow-hidden">
      {mobileOpen && (
        <div className="fixed inset-0 z-30 bg-black/40 animate-in fade-in-0 duration-(--dur-base) md:hidden" onClick={() => setMobileOpen(false)} aria-hidden="true" />
      )}
      {/* Desktop spacer: reserves the pinned width, or just the rail when collapsed (the peek overlays content). */}
      <div
        className="relative z-40 hidden shrink-0 transition-[width] duration-(--dur-base) ease-(--ease-standard) md:block"
        style={{ width: pinned ? '15rem' : '3.5rem' }}
      >
        <SidebarPanel
          className="absolute inset-y-0 left-0"
          style={{ width: open ? '15rem' : '3.5rem' }}
          collapsed={collapsed}
          overlay={!pinned && peek}
          pinned={pinned}
          onTogglePin={togglePin}
          onPointerEnter={showPeek}
          onPointerLeave={hidePeek}
          onFocusIn={showPeek}
          onFocusOut={hidePeek}
          onNavigate={() => setPeek(false)}
          onAsk={canAsk ? () => { setPeek(false); setAsking(true); } : undefined}
        />
      </div>
      {/* Mobile drawer. */}
      <SidebarPanel
        className={cn(
          'fixed inset-y-0 left-0 z-40 w-60 transition-transform duration-(--dur-slow) ease-(--ease-decelerate) md:hidden',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
        collapsed={false}
        overlay={false}
        onClose={() => setMobileOpen(false)}
        onSignOut={() => void signOut('signed-out')}
        onNavigate={() => setMobileOpen(false)}
        onAsk={canAsk ? () => { setMobileOpen(false); setAsking(true); } : undefined}
      />

      <div className="flex h-svh min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4 md:hidden">
          <Button variant="ghost" size="icon" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <Menu />
          </Button>
          <Logo />
          <span className="ml-auto flex items-center">
            {canAsk && (
              <Button variant="ghost" size="icon" onClick={() => setAsking(true)} aria-label="Ask VitalHIS">
                <AskIcon />
              </Button>
            )}
            <PhoneChatLink />
            <NotificationBell variant="icon" />
          </span>
        </header>
        <TopBar nav={NAV} onSignOut={() => void signOut('signed-out')} />
        {/* main scrolls, not the window, so a page can pin its header and scroll only its table. */}
        <main className="relative min-h-0 flex-1 overflow-y-auto">
          <div className="flex min-h-full w-full flex-col gap-5 p-3 md:px-5 md:py-5">
            <Outlet />
          </div>
        </main>
      </div>
      <CommandPalette nav={NAV} onSignOut={() => void signOut('signed-out')} />
      <ShortcutsDialog />
      <AlertsPrompt />
      {canAsk && <AskPanel open={asking} onOpenChange={setAsking} />}
    </AppContextMenu>
  );
}

function SidebarPanel(props: {
  className?: string;
  style?: CSSProperties;
  collapsed: boolean;
  /** Peeking over the content: lift it with a shadow. */
  overlay: boolean;
  pinned?: boolean;
  onTogglePin?: () => void;
  onClose?: () => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onFocusIn?: () => void;
  onFocusOut?: () => void;
  /** Present in the phone drawer; desktop shows the bell and account menu in the top bar. */
  onSignOut?: () => void;
  onNavigate: () => void;
  /** Opens Ask VitalHIS; left out when it's off. */
  onAsk?: () => void;
}) {
  const { collapsed } = props;
  const { data } = useSession();
  const hasSettings = visibleAreas(data?.user.permissions ?? []).length > 0;
  const hasFooter = !!props.onAsk || hasSettings || !!props.onSignOut;
  return (
    <aside
      className={cn(
        'flex h-svh flex-col overflow-hidden border-r border-sidebar-border bg-sidebar transition-[width,box-shadow] duration-(--dur-base) ease-(--ease-standard)',
        props.overlay && 'shadow-xl',
        props.className,
      )}
      style={props.style}
      aria-label="Main navigation"
      onPointerEnter={props.onPointerEnter}
      onPointerLeave={props.onPointerLeave}
      onFocus={props.onFocusIn}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && props.onFocusOut?.()}
    >
      <div className={cn('flex h-14 shrink-0 items-center gap-2', collapsed ? 'justify-center px-0' : 'justify-between px-3')}>
        {collapsed ? (
          <LogoMark className="size-7" />
        ) : (
          <span className="flex min-w-0 items-center gap-2 pl-1 font-semibold tracking-tight">
            <LogoMark className="size-7 shrink-0" />
            <span className="truncate">VitalHIS</span>
          </span>
        )}
        {props.onTogglePin && !collapsed && (
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground"
            onClick={props.onTogglePin}
            aria-label={props.pinned ? 'Collapse sidebar' : 'Keep sidebar open'}
            aria-pressed={props.pinned}
            title={`${props.pinned ? 'Collapse sidebar' : 'Keep sidebar open'} (Ctrl+B)`}
          >
            {props.pinned ? <PanelLeftClose /> : <PanelLeftOpen />}
          </Button>
        )}
        {props.onClose && (
          <Button variant="ghost" size="icon" onClick={props.onClose} aria-label="Close menu">
            <X />
          </Button>
        )}
      </div>
      <nav className="flex-1 space-y-0.5 overflow-x-hidden overflow-y-auto px-2 py-2">
        {NAV.map((item) => (
          <NavLink key={item.to} item={item} collapsed={collapsed} onNavigate={props.onNavigate} />
        ))}
      </nav>
      {hasFooter && (
        <div className="space-y-0.5 border-t border-sidebar-border p-2">
          {props.onAsk && (
            <button
              type="button"
              onClick={props.onAsk}
              title={collapsed ? 'Ask VitalHIS' : undefined}
              className="flex h-9 w-full items-center gap-3 overflow-hidden rounded-md px-2.5 text-sm text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <AskIcon className="size-4 shrink-0" aria-hidden="true" />
              <span className={fade(collapsed)}>Ask VitalHIS</span>
            </button>
          )}
          {props.onSignOut && <NotificationBell collapsed={collapsed} onNavigate={props.onNavigate} />}
          <SettingsMenu collapsed={collapsed} onNavigate={props.onNavigate} />
          {props.onSignOut && <UserMenu collapsed={collapsed} onSignOut={props.onSignOut} />}
        </div>
      )}
    </aside>
  );
}
