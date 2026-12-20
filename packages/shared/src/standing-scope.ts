import { z } from 'zod';
import { BULK_EDIT_MAX } from './appointments.ts';

/**
 * Changing a session that was made from a standing session (by the "Make sessions ahead" job or a
 * published draft week): which sessions the change reaches. See docs/standing-sessions and docs/appointments.
 *
 *  - `one`: just this Clockify session; the standing session stays as it is.
 *  - `following`: the standing session changes from this session's date, and every session already made
 *    from it on later dates changes the same way.
 *  - `chosen`: the ticked sessions of that standing session only; the standing session stays as it is.
 */
export const EDIT_SCOPES = ['one', 'following', 'chosen'] as const;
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

/** One session already made from a standing session. */
export const madeSessionSchema = z.object({
  /** The session's id (the same id the appointment routes use). */
  id: z.string().uuid(),
  standingSessionId: z.string().uuid(),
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
});
export type MadeSession = z.infer<typeof madeSessionSchema>;

/** `GET /api/appointments/:id/series`: `standingSessionId` is null when the session isn't from a standing session. */
export const appointmentSeriesSchema = z.object({
  standingSessionId: z.string().uuid().nullable(),
  /** The session's own date. Sessions after it are the "following" ones. */
  fromDate: z.string().nullable(),
  sessions: z.array(madeSessionSchema),
});
export type AppointmentSeries = z.infer<typeof appointmentSeriesSchema>;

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
