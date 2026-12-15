import { z } from 'zod';

/**
 * Grouping a client's week: siblings who should come together, and whether their therapies share a
 * day. "Together" is one visit: sessions at the same time or back to back, at the same place.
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
  kind: TherapyKind;
  assistant: boolean;
}

export type GroupingIssue =
  | { kind: 'sibling_apart'; names: string[] }
  | { kind: 'not_stacked' }
  | { kind: 'split_days'; reason: 'aba_same_day' | 'apart' };

const place = (s: string | null) => (s ?? '').trim().toLowerCase();
/** Same day, same place, at the same time or back to back. */
const touches = (a: GroupSession, b: GroupSession) =>
  a.day === b.day && a.start <= b.end && b.start <= a.end && (!place(a.location) || !place(b.location) || place(a.location) === place(b.location));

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
 * fewer days (or both, if equal) is expected to come when the other is there.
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
    return theirs.length > 0 && daysOf(mine) <= daysOf(theirs) && !visit.some((v) => theirs.some((t) => touches(v, t)));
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
      return `Not in the same visit as ${i.names.join(', ')}`;
    case 'not_stacked':
      return 'Not next to another of their sessions';
    case 'split_days':
      return i.reason === 'aba_same_day' ? 'On an ABA day: OT and speech go on another day' : 'OT and speech aren’t in one visit';
  }
}
