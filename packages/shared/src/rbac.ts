/**
 * Role-based access control - the single source of truth for who may do what.
 * The API enforces these on every route; the web app only uses them to decide
 * what to show. Never rely on the client-side check for security.
 *
 * Add a permission here when a feature needs one, then grant it to roles below.
 */
export const ROLES = ['owner', 'admin', 'staff'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  staff: 'Staff',
};

export const PERMISSIONS = ['audit.read', 'appointments.read', 'appointments.read_own', 'appointments.edit', 'appointments.delete', 'clients.read', 'clients.edit', 'services.read', 'services.edit', 'staff.read', 'staff.edit', 'clockify.sync'] as const;
export type Permission = (typeof PERMISSIONS)[number];

const GRANTS: Record<Role, readonly Permission[]> = {
  owner: ['audit.read', 'appointments.read', 'appointments.edit', 'appointments.delete', 'clients.read', 'clients.edit', 'services.read', 'services.edit', 'staff.read', 'staff.edit', 'clockify.sync'],
  admin: ['audit.read', 'appointments.read', 'appointments.edit', 'appointments.delete', 'clients.read', 'clients.edit', 'services.read', 'services.edit', 'staff.read', 'staff.edit', 'clockify.sync'],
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
