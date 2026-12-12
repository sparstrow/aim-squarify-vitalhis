import type { HelpMap } from '@/components/help/types';

/** ⓘ help for Schedule Proposals (a weekly schedule for a new client). */
export const PROPOSAL_HELP = {
  proposal: {
    title: 'Proposal',
    body: 'A weekly schedule to offer a new client’s family: which days and times, which service and which therapist. Build it here, then propose it to the family.',
    note: 'Kept in VitalHIS only. Nothing is booked or sent to Clockify until the family accepts it and it becomes their standing sessions.',
  },
  version: {
    title: 'Version and week',
    body: 'Each time the schedule is proposed it’s kept as a version. Every session is checked over the 4 weeks shown, so time off, a therapist’s last day and sessions already booked in those weeks count.',
  },
  recommend: {
    title: 'Recommend schedule',
    body: 'Builds a week from the client’s weekly goals and the times they can come, checking every slot like the Slot Finder. It keeps to one therapist per service where it can, tries preferred therapists first, and uses the same time on each day.',
    note: 'It replaces the sessions shown. Adjust any session afterwards.',
  },
  goals: {
    title: 'Goals',
    body: 'Each weekly goal against what this schedule gives: “6 of 6 h” is met. When the schedule falls short, the reason Recommend gave is shown underneath.',
  },
  week: {
    title: 'The week',
    body: 'Days across, hours down. Shaded blocks are the times the client can come; cards are the proposed sessions. A red card has something in the way: click it to see what and change it.',
  },
  otherFits: {
    title: 'Other fits',
    body: 'How many other therapists are free for this slot with nothing in the way. Open the session to pick one instead.',
  },
  therapist: {
    title: 'Therapist',
    body: 'Who could take this slot, checked like the Slot Finder: Fits first (preferred therapists at the top), then Almost fits with what’s in the way.',
  },
} satisfies HelpMap;
