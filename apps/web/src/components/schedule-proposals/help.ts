import type { HelpMap } from '@/components/help/types';

/** ⓘ help for Schedule Proposals (a weekly schedule for a new client). */
export const PROPOSAL_HELP = {
  page: {
    title: 'Schedule Proposals',
    body: 'Every new client’s weekly schedule, from waiting for one to accepted. Click a client to open their Proposal tab.',
    note: 'A client is listed as Needs a schedule once they have a weekly goal and no recurring sessions.',
  },
  statuses: {
    title: 'Statuses',
    body: 'Needs a schedule: no proposal yet. Drafting: being built. Proposed: sent to the family, slots on hold. Changes requested: the family asked for changes; make a new version. Accepted, Declined, Withdrawn: done.',
  },
  hold: {
    title: 'On hold',
    body: 'While a schedule is proposed, its therapists’ times are held for this client: the Slot Finder, other proposals and booking say “On hold for a proposal”. It’s a warning, not a block.',
    note: 'The hold ends when you record the reply or withdraw, or after the hold days set in Settings.',
  },
  summary: {
    title: 'Summary to send',
    body: 'The days, times, services and therapists’ first names, to paste into an email or print. The app sends nothing itself.',
  },
  reply: {
    title: 'Record the reply',
    body: 'What the family said. Changes requested: write what they asked for and tick the sessions they can’t do, then make a new version. Declined: the proposal ends.',
    note: 'The note is for the team only and never goes in the audit log.',
  },
  holdEnds: {
    title: 'Hold ends soon',
    body: 'A proposed schedule whose hold ends in two days or less. Follow up with the family, or the therapists’ times are freed for others.',
  },
  holdDays: {
    title: 'Proposal hold days',
    body: 'How many days a proposed schedule keeps its therapists’ times on hold for the client while the family decides. Other bookings at those times get an “On hold for a proposal” warning.',
  },
  startDate: {
    title: 'Start date',
    body: 'The first day the accepted schedule applies. Its sessions become recurring sessions from that day, and weekly drafts include them from that week.',
  },
  acceptCheck: {
    title: 'Checked again',
    body: 'Every session is checked again for the weeks from the start date (how many is in Settings → Scheduling rules), because time off, hours or bookings may have changed since it was proposed. You can still accept, and fix recurring sessions afterwards.',
  },
  history: {
    title: 'Earlier versions',
    body: 'Every version that was proposed, read-only, with the family’s reply and the sessions they couldn’t do.',
  },
  proposal: {
    title: 'Proposal',
    body: 'A weekly schedule to offer a new client’s family: which days and times, which service and which therapist. Build it here, then propose it to the family.',
    note: 'Kept in VitalHIS only. Nothing is booked or sent to Clockify until the family accepts it and it becomes their recurring sessions.',
  },
  version: {
    title: 'Version and week',
    body: 'Each time the schedule is proposed it’s kept as a version. Every session is checked over the weeks shown (how many is in Settings → Scheduling rules), so time off, a therapist’s last day and sessions already booked in those weeks count.',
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
    body: 'Who could take this slot, checked like the Slot Finder: Fits first (preferred therapists at the top), then Almost fits with what’s in the way. “Could be a dyad with …” means they’re booked with one client both of you allow a dyad with: your call.',
    note: 'The button beside the list shows everyone: who is free every week, who only has single sessions to sort out and who could take those, and who has another client every week.',
  },
} satisfies HelpMap;
