import { z } from 'zod';
import { WEEKDAY_LABELS, WEEKDAYS, toMinutes } from './staff-profile.ts';

/**
 * Locations: the clinic's places, as Location → Unit (optional) → Room, plus opening hours and
 * holidays. Ours only (Clockify has no such thing). Not PHI.
 *
 * Clockify link: a location's `clockifyValue` is what sessions carry in Clockify's "Location" field,
 * and a room's `clockifyValue` is what they carry in "Room no.". Matching ignores case and extra spaces.
 *
 * Capacity is counted in sessions. One session is a child and their therapist; an assistant or a
 * supervisor in the room, or a dyad (one therapist, two children), is still one session. So time
 * entries that overlap and share a staff member or a client count once (see `countConcurrent`).
 */

export const ROOM_CAPACITY_MAX = 20;
export const LOCATION_ROOMS_MAX = 100;
export const HOLIDAYS_MAX = 60;

/** "HH:MM", 24-hour, on 15-minute steps; "24:00" allowed as a close. */
const hhmm = z.string().regex(/^(([01]\d|2[0-3]):(00|15|30|45)|24:00)$/, 'Use HH:MM on a 15-minute step.');
const isoDate = z.iso.date();
const name = (max: number) => z.string().trim().min(1, 'Required.').max(max);
/** As typed in Clockify: trimmed, inner runs of spaces made single. */
const clockifyValue = z
  .string()
  .trim()
  .min(1, 'Required.')
  .max(120)
  .transform((s) => s.replace(/\s+/g, ' '));

// ─── Read model ───

export const roomSchema = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  unitId: z.uuid().nullable(),
  name: z.string(),
  /** The "Room no." value in Clockify. Unique within the location. */
  clockifyValue: z.string(),
  /** Concurrent sessions the room holds. */
  capacity: z.number().int(),
  /** Disciplines the room is for (ids from the disciplines list). Empty: any. */
  disciplineIds: z.array(z.uuid()),
});
export type Room = z.infer<typeof roomSchema>;

export const unitSchema = z.object({ id: z.uuid(), locationId: z.uuid(), name: z.string() });
export type Unit = z.infer<typeof unitSchema>;

export const openingHoursSchema = z
  .object({ weekday: z.number().int().min(1).max(7), opens: hhmm, closes: hhmm })
  .refine((h) => toMinutes(h.opens) < toMinutes(h.closes), { message: 'Opening must be before closing.', path: ['closes'] });
export type OpeningHours = z.infer<typeof openingHoursSchema>;

export const holidaySchema = z.object({
  name: name(80),
  date: isoDate,
  /** Same day every year (the year of `date` is when it starts). */
  repeatsYearly: z.boolean(),
});
export type Holiday = z.infer<typeof holidaySchema>;

export const locationSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** The "Location" value in Clockify. */
  clockifyValue: z.string(),
  address: z.string().nullable(),
  /** By name. */
  units: z.array(unitSchema),
  /** By unit (none first), then name. */
  rooms: z.array(roomSchema),
  /** Open days only, Monday first. */
  hours: z.array(openingHoursSchema),
  /** By date. */
  holidays: z.array(holidaySchema),
});
export type Location = z.infer<typeof locationSchema>;

/** A value found in Clockify's Location or Room no. field, and whether it maps to one of ours. */
export const clockifyValueSchema = z.object({
  value: z.string(),
  /** Sessions with this value in the last year. */
  sessions: z.number().int(),
  /** For room values: the location (by Clockify value) the sessions were at, or null if none. */
  location: z.string().nullable(),
  /** The matching location (location values) or room (room values), or null. */
  matchId: z.uuid().nullable(),
});
export type ClockifyValue = z.infer<typeof clockifyValueSchema>;

export const locationsResponseSchema = z.object({
  locations: z.array(locationSchema),
  /** To label and pick room disciplines. */
  disciplines: z.array(z.object({ id: z.uuid(), name: z.string() })),
  clockify: z.object({
    locationValues: z.array(clockifyValueSchema),
    roomValues: z.array(clockifyValueSchema),
    /** Sessions in the last year with no Location value. */
    sessionsWithoutLocation: z.number().int(),
  }),
});
export type LocationsResponse = z.infer<typeof locationsResponseSchema>;

