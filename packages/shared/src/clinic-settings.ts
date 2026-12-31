import { z } from 'zod';
import { ASSISTANT_COVERAGE } from './assistant.ts';
import { invoicingSchema } from './invoices.ts';
import { nameRulesSchema } from './name-rules.ts';
import { statusBillingSchema } from './status-billing.ts';
import { TRAVEL_GAP_MAX, type TravelNeeds } from './travel.ts';
import { supervisionHoursSchema } from './supervision.ts';
import type { AvailabilityChecks } from './staff-profile.ts';
import { WARNINGS_MAX_WEEKS } from './session-warnings.ts';

/** The recent weeks looked at for a therapist's regular clients. */
export const REGULAR_WEEKS_OF = 4;

/** Most accounts the group program list can hold. */
export const GROUP_ACCOUNTS_MAX = 20;

/** Minutes without activity before someone is signed out: the default, and the least and most allowed. 0 = off. */
export const DEFAULT_IDLE_SIGN_OUT = 15;
export const IDLE_SIGN_OUT_MIN = 15;
export const IDLE_SIGN_OUT_MAX = 720;
/** What the Settings page offers. */
export const IDLE_SIGN_OUT_CHOICES = [15, 30, 60, 120, 240, 480, 720] as const;

/** Clinic-wide switches for features (Settings page). Not PHI. */
export const clinicSettingsSchema = z.object({
  /** "Where they work": the staff profile card and its setting checks in booking, calendars and drafts. */
  whereTheyWork: z.boolean(),
  /**
   * Days of notice time off and new hours need (the clinic's two-week rule). Time-off requests
   * inside it show "Short notice"; therapists' new hours can't start sooner.
   */
  noticeDays: z.number().int().min(0).max(90),
  /** Days a proposed schedule holds its slots for the therapists (Schedule Proposals). */
  proposalHoldDays: z.number().int().min(1).max(60),
  /** Weeks ahead the Make sessions ahead job creates sessions from standing sessions (Scheduled jobs). */
  autoSessionWeeks: z.number().int().min(1).max(12),
  /** Minutes a therapist needs to travel between two clinic locations; 0 turns the travel warning off. */
  travelGapMinutes: z.number().int().min(0).max(TRAVEL_GAP_MAX),
  /** Minutes a therapist needs between a clinic session and an in-home one; 0 turns that warning off. */
  inHomeTravelMinutes: z.number().int().min(0).max(TRAVEL_GAP_MAX),
  /**
   * Which checks give a warning on appointments (booked, draft and standing sessions, and booking).
   * Off: not checked. The Slot Finder and Recommend schedule still look for people who work then.
   */
  checkHours: z.boolean(),
  /** A session at another location than the therapist's hours at that time. */
  checkWorkLocation: z.boolean(),
  /** Time off that isn't approved yet. Approved time off is always checked. */
  checkPendingTimeOff: z.boolean(),
  /** A session outside when the client can come. */
  checkClientAvailability: z.boolean(),
  /** Weeks ahead a profile's upcoming appointment warnings cover. */
  warningWeeks: z.number().int().min(1).max(WARNINGS_MAX_WEEKS),
  /** Minutes booked time may be from a goal (or a session from its agreed length) and still count as met. */
  goalToleranceMinutes: z.number().int().min(0).max(60),
  /** Weeks a proposed or recommended schedule is checked over, from its planning week. */
  proposalCheckWeeks: z.number().int().min(1).max(12),
  /** Days before a paused service's return date the reminder to confirm with the family is raised. */
  resumeReminderDays: z.number().int().min(1).max(60),
  /** Days before their last day a therapist counts as "Leaving soon". */
  leavingSoonDays: z.number().int().min(1).max(180),
  /** Days before a therapist's weekly hours run out the "Hours end" badge shows. */
  hoursEndSoonDays: z.number().int().min(1).max(180),
  /**
   * A client without a standing session counts as a therapist's regular client when seen in at least
   * this many of the last REGULAR_WEEKS_OF weeks (coverage doesn't count). 0 = off.
   */
  regularWeeks: z.number().int().min(0).max(REGULAR_WEEKS_OF),
  /** Sessions made during approved time off (Make sessions ahead, publishing a week) get the "Therapist time off" status. */
  markTimeOffSessions: z.boolean(),
  /**
   * Sessions made while the client is away go on the schedule with the client's cancellation status
   * (statusBilling.clientCancelStatus), when they said so in time. Off: they're left out.
   */
  markClientAwaySessions: z.boolean(),
  /** How much of a session a therapist assistant attends (only the whole session for now). */
  assistantCoverage: z.enum(ASSISTANT_COVERAGE),
  /** Linked siblings are picked up at the same time, so no child waits for another. */
  siblingsTogether: z.boolean(),
  /** A male therapist isn't booked with a female client (gender.ts). People with no gender set aren't checked. */
  genderRule: z.boolean(),
  /**
   * Accounts (our staff ids) that group program clients are booked under. Not one person: several
   * clients at the same time isn't a double-booking (see clashingSessions).
   */
  groupStaffIds: z
    .array(z.string().uuid())
    .max(GROUP_ACCOUNTS_MAX)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'The same account is listed twice' }),
  /**
   * Minutes without activity before everyone's sign-in ends (automatic logoff). 0 = off: no time limit, so
   * the server's longest sign-in (SESSION_MAX_HOURS) doesn't apply either. Closing the browser still ends it.
   */
  idleSignOutMinutes: z
    .number()
    .int()
    .refine((n) => n === 0 || (n >= IDLE_SIGN_OUT_MIN && n <= IDLE_SIGN_OUT_MAX), { message: `Pick ${IDLE_SIGN_OUT_MIN} to ${IDLE_SIGN_OUT_MAX} minutes, or 0 for off` }),
  /** Ask VitalHIS, the AI chat. Off until the clinic has an agreement with the AI provider. */
  aiChat: z.boolean(),
  /** How the app reads Clockify service and status names (assistant service, cancellations, settings). */
  nameRules: nameRulesSchema,
  /** Cancellation policy: what picking a Session Status does to billing. */
  statusBilling: statusBillingSchema,
  /** Client invoices: titles, due days, rounding, and what each service is called on an invoice. */
  invoicing: invoicingSchema,
  /** Hours of supervision a month, by the weekly hours agreed. */
  supervisionHours: supervisionHoursSchema,
});
export type ClinicSettings = z.infer<typeof clinicSettingsSchema>;

