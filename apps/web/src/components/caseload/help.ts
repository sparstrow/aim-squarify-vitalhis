import type { HelpMap } from '@/components/help/types';

/** ⓘ help for a therapist's clients, switching them to someone else, and a therapist who has left. */
export const CASELOAD_HELP = {
  clients: {
    title: 'Clients',
    body: 'The clients this therapist is listed for, by service. The list comes from each client’s Services, on their Agreed schedule tab: add or take off a therapist there.',
    note: 'Clients who stopped service, and services that have ended, are left out.',
  },
  onlyThem: {
    title: 'Only them',
    body: 'Nobody else should do this service for the client. Booking someone else warns, and sick-day cover suggests nobody else.',
  },
  switch: {
    title: 'Switch clients',
    body: 'Hands clients to another therapist from a day you pick, for example when someone is leaving. The current therapist stays on until the day before.',
    note: 'Up to that day the current therapist is expected, and from it the new one. Sessions with the wrong one are flagged on both sides.',
  },
  from: {
    title: 'New therapist starts on',
    body: 'The first day the new therapist has these clients. The current therapist’s last day with them is the day before.',
  },
  left: {
    title: 'Therapist has left',
    body: 'The only therapist this client has for the service is inactive or past their last day, and nobody is set to take over. Choose who takes over to clear it.',
    note: 'To find every client like this, filter the Clients table by Missing info: Replacement therapist.',
  },
} satisfies HelpMap;
