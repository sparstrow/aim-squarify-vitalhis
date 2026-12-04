import type { AuditAction } from '@vitalhis/shared';

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  'auth.login.succeeded': 'Signed in',
  'auth.login.failed': 'Sign-in failed',
  'auth.login.locked': 'Account locked',
  'auth.logout': 'Signed out',
  'auth.session.expired': 'Signed out (inactive)',
  'user.created': 'User created',
  'audit.viewed': 'Viewed audit log',
  'access.denied': 'Access denied',
  'appointments.viewed': 'Viewed appointments',
  'clockify.sync.requested': 'Requested Clockify sync',
  'clockify.sync.succeeded': 'Clockify sync completed',
  'clockify.sync.failed': 'Clockify sync failed',
};