/** The therapist checks that are on, for `availabilityConflict`. */
export const availabilityChecks = (s: Pick<ClinicSettings, 'checkHours' | 'checkWorkLocation' | 'checkPendingTimeOff'>): AvailabilityChecks => ({
  hours: s.checkHours,
  workLocation: s.checkWorkLocation,
  pendingTimeOff: s.checkPendingTimeOff,
});

/** The travel times, for `travelGapConflict`. */
export const travelNeeds = (s: Pick<ClinicSettings, 'travelGapMinutes' | 'inHomeTravelMinutes'>): TravelNeeds => ({ locations: s.travelGapMinutes, inHome: s.inHomeTravelMinutes });

/** Change one or more switches; left out = unchanged. nameRules, statusBilling, invoicing and supervisionHours are replaced as a whole. */
export const clinicSettingsUpdateSchema = clinicSettingsSchema.partial().strict();
export type ClinicSettingsUpdate = z.infer<typeof clinicSettingsUpdateSchema>;

/** POST /api/settings/group-accounts/preview: what taking an account off the group program list would flag. */
export const groupAccountPreviewRequestSchema = z.object({ staffId: z.string().uuid() }).strict();
/** The account's sessions ahead that are at the same time as another client's. Counts only. */
export const groupAccountImpactSchema = z.object({
  /** Booked in Clockify, not cancelled, not started yet. */
  booked: z.number().int(),
  /** Draft sessions not published yet. */
  drafts: z.number().int(),
  /** Recurring sessions that haven't ended. */
  standing: z.number().int(),
});
export type GroupAccountImpact = z.infer<typeof groupAccountImpactSchema>;
