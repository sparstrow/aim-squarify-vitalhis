import { z } from 'zod';

/**
 * A dyad: one therapist with two clients at the same time. Each client says whether they can be in
 * one; only two clients who are both "yes" are a dyad. Anything else is a double-booking.
 */

export const DYAD_SETTINGS = ['yes', 'no_parents', 'no_clinician'] as const;
export type DyadSetting = (typeof DYAD_SETTINGS)[number];
export const DYAD_LABELS: Record<DyadSetting, string> = { yes: 'Yes', no_parents: 'No, the parents said no', no_clinician: 'No, a clinician said no' };

/** Null = not set. */
export const clientDyadUpdateSchema = z.object({ dyad: z.enum(DYAD_SETTINGS).nullable() }).strict();
export type ClientDyadUpdate = z.infer<typeof clientDyadUpdateSchema>;

/** Who said no to a dyad. */
export const DYAD_REFUSALS = ['parents', 'clinician'] as const;
export type DyadRefusal = (typeof DYAD_REFUSALS)[number];
export const dyadRefusal = (d: DyadSetting | null | undefined): DyadRefusal | null =>
  d === 'no_parents' ? 'parents' : d === 'no_clinician' ? 'clinician' : null;

export const DYAD_TEXT = 'Dyad: two clients with this therapist';
export const dyadRefusedText = (by: readonly DyadRefusal[]) =>
  `Can’t be a dyad: ${by.length > 1 ? 'the parents and a clinician' : by[0] === 'parents' ? 'the parents' : 'a clinician'} said no`;

/** One session on a therapist's time, as the dyad rules see it. */
export interface DyadSide {
  /** Any stable key for the client; null = not a client session (never part of a dyad). */
  client: string | null;
  dyad: DyadSetting | null;
  /** A therapist assistant session. */
  assistant: boolean;
  /** The service (Clockify task) name; null = unknown. */
  service: string | null;
  /** The service allows dyads (services.dyad_allowed). */
  dyadService: boolean;
  /** Minutes or milliseconds, the same unit for every side. */
  start: number;
  end: number;
  location: string | null;
  /** For standing sessions: the dates they run (ISO; `to` null = ongoing). */
  from?: string;
  to?: string | null;
}

/**
 * The therapist's overlapping sessions that can be a double-booking for this client. An account that
 * holds group program clients (clinic setting groupStaffIds) isn't one person, so there only the same
 * client twice counts; for everyone else, all of them do.
 */
export const clashingSessions = <T>(groupAccount: boolean, client: string | null | undefined, others: readonly T[], clientOf: (o: T) => string | null): T[] =>
  groupAccount ? others.filter((o) => !!client && clientOf(o) === client) : [...others];

export type Pairing = { kind: 'dyad' } | { kind: 'clash'; refused: DyadRefusal[] };

const together = (a: DyadSide, b: DyadSide) =>
  a.start < b.end && b.start < a.end && (a.from === undefined || b.to == null || a.from <= b.to) && (b.from === undefined || a.to == null || b.from <= a.to);
const contains = (a: DyadSide, b: DyadSide) => a.start <= b.start && a.end >= b.end;
const place = (s: string | null) => (s ?? '').trim().toLowerCase();
const sameService = (a: string | null, b: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * What the therapist's other sessions overlapping `me` make of it: a dyad (nothing to warn about),
 * or a double-booking, with who refused a dyad if anyone did. Null when nothing overlaps.
 *
 * A dyad needs: a different client, both "yes", the same service and one that allows dyads (ABA
 * Direct - Clinic or In home by default; never group programs, supervision, speech or OT), both
 * therapist or both assistant sessions, the same location, one session lasting the whole of the
 * other, and never three clients at once.
 */
export function pairing(me: DyadSide, others: readonly DyadSide[]): Pairing | null {
  if (!others.length) return null;
  const fits = (o: DyadSide) =>
    !!me.client &&
    !!o.client &&
    o.client !== me.client &&
    me.dyad === 'yes' &&
    o.dyad === 'yes' &&
    me.dyadService &&
    o.dyadService &&
    !!me.service &&
    sameService(me.service, o.service) &&
    me.assistant === o.assistant &&
    (!place(me.location) || !place(o.location) || place(me.location) === place(o.location)) &&
    (contains(me, o) || contains(o, me));
  if (others.every(fits) && !others.some((a, i) => others.some((b, j) => j > i && together(a, b)))) return { kind: 'dyad' };
  const pairs = me.client ? others.filter((o) => o.client && o.client !== me.client) : [];
  const said = new Set((pairs.length ? [me, ...pairs] : []).map((s) => dyadRefusal(s.dyad)));
  return { kind: 'clash', refused: DYAD_REFUSALS.filter((r) => said.has(r)) };
}
