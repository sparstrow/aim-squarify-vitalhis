import { z } from 'zod';

/**
 * Audit actions. Every read or write of PHI, and every security event, gets one.
 * Keep metadata free of PHI - store ids, never names, notes or clinical text.
 */
export const AUDIT_ACTIONS = [
  'auth.login.succeeded',
  'auth.login.failed',
  'auth.login.locked',
  'auth.logout',
  'auth.session.expired',
  'user.created',
  'user.credentials_changed',
  'user.role_changed',
  'role.permissions_changed',
  'user.deactivated',
  'user.reactivated',
  'invite.created',
  'invite.revoked',
  'invite.accepted',
  'invite.rejected',
  'audit.viewed',
  'access.denied',
  'appointments.viewed',
  'appointment.viewed',
  'appointment.updated',
  'appointments.bulk_updated',
  'appointment.deleted',
  'appointments.bulk_deleted',
  'appointment.created',
  'appointments.created',
  'appointments.edit_options.viewed',
  'appointments.facets_viewed',
  'table_view.created',
  'table_view.updated',
  'table_view.deleted',
  'table_views.viewed',
  'clients.viewed',
  'clients.facets_viewed',
  'client.viewed',
  'client.updated',
  'clients.price_groups_assigned',
  'clients.bulk_updated',
  'service.updated',
  'services.bulk_updated',
  'discipline.created',
  'discipline.updated',
  'discipline.deleted',
  'calendar.viewed',
  'staff.sessions_viewed',
  'staff.updated',
  'staff.bulk_updated',
  'staff.availability_updated',
  'staff.availability_schedule_added',
  'staff.availability_schedule_deleted',
  'staff.time_off_created',
  'staff.time_off_updated',
  'staff.time_off_deleted',
  'staff.time_off_requested',
  'staff.time_off_withdrawn',
  'staff.time_off_approved',
  'staff.time_off_declined',
  'staff.details_updated',
  'location.created',
  'location.updated',
  'location.deleted',
  'location.hours_updated',
  'location_unit.created',
  'location_unit.updated',
  'location_unit.deleted',
  'room.created',
  'room.updated',
  'room.deleted',
  'locations.usage_viewed',
  'rooms.availability_viewed',
  'staff.discovered',
  'staff.status_imported',
  'services.filled_from_report',
  'notifications.viewed',
  'notification.dismissed',
  'client.goals_viewed',
  'client.goal_created',
  'client.goal_updated',
  'client.goal_deleted',
  'client.standing_session_created',
  'client.standing_session_updated',
  'client.standing_session_deleted',
  'schedule.week_goals_viewed',
  'clockify.sync.requested',
  'clockify.sync.succeeded',
  'clockify.sync.failed',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_OUTCOMES = ['success', 'failure', 'denied'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export const auditEventSchema = z.object({
  id: z.string(),
  occurredAt: z.string(),
  actorUserId: z.string().uuid().nullable(),
  actorEmail: z.string().nullable(),
  action: z.enum(AUDIT_ACTIONS),
  outcome: z.enum(AUDIT_OUTCOMES),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  ipAddress: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
});
export type AuditEvent = z.infer<typeof auditEventSchema>;

export const auditListQuerySchema = z.object({
  /** Keyset cursor: id of the last event on the previous page. */
  before: z.coerce.bigint().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AuditListQuery = z.infer<typeof auditListQuerySchema>;

export const auditListResponseSchema = z.object({
  events: z.array(auditEventSchema),
  nextCursor: z.string().nullable(),
});
export type AuditListResponse = z.infer<typeof auditListResponseSchema>;
