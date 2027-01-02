import { z } from 'zod';
import { STANDING_WARNING_LABELS, WEEKDAY_LABELS, type AiChatSource, type Weekday } from '@vitalhis/shared';
import { clinicDateTimeParts } from './clinic-time.ts';

/** What the lookups of Ask VitalHIS share: finding things by name, and writing results for the AI. */

/** A lookup's problem, in words the AI can pass on. */
export class LookupError extends Error {}

export const dateInput = z.iso.date().describe('YYYY-MM-DD');
export const nameInput = (what: string) => z.string().trim().min(1).max(100).nullish().describe(what);

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Every item a name (or its `aka`) can mean: the exact ones, or those with every word of it. */
export function matching<T extends { name: string; aka?: string | null }>(items: readonly T[], text: string): T[] {
  const t = words(text);
  const exact = items.filter((i) => [i.name, i.aka ?? ''].some((n) => words(n).join(' ') === t.join(' ')));
  if (exact.length) return exact;
  return items.filter((i) => {
    const has = words(`${i.name} ${i.aka ?? ''}`);
    return t.length > 0 && t.every((w) => has.some((h) => h.startsWith(w)));
  });
}

/** The one item a name (or its `aka`, a full name beside the Clockify one) means: the exact name, or the only one with every word of it ("in-home ABA" is "ABA Direct - In home"). */
export function pick<T extends { name: string; aka?: string | null }>(items: readonly T[], text: string, what: string, listAll = false): T {
  const hits = matching(items, text);
  if (hits.length === 1) return hits[0]!;
  if (!hits.length) throw new LookupError(`No ${what} matches that name.${listAll ? ` Look again with one of these: ${items.map((i) => i.name).join('; ')}.` : ''}`);
  throw new LookupError(`More than one ${what} matches: ${hits.slice(0, 10).map((h) => h.name).join('; ')}. Ask which one.`);
}

/** The same, trying the current ones first: someone who left only gets in the way of a name that is otherwise clear. */
export function pickCurrent<T extends { name: string; aka?: string | null }>(items: readonly T[], current: (i: T) => boolean, text: string, what: string): T {
  const now = items.filter(current);
  return pick(matching(now, text).length ? now : items, text, what);
}

