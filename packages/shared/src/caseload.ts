import { z } from 'zod';
import { serviceDatesSchema } from './offered-services.ts';
import type { CareStatus } from './clients.ts';
import { repeatWeeksSchema } from './repeat.ts';

/**
 * A therapist's caseload: the clients they are listed for, per service (`client_service_staff`), and
 * switching those clients to someone else from a day (a supervisor leaving, for example). PHI:
 * `schedule.plan` everywhere.
 */

const isoDate = z.iso.date();

/**
 * What a client is to the therapist, for one service:
 * - regular: a standing session with them, or (when the clinic's setting is on) seen most weeks;
 * - no_standing: sessions that weren't coverage (or any, when only they may see the client), but no standing session;
 * - coverage: only ever stood in for someone else;
 * - idle: listed for them, with no session lately or ahead.
 */
export const CASELOAD_GROUPS = ['regular', 'no_standing', 'coverage', 'idle'] as const;
export type CaseloadGroup = (typeof CASELOAD_GROUPS)[number];
/** How far back coverage and recent sessions are looked at. */
export const CASELOAD_WEEKS = 12;

/** One client and service: listed for the therapist (now or from a later day), or seen by them. */
export const caseloadRowSchema = z.object({
  group: z.enum(CASELOAD_GROUPS),
  /** On the client's services as one of its therapists. */
  listed: z.boolean(),
  /** Their standing sessions with this client, by day then time (ISO weekday, "HH:MM"). */
  standing: z.array(z.object({ weekday: z.number().int(), start: z.string(), minutes: z.number().int(), everyWeeks: repeatWeeksSchema })),
  /** Of the last 4 weeks, how many they had a session in (coverage left out). */
  weeksSeen: z.number().int(),
  lastOn: isoDate.nullable(),
  nextOn: isoDate.nullable(),
  /** Coverage they gave this client in the last CASELOAD_WEEKS weeks, and for whom when known. */
  coverage: z.object({ count: z.number().int(), minutes: z.number().int(), lastOn: isoDate, for: z.array(z.string()) }).nullable(),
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
  /** Weeks of the last 4 that make a client without a standing session regular; 0 = the setting is off. */
  regularWeeks: z.number().int(),
  /** Who could take over, for the services above: active therapists who offer them and take sessions. */
  others: z.array(z.object({ id: z.uuid(), name: z.string(), lastDay: isoDate.nullable(), serviceIds: z.array(z.uuid()), serviceDates: serviceDatesSchema })),
});
export type Caseload = z.infer<typeof caseloadSchema>;

/** The clients who need someone else when this therapist goes: theirs alone, or regular, and not handed over yet. */
export const needsSwitch = (r: Pick<CaseloadRow, 'keep' | 'group' | 'endsOn'>) => !r.endsOn && (r.keep || r.group === 'regular');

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