// ─── Writes ───

export const locationInputSchema = z.object({
  name: name(80),
  clockifyValue,
  address: z.string().trim().max(200).nullable().transform((s) => s || null),
});
export type LocationInput = z.input<typeof locationInputSchema>;

export const unitInputSchema = z.object({ name: name(80) });
export type UnitInput = z.input<typeof unitInputSchema>;

export const roomInputSchema = z.object({
  name: name(80),
  unitId: z.uuid().nullable(),
  clockifyValue,
  capacity: z.number().int().min(1).max(ROOM_CAPACITY_MAX),
  disciplineIds: z.array(z.uuid()).max(20).transform((ids) => [...new Set(ids)]),
});
export type RoomInput = z.input<typeof roomInputSchema>;

/** Replace a location's weekly hours and holidays. One opening per weekday; no two holidays on one date. */
export const locationHoursUpdateSchema = z
  .object({ hours: z.array(openingHoursSchema).max(7), holidays: z.array(holidaySchema).max(HOLIDAYS_MAX) })
  .superRefine((u, ctx) => {
    for (const d of WEEKDAYS) {
      if (u.hours.filter((h) => h.weekday === d).length > 1)
        ctx.addIssue({ code: 'custom', message: `${WEEKDAY_LABELS[d]} is listed twice.`, path: ['hours'] });
    }
    const dates = u.holidays.map((h) => h.date);
    if (new Set(dates).size !== dates.length) ctx.addIssue({ code: 'custom', message: 'Two holidays on the same date.', path: ['holidays'] });
  });
export type LocationHoursUpdate = z.infer<typeof locationHoursUpdateSchema>;

// ─── Usage: sessions and how full each place got, over a date range ───

export const LOCATION_USAGE_MAX_DAYS = 31;

export const locationUsageQuerySchema = z
  .object({ from: isoDate, to: isoDate })
  .refine((q) => q.from <= q.to, { message: 'from must be on or before to', path: ['to'] })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < LOCATION_USAGE_MAX_DAYS, {
    message: `range is limited to ${LOCATION_USAGE_MAX_DAYS} days`,
    path: ['to'],
  });
export type LocationUsageQuery = z.infer<typeof locationUsageQuerySchema>;

const usageCounts = z.object({
  /** Sessions, counted by the rule above. */
  sessions: z.number().int(),
  /** Most sessions at the same time. */
  peak: z.number().int(),
  /** When that first happened (ISO), or null with no sessions. */
  peakAt: z.string().nullable(),
  /** Minutes with more sessions than capacity. */
  overCapacityMinutes: z.number().int(),
});
export type UsageCounts = z.infer<typeof usageCounts>;

export const locationUsageSchema = z.object({
  locationId: z.uuid(),
  /** Against the sum of the location's room capacities. */
  total: usageCounts,
  /** Sessions at the location with no (or an unknown) room. */
  withoutRoom: z.number().int(),
  rooms: z.array(usageCounts.extend({ roomId: z.uuid() })),
  /** One per date in the range (clinic time). */
  days: z.array(z.object({ date: isoDate, sessions: z.number().int(), peak: z.number().int() })),
});
export type LocationUsage = z.infer<typeof locationUsageSchema>;

export const locationUsageResponseSchema = z.object({ from: isoDate, to: isoDate, locations: z.array(locationUsageSchema) });
export type LocationUsageResponse = z.infer<typeof locationUsageResponseSchema>;

// ─── Counting concurrent sessions ───

export interface TimedEntry {
  start: number;
  end: number;
  /** Staff and client keys; entries that overlap and share either are one session. */
  staff: string | null;
  client: string | null;
}

/**
 * Groups entries into sessions (overlapping entries sharing a staff member or client are one) and
 * sweeps them in time. Returns the session count, the peak, when it was first reached, and the
 * minutes spent above `capacity` (pass Infinity to skip).
 */
