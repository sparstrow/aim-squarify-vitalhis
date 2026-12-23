import { z } from 'zod';

/**
 * What kind of session it is. A session that belongs to a standing session says so by itself:
 * `standing` with that session's own therapist, `coverage` with anyone else. Otherwise it's the
 * Session Type saved in Clockify, then (older sessions) a coverage tag; null = not set.
 */
export const SESSION_TYPES = ['standing', 'one_time', 'coverage'] as const;
export type SessionType = (typeof SESSION_TYPES)[number];
export const SESSION_TYPE_LABELS: Record<SessionType, string> = { standing: 'Recurring', one_time: 'One-time', coverage: 'Coverage' };
export const SESSION_TYPE_NOT_SET = 'Not set';

/** The types a person can pick. Standing comes from Add to standing sessions, so there is one behind it. */
export const PICKABLE_SESSION_TYPES = ['one_time', 'coverage'] as const satisfies readonly SessionType[];

/** What a session shows about its type; each left out when there's nothing to say. */
export const sessionTypeFields = {
  type: z.enum(SESSION_TYPES).optional(),
  /** Coverage: whose session it was, when known. */
  coveringFor: z.object({ id: z.string().uuid(), name: z.string() }).optional(),
  /** Standing, on another day or time than its standing session (ISO weekday, "HH:MM"). */
  movedFrom: z.object({ weekday: z.number().int(), start: z.string() }).optional(),
  /** It belongs to a standing session, so its type can't be picked by hand. */
  typeFixed: z.boolean().optional(),
};
export type SessionTypeInfo = z.infer<z.ZodObject<typeof sessionTypeFields>>;

/** Picking a type (null = not set) and, for coverage, who was covered (null = not known). Left out = unchanged. */
export const sessionTypeChange = {
  type: z.enum(PICKABLE_SESSION_TYPES).nullable().optional(),
  coveringFor: z.string().uuid().nullable().optional(),
};
