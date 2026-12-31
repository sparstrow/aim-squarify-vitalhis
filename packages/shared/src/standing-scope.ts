import { z } from 'zod';
import { BULK_EDIT_MAX, SERIES_KINDS } from './appointments.ts';
import { repeatWeeksSchema } from './repeat.ts';
import { draftWarningSchema, standingWarningSchema } from './schedule.ts';

/**
 * Changing a session that is one of a recurring series: made from a standing session (by the "Make
 * sessions ahead" job or a published draft week), or booked with "Repeats weekly". Which sessions the
 * change reaches. Sessions that have already started are never reached through the series (only the
 * session being edited itself). See docs/recurring-appointments, docs/standing-sessions and docs/appointments.
 *
 *  - `one`: just this Clockify session; the series stays as it is.
 *  - `following`: this session and every later one of the series. A standing session also changes
 *    from this session's date, so weeks not made yet follow.
 *  - `all`: this session and every one of the series that hasn't started yet, earlier ones included.
 *    A standing session changes from today.
 *  - `chosen`: the ticked sessions of the series only; a standing session stays as it is.
 */
export const EDIT_SCOPES = ['one', 'following', 'all', 'chosen'] as const;
export type EditScope = (typeof EDIT_SCOPES)[number];

const entryIds = z.array(z.string().uuid()).max(BULK_EDIT_MAX);

/** Sent beside the usual body of `PATCH /api/appointments/:id` and `DELETE /api/appointments/:id`. */
export const appointmentScopeSchema = z
  .object({
    scope: z.enum(EDIT_SCOPES).optional(),
    /** For `chosen`: the sessions ticked (session ids, as the list gave them). */
    ids: entryIds.optional(),
  })
  .refine((s) => s.scope !== 'chosen' || (s.ids?.length ?? 0) > 0, { message: 'pick at least one session', path: ['ids'] });
export type AppointmentScope = z.input<typeof appointmentScopeSchema>;

/** One session already made from a standing session, or of a booked series. */
export const madeSessionSchema = z.object({
  /** The session's id (the same id the appointment routes use). */
  id: z.string().uuid(),
  /** Null for a session of a booked series. */
  standingSessionId: z.string().uuid().nullable(),
  /** Only on the standing sessions page flow, where the list spans clients. */
  clientName: z.string().nullable().optional(),
  /** Clinic-local YYYY-MM-DD and HH:MM. */
  date: z.string(),
  start: z.string(),
  minutes: z.number().int(),
  staffName: z.string().nullable(),
  status: z.string().nullable(),
  /** The session being edited. */
  isThis: z.boolean().optional(),
  /** Locked in Clockify: a change to it will be refused. */
  locked: z.boolean().optional(),
  /** Starts inside the clinic's notice hours (a change or cancellation now is late). */
  late: z.boolean().optional(),
});
export type MadeSession = z.infer<typeof madeSessionSchema>;

/**
 * `GET /api/appointments/:id/series`: `kind` is null when the session isn't part of a series.
 * `sessions`: this one and the series' sessions that haven't started yet (not cancelled).
 */
export const appointmentSeriesSchema = z.object({
  kind: z.enum(SERIES_KINDS).nullable(),
  /** Set for a session made from a standing session. */
  standingSessionId: z.string().uuid().nullable(),
  /** The clinic's notice hours, for "late" (inside them). */
  noticeHours: z.number().int(),
  /** The session's own date. Sessions after it are the "following" ones. */
  fromDate: z.string().nullable(),
  sessions: z.array(madeSessionSchema),
});
export type AppointmentSeries = z.infer<typeof appointmentSeriesSchema>;

/** Why a session of the series is risky to change: the pop-up calls these out before saving. */
export const SERIES_RISKS = ['locked', 'late', 'clinic_closed'] as const;
export type SeriesRisk = (typeof SERIES_RISKS)[number];

/**
 * `POST /api/appointments/:id/series-preview`: which sessions a scoped change or delete would reach,
 * and what is risky about each, checked on the server before saving (the save checks again).
 * `start`/`end`/`location` are the edit's new values (left out for a delete).
 */
export const seriesPreviewQuerySchema = z
  .object({
    mode: z.enum(['update', 'delete']),
    scope: z.enum(EDIT_SCOPES),
    ids: entryIds.optional(),
    start: z.iso.datetime({ offset: true }).optional(),
    end: z.iso.datetime({ offset: true }).optional(),
    location: z.string().trim().max(100).nullable().optional(),
  })
  .refine((s) => s.scope !== 'chosen' || (s.ids?.length ?? 0) > 0, { message: 'pick at least one session', path: ['ids'] })
  .refine((s) => (s.start === undefined) === (s.end === undefined), { message: 'start and end go together', path: ['end'] });
export type SeriesPreviewQuery = z.input<typeof seriesPreviewQuerySchema>;

