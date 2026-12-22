import { z } from 'zod';

/**
 * Role-based access control. The permissions and their defaults live here; what each role actually
 * holds is stored in the database (`role_permissions`) and edited by owners and admins on the
 * Roles & access page. The API checks the signed-in user's permissions on every route; the web app
 * only uses them to decide what to show. Never rely on the client-side check for security.
 *
 * Add a permission here when a feature needs one, describe it in PERMISSION_INFO, and grant it in a
 * migration (and DEFAULT_GRANTS).
 */
export const ROLES = ['owner', 'admin', 'admin_no_billing', 'accountant', 'scheduler', 'staff'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  admin_no_billing: 'Admin (no billing)',
  accountant: 'Accountant',
  scheduler: 'Scheduler',
  staff: 'Therapist',
};

/** Who each role is for. What it can do is on the Roles & access page, since that can be changed. */
export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: 'Clinic owners. Always has full access.',
  admin: 'Office managers.',
  admin_no_billing: 'Office managers who don’t handle billing. Never sees dollar values or which sessions are billable.',
  accountant: 'Billing.',
  scheduler: 'Front desk and scheduling coordinator.',
  staff: 'Therapists.',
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
  'services.read',
  'services.edit',
  'staff.read',
  'staff.edit',
  'locations.read',
  'locations.edit',
  /** Ask for one's own time off (the staff member the account is linked to); it waits for approval. */
  'time_off.request',
  /** Approve or decline time off requests. */
  'time_off.approve',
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
  /** Invite people, set their role, turn accounts off, edit what roles can do. */
  'users.manage',
  /** The whole Settings area: Users, Roles & access, Audit log, Holidays, Notifications and Configuration. Owner and Admin only. */
  'settings.access',
  /** Download tables as Excel files. */
  'data.export',
  /** Ask VitalHIS: the read-only AI chat. It answers from what the person can already see. */
  'ai_chat.use',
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
  { key: 'ai', label: 'Ask VitalHIS' },
  { key: 'admin', label: 'Administration' },
] as const;
export type PermissionGroup = (typeof PERMISSION_GROUPS)[number]['key'];

/** How each permission is shown on the Roles & access page. */
export const PERMISSION_INFO: Record<Permission, { group: PermissionGroup; label: string; hint: string }> = {
  'appointments.read': { group: 'sessions', label: 'See all sessions', hint: 'Calendar, Appointments, session details.' },
  'appointments.read_own': {
    group: 'sessions',
    label: 'See own sessions only',
    hint: 'Only the sessions of the staff member their account is linked to.',
  },
  'appointments.create': { group: 'sessions', label: 'Book sessions', hint: 'One or a repeating series, for any therapist. Saved to Clockify.' },
  'appointments.edit': { group: 'sessions', label: 'Edit sessions', hint: 'Changes are saved to Clockify.' },
  'appointments.delete': { group: 'sessions', label: 'Delete sessions', hint: 'Deletes them in Clockify.' },
  'clockify.sync': { group: 'sessions', label: 'Sync from Clockify', hint: 'The Sync now button.' },
  'clients.read': { group: 'clients', label: 'See clients', hint: 'Client list and profiles.' },
  'clients.edit': { group: 'clients', label: 'Edit clients', hint: 'Care status and services taken.' },
  'services.read': { group: 'services', label: 'See services', hint: 'The Services page.' },
  'services.edit': { group: 'services', label: 'Edit services and disciplines', hint: 'Service type and discipline; add, rename and delete disciplines.' },
  'staff.read': { group: 'staff', label: 'See staff', hint: 'The Staff page.' },
  'staff.edit': { group: 'staff', label: 'Edit staff', hint: 'Active, details, services offered. Linking an app account also needs Manage accounts and access.' },
  'locations.read': { group: 'locations', label: 'See locations', hint: 'Locations, rooms, hours, and how full rooms get.' },
  'locations.edit': { group: 'locations', label: 'Edit locations', hint: 'Add and change locations, units, rooms, hours and clinic holidays.' },
  'time_off.request': {
    group: 'time_off',
    label: 'Request own time off',
    hint: 'For the staff member their account is linked to. Requests wait for approval.',
  },
  'time_off.approve': { group: 'time_off', label: 'Approve time off', hint: 'Approve or decline requests. Sees everyone’s requests.' },
  'schedule.plan': {
    group: 'scheduling',
    label: 'Plan schedules',
    hint: 'Clients’ agreed schedules (weekly goals), standing sessions and weekly drafts. Drafts are never shown to therapists.',
  },
  'schedule.publish': { group: 'scheduling', label: 'Publish weeks to Clockify', hint: 'Creates a reviewed week’s draft sessions in Clockify.' },
  'billing.status': {
    group: 'billing',
    label: 'See billable or non-billable',
    hint: 'On sessions and their tags. Setting it also needs Book or Edit sessions. Without it, it’s left out.',
  },
  'billing.read': { group: 'billing', label: 'See dollar values', hint: 'Session amounts, rates and price groups. Without it they are left out.' },
  'billing.edit': { group: 'billing', label: 'Change client price groups', hint: 'Including bulk edit and assigning from Clockify rates.' },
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
  'audit.read': { group: 'admin', label: 'See the audit log', hint: 'Who did what, and when.' },
  'data.export': { group: 'admin', label: 'Export to Excel', hint: 'Download tables as Excel files. Each download is in the audit log.' },
  'ai_chat.use': {
    group: 'ai',
    label: 'Ask questions',
    hint: 'The AI chat. It only reads, and only what this role can already see: no dollar values without “See dollar values”.',
  },
};

