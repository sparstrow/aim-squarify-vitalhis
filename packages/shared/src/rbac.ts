import { z } from 'zod';
import { API_KEY_PERMISSIONS } from './api-keys.ts';

/**
 * Role-based access control. The permissions and their defaults live here; what each role actually
 * holds is stored in the database (`role_permissions`) and edited by owners and admins on the
 * Roles & access page. The API checks the signed-in user's permissions on every route; the web app
 * only uses them to decide what to show. Never rely on the client-side check for security.
 *
 * Add a permission here when a feature needs one, describe it in PERMISSION_INFO, and grant it in a
 * migration (and DEFAULT_GRANTS).
 */
export const ROLES = ['owner', 'admin', 'admin_no_billing', 'accountant', 'scheduler', 'staff', 'assistant'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  admin_no_billing: 'Admin (no billing)',
  accountant: 'Accountant',
  scheduler: 'Scheduler',
  staff: 'Therapist',
  assistant: 'Assistant',
};

/** Who each role is for. What it can do is on the Roles & access page, since that can be changed. */
export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: 'Clinic owners. Always has full access.',
  admin: 'Office managers.',
  admin_no_billing: 'Office managers who don’t handle billing. Never sees dollar values or which sessions are billable.',
  accountant: 'Billing.',
  scheduler: 'Front desk and scheduling coordinator.',
  staff: 'Therapists.',
  assistant: 'A program that signs in with an API key, such as the AI assistant. Never changes Settings or deletes.',
};

