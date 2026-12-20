import { z } from 'zod';
// Self-contained on purpose: staff-profile.ts and schedule.ts import the schema below.
const normLocation = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
type AvailabilityBlock = { location: string | null; weekday: number; start: string; end: string };

/**
 * Travel between locations. A therapist can work at several clinic locations (their hours say
 * where), but moving between two of them takes time. The clinic sets how many minutes that is
 * (Settings → travel time between locations, default 45; 0 turns the check off). A session at a
 * different location than the therapist's nearest other session that day, with less than that
 * between them, gets a warning. Warnings only: nothing is blocked.
 */

/** Settings range (minutes). 0 = no travel check. */
export const TRAVEL_GAP_MAX = 240;
export const DEFAULT_TRAVEL_GAP = 45;

/** One of the therapist's other sessions that day (minutes from midnight). */
export interface TravelNeighbour {
  start: number;
  end: number;
  location: string | null;
}

/** The nearest session at another location that leaves too little time. */
export const travelGapSchema = z.object({
  /** Minutes between the two sessions (0 = back to back). */
  gap: z.number().int(),
  /** Minutes the clinic allows for travel. */
  needed: z.number().int(),
  /** The other session's location, as written on it. */
  location: z.string(),
  /** Whether that session comes before or after this one. */
  side: z.enum(['before', 'after']),
  /** The therapist prefers one location a day, so any session at another location that day counts, however far apart. */
  oneLocation: z.boolean().optional(),
});
export type TravelGap = z.infer<typeof travelGapSchema>;

/**
 * Is there too little time to travel between this session and the therapist's other sessions that
 * day? Only sessions at a different, known location count; overlapping ones are a double-booking,
 * reported by the booking checks. Returns the tightest one, or null. No location on the session,
 * or `needed` 0, means nothing to check.
 */
export function travelGapConflict(
  span: { startMin: number; endMin: number },
  location: string | null | undefined,
  others: readonly TravelNeighbour[],
  needed: number,
  /**
   * The therapist's "one location per day" preference: any other session that day at a different
   * location counts, whatever the gap. `dayStart`/`dayEnd` bound that day in the same minutes as the
   * span (left out = every neighbour is on the same day).
   */
  one?: { dayStart?: number; dayEnd?: number } | null,
): TravelGap | null {
  if ((needed <= 0 && !one) || !location?.trim()) return null;
  let worst: TravelGap | null = null;
  for (const o of others) {
    if (!o.location?.trim() || normLocation(o.location) === normLocation(location)) continue;
    let gap: number;
    let side: 'before' | 'after';
    if (o.end <= span.startMin) {
      gap = span.startMin - o.end;
      side = 'before';
    } else if (o.start >= span.endMin) {
      gap = o.start - span.endMin;
      side = 'after';
    } else continue;
    if (one) {
      if ((one.dayStart !== undefined && o.start < one.dayStart) || (one.dayEnd !== undefined && o.start >= one.dayEnd)) continue;
      if (!worst || gap < worst.gap) worst = { gap, needed, location: o.location.trim(), side, oneLocation: true };
    } else if (gap < needed && (!worst || gap < worst.gap)) worst = { gap, needed, location: o.location.trim(), side };
  }
  return worst;
}

/** Two hours blocks at different locations on a day with less than the travel time between them. */
export interface TravelBlockGap {
  weekday: Weekday;
  from: string;
  to: string;
  /** Minutes between the end of the first and the start of the second. */
  gap: number;
}

/**
 * In someone's weekly hours: blocks on the same weekday at different locations that are closer
 * than `needed` minutes (back to back included). Blocks without a location ("any") never count.
 * The editor shows these as a note: sessions can't be booked across that gap without a warning.
 */
export function travelBlockGaps(blocks: readonly Pick<AvailabilityBlock, 'location' | 'weekday' | 'start' | 'end'>[], needed: number): TravelBlockGap[] {
  if (needed <= 0) return [];
  const out: TravelBlockGap[] = [];
  const located = blocks.filter((b) => b.location?.trim());
  for (const day of [1, 2, 3, 4, 5, 6, 7] as Weekday[]) {
    const mine = located.filter((b) => b.weekday === day).sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
    for (let i = 0; i < mine.length - 1; i++) {
      const a = mine[i]!;
      const b = mine.slice(i + 1).find((x) => normLocation(x.location!) !== normLocation(a.location!));
      if (!b) continue;
      const gap = toMinutes(b.start) - toMinutes(a.end);
      if (gap >= 0 && gap < needed && !out.some((o) => o.weekday === day && o.to === b.start)) out.push({ weekday: day, from: a.end, to: b.start, gap });
    }
  }
  return out;
}

/** Weekdays where the hours name two or more locations (for someone who prefers one location a day). */
export function multiLocationDays(blocks: readonly Pick<AvailabilityBlock, 'location' | 'weekday'>[]): Weekday[] {
  return ([1, 2, 3, 4, 5, 6, 7] as Weekday[]).filter(
    (d) => new Set(blocks.filter((b) => b.weekday === d && b.location?.trim()).map((b) => normLocation(b.location!))).size > 1,
  );
}

/** "Only 20 min after a session at Mississauga (45 min needed to travel)". */
export function travelGapText(t: Pick<TravelGap, 'gap' | 'needed' | 'location' | 'side' | 'oneLocation'>): string {
  if (t.oneLocation) return `Prefers one location a day, and also has a session at ${t.location} then`;
  const when = t.gap === 0 ? 'Right' : `Only ${t.gap} min`;
  const rel = t.side === 'before' ? 'after a session at' : 'before a session at';
  return `${when} ${rel} ${t.location}: ${t.needed} min needed to travel`;
}
