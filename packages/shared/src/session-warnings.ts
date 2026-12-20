import { z } from 'zod';
import { draftWarningSchema } from './schedule.ts';

/** The warnings list covers sessions from today on, at most this many weeks (12) in one request. */
export const WARNINGS_MAX_WEEKS = 12;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-03-01.');

/** GET /api/appointments/:id/warnings */
export const sessionWarningsSchema = z.object({ warnings: z.array(draftWarningSchema) });
export type SessionWarnings = z.infer<typeof sessionWarningsSchema>;

/** GET /api/appointments/warnings?from=&to= (clinic-local dates, `from` today or later). */
export const sessionWarningsQuerySchema = z.object({ from: isoDate, to: isoDate });

/** Ids of the client sessions in the range with at least one warning, and how many per kind. */
export const sessionWarningsListSchema = z.object({
  from: isoDate,
  to: isoDate,
  ids: z.array(z.string().uuid()),
  /** Sessions with at least one warning, per warning kind (a session counts once per kind). */
  kinds: z.record(z.string(), z.number().int()),
});
export type SessionWarningsList = z.infer<typeof sessionWarningsListSchema>;
