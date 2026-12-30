import type { CareStatus } from './clients.ts';

/**
 * Missing information: what scheduling needs to know about a client and nobody has filled in yet.
 * One list for the Missing info column and filter on the Clients table and the list on the client's
 * Overview tab. The server works out what's missing (apps/api/src/lib/client-missing.ts).
 * Which of these count as needed is clinic policy: it could become a setting.
 */
export const CLIENT_MISSING = [
  'services',
  'serviceTherapist',
  'therapistLeft',
  'contact',
  'gender',
  'startDate',
  'goal',
  'standing',
  'standingLocation',
  'standingRoom',
  'serviceLocation',
  'availability',
  'dyad',
  'sessionDays',
] as const;
export type ClientMissing = (typeof CLIENT_MISSING)[number];

export const CLIENT_MISSING_LABELS: Record<ClientMissing, string> = {
  services: 'Services',
  serviceTherapist: 'Therapist for a service',
  therapistLeft: 'Replacement therapist',
  contact: 'Parent email',
  gender: 'Gender',
  startDate: 'Start date',
  goal: 'Weekly goal',
  standing: 'Recurring sessions',
  standingLocation: 'Recurring session location',
  standingRoom: 'Recurring session room',
  serviceLocation: 'Service location',
  availability: 'Client availability',
  dyad: 'Dyad',
  sessionDays: 'Session days',
};

/** What the gap does to the schedule, in one line. */
export const CLIENT_MISSING_WHY: Record<ClientMissing, string> = {
  services: 'No sessions can be planned until the app knows what they take.',
  serviceTherapist: 'At least one service they take has no therapist picked.',
  therapistLeft: 'The only therapist they have for a service has left, and nobody has taken over.',
  contact: 'There’s no address to write to when a session changes.',
  gender: 'The rule on male therapists and female clients can’t be checked.',
  startDate: 'They haven’t had a session yet, so nothing says when sessions can begin.',
  goal: 'The app can’t tell if a week has too few or too many sessions.',
  standing: 'No sessions are made ahead for them.',
  standingLocation: 'At least one recurring session doesn’t say where it is, so its place can’t be checked.',
  standingRoom: 'At least one recurring session has no room, so a full room can’t be noticed.',
  serviceLocation: 'At least one service has no location picked. It’s what fills in the location of their sessions.',
  availability: 'Sessions aren’t checked against the times the family can come.',
  dyad: 'They’re never suggested for a shared session.',
  sessionDays: 'Nothing checks whether their therapies should share a day.',
};

/** Read with schedule.plan only, like the tabs they're on. */
export const PLAN_ONLY_MISSING: readonly ClientMissing[] = ['serviceTherapist', 'goal', 'standing', 'standingLocation', 'standingRoom', 'serviceLocation', 'availability'];

/** Clients who stopped service or are archived in Clockify aren't scheduled, so nothing counts as missing. */
export const needsClientInfo = (c: { archived: boolean; careStatus: CareStatus }) => !c.archived && c.careStatus !== 'discharged';