export const seriesPreviewSchema = z.object({
  /** Every session the change reaches, earliest first, with where it ends up (for an update). */
  sessions: z.array(
    madeSessionSchema.extend({
      /** Clinic-local YYYY-MM-DD and HH:MM after the change (update only). */
      newDate: z.string().optional(),
      newStart: z.string().optional(),
      risks: z.array(z.enum(SERIES_RISKS)),
    }),
  ),
  noticeHours: z.number().int(),
});
export type SeriesPreview = z.infer<typeof seriesPreviewSchema>;

/** What a scoped change did, per session. A failure never undoes the others. */
export const scopeResultSchema = z.object({
  changed: z.number().int(),
  unchanged: z.number().int(),
  failed: z.number().int(),
  /** Failures by code (locked, changed_in_clockify, clockify_failed, ...), never any input. */
  errors: z.array(z.object({ code: z.string(), count: z.number().int() })),
});
export type ScopeResult = z.infer<typeof scopeResultSchema>;

/** `PATCH` with a scope answers with the session, and what happened to the sessions of the scope. */
export type AppointmentScopedUpdateResult<T> = T & { series: ScopeResult };

// ─── The standing sessions page / agreed schedule: after changing a standing session ───

export const MADE_MODES = ['update', 'delete'] as const;
/** `update`: the made sessions that differ from the standing session's values now. `delete`: every one (the standing session was removed). */
export type MadeMode = (typeof MADE_MODES)[number];

export const standingMadeQuerySchema = z.object({
  standingSessionIds: z.array(z.string().uuid()).min(1).max(BULK_EDIT_MAX),
  /** Made sessions on or after this date (YYYY-MM-DD). */
  from: z.iso.date(),
  mode: z.enum(MADE_MODES),
});
export type StandingMadeQuery = z.input<typeof standingMadeQuerySchema>;

export const standingMadeResponseSchema = z.object({ from: z.string(), sessions: z.array(madeSessionSchema) });
export type StandingMadeResponse = z.infer<typeof standingMadeResponseSchema>;

export const standingApplyMadeSchema = z.object({
  mode: z.enum(MADE_MODES),
  entryIds: z.array(z.string().uuid()).min(1).max(BULK_EDIT_MAX),
});
export type StandingApplyMade = z.input<typeof standingApplyMadeSchema>;

/**
 * Before a recurring session becomes every 2 weeks (or changes weeks): `POST /api/standing-sessions/off-weeks` answers what is
 * booked or drafted from it, from today, in the weeks it would be off. Saves nothing.
 */
export const offWeeksQuerySchema = z.object({ standingSessionId: z.string().uuid(), anchorWeek: z.iso.date() });
export type OffWeeksQuery = z.input<typeof offWeeksQuerySchema>;
export const offWeeksSchema = z.object({
  /** Booked ones, soonest first; `late` is inside the notice hours. */
  sessions: z.array(madeSessionSchema),
  /** Draft sessions not in Clockify yet. */
  drafts: z.number().int(),
  noticeHours: z.number().int(),
  /** May this person delete booked sessions? */
  canDelete: z.boolean(),
});
export type OffWeeks = z.infer<typeof offWeeksSchema>;

// ─── "Add to standing sessions": an appointment that isn't part of one ───

/** `POST /api/appointments/:id/standing-preview` and `POST /api/appointments/:id/standing`. */
export const addStandingSchema = z.object({
  /** Last date it repeats (YYYY-MM-DD), or null to keep going. Not used when the standing session already exists. */
  endsOn: z.iso.date().nullable(),
  /** Every 2 weeks: counted from this appointment's week. */
  everyWeeks: repeatWeeksSchema.default(1),
});
export type AddStanding = z.input<typeof addStandingSchema>;

export const addStandingPreviewSchema = z.object({
  serviceName: z.string(),
  staffName: z.string(),
  /** ISO weekday, 1 = Monday. */
  weekday: z.number().int(),
  everyWeeks: repeatWeeksSchema,
  start: z.string(),
  minutes: z.number().int(),
  location: z.string().nullable(),
  room: z.string().nullable(),
  startsOn: z.string(),
  endsOn: z.string().nullable(),
  /** The client already has this standing session: the appointments join it and nothing new is made. */
  existing: z.boolean(),
  /** Appointments already booked at this weekly time that become part of it (this one included). */
  joined: z.array(z.object({ id: z.string().uuid(), date: z.string(), isThis: z.boolean() })),
  /** The standing session's own checks. */
  warnings: z.array(standingWarningSchema),
  /** Dates in the weeks "Make sessions ahead" looks at that have no appointment yet, each checked against what is booked. */
  upcoming: z.array(z.object({ date: z.string(), warnings: z.array(draftWarningSchema) })),
  /** The "Make sessions ahead" job is switched on. */
  autoSessionsOn: z.boolean(),
});
export type AddStandingPreview = z.infer<typeof addStandingPreviewSchema>;

export const addStandingResultSchema = z.object({ standingSessionId: z.string().uuid(), existing: z.boolean(), joined: z.number().int() });
export type AddStandingResult = z.infer<typeof addStandingResultSchema>;