/** "Tue, Dec 22, 2026" */
export const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${iso}T00:00:00Z`));

const timeLabel = (hhmm: string) => {
  const h = Number(hhmm.slice(0, 2)) % 24;
  return `${h % 12 || 12}:${hhmm.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`;
};

/**
 * Writes every day as "Tue, Dec 22, 2026" and every time as "4:30 PM". Models get weekdays wrong when
 * they work them out from a date, so they are only ever given ones to copy.
 */
export function readable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(readable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, readable(v)]));
  if (typeof value !== 'string') return value;
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return dayLabel(value);
  return /^\d\d:\d\d$/.test(value) ? timeLabel(value) : value;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/;
const isId = (key: string) => /^ids?$|Ids?$/.test(key);

/** The names a page's answer gives its own ids: `{ id, name }`, and `staffId` beside `staffName`. */
function namesIn(value: unknown, names = new Map<string, string>()): Map<string, string> {
  if (Array.isArray(value)) for (const v of value) namesIn(v, names);
  else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (typeof o.id === 'string' && typeof o.name === 'string') names.set(o.id, o.name);
    for (const [k, v] of Object.entries(o)) {
      const name = /Id$/.test(k) ? o[`${k.slice(0, -2)}Name`] : undefined;
      if (typeof v === 'string' && typeof name === 'string') names.set(v, name);
      namesIn(v, names);
    }
  }
  return names;
}

/**
 * A page's answer for the AI: ids become the names they stand for (or go), instants become clinic days
 * and times, weekday numbers become names, cents become dollars and warnings say what's wrong. `also` adds names from elsewhere.
 */
export function tidy(value: unknown, timeZone: string, also?: Iterable<readonly [string, string]>): unknown {
  const names = namesIn(value, new Map(also));
  const text = (s: string) => {
    if (!INSTANT.test(s)) return s;
    const p = clinicDateTimeParts(timeZone, new Date(s));
    return `${dayLabel(p.date)}, ${timeLabel(`${p.hour}:${p.minute}`)}`;
  };
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (typeof v === 'string') return text(v);
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(
      Object.entries(v).flatMap(([k, x]): [string, unknown][] => {
        if (isId(k)) {
          const many = k.endsWith('s');
          const base = k.slice(0, many ? -3 : -2);
          if (!base || `${base}Name` in v || base in v) return [];
          if (many) return Array.isArray(x) ? [[`${base}s`, x.flatMap((i) => names.get(String(i)) ?? [])]] : [];
          return typeof x === 'string' && names.has(x) ? [[base, names.get(x)]] : [];
        }
        // A record kept by id, such as a service's rate per price group.
        if (UUID.test(k)) return names.has(k) ? [[names.get(k)!, walk(x)]] : [];
        if (k === 'kind' && typeof x === 'string' && x in STANDING_WARNING_LABELS) return [['problem', STANDING_WARNING_LABELS[x as keyof typeof STANDING_WARNING_LABELS]]];
        if (k === 'weekday' && typeof x === 'number') return [[k, WEEKDAY_LABELS[x as Weekday]]];
        if (k.endsWith('Cents') && (typeof x === 'number' || x === null)) return [[k.slice(0, -5), x === null ? null : x / 100]];
        return [[k, walk(x)]];
      }),
    );
  };
  return walk(value);
}

/** Every route an answer can come from. Each one only reads. */
export type ReadRoute =
  | 'POST /api/appointments/query'
  | 'GET /api/clockify/sync-status'
  | `GET /api/appointments/warnings?${string}`
  | `GET /api/appointments/${string}/warnings`
  | 'POST /api/appointments/warnings/upcoming'
  | 'POST /api/calendar/query'
  | 'GET /api/slot-finder/options'
  | 'POST /api/slot-finder'
  | 'GET /api/staff'
  | `GET /api/staff/${string}/${'availability' | 'time-off' | 'exclusions' | 'caseload'}`
  | 'GET /api/cover/staff'
  | 'POST /api/cover'
  | 'POST /api/clients/query'
  | `GET /api/clients/${string}`
  | 'POST /api/standing-sessions/query'
  | `GET /api/schedule/weeks/${string}`
  | 'GET /api/schedule-proposals'
  | 'GET /api/services/catalog'
  | 'GET /api/amounts-check'
  | `GET /api/cancellations?${string}`
  | `GET /api/amounts-check/weeks/${string}`
  | `GET /api/invoices/weeks/${string}`
  | 'GET /api/invoices'
  | 'GET /api/locations'
  | `GET /api/locations/usage?${string}`
  | 'GET /api/holidays'
  | 'GET /api/programs'
  | `GET /api/programs/${string}`
  | 'GET /api/time-off/requests'
  | 'GET /api/time-off/mine'
  | 'GET /api/hours/requests'
  | 'GET /api/hours/mine'
  | 'POST /api/notifications/query'
  | 'POST /api/notes/query'
  | `GET /api/notes/${'client' | 'staff'}/${string}`
  | 'GET /api/settings'
  | 'GET /api/users'
  | 'GET /api/roles'
  | 'GET /api/notification-settings'
  | 'GET /api/jobs'
  | 'POST /api/audit-events/query';

/** What a lookup needs to be added: the person's own reading, and where to list it. */
export interface LookupKit {
  timeZone: string;
  read: <T>(route: ReadRoute, payload?: object) => Promise<T>;
  add: <S extends z.ZodType>(id: string, description: string, input: S, run: (input: z.output<S>) => Promise<{ data: unknown; source: AiChatSource }>) => void;
  /** Says what this person's access leaves out. */
  without: (what: string) => void;
}
