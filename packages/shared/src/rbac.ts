/**
 * Role-based access control - the single source of truth for who may do what.
 * The API enforces these on every route; the web app only uses them to decide
 * what to show. Never rely on the client-side check for security.
 *
 * Add a permission here when a feature needs one, then grant it to roles below.
 */
export const ROLES = ['owner', 'admin', 'accountant', 'scheduler', 'staff'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  accountant: 'Accountant',
  scheduler: 'Scheduler',
  staff: 'Therapist',
};

/** One line per role, shown where access is given (Access section, invite dialog). */
export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: 'Everything, including giving and taking away Owner access.',
  admin: 'Everything except changing Owner accounts.',
  accountant: 'What a Scheduler can do, plus dollar values: session amounts, rates and price groups.',
  scheduler: 'Calendar, appointments and clients. No dollar values.',
  staff: 'Only their own sessions, without amounts.',
};

export const PERMISSIONS = [
  'audit.read',
  'appointments.read',
  'appointments.read_own',
  'appointments.edit',
  'appointments.delete',
  'clients.read',
  'clients.edit',
  'services.read',
  'services.edit',
  'staff.read',
  'staff.edit',
  'clockify.sync',
  /** Dollar values: session amounts, service and client rates, price groups. */
  'billing.read',
  /** Change which price group a client is on. */
  'billing.edit',
  /** Invite people, set their role, turn accounts off. */
  'users.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const SCHEDULER: readonly Permission[] = [
  'appointments.read',
  'appointments.edit',
  'clients.read',
  'clients.edit',
  'services.read',
  'staff.read',
  'clockify.sync',
];

/** Owner and admin: everything (seeing all sessions makes appointments.read_own moot). */
const EVERYTHING = PERMISSIONS.filter((p) => p !== 'appointments.read_own');

const GRANTS: Record<Role, readonly Permission[]> = {
  owner: EVERYTHING,
  admin: EVERYTHING,
  accountant: [...SCHEDULER, 'billing.read', 'billing.edit'],
  scheduler: SCHEDULER,
  // Only the sessions of the Clockify staff their account is linked to (Staff page), without amounts.
  staff: ['appointments.read_own'],
};

export function can(role: Role, permission: Permission): boolean {
  return GRANTS[role].includes(permission);
}

/** True if the role holds any of the permissions. */
export function canAny(role: Role, permissions: readonly Permission[]): boolean {
  return permissions.some((p) => can(role, p));
}

/** One permission, or any of a list. */
export function allowedTo(role: Role, permission: Permission | readonly Permission[]): boolean {
  return typeof permission === 'string' ? can(role, permission) : canAny(role, permission);
}

/** Seeing sessions at all: every session, or only one's own. */
export const APPOINTMENT_READ_PERMISSIONS = ['appointments.read', 'appointments.read_own'] as const satisfies readonly Permission[];

export function permissionsFor(role: Role): Permission[] {
  return [...GRANTS[role]];
}

/** Only an owner may give the Owner role or change an owner's account. */
export function canAssignRole(actor: Role, target: Role): boolean {
  return can(actor, 'users.manage') && (target !== 'owner' || actor === 'owner');
}
