import { z } from 'zod';
import { serviceDatesSchema } from './offered-services.ts';
import type { CareStatus } from './clients.ts';

/**
 * A therapist's caseload: the clients they are listed for, per service (`client_service_staff`), and
 * switching those clients to someone else from a day (a supervisor leaving, for example). PHI:
 * `schedule.plan` everywhere.
 */

const isoDate = z.iso.date();

/** One client and service the therapist is on, now or from a later day. */
export const caseloadRowSchema = z.object({
  clientId: z.uuid(),
  clientName: z.string(),
  careStatus: z.custom<CareStatus>(),
  serviceId: z.uuid(),
  serviceName: z.string(),
  /** Only them: nobody else should do this service for the client. */
  keep: z.boolean(),
  startsOn: isoDate.nullable(),
  endsOn: isoDate.nullable(),
  /** Who takes over after `endsOn`, when a switch is planned. */
  next: z.array(z.object({ staffId: z.uuid(), name: z.string(), startsOn: isoDate.nullable() })),
});
export type CaseloadRow = z.infer<typeof caseloadRowSchema>;

/** GET /api/staff/:id/caseload */
export const caseloadSchema = z.object({
  staff: z.object({ id: z.uuid(), name: z.string(), active: z.boolean(), lastDay: isoDate.nullable() }),
  rows: z.array(caseloadRowSchema),
  /** Who could take over, for the services above: active therapists who offer them and take sessions. */
  others: z.array(z.object({ id: z.uuid(), name: z.string(), lastDay: isoDate.nullable(), serviceIds: z.array(z.uuid()), serviceDates: serviceDatesSchema })),
});
export type Caseload = z.infer<typeof caseloadSchema>;

export const SWITCH_MAX = 200;
const switchBase = z.object({
  /** The new therapist's first day (clinic date), today or later. */
  from: isoDate,
  items: z
    .array(z.object({ clientId: z.uuid(), serviceId: z.uuid(), toStaffId: z.uuid() }).strict())
    .min(1)
    .max(SWITCH_MAX)
    .refine((v) => new Set(v.map((i) => `${i.clientId}|${i.serviceId}`)).size === v.length, 'Each client once for a service.'),
});

/** Why a client can't go to the therapist picked. */
export const SWITCH_REFUSALS = ['client_excluded', 'gender_rule', 'leaves_before'] as const;
export type SwitchRefusal = (typeof SWITCH_REFUSALS)[number];
export const SWITCH_REFUSAL_TEXT: Record<SwitchRefusal, string> = {
  client_excluded: 'On the client’s avoid list',
  gender_rule: 'The clinic’s gender rule keeps them apart',
  leaves_before: 'Has left by then',
};

/** POST /api/staff/:id/caseload/switch-preview */
export const caseloadSwitchPreviewRequestSchema = switchBase.strict();
export type CaseloadSwitchPreviewRequest = z.input<typeof caseloadSwitchPreviewRequestSchema>;
/** What is still planned with the old therapist from that day, per client and service, and in all. */
export const caseloadSwitchPreviewSchema = z.object({
  items: z.array(
    z.object({
      clientId: z.uuid(),
      serviceId: z.uuid(),
      booked: z.number().int(),
      bookedLate: z.number().int(),
      drafts: z.number().int(),
      standing: z.number().int(),
      refusal: z.enum(SWITCH_REFUSALS).nullable(),
    }),
  ),
  /** Booked sessions still ahead, for someone who may delete them (else empty). */
  bookedIds: z.array(z.uuid()),
  canDeleteBooked: z.boolean(),
  noticeHours: z.number(),
});
export type CaseloadSwitchPreview = z.infer<typeof caseloadSwitchPreviewSchema>;

/**
 * What happens to the old therapist's sessions from that day. Booked sessions in Clockify can't change
 * therapist: `move` and `keep` leave them (flagged), and for `delete` the app deletes them afterwards
 * through the bulk delete.
 */
export const SWITCH_SESSIONS = ['move', 'delete', 'keep'] as const;
export type SwitchSessions = (typeof SWITCH_SESSIONS)[number];

/** POST /api/staff/:id/caseload/switch */
export const caseloadSwitchSchema = switchBase.extend({ sessions: z.enum(SWITCH_SESSIONS) }).strict();
export type CaseloadSwitch = z.input<typeof caseloadSwitchSchema>;

/** A service whose kept therapist has left, with nobody to take over yet (client's Overview). */
export const therapistLeftSchema = z.object({
  serviceId: z.uuid(),
  serviceName: z.string(),
  staffId: z.uuid(),
  staffName: z.string(),
  lastDay: isoDate.nullable(),
});
export type TherapistLeft = z.infer<typeof therapistLeftSchema>;
