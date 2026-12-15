import { z } from 'zod';
import { sessionSetting, type WorkSetting } from './staff.ts';

/**
 * Grouping a client's week: siblings who should come together, and whether their therapies share a
 * day. Siblings are "together" when they have the same drop-off and pick-up that day (first start
 * and last end), whatever services fill the time, so no child waits for another. A client's own
 * therapies are "one visit" when at the same time or back to back. Both are at the same place.
 * Warnings only; nothing is blocked. Therapist assistant sessions don't count.
 */

export const CLIENT_SIBLINGS_MAX = 6;
export const SESSION_DAYS = ['stack', 'split'] as const;
export type SessionDays = (typeof SESSION_DAYS)[number];
export const SESSION_DAYS_LABELS: Record<SessionDays, string> = {
  stack: 'Stack on the same day',
  split: 'OT and speech one day, ABA another',
};

export const clientGroupingSchema = z.object({
  sessionDays: z.enum(SESSION_DAYS).nullable(),
  siblings: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export type ClientGrouping = z.infer<typeof clientGroupingSchema>;

export const clientSessionDaysUpdateSchema = z.object({ sessionDays: z.enum(SESSION_DAYS).nullable() }).strict();
export const clientSiblingInputSchema = z.object({ siblingId: z.uuid() }).strict();
/** Clients who can be picked as a sibling. */
export const siblingOptionsSchema = z.object({ clients: z.array(z.object({ id: z.uuid(), name: z.string() })) });
export type SiblingOptions = z.infer<typeof siblingOptionsSchema>;

export type TherapyKind = 'aba' | 'ot' | 'speech' | 'other';

/** From a service's discipline or name; the first that says. */
export function therapyKind(...names: (string | null | undefined)[]): TherapyKind {
  for (const n of names) {
    if (!n) continue;
    if (/\boccupational\b|\bOT\b/i.test(n)) return 'ot';
    if (/speech|\bSLP\b/i.test(n)) return 'speech';
    if (/\bABA\b|behaviou?r/i.test(n)) return 'aba';
  }
  return 'other';
}

export interface GroupSession {
  /** A date or a weekday: sessions compare only within the same one. */
  day: string;
  /** Minutes after midnight. */
  start: number;
  end: number;
  location: string | null;
  /** Clinic, in-home and so on, when the service says. */
  setting?: WorkSetting | null;
  kind: TherapyKind;
  assistant: boolean;
}

export type GroupingIssue =
  | { kind: 'sibling_apart'; names: string[] }
  | { kind: 'not_stacked' }
  | { kind: 'split_days'; reason: 'aba_same_day' | 'apart' };

const place = (s: string | null) => (s ?? '').trim().toLowerCase();
/** Whether two sessions could be at one place: nothing says they aren't. */
const samePlace = (a: GroupSession, b: GroupSession) =>
  (!place(a.location) || !place(b.location) || place(a.location) === place(b.location)) && (!a.setting || !b.setting || a.setting === b.setting);
/** Same day, same place, at the same time or back to back. */
const touches = (a: GroupSession, b: GroupSession) => a.day === b.day && a.start <= b.end && b.start <= a.end && samePlace(a, b);

/** When they're dropped off and picked up for these sessions. */
const trip = (sessions: readonly GroupSession[]) => ({ dropOff: Math.min(...sessions.map((s) => s.start)), pickUp: Math.max(...sessions.map((s) => s.end)) });
/** Those on `me`'s day at `me`'s place. */
const thereWith = (me: GroupSession, all: readonly GroupSession[]) => all.filter((s) => s.day === me.day && samePlace(s, me));

function sameTrip(me: GroupSession, mine: readonly GroupSession[], theirs: readonly GroupSession[]): boolean {
  const b = thereWith(me, theirs);
  if (!b.length) return false;
  const a = trip(thereWith(me, mine.includes(me) ? mine : [...mine, me]));
  const other = trip(b);
  return a.dropOff === other.dropOff && a.pickUp === other.pickUp;
}

/**
 * For placing a week one session at a time: whether `me` is on the way to the sibling's drop-off and
 * pick-up. It must be inside their time, and start at their drop-off, end at their pick-up, or be
 * back to back with another of the client's sessions there.
 */
export function fitsSiblingTrip(me: GroupSession, mine: readonly GroupSession[], theirs: readonly GroupSession[]): boolean {
  if (!theirs.length) return true;
  const there = thereWith(me, theirs.filter((s) => !s.assistant));
  if (!there.length) return false;
  const { dropOff, pickUp } = trip(there);
  if (me.start < dropOff || me.end > pickUp) return false;
  return me.start === dropOff || me.end === pickUp || mine.some((s) => s !== me && !s.assistant && touches(s, me));
}

/** The sessions making one visit with `me`, itself first. */
function visitOf(me: GroupSession, all: readonly GroupSession[]): GroupSession[] {
  const visit = [me];
  let grew = true;
  while (grew) {
    grew = false;
    for (const s of all)
      if (!visit.includes(s) && visit.some((v) => touches(v, s))) {
        visit.push(s);
        grew = true;
      }
  }
  return visit;
}

const daysOf = (sessions: readonly GroupSession[]) => new Set(sessions.map((s) => s.day)).size;

/**
 * What's off about one of a client's sessions. `client.sessions` is their week, `me` among them;
 * siblings with no sessions that week are ignored. Of a client and a sibling, the one who comes on
 * fewer days (or both, if equal) is expected to have the other's drop-off and pick-up.
 */
export function groupingIssues(
  me: GroupSession,
  client: { sessionDays: SessionDays | null; sessions: readonly GroupSession[] },
  siblings: readonly { name: string; sessions: readonly GroupSession[] }[],
): GroupingIssue[] {
  if (me.assistant) return [];
  const mine = client.sessions.filter((s) => !s.assistant);
  const visit = visitOf(me, mine);
  const issues: GroupingIssue[] = [];

  const apart = siblings.filter((sibling) => {
    const theirs = sibling.sessions.filter((s) => !s.assistant);
    return theirs.length > 0 && daysOf(mine) <= daysOf(theirs) && !sameTrip(me, mine, theirs);
  });
  if (apart.length) issues.push({ kind: 'sibling_apart', names: apart.map((s) => s.name) });

  if (me.kind !== 'ot' && me.kind !== 'speech') return issues;
  if (client.sessionDays === 'stack' && mine.length > 1 && visit.length === 1) issues.push({ kind: 'not_stacked' });
  if (client.sessionDays === 'split') {
    const other = me.kind === 'ot' ? 'speech' : 'ot';
    const theirs = mine.filter((s) => s.kind === other);
    if (mine.some((s) => s.kind === 'aba' && s.day === me.day)) issues.push({ kind: 'split_days', reason: 'aba_same_day' });
    else if (theirs.length && daysOf(mine.filter((s) => s.kind === me.kind)) <= daysOf(theirs) && !visit.some((v) => v.kind === other))
      issues.push({ kind: 'split_days', reason: 'apart' });
  }
  return issues;
}

export function groupingText(i: GroupingIssue): string {
  switch (i.kind) {
    case 'sibling_apart':
      return `Different drop-off or pick-up from ${i.names.join(', ')}`;
    case 'not_stacked':
      return 'Not next to another of their sessions';
    case 'split_days':
      return i.reason === 'aba_same_day' ? 'On an ABA day: OT and speech go on another day' : 'OT and speech aren’t in one visit';
  }
}
