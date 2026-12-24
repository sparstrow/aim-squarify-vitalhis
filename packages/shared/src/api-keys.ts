import type { Permission } from './rbac.ts';

/**
 * API keys let a trusted program use the API as one named account (see docs/api-keys). A key can
 * only carry these permissions: what's needed to read the schedule and to book, change, cancel and
 * plan sessions, to edit clients and therapists' hours and scheduling details, to enter time off for approval, and to look at the rest: dollar values, Settings
 * and the audit log. Never changing Settings, users or prices, and never exports.
 */
export const API_KEY_PERMISSIONS = [
  'appointments.read',
  'appointments.create',
  'appointments.edit',
  'appointments.delete',
  'schedule.plan',
  'clients.read',
  'clients.edit',
  'staff.read',
  'staff.hours',
  'staff.scheduling',
  'services.read',
  'locations.read',
  'billing.status',
  'billing.read',
  'time_off.read',
  'time_off.edit',
  'settings.read',
  'audit.read',
] as const satisfies readonly Permission[];
export type ApiKeyPermission = (typeof API_KEY_PERMISSIONS)[number];

/** Every key starts with this, so it's easy to recognise (and to find if it leaks). */
export const API_KEY_PREFIX = 'vhk_';
/** Longest a key may last; the command line asks for a number of days up to this. */
export const API_KEY_MAX_DAYS = 365;