export const PERMISSIONS = [
  'audit.read',
  'appointments.read',
  'appointments.read_own',
  /** Book new sessions (one, or a repeating series); saved to Clockify. */
  'appointments.create',
  'appointments.edit',
  'appointments.delete',
  'clients.read',
  'clients.edit',
  /** Add a client, picking the template they start on. Sees template names only, never prices. */
  'clients.create',
  'services.read',
  'services.edit',
  'staff.read',
  'staff.edit',
  /** Change therapists' weekly hours, and nothing else about staff. Only for the Assistant role. */
  'staff.hours',
  /** Change therapists' services (with dates), weekly hours limits, where they work, booking status and the day they joined, and nothing else about staff. Only for the Assistant role. */
  'staff.scheduling',
  'locations.read',
  'locations.edit',
  /** Ask for one's own time off (the staff member the account is linked to); it waits for approval. */
  'time_off.request',
  /** Approve or decline time off requests. */
  'time_off.approve',
  /** See everyone's time off and hours requests without deciding them. Only for the Assistant role. */
  'time_off.read',
  /** Enter and change staff time off, always waiting for approval. Only for the Assistant role. */
  'time_off.edit',
  'clockify.sync',
  /** Scheduling assistant: clients' agreed schedules (goals), standing sessions and weekly drafts. */
  'schedule.plan',
  /** Publish a reviewed week of draft sessions to Clockify. */
  'schedule.publish',
  /** Whether a session is billable: see it, filter by it, and set it when booking or editing. */
  'billing.status',
  /** Dollar values: session amounts, service and client rates, price groups. */
  'billing.read',
  /** Change which price group a client is on. */
  'billing.edit',
  /** Client invoices: the weekly billing run and what is paid. */
  'invoices.read',
  /** Make draft invoices in Square, link clients to Square customers, cancel an invoice. */
  'invoices.prepare',
  /** Send invoices: Square emails them to families. */
  'invoices.send',
  /** Invite people, set their role, turn accounts off, edit what roles can do. */
  'users.manage',
  /** The whole Settings area: Users, Roles & access, Audit log, Holidays, Notifications and Configuration. Owner and Admin only. */
  'settings.access',
  /** Look at Settings (users, roles, notifications, scheduled jobs) without changing anything. Only for the Assistant role. */
  'settings.read',
  /** Download tables as Excel files. */
  'data.export',
  /** Ask VitalHIS: the read-only AI chat. It answers from what the person can already see. */
  'ai_chat.use',
  /** The Scheduling procedures page: what the admin team updates in each situation. */
  'procedures.read',
  /** The Knowledge center: step-by-step guides to the app. */
  'knowledge.read',
  /** Team chat: message people and take part in groups. */
  'chat.use',
  /** Start a new group. */
  'chat.create_groups',
  /** Read any chat in the clinic without being in it. The owner's only. */
  'chat.read_all',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_GROUPS = [
  { key: 'sessions', label: 'Calendar & appointments' },
  { key: 'clients', label: 'Clients' },
  { key: 'services', label: 'Services & disciplines' },
  { key: 'staff', label: 'Staff' },
  { key: 'locations', label: 'Locations' },
  { key: 'time_off', label: 'Time off' },
  { key: 'scheduling', label: 'Scheduling' },
  { key: 'billing', label: 'Billing' },
  { key: 'chat', label: 'Team chat' },
  { key: 'ai', label: 'Ask VitalHIS' },
  { key: 'help', label: 'Procedures & guides' },
  { key: 'admin', label: 'Administration' },
] as const;
export type PermissionGroup = (typeof PERMISSION_GROUPS)[number]['key'];

/** How each permission is shown on the Roles & access page. */
export const PERMISSION_INFO: Record<Permission, { group: PermissionGroup; label: string; hint: string }> = {
  'appointments.read': { group: 'sessions', label: 'See all sessions', hint: 'Calendar, Appointments, session details.' },
  'appointments.read_own': {
    group: 'sessions',
    label: 'See own sessions only',
    hint: 'Only the sessions, and the weekly recurring sessions, of the staff member their account is linked to.',
  },
  'appointments.create': { group: 'sessions', label: 'Book sessions', hint: 'For any therapist, saved to Clockify. Repeating one every week also needs Plan schedules.' },
  'appointments.edit': { group: 'sessions', label: 'Edit sessions', hint: 'Changes are saved to Clockify.' },
  'appointments.delete': { group: 'sessions', label: 'Delete sessions', hint: 'Deletes them in Clockify.' },
  'clockify.sync': { group: 'sessions', label: 'Sync from Clockify', hint: 'The Sync now button.' },
  'clients.read': { group: 'clients', label: 'See clients', hint: 'Client list and profiles.' },
  'clients.edit': { group: 'clients', label: 'Edit clients', hint: 'Care status and services taken.' },
  'clients.create': { group: 'clients', label: 'Add clients', hint: 'Add client, here and in Clockify, picking the template they start on. Template names only: no prices.' },
  'services.read': { group: 'services', label: 'See services', hint: 'The Services page.' },
  'services.edit': { group: 'services', label: 'Edit services and disciplines', hint: 'Service type and discipline; add, rename and delete disciplines.' },
  'staff.read': { group: 'staff', label: 'See staff', hint: 'The Staff page.' },
  'staff.edit': { group: 'staff', label: 'Edit staff', hint: 'Active, details, services offered. Linking an app account also needs Manage accounts and access.' },
  'staff.hours': { group: 'staff', label: 'Edit therapists’ hours', hint: 'Only their weekly hours: not services, accounts or time off. For the Assistant role.' },
  'staff.scheduling': { group: 'staff', label: 'Edit therapists’ scheduling details', hint: 'Only the services they offer, weekly hours limits, where they work, booking status and the day they joined the clinic: not the rest of their profile, last day or account. For the Assistant role.' },
  'locations.read': { group: 'locations', label: 'See locations', hint: 'Locations, rooms, hours, and how full rooms get.' },
  'locations.edit': { group: 'locations', label: 'Edit locations', hint: 'Add and change locations, units, rooms, hours and clinic holidays.' },
  'time_off.request': {
    group: 'time_off',
    label: 'Request own time off',
    hint: 'For the staff member their account is linked to. Requests wait for approval.',
  },
  'time_off.approve': { group: 'time_off', label: 'Approve time off', hint: 'Approve or decline requests. Sees everyone’s requests.' },
  'time_off.read': { group: 'time_off', label: 'View time off requests', hint: 'Sees everyone’s requests, without approving or declining. For the Assistant role.' },
  'time_off.edit': { group: 'time_off', label: 'Enter staff time off', hint: 'Adds and changes it as waiting for approval: someone who can approve decides. For the Assistant role.' },
  'schedule.plan': {
    group: 'scheduling',
    label: 'Plan schedules',
    hint: 'Clients’ agreed schedules (weekly goals), recurring sessions and weekly drafts. Drafts are never shown to therapists.',
  },
  'schedule.publish': { group: 'scheduling', label: 'Publish weeks to Clockify', hint: 'Creates a week’s draft sessions in Clockify, all together or one client or therapist at a time.' },
  'billing.status': {
    group: 'billing',
    label: 'See billable or non-billable',
    hint: 'On sessions and their tags. Setting it also needs Book or Edit sessions. Without it, it’s left out.',
  },
  'billing.read': { group: 'billing', label: 'See dollar values', hint: 'Session amounts, rates and price groups. Without it they are left out.' },
  'billing.edit': { group: 'billing', label: 'Change client price groups', hint: 'Including bulk edit and assigning from Clockify rates.' },
  'invoices.read': { group: 'billing', label: 'See invoices', hint: 'The Invoices page: what is ready to invoice, sent and paid.' },
  'invoices.prepare': { group: 'billing', label: 'Prepare invoices', hint: 'Make drafts in Square, link clients to Square customers, and cancel invoices.' },
  'invoices.send': { group: 'billing', label: 'Send invoices', hint: 'Square emails them to families.' },
  'users.manage': {
    group: 'admin',
    label: 'Manage accounts and access',
    hint: 'Invite people, change roles, turn accounts off, and edit this page.',
  },
  'settings.access': {
    group: 'admin',
    label: 'Settings access',
    hint: 'Open the Settings area: Users, Roles & access, Audit log, Holidays, Notifications and Configuration. Only Owners and Admins.',
  },
  'settings.read': { group: 'admin', label: 'View Settings', hint: 'Users, roles, notification settings and scheduled jobs, without changing them. For the Assistant role.' },
  'audit.read': { group: 'admin', label: 'See the audit log', hint: 'Who did what, and when.' },
  'data.export': { group: 'admin', label: 'Export to Excel', hint: 'Download tables as Excel files. Each download is in the audit log.' },
  'ai_chat.use': {
    group: 'ai',
    label: 'Ask questions',
    hint: 'The AI chat. It reads every page this role can open and nothing else: no dollar values without “See dollar values”. What it reads goes to the AI provider.',
  },
  'procedures.read': { group: 'help', label: 'Scheduling procedures', hint: 'What to update in each scheduling situation. For the admin team.' },
  'knowledge.read': { group: 'help', label: 'Knowledge center', hint: 'Step-by-step guides with pictures, only for what this role can use.' },
  'chat.use': { group: 'chat', label: 'Use Team chat', hint: 'Message anyone in the clinic and take part in groups.' },
  'chat.create_groups': { group: 'chat', label: 'Create groups', hint: 'Start a new group. Its admins choose who is in it.' },
  'chat.read_all': { group: 'chat', label: 'Read every chat', hint: 'Reads chats they aren’t in, without posting. Only Owners, and each time is in the audit log.' },
};

/** Invoices show sessions, clients and amounts. */
const INVOICES: readonly Permission[] = ['appointments.read', 'clients.read', 'billing.status', 'billing.read'];

/** A permission is only useful together with these; granting it grants them too. */
export const PERMISSION_REQUIRES: Partial<Record<Permission, readonly Permission[]>> = {
  'appointments.create': ['appointments.read'],
  'appointments.edit': ['appointments.read'],
  'appointments.delete': ['appointments.read'],
  'clients.edit': ['clients.read'],
  'clients.create': ['clients.read', 'clients.edit'],
  'services.edit': ['services.read'],
  'staff.edit': ['staff.read'],
  'staff.hours': ['staff.read'],
  'staff.scheduling': ['staff.read'],
  'locations.edit': ['locations.read'],
  'billing.read': ['billing.status'],
  'billing.edit': ['billing.read', 'billing.status'],
  'invoices.read': INVOICES,
  'invoices.prepare': ['invoices.read', ...INVOICES],
  'invoices.send': ['invoices.prepare', 'invoices.read', ...INVOICES],
  'time_off.approve': ['staff.read'],
  'time_off.read': ['staff.read'],
  'time_off.edit': ['staff.read'],
  'schedule.plan': ['appointments.read', 'clients.read', 'staff.read'],
  'schedule.publish': ['schedule.plan', 'appointments.read', 'appointments.create', 'clients.read', 'staff.read'],
  'chat.create_groups': ['chat.use'],
  'chat.read_all': ['chat.use'],
  // The Access section and invites live on staff profiles.
  'users.manage': ['staff.read'],
};

/** Add what each permission requires, drop duplicates, and keep the PERMISSIONS order. */
export function normalizePermissions(granted: readonly Permission[]): Permission[] {
  const set = new Set<Permission>(granted);
  for (const p of granted) for (const r of PERMISSION_REQUIRES[p] ?? []) set.add(r);
  return PERMISSIONS.filter((p) => set.has(p));
}

/** The permissions that need this one (to take away with it). */
export function permissionDependents(permission: Permission): Permission[] {
  return PERMISSIONS.filter((p) => PERMISSION_REQUIRES[p]?.includes(permission));
}

/** Everyone who works here can chat and start groups. */
const CHAT: readonly Permission[] = ['chat.use', 'chat.create_groups'];

/** The admin team's instructions. Therapists get the Knowledge center only: it lists the guides for what they can open. */
const GUIDES: readonly Permission[] = ['procedures.read', 'knowledge.read'];

const SCHEDULER: readonly Permission[] = [
  'appointments.read',
  'appointments.create',
  'appointments.edit',
  'clients.read',
  'clients.edit',
  'services.read',
  'staff.read',
  'locations.read',
  'clockify.sync',
  'billing.status',
];

/** Narrower versions of a wider permission, for the Assistant role only. Everyone else uses the wider one. */
export const NARROWER_THAN = { 'settings.read': 'settings.access', 'time_off.read': 'time_off.approve', 'time_off.edit': 'time_off.approve', 'staff.hours': 'staff.edit', 'staff.scheduling': 'staff.edit' } as const satisfies Partial<Record<Permission, Permission>>;
const ASSISTANT_ONLY = Object.keys(NARROWER_THAN) as (keyof typeof NARROWER_THAN)[];

/** Whether a role can do what this permission allows, by holding it or the wider one that includes it. */
export const covers = (granted: readonly Permission[], p: Permission): boolean =>
  granted.includes(p) || (p in NARROWER_THAN && granted.includes(NARROWER_THAN[p as keyof typeof NARROWER_THAN]));

/** Everything (seeing all sessions makes appointments.read_own moot, and so on). The owner always holds this. */
export const ALL_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter((p) => p !== 'appointments.read_own' && !(p in NARROWER_THAN));

/** Billing: whether sessions are billable, and dollar values. */
export const BILLING_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter((p) => PERMISSION_INFO[p].group === 'billing');

/** Reading other people's chats is for the clinic's owners alone. */
const OWNER_ONLY: readonly Permission[] = ['chat.read_all'];

/** What a role can never be given, whatever is ticked. */
export const NEVER_GRANTED: Partial<Record<Role, readonly Permission[]>> = {
  admin: [...ASSISTANT_ONLY, ...OWNER_ONLY],
  admin_no_billing: [...BILLING_PERMISSIONS, 'settings.access', ...ASSISTANT_ONLY, ...OWNER_ONLY],
  accountant: [...ASSISTANT_ONLY, ...OWNER_ONLY],
  scheduler: [...ASSISTANT_ONLY, ...OWNER_ONLY],
  staff: [...ASSISTANT_ONLY, ...OWNER_ONLY],
  // Never more than an API key can carry, so this role can look at Settings but never change them.
  assistant: ALL_PERMISSIONS.filter((p) => !(API_KEY_PERMISSIONS as readonly Permission[]).includes(p)),
};

/** What each role starts with (migration 0015), and what "Reset to default" goes back to. */
export const DEFAULT_GRANTS: Record<Role, readonly Permission[]> = {
  owner: ALL_PERMISSIONS,
  admin: ALL_PERMISSIONS.filter((p) => !OWNER_ONLY.includes(p)),
  admin_no_billing: ALL_PERMISSIONS.filter((p) => !NEVER_GRANTED.admin_no_billing!.includes(p)),
  accountant: normalizePermissions([...SCHEDULER, 'clients.create', 'billing.read', 'billing.edit', 'invoices.read', 'invoices.prepare', 'invoices.send', 'ai_chat.use', ...GUIDES, ...CHAT]),
  scheduler: normalizePermissions([...SCHEDULER, 'time_off.approve', 'schedule.plan', 'schedule.publish', 'ai_chat.use', ...GUIDES, ...CHAT]),
  // Only the sessions of the Clockify staff their account is linked to (Staff page), without amounts.
  staff: ['appointments.read_own', 'time_off.request', 'billing.status', 'ai_chat.use', 'knowledge.read', ...CHAT],
  // Works on sessions, clients, schedules and therapists' hours; only looks at the rest. No delete: sessions are cancelled by status.
  assistant: normalizePermissions([
    'appointments.read', 'appointments.create', 'appointments.edit', 'clients.read', 'clients.edit', 'services.read', 'staff.read', 'staff.hours', 'staff.scheduling', 'locations.read',
    'time_off.read', 'time_off.edit', 'schedule.plan', 'billing.status', 'billing.read', 'settings.read', 'audit.read',
  ]),
};

/** The owner's access can't be edited, so there is always someone who can fix the others. */
export const LOCKED_ROLES: readonly Role[] = ['owner'];

export function can(granted: readonly Permission[], permission: Permission): boolean {
  return granted.includes(permission);
}

/** True if any of the permissions is granted. */
export function canAny(granted: readonly Permission[], permissions: readonly Permission[]): boolean {
  return permissions.some((p) => granted.includes(p));
}

/** Every one of the permissions is granted. */
export function canAll(granted: readonly Permission[], permissions: readonly Permission[]): boolean {
  return permissions.every((p) => granted.includes(p));
}

/** One permission, or any of a list. */
export function allowedTo(granted: readonly Permission[], permission: Permission | readonly Permission[]): boolean {
  return typeof permission === 'string' ? can(granted, permission) : canAny(granted, permission);
}

/** Seeing sessions at all: every session, or only one's own. */
export const APPOINTMENT_READ_PERMISSIONS = ['appointments.read', 'appointments.read_own'] as const satisfies readonly Permission[];

interface Actor {
  role: Role;
  permissions: readonly Permission[];
}

/**
 * Giving a role (an invite, a new account, a set-up link, a role change): only one whose every
 * permission this person holds too, so nobody can hand themselves more access through another
 * account. Only an owner may give Owner. `targetPermissions` is what the role holds now.
 */
export function canAssignRole(actor: Actor, target: Role, targetPermissions: readonly Permission[]): boolean {
  if (!can(actor.permissions, 'users.manage')) return false;
  if (target === 'owner') return actor.role === 'owner';
  // Seeing every session includes seeing one's own.
  return targetPermissions.every((p) => covers(actor.permissions, p) || (p === 'appointments.read_own' && can(actor.permissions, 'appointments.read')));
}

/**
 * Changing an account that already has a role (turn it off or on, link it to staff, end it with a
 * last day). Looser than giving the role, so an office manager can still turn off a leaver's account:
 * only Owner accounts, and accounts that see dollar values, need someone with the same access.
 */
export function canManageAccount(actor: Actor, target: Role, targetPermissions: readonly Permission[]): boolean {
  if (!can(actor.permissions, 'users.manage')) return false;
  if (target === 'owner') return actor.role === 'owner';
  return can(actor.permissions, 'billing.read') || !can(targetPermissions, 'billing.read');
}

/**
 * Why this person can't tick or untick a permission for a role: the role may never have it, or it is
 * a billing permission they don't hold themselves. Null when they can.
 */
export function grantBlocked(actor: Actor, role: Role, permission: Permission): 'never' | 'not_held' | null {
  if (NEVER_GRANTED[role]?.includes(permission)) return 'never';
  return BILLING_PERMISSIONS.includes(permission) && !can(actor.permissions, permission) ? 'not_held' : null;
}

// ─── Roles & access page ───

export const roleAccessSchema = z.object({
  role: z.enum(ROLES),
  label: z.string(),
  description: z.string(),
  permissions: z.array(z.enum(PERMISSIONS)),
  defaults: z.array(z.enum(PERMISSIONS)),
  /** Can't be edited (Owner). */
  locked: z.boolean(),
  /** Active accounts with this role. */
  accounts: z.number().int(),
});
export type RoleAccess = z.infer<typeof roleAccessSchema>;

export const rolesResponseSchema = z.object({ roles: z.array(roleAccessSchema) });
export type RolesResponse = z.infer<typeof rolesResponseSchema>;

const grantList = z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length).optional();

/** Replace what one or more roles can do. Missing roles are left alone. */
export const rolesUpdateSchema = z.object({
  grants: z
    .object({ owner: grantList, admin: grantList, admin_no_billing: grantList, accountant: grantList, scheduler: grantList, staff: grantList, assistant: grantList } satisfies Record<Role, unknown>)
    .strict(),
});
export type RolesUpdate = z.infer<typeof rolesUpdateSchema>;
