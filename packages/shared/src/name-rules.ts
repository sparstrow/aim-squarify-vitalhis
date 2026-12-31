import { z } from 'zod';
import type { SessionType } from './session-type.ts';
import { WORK_SETTINGS, type WorkSetting } from './staff.ts';

/**
 * Name rules (Settings page): how the app reads Clockify service and tag names. Clockify has no
 * field for "this is the assistant's service", "this session was cancelled" or "this is in-home",
 * so the app reads them from names. The clinic sets the names here instead of them being fixed in
 * code. Not PHI: service and tag names only.
 *
 * Matching ignores case and punctuation: "In-home", "in home" and "IN HOME" are the same.
 */

/** A name as the rules compare it: lower case, anything not a letter or digit becomes one space. */
export const normName = (s: string | null | undefined): string =>
  (s ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export const NAME_RULE_WORD_MAX = 60;
export const NAME_RULE_LIST_MAX = 20;

const word = z
  .string()
  .trim()
  .min(1)
  .max(NAME_RULE_WORD_MAX)
  .refine((s) => normName(s) !== '', 'Use letters or numbers.');

/** A list of words, each once (compared as normName). */
export const wordList = z
  .array(word)
  .max(NAME_RULE_LIST_MAX)
  .transform((v) => v.filter((w, i) => v.findIndex((x) => normName(x) === normName(w)) === i));

const perSetting = z.object(Object.fromEntries(WORK_SETTINGS.map((s) => [s, wordList])) as Record<WorkSetting, typeof wordList>).strict();

/** The therapies the "session days" rule (stack or split) knows. */
export const THERAPIES = ['aba', 'ot', 'speech'] as const;
export type Therapy = (typeof THERAPIES)[number];
export const THERAPY_LABELS: Record<Therapy, string> = { aba: 'ABA', ot: 'OT', speech: 'Speech' };
const DEFAULT_THERAPY_WORDS: Record<Therapy, string[]> = {
  aba: ['ABA', 'Behavior', 'Behaviour', 'Behavioral', 'Behavioural'],
  ot: ['Occupational', 'OT'],
  speech: ['Speech', 'SLP'],
};
const perTherapy = z.object({ aba: wordList, ot: wordList, speech: wordList }).strict();

const DEFAULT_SESSION_TYPES: Record<SessionType, string[]> = { standing: ['Standing'], one_time: ['One-time'], coverage: ['Coverage'] };
const perType = z.object({ standing: wordList, one_time: wordList, coverage: wordList }).strict();

export const nameRulesSchema = z
  .object({
    /** The service a therapist assistant's session is booked as (exact name). */
    assistantService: word.max(120),
    /**
     * A supervising therapist's own services (names starting with these). They sit in on a session the
     * client has with someone else, so the two aren't a double booking. Empty: they are.
     */
    supervisionServices: wordList.default(['ABA Supervision']),
    /** A session whose service starts with one of these is a cancellation fee: a cancelled session. */
    cancellationServices: wordList,
    /** A session without a Session Status, with a tag starting with one of these, was cancelled. */
    cancellationTags: wordList,
    /** Other fees (late pick-up…): services that start with these aren't therapy services. */
    feeServices: wordList,
    /** Words in a service's name that say its setting ("ABA Direct - In home" is In-home). */
    settingWords: perSetting,
    /** Tags that say a session's setting; checked before the service name. */
    settingTags: perSetting,
    /** The Session Status that means "went as planned" (exact name). Upcoming sessions with it show as Scheduled. */
    completedStatus: word.default('Completed'),
    /** A session whose Session Status starts with one of these was cancelled. */
    cancelledStatuses: wordList.default(['Cancellation', 'Free Emergency Cancellation', 'Therapist Cancellation', 'Holiday']),
    /** A session whose Session Status starts with one of these still needs a yes from the family or therapist. */
    unconfirmedStatuses: wordList.default(['To Be Confirmed']),
    /** The Session Status sessions get when the clinic is closed that day (exact name). */
    holidayStatus: word.default('Holiday'),
    /** The Session Status of a session its therapist is away for (exact name). It doesn't happen and isn't billed; what was decided is kept here. */
    therapistOffStatus: word.default('Therapist time off'),
    /** Statuses starting with one of these mean the therapist cancelled, not the family: a cover that ends so needs a new decision. */
    therapistCancelStatuses: wordList.default(['Therapist Cancellation']),
    /** The Session Type options in Clockify that mean each type (exact names). */
    sessionTypes: perType.default(DEFAULT_SESSION_TYPES),
    /** Tags that said coverage before the Session Type field (exact names). */
    coverageTags: wordList.default(['Coverage']),
    /** Words in a discipline's or service's name that say which therapy it is (grouping.ts). */
    therapyWords: perTherapy.default(DEFAULT_THERAPY_WORDS),
  })
  .strict();
export type NameRules = z.infer<typeof nameRulesSchema>;

/** What the app read before these were settings; new clinics start here (migration 0061 matches). */
export const DEFAULT_NAME_RULES: NameRules = {
  assistantService: 'Therapy Assistance',
  supervisionServices: ['ABA Supervision'],
  cancellationServices: ['Cancellation fee'],
  cancellationTags: ['Cancel'],
  feeServices: ['Late pick-up', 'Late pickup'],
  settingWords: { clinic: ['Clinic'], in_home: ['In-home', 'Inhome'], online: ['Online'], community: [], school: [] },
  settingTags: { clinic: [], in_home: [], online: [], community: ['Community'], school: ['School'] },
  completedStatus: 'Completed',
  cancelledStatuses: ['Cancellation', 'Free Emergency Cancellation', 'Therapist Cancellation', 'Holiday'],
  unconfirmedStatuses: ['To Be Confirmed'],
  holidayStatus: 'Holiday',
  therapistOffStatus: 'Therapist time off',
  therapistCancelStatuses: ['Therapist Cancellation'],
  sessionTypes: DEFAULT_SESSION_TYPES,
  coverageTags: ['Coverage'],
  therapyWords: DEFAULT_THERAPY_WORDS,
};

/** Statuses of sessions that don't happen: the cancelled ones, and a therapist's time off. */
export const cancelledStatusNames = (rules: Pick<NameRules, 'cancelledStatuses' | 'therapistOffStatus'>): readonly string[] => [...rules.cancelledStatuses, rules.therapistOffStatus];
/** Is this the status of a session its therapist is away for? */
export const isTherapistOff = (status: string | null | undefined, rules: Pick<NameRules, 'therapistOffStatus'>) => normName(status) !== '' && normName(status) === normName(rules.therapistOffStatus);

/** Is this the status of a session on a day the clinic is closed? Such a session may be on a closed day. */
export const isHolidayStatus = (status: string | null | undefined, rules: Pick<NameRules, 'holidayStatus'>) => normName(status) !== '' && normName(status) === normName(rules.holidayStatus);

/** Does a name start with any of these, as the rules compare them? */
export const startsWithAny = (name: string | null | undefined, prefixes: readonly string[]) => {
  const n = normName(name);
  return n !== '' && prefixes.some((p) => {
    const q = normName(p);
    return q !== '' && n.startsWith(q);
  });
};
const hasWord = (name: string, w: string) => {
  const q = normName(w);
  return q !== '' && ` ${name} `.includes(` ${q} `);
};

/** Which therapy a discipline or service is, from words in its name; the first name that says. */
export function therapyKind(rules: Pick<NameRules, 'therapyWords'>, ...names: (string | null | undefined)[]): Therapy | 'other' {
  for (const n of names) {
    const name = normName(n);
    if (!name) continue;
    for (const t of THERAPY_ORDER) if (rules.therapyWords[t].some((w) => hasWord(name, w))) return t;
  }
  return 'other';
}
/** A name with words of two therapies: the first of these. */
const THERAPY_ORDER: readonly Therapy[] = ['ot', 'speech', 'aba'];

/** Is this the therapist assistant's service? */
export const isAssistantService = (name: string | null | undefined, rules: NameRules) =>
  normName(name) !== '' && normName(name) === normName(rules.assistantService);
/** Is this a supervising therapist's service? */
export const isSupervisionService = (name: string | null | undefined, rules: Pick<NameRules, 'supervisionServices'>) => startsWithAny(name, rules.supervisionServices);

/**
 * Can a client have both of these at once, with two therapists? Yes for a therapist assistant beside
 * anyone else, and for supervision during a session of the same therapy (it watches that session).
 * Two of the same are a double booking.
 */
export function goTogether(a: string | null | undefined, b: string | null | undefined, rules: NameRules): boolean {
  const [assistA, assistB] = [isAssistantService(a, rules), isAssistantService(b, rules)];
  if (assistA || assistB) return assistA !== assistB;
  if (isSupervisionService(a, rules) === isSupervisionService(b, rules)) return false;
  const [kindA, kindB] = [therapyKind(rules, a), therapyKind(rules, b)];
  return kindA === kindB || kindA === 'other' || kindB === 'other';
}

/**
 * Was this session cancelled: its Session Status, a cancellation fee, or (only without a status: older
 * sessions) a cancellation tag? `status` is the saved one. Keep in step with the server's `cancelledSql`.
 */
export const isCancelledSession = (serviceName: string | null | undefined, tags: readonly string[], rules: NameRules, status: string | null = null) =>
  startsWithAny(status, cancelledStatusNames(rules)) ||
  startsWithAny(serviceName, rules.cancellationServices) ||
  (!status && tags.some((t) => startsWithAny(t, rules.cancellationTags)));

/** How a session's status is treated and coloured. `other`: anything else the clinic adds, such as No Show. */
export const SESSION_STATUS_KINDS = ['scheduled', 'completed', 'cancelled', 'unconfirmed', 'other'] as const;
export type SessionStatusKind = (typeof SESSION_STATUS_KINDS)[number];
/** Shown, never saved: an upcoming session with nothing wrong, and an older one cancelled with a tag or fee. */
export const SCHEDULED_LABEL = 'Scheduled';
export const CANCELLED_LABEL = 'Cancelled';

/**
 * What to show for a session's status. Nobody marks each session completed, so a blank status is
 * read as the completed one, except on a past session with tags: before the field, tags said what
 * happened ("Booked off"), so it has no status (null) rather than a wrong one.
 * Keep in step with the server's `shownStatusSql`.
 */
export function shownStatus(
  s: { status: string | null; serviceName: string | null; tags: readonly string[]; ended: boolean },
  rules: NameRules,
): { label: string; kind: SessionStatusKind } | null {
  const isCompleted = (v: string) => normName(v) === normName(rules.completedStatus);
  if (s.status && !isCompleted(s.status)) {
    const kind = startsWithAny(s.status, cancelledStatusNames(rules)) ? 'cancelled' : startsWithAny(s.status, rules.unconfirmedStatuses) ? 'unconfirmed' : 'other';
    return { label: s.status, kind };
  }
  if (!s.status && isCancelledSession(s.serviceName, s.tags, rules)) return { label: CANCELLED_LABEL, kind: 'cancelled' };
  if (!s.ended) return { label: SCHEDULED_LABEL, kind: 'scheduled' };
  if (!s.status && s.tags.length) return null;
  return { label: s.status ?? rules.completedStatus, kind: 'completed' };
}

/**
 * May the app still add this tag? Only the ones that say a session's setting, which no field holds.
 * What happened, the type, the place and billing have their own fields; a program adds its own tag.
 */
export const canAddTag = (name: string, rules: Pick<NameRules, 'settingTags'>) => Object.values(rules.settingTags).some((list) => list.some((t) => normName(t) === normName(name)));

/** A fee (cancellation or other), not a therapy service. */
export const isFeeService = (name: string | null | undefined, rules: NameRules) =>
  startsWithAny(name, rules.cancellationServices) || startsWithAny(name, rules.feeServices);

/** Tag rules first in this order, then service-name words in this one (matches the old fixed rules). */
const TAG_ORDER: readonly WorkSetting[] = ['community', 'school', 'in_home', 'online', 'clinic'];
const WORD_ORDER: readonly WorkSetting[] = ['in_home', 'online', 'clinic', 'community', 'school'];

/**
 * The setting of a session: a setting tag first, then words in the service name ("ABA Direct -
 * In home", "Speech Therapy - Clinic"). Fees and services that name no setting give null (nothing
 * to check).
 */
export function sessionSetting(serviceName: string | null | undefined, tagNames: readonly string[], rules: NameRules): WorkSetting | null {
  const tags = tagNames.map(normName);
  for (const s of TAG_ORDER) if (rules.settingTags[s].some((t) => tags.includes(normName(t)))) return s;
  const name = normName(serviceName);
  if (!name || isFeeService(serviceName, rules)) return null;
  for (const s of WORD_ORDER) if (rules.settingWords[s].some((w) => hasWord(name, w))) return s;
  return null;
}
