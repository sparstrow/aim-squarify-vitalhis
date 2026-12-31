import { Bell, Building2, CalendarCog, CalendarOff, CalendarX2, Clock, Receipt, KeyRound, ScrollText, ShieldCheck, Sparkles, SlidersHorizontal, Tags, TimerReset, type LucideIcon } from 'lucide-react';
import { allowedTo, type Permission } from '@vitalhis/shared';

/**
 * Settings navigation, as in the prototype: areas (the Settings list in the main menu) →
 * groups → pages (the settings rail). Only pages that exist; add one when a feature needs it.
 */
export type SettingsPath =
  | '/settings/users'
  | '/settings/roles'
  | '/settings/audit-log'
  | '/settings/sign-in'
  | '/settings/scheduled-jobs'
  | '/settings/scheduling'
  | '/settings/holidays'
  | '/settings/cancellations'
  | '/settings/invoices'
  | '/settings/notifications'
  | '/settings/name-rules'
  | '/settings/ask-vitalhis';

export interface SettingsPage {
  to: SettingsPath;
  label: string;
  icon: LucideIcon;
  /** Hidden for roles without it. The API enforces it regardless. */
  permission: Permission;
  /** Extra words the settings search matches (what's on the page). */
  keywords: string;
}
export interface SettingsGroup {
  label: string;
  pages: SettingsPage[];
}
export type SettingsAreaId = 'organization' | 'configuration';
export interface SettingsArea {
  id: SettingsAreaId;
  label: string;
  icon: LucideIcon;
  description: string;
  groups: SettingsGroup[];
}

export const SETTINGS_AREAS: SettingsArea[] = [
  {
    id: 'organization',
    label: 'Organization',
    icon: Building2,
    description: 'Who can use the app, what they can do, and the record of what was done.',
    groups: [
      {
        label: 'People & access',
        pages: [
          { to: '/settings/users', label: 'Users', icon: KeyRound, permission: 'users.manage', keywords: 'accounts invite people sign in turn off role' },
          { to: '/settings/roles', label: 'Roles & access', icon: ShieldCheck, permission: 'users.manage', keywords: 'permissions what each role can do' },
        ],
      },
      {
        label: 'Security & data',
        pages: [
          { to: '/settings/sign-in', label: 'Sign-in security', icon: TimerReset, permission: 'users.manage', keywords: 'inactivity inactive idle timeout sign out signed out automatic log off logout minutes session' },
          { to: '/settings/audit-log', label: 'Audit log', icon: ScrollText, permission: 'audit.read', keywords: 'who did what history events' },
          { to: '/settings/scheduled-jobs', label: 'Scheduled jobs', icon: Clock, permission: 'settings.access', keywords: 'automatic make sessions ahead clockify sync last days schedule run now cron timer' },
        ],
      },
    ],
  },
  {
    id: 'configuration',
    label: 'Configuration',
    icon: SlidersHorizontal,
    description: 'How the app works for the clinic: scheduling rules, notifications and connections.',
    groups: [
      {
        label: 'Scheduling',
        pages: [
          {
            to: '/settings/scheduling',
            label: 'Scheduling rules',
            icon: CalendarCog,
            permission: 'users.manage',
            keywords: 'where they work siblings together notice days proposal hold days weeks of sessions ahead therapist assistant attends appointment warnings checks therapist hours work location pending time off client availability upcoming warnings group program accounts double booking goal tolerance proposal check weeks return reminder leaving soon hours end',
          },
          {
            to: '/settings/holidays',
            label: 'Holidays',
            icon: CalendarOff,
            permission: 'locations.edit',
            keywords: 'holidays closures closed days public holiday clinic closed yearly part day',
          },
          {
            to: '/settings/cancellations',
            label: 'Cancellations',
            icon: CalendarX2,
            permission: 'users.manage',
            keywords: 'cancellation policy billing session status free emergency late fee no show 24h notice',
          },
        ],
      },
      {
        label: 'Billing',
        pages: [{ to: '/settings/invoices', label: 'Invoices', icon: Receipt, permission: 'users.manage', keywords: 'invoice square title due days round rounding description registration number service names groups session status billed tags billing' }],
      },
      {
        label: 'Communications',
        pages: [{ to: '/settings/notifications', label: 'Notifications', icon: Bell, permission: 'users.manage', keywords: 'last day bell staff left client left' }],
      },
      {
        label: 'Integrations',
        pages: [
          { to: '/settings/name-rules', label: 'Clockify names', icon: Tags, permission: 'users.manage', keywords: 'name rules assistant service cancelled cancellation fees tags setting words' },
          { to: '/settings/ask-vitalhis', label: 'Ask VitalHIS', icon: Sparkles, permission: 'users.manage', keywords: 'ai chat questions provider' },
        ],
      },
    ],
  },
];

const ALL = SETTINGS_AREAS.flatMap((a) => a.groups.flatMap((g) => g.pages.map((p) => ({ ...p, area: a.id }))));

/** The area a settings path belongs to. */
export const areaOf = (pathname: string): SettingsArea | undefined => SETTINGS_AREAS.find((a) => a.id === ALL.find((p) => pathname.startsWith(p.to))?.area);

/** The areas and pages this person may open (a group or area with none left is dropped). */
export function visibleAreas(permissions: readonly Permission[]): SettingsArea[] {
  // The whole Settings area needs Settings access (Owner and Admin), on top of each page's own permission.
  if (!allowedTo(permissions, 'settings.access')) return [];
  return SETTINGS_AREAS.map((a) => ({
    ...a,
    groups: a.groups.map((g) => ({ ...g, pages: g.pages.filter((p) => allowedTo(permissions, p.permission)) })).filter((g) => g.pages.length),
  })).filter((a) => a.groups.length);
}

/** Where an area opens: its first page this person may open. */
export const firstPage = (area: SettingsArea): SettingsPath => area.groups[0]!.pages[0]!.to;

/** Pages matching a search, across every area. */
export function searchPages(areas: readonly SettingsArea[], query: string): (SettingsPage & { area: string; group: string })[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return areas.flatMap((a) =>
    a.groups.flatMap((g) =>
      g.pages
        .filter((p) => {
          const text = `${a.label} ${g.label} ${p.label} ${p.keywords}`.toLowerCase();
          return words.every((w) => text.includes(w));
        })
        .map((p) => ({ ...p, area: a.label, group: g.label })),
    ),
  );
}
