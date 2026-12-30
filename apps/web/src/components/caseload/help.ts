import type { HelpMap } from '@/components/help/types';

/** ⓘ help for a therapist's clients, switching them to someone else, and a therapist who has left. */
export const CASELOAD_HELP = {
  clients: {
    title: 'Clients',
    body: 'Everyone this therapist has a recurring session with, has seen lately, or is listed for on the client’s services. They’re grouped by who would need someone else if this therapist left.',
    note: 'Clients who stopped service, and services that have ended, are left out. Not listed means the therapist isn’t on the client’s services: switching the client lists the new one.',
  },
  regular: {
    title: 'Regular clients',
    body: 'They have a recurring session with this therapist. When the setting Regular without a recurring session is on (Settings, Scheduling rules), clients seen in enough of the last 4 weeks count too, even without a recurring session.',
    note: 'Coverage never makes a client regular.',
  },
  noStanding: {
    title: 'No recurring session',
    body: 'They had sessions together in the last 4 weeks, or have some ahead, that weren’t coverage, but there’s no recurring session. If it’s a weekly session, add it to the client’s recurring sessions and they move to Regular clients.',
    note: 'A cancelled session counts: the time is still theirs. Clients marked Only them are here too, even if they were only covered.',
  },
  coverage: {
    title: 'Coverage only',
    body: 'Every session with them lately was coverage: this therapist stood in for someone else. The count and hours leave out cancelled sessions.',
    note: 'A session is coverage when its Session type says so, or when it belongs to another therapist’s recurring session.',
  },
  idle: {
    title: 'Listed, no recent sessions',
    body: 'The therapist is on the client’s services, but had no sessions with them in the last 4 weeks and has none ahead. Switch them, or take the therapist off on the client’s Goals and Services tab.',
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