/** A permission is only useful together with these; granting it grants them too. */
export const PERMISSION_REQUIRES: Partial<Record<Permission, readonly Permission[]>> = {
  'appointments.create': ['appointments.read'],
  'appointments.edit': ['appointments.read'],
  'appointments.delete': ['appointments.read'],
  'clients.edit': ['clients.read'],
  'services.edit': ['services.read'],
  'staff.edit': ['staff.read'],
  'locations.edit': ['locations.read'],
  'billing.read': ['billing.status'],
  'billing.edit': ['billing.read', 'billing.status'],
  'time_off.approve': ['staff.read'],
  'schedule.plan': ['appointments.read', 'clients.read', 'staff.read'],
  'schedule.publish': ['schedule.plan', 'appointments.read', 'appointments.create', 'clients.read', 'staff.read'],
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

/** Everything (seeing all sessions makes appointments.read_own moot). The owner always holds this. */
export const ALL_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter((p) => p !== 'appointments.read_own');

/** Billing: whether sessions are billable, and dollar values. */
export const BILLING_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter((p) => PERMISSION_INFO[p].group === 'billing');

/** What a role can never be given, whatever is ticked. */
export const NEVER_GRANTED: Partial<Record<Role, readonly Permission[]>> = {
  admin_no_billing: [...BILLING_PERMISSIONS, 'settings.access'],
};

/** What each role starts with (migration 0015), and what "Reset to default" goes back to. */
export const DEFAULT_GRANTS: Record<Role, readonly Permission[]> = {
  owner: ALL_PERMISSIONS,
  admin: ALL_PERMISSIONS,
  admin_no_billing: ALL_PERMISSIONS.filter((p) => !NEVER_GRANTED.admin_no_billing!.includes(p)),
  accountant: [...SCHEDULER, 'billing.read', 'billing.edit', 'ai_chat.use'],
  scheduler: normalizePermissions([...SCHEDULER, 'time_off.approve', 'schedule.plan', 'schedule.publish', 'ai_chat.use']),
  // Only the sessions of the Clockify staff their account is linked to (Staff page), without amounts.
  staff: ['appointments.read_own', 'time_off.request', 'billing.status', 'ai_chat.use'],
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

/** Seeing every session covers seeing one's own; anything else has to be held itself. */
const covers = (granted: readonly Permission[], p: Permission) => can(granted, p) || (p === 'appointments.read_own' && can(granted, 'appointments.read'));

/**
 * Giving a role (an invite, a new account, a set-up link, a role change): only one whose every
 * permission this person holds too, so nobody can hand themselves more access through another
 * account. Only an owner may give Owner. `targetPermissions` is what the role holds now.
 */
export function canAssignRole(actor: Actor, target: Role, targetPermissions: readonly Permission[]): boolean {
  if (!can(actor.permissions, 'users.manage')) return false;
  if (target === 'owner') return actor.role === 'owner';
  return targetPermissions.every((p) => covers(actor.permissions, p));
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
    .object({ owner: grantList, admin: grantList, admin_no_billing: grantList, accountant: grantList, scheduler: grantList, staff: grantList } satisfies Record<Role, unknown>)
    .strict(),
});
export type RolesUpdate = z.infer<typeof rolesUpdateSchema>;
