import type { Permission } from './rbac.ts';

/**
 * API keys let a trusted program use the API as one named account (see docs/api-keys). A key can
 * only carry these permissions: what's needed to read the schedule and to book, change, cancel and
 * plan sessions. Nothing in Settings, billing or exports.
 */
export const API_KEY_PERMISSIONS = [
  'appointments.read',
  'appointments.create',
  'appointments.edit',
  'appointments.delete',
  'schedule.plan',
  'clients.read',
  'staff.read',
  'services.read',
  'locations.read',
] as const satisfies readonly Permission[];
export type ApiKeyPermission = (typeof API_KEY_PERMISSIONS)[number];

/** Every key starts with this, so it's easy to recognise (and to find if it leaks). */
export const API_KEY_PREFIX = 'vhk_';
/** Longest a key may last; the command line asks for a number of days up to this. */
export const API_KEY_MAX_DAYS = 365;