export function countConcurrent(entries: readonly TimedEntry[], capacity: number): { sessions: number; peak: number; peakAt: number | null; overMinutes: number } {
  const list = entries.filter((e) => e.end > e.start).sort((a, b) => a.start - b.start);
  const parent = list.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  // Join overlapping entries that share someone (sorted by start, so only look back while still open).
  for (let i = 0; i < list.length; i++) {
    for (let j = i - 1; j >= 0; j--) {
      const a = list[i]!;
      const b = list[j]!;
      if (b.end <= a.start) continue;
      if ((a.staff && a.staff === b.staff) || (a.client && a.client === b.client)) parent[find(i)] = find(j);
    }
  }

  // Each group is one session for as long as any of its entries is running.
  const events: { t: number; group: number; d: 1 | -1 }[] = [];
  list.forEach((e, i) => events.push({ t: e.start, group: find(i), d: 1 }, { t: e.end, group: find(i), d: -1 }));
  events.sort((a, b) => a.t - b.t || a.d - b.d); // ends before starts at the same moment

  const running = new Map<number, number>();
  let peak = 0;
  let peakAt: number | null = null;
  let overMs = 0;
  for (let k = 0; k < events.length; k++) {
    const ev = events[k]!;
    const n = (running.get(ev.group) ?? 0) + ev.d;
    if (n === 0) running.delete(ev.group);
    else running.set(ev.group, n);
    const next = events[k + 1];
    if (next && next.t === ev.t) continue; // settle every change at this moment first
    if (running.size > peak) (peak = running.size), (peakAt = ev.t);
    if (next && running.size > capacity) overMs += next.t - ev.t;
  }
  return { sessions: new Set(list.map((_, i) => find(i))).size, peak, peakAt, overMinutes: Math.round(overMs / 60_000) };
}

/** Total capacity of a set of rooms. */
export const roomsCapacity = (rooms: readonly Pick<Room, 'capacity'>[]) => rooms.reduce((n, r) => n + r.capacity, 0);

// ─── Rooms for a session being scheduled ───

/**
 * Which rooms at a location fit a session, and how much space each has at that time. Sent when
 * editing a session: the time, client and service come from the form (they may not be saved yet).
 * Ids and names of services only: no client is named.
 */
export const roomAvailabilityQuerySchema = z
  .object({
    /** The session being edited: left out of the counts, and its staff member counts as "joining". */
    appointmentId: z.uuid().optional(),
    /** Or, for a new session, the therapist it's for (our staff id). */
    staffId: z.uuid().optional(),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    /** The Location value chosen. */
    location: z.string().trim().min(1).max(120),
    /** Clockify project (client) id from the form. */
    projectId: z.string().regex(/^[a-zA-Z0-9]{1,64}$/).nullable(),
    /** Service (Clockify task) name from the form, to find its discipline. */
    service: z.string().max(200).nullable(),
  })
  .refine((q) => new Date(q.start) < new Date(q.end), { message: 'end must be after start', path: ['end'] })
  .refine((q) => !!q.appointmentId !== !!q.staffId, { message: 'give the session or the staff member', path: ['appointmentId'] });
export type RoomAvailabilityQuery = z.input<typeof roomAvailabilityQuerySchema>;

export const roomAvailabilitySchema = z.object({
  /** Our location for that value, or null if none matches (then `rooms` is empty). */
  locationId: z.uuid().nullable(),
  /** The service's discipline, or null (then every room fits). */
  discipline: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** Every room at the location, by unit then name. */
  rooms: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      unitName: z.string().nullable(),
      clockifyValue: z.string(),
      capacity: z.number().int(),
      /** Most other sessions in the room at once during that time. */
      inUse: z.number().int(),
      /** The session shares a staff member or client with one already there, so it takes no extra space. */
      joins: z.boolean(),
      /** No space for this session: it can't be put here. */
      full: z.boolean(),
      /** The room is for the service's discipline (or for any). */
      fitsDiscipline: z.boolean(),
    }),
  ),
});
export type RoomAvailability = z.infer<typeof roomAvailabilitySchema>;
