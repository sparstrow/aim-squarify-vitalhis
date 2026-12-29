import type { HelpMap } from '@/components/help/types';

/** ⓘ help for sick-day cover. */
export const COVER_HELP = {
  covered: {
    title: 'Already covered',
    body: 'Their sessions that day that somebody else already has: marked Coverage for them, or from their recurring session and given to another therapist.',
  },
  page: {
    title: 'Sick-day cover',
    body: 'Pick a therapist and a day to see each of their sessions and who else could take it.',
    note: 'For schedulers (Plan schedules). It only looks: nothing is booked, moved or cancelled.',
  },
  pick: {
    title: 'Who’s out',
    body: 'The therapist who can’t make it, and the day. Their sessions booked in Clockify are listed, with any in a draft that isn’t published yet.',
    note: 'Looking is recorded in the audit log.',
  },
  alsoOff: {
    title: 'Also off that day',
    body: 'Other therapists with time off that day, approved or asked for. Record a sick call as time off so that person isn’t suggested for anyone else’s sessions.',
  },
  session: {
    title: 'A session to cover',
    body: 'One of their sessions that day, with the client, service and place, and who could take it at the same time.',
  },
  canTake: {
    title: 'Can take it',
    body: 'Offers the service, is free then, is within their weekly hours and maximum, isn’t on time off, fits the place, and isn’t on the client’s avoid list. The client’s preferred therapists come first, then those who already see the client.',
  },
  almost: {
    title: 'Almost fits',
    body: 'One thing is in the way, said in words (for example already booked, or hours at another location). Worth a look when nobody can take it. “Client keeps their therapist” means they’re free, but the family has to agree to someone else first.',
  },
  notMatch: {
    title: 'Not a good match',
    body: 'More than one thing is in the way, or they don’t offer the service, aren’t bookable or are on the client’s avoid list. Each reason is beside the name.',
  },
  notice: {
    title: 'Give notice before a change',
    body: 'A flag on this client. The family wants to hear before their session is moved, cancelled or given to someone else.',
  },
  keep: {
    title: 'Only them',
    body: 'Set on this client’s service. Only the therapists listed for it should see them, so nobody else is under Can take it. If none of them can, ask the family about someone under Almost fits, or cancel the session and tell them.',
    note: 'The session is still cancelled by you: cover changes nothing.',
  },
  siblings: {
    title: 'Sibling also coming that day',
    body: 'A linked brother or sister has a session that day too. If you cancel or move this one, check the family’s pick-up still works, and tell them.',
  },
  otherWays: {
    title: 'Somewhere else that day',
    body: 'The same therapy in another place, for this date only: at the clinic instead of at home, or the other way round. Listed when a therapist is free for it at the same time. Ask the family before booking it.',
    note: 'To book it, use Decide on the session and pick the service there. The hours still count towards the weekly goal.',
  },
  dyads: {
    title: 'Dyad options',
    body: 'Shown when nobody is free: ways two clients could share one therapist. Both clients sharing are set to Yes on their profile, in the same service that allows dyads (such as ABA Direct), at the same place, and one session lasts the whole of the other.',
    note: 'Suggestions only. Check with the therapists and families, then change the sessions yourself.',
  },
  hours: {
    title: 'Hours this week',
    body: 'Hours already in Clockify that week, with their weekly minimum and maximum when set. Wants more hours means they’re under their minimum.',
  },
  draft: {
    title: 'Draft',
    body: 'This session is only in the week’s draft, not in Clockify yet. Change its therapist in the Staff or Client view before publishing.',
  },
  clientAway: {
    title: 'Client away',
    body: 'The client has time off then, so there may be nothing to cover.',
  },
  roomFull: {
    title: 'Room full',
    body: 'The session’s room has no space then for one more therapist, for example because this therapist shares it with another client of theirs. Pick another room when you book the cover.',
  },
  clinicClosed: {
    title: 'Clinic closed',
    body: 'The clinic is closed then for a holiday, so there is nothing to cover.',
  },
  decided: {
    title: 'Decided',
    body: 'Their sessions that day marked “Therapist time off”, or cancelled by them, with a decision made: covered, moved to another day, or not covered because the family didn’t want it or the clinic cancelled it.',
  },
  outsideTimeOff: {
    title: 'Outside their time off',
    body: 'Their recorded time off that day is for other hours, so they may still take this session.',
  },
} satisfies HelpMap;
