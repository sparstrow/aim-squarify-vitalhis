import { allowedTo, APPOINTMENT_READ_PERMISSIONS, can, type Permission } from './rbac.ts';
import { NOTE_READ_PERMISSION } from './notes.ts';

/**
 * The app's menu: its pages, how they are grouped on a computer, which ones sit in the bar at the
 * bottom of a phone, and the page that opens after signing in. All of it follows what the person may
 * open. The API enforces access regardless. Add a page here when it's built (its icon is in the web
 * app's components/app-menu.tsx).
 */
export interface AppPage {
  to: string;
  label: string;
  /** Under the icon, where there is little room. */
  short: string;
  /** One line in the group's list. */
  about: string;
  /** Hidden for people without it (any one of a list). */
  permission: Permission | readonly Permission[];
}

const PAGE_LIST = [
  { to: '/chat', label: 'Team chat', short: 'Chat', about: 'Messages between the team', permission: 'chat.use' },
  { to: '/calendar', label: 'Calendar', short: 'Calendar', about: 'Sessions by day, week or month', permission: APPOINTMENT_READ_PERMISSIONS },
  { to: '/appointments', label: 'Appointments', short: 'Appointments', about: 'Every booked session, in a list', permission: APPOINTMENT_READ_PERMISSIONS },
  { to: '/standing-sessions', label: 'Weekly recurring sessions', short: 'Recurring', about: 'The sessions that repeat every week', permission: ['schedule.plan', 'appointments.read_own'] },
  { to: '/programs', label: 'Programs & events', short: 'Programs', about: 'Camps and weekly groups', permission: APPOINTMENT_READ_PERMISSIONS },
  { to: '/cancellations', label: 'Cancellations', short: 'Cancelled', about: 'Cancelled sessions, month by month', permission: 'appointments.read' },
  { to: '/slot-finder', label: 'Slot Finder', short: 'Slots', about: 'Find a therapist and a time for a client', permission: 'schedule.plan' },
  { to: '/cover', label: 'Sick-day cover', short: 'Cover', about: 'Who can take an absent therapist’s sessions', permission: 'schedule.plan' },
  { to: '/schedule-proposals', label: 'Schedule Proposals', short: 'Proposals', about: 'Schedules offered to families', permission: 'schedule.plan' },
  { to: '/clients', label: 'Clients', short: 'Clients', about: 'Client list and profiles', permission: 'clients.read' },
  { to: '/notes', label: 'Notes', short: 'Notes', about: 'Every note, in one list', permission: Object.values(NOTE_READ_PERMISSION) },
  { to: '/staff', label: 'Staff', short: 'Staff', about: 'Therapists and their profiles', permission: 'staff.read' },
  { to: '/time-off', label: 'Time off', short: 'Time off', about: 'Days off and new weekly hours', permission: ['time_off.request', 'time_off.approve'] },
  { to: '/invoices', label: 'Invoices', short: 'Invoices', about: 'Weekly invoices and what is paid', permission: 'invoices.read' },
  { to: '/amounts-check', label: 'Amounts check', short: 'Amounts', about: 'Amounts here against Clockify', permission: 'billing.read' },
  { to: '/services', label: 'Services', short: 'Services', about: 'What the clinic offers', permission: 'services.read' },
  { to: '/locations', label: 'Locations', short: 'Locations', about: 'Clinics, rooms and opening hours', permission: 'locations.read' },
  { to: '/procedures', label: 'Scheduling procedures', short: 'Procedures', about: 'What to do when something happens', permission: 'procedures.read' },
  { to: '/knowledge', label: 'Knowledge center', short: 'Guides', about: 'How to use VitalHIS, step by step', permission: 'knowledge.read' },
] as const satisfies readonly AppPage[];

export type AppPath = (typeof PAGE_LIST)[number]['to'];
export type MenuPage = AppPage & { to: AppPath };
export const APP_PAGES: readonly MenuPage[] = PAGE_LIST;

const pageOf = (to: AppPath) => APP_PAGES.find((p) => p.to === to)!;

export const MENU_GROUPS = ['Sessions', 'Planning', 'Team', 'Billing', 'Clinic', 'Guides'] as const;
export type MenuGroupName = (typeof MENU_GROUPS)[number];

/** The menu on a computer, top to bottom: a page on its own, or a group that opens beside the menu. */
const MENU: readonly (AppPath | { group: MenuGroupName; pages: readonly AppPath[] })[] = [
  '/calendar',
  '/chat',
  { group: 'Sessions', pages: ['/appointments', '/standing-sessions', '/programs', '/cancellations'] },
  { group: 'Planning', pages: ['/slot-finder', '/cover', '/schedule-proposals'] },
  '/clients',
  '/notes',
  { group: 'Team', pages: ['/staff', '/time-off'] },
  { group: 'Billing', pages: ['/invoices', '/amounts-check'] },
  { group: 'Clinic', pages: ['/services', '/locations'] },
  { group: 'Guides', pages: ['/procedures', '/knowledge'] },
];

export type MenuEntry = { kind: 'page'; page: MenuPage } | { kind: 'group'; name: MenuGroupName; pages: MenuPage[] };

const allowed = (granted: readonly Permission[], to: AppPath) => allowedTo(granted, pageOf(to).permission);

/** What this person's menu holds. A group with one page they may open is that page; with none, it's gone. */
export function menuFor(granted: readonly Permission[]): MenuEntry[] {
  return MENU.flatMap<MenuEntry>((m) => {
    const pages = (typeof m === 'string' ? [m] : m.pages).filter((to) => allowed(granted, to)).map(pageOf);
    if (!pages.length) return [];
    return typeof m === 'string' || pages.length === 1 ? [{ kind: 'page', page: pages[0]! }] : [{ kind: 'group', name: m.group, pages }];
  });
}

/** Pages in the bar at the bottom of a phone; More is always the last button after them. */
export const PHONE_BAR_PAGES = 4;

/**
 * The phone's bar, from what the person may open: Calendar first, Chat last, and between them the
 * pages their work needs most. Someone who bills but doesn't plan schedules gets Invoices; someone
 * who asks for their own time off and has no client list (a therapist) gets Time off.
 */
export function phoneBarFor(granted: readonly Permission[]): MenuPage[] {
  const first: AppPath[] = ['/calendar', '/clients'];
  if (!can(granted, 'schedule.plan')) first.push('/invoices');
  if (!can(granted, 'clients.read')) first.push('/time-off');
  const inOrder = [...new Set<AppPath>([...first, '/appointments', ...menuFor(granted).flatMap((m) => (m.kind === 'page' ? [m.page.to] : m.pages.map((p) => p.to)))])];
  const pages = inOrder.filter((to) => to !== '/chat' && allowed(granted, to));
  const chat = allowed(granted, '/chat');
  return [...pages.slice(0, chat ? PHONE_BAR_PAGES - 1 : PHONE_BAR_PAGES), ...(chat ? (['/chat'] as const) : [])].map(pageOf);
}

/** The page the app opens on: the calendar, or the first page they may open if they don't have it. */
export function startPage(granted: readonly Permission[]): AppPath | '/notifications/settings' {
  if (allowed(granted, '/calendar')) return '/calendar';
  const first = menuFor(granted)[0];
  if (!first) return '/notifications/settings';
  return first.kind === 'page' ? first.page.to : first.pages[0]!.to;
}
