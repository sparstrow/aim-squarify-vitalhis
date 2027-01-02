import { z } from 'zod';
import { draftWarningSchema, isWarningNote, type DraftWarning, type StandingWarning } from './schedule.ts';
import { STANDING_WARNING_LABELS } from './standing-sessions.ts';

/** The warnings list covers sessions from today on, at most this many weeks (12) in one request. */
export const WARNINGS_MAX_WEEKS = 12;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-03-01.');

/** Short names for a session's warnings, for the filter and the export (the table words them in full). */
export const SESSION_WARNING_LABELS: Record<DraftWarning['kind'], string> = {
  ...STANDING_WARNING_LABELS,
  staff_booked: 'Therapist double-booked',
  client_booked: 'Client double-booked',
  room_full: 'Room full',
  tell_family: 'Tell the family first',
  coverage_again: 'Coverage again, maybe copied',
  off_week: 'In an off week',
  time_off_undecided: 'Therapist off or cancelled, not decided',
  not_time_off: 'Marked time off, but not away',
  clinic_closed: 'Clinic closed',
  client_left: 'After client’s last day, or stopped service',
  client_on_hold: 'Client on hold',
};

/** Warnings only a recurring session can have. */
const RECURRING_ONLY: Record<Exclude<StandingWarning['kind'], DraftWarning['kind']>, true> = {
  before_client_start: true,
  last_day: true,
  therapist_clash: true,
  client_clash: true,
  hours_change: true,
  needs_assistant: true,
};
/** Every problem a session can have, for the Warning filter (notes, such as a dyad, aren't problems). */
export const SESSION_PROBLEM_KINDS = (Object.keys(SESSION_WARNING_LABELS) as DraftWarning['kind'][]).filter((kind) => !(kind in RECURRING_ONLY) && !isWarningNote({ kind }));

/** GET /api/appointments/:id/warnings */
export const sessionWarningsSchema = z.object({ warnings: z.array(draftWarningSchema) });
export type SessionWarnings = z.infer<typeof sessionWarningsSchema>;

/** GET /api/appointments/warnings?from=&to= (clinic-local dates, `from` today or later). */
export const sessionWarningsQuerySchema = z.object({ from: isoDate, to: isoDate });

/** POST /api/appointments/warnings/upcoming: one client's or one therapist's (never in the URL). */
export const upcomingWarningsQuerySchema = z.union([z.object({ clientId: z.string().uuid() }).strict(), z.object({ staffId: z.string().uuid() }).strict()]);
export type UpcomingWarningsQuery = z.infer<typeof upcomingWarningsQuerySchema>;

/** Their sessions from now to `to` (the setting `warningWeeks`) with something to check, soonest first. */
export const upcomingWarningsSchema = z.object({
  weeks: z.number().int(),
  to: isoDate,
  /** Upcoming sessions checked. */
  checked: z.number().int(),
  sessions: z.array(
    z.object({
      id: z.string().uuid(),
      startAt: z.string(),
      endAt: z.string(),
      clientId: z.string().uuid(),
      clientName: z.string(),
      staffId: z.string().uuid(),
      staffName: z.string(),
      serviceName: z.string(),
      location: z.string().nullable(),
      /** What to check (no notes). */
      warnings: z.array(draftWarningSchema).min(1),
    }),
  ),
});
export type UpcomingWarnings = z.infer<typeof upcomingWarningsSchema>;

/** Ids of the client sessions in the range with at least one warning, and how many per kind. */
export const sessionWarningsListSchema = z.object({
  from: isoDate,
  to: isoDate,
  ids: z.array(z.string().uuid()),
  /** Sessions with at least one warning, per warning kind (a session counts once per kind). */
  kinds: z.record(z.string(), z.number().int()),
});
export type SessionWarningsList = z.infer<typeof sessionWarningsListSchema>;
