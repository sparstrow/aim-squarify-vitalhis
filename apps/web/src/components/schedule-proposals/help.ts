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
  remove: {
    title: 'Delete or Withdraw',
    body: 'Delete is for a proposal you never marked as proposed, such as a test or a false start: it leaves the list. Once a version was marked as proposed, the button is Withdraw: the proposal ends and stays in the list as Withdrawn, because the family may have it.',
    note: 'A client who still needs a schedule goes back to Needs a schedule after Delete. The audit log keeps who deleted it.',
  },
  hold: {
    title: 'On hold',
    body: 'While a schedule is proposed, its therapists’ times are held for this client: the Slot Finder, other proposals and booking say “On hold for a proposal”. It’s a warning, not a block: Mark as proposed asks first when a time is already on hold for another client.',
    note: 'The hold ends when you record the reply or withdraw, or after the hold days set in Settings.',
  },
  location: {
    title: 'Location',
    body: 'Where the client has this service. It’s set on the service, under Goals and Services, and every session follows it. The therapist is checked against it.',
  },
  summary: {
    title: 'Summary to send',
    body: 'A table for the family: the days and times, services, therapists’ first names, and how many sessions and hours that is a month. Copy it and paste it into an email, or print it. The app sends nothing itself.',
    note: 'A month is counted as 4 weeks: 4 sessions for one that comes every week, 2 for one every 2 weeks.',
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
    body: 'Builds a week from the client’s goals and the times they can come, checking every slot like the Slot Finder. It keeps to one therapist per service where it can, tries preferred therapists first, and uses the same time on each day. When nobody is free every week, it takes someone with one single day in the way, such as a one-off session or a day off, and lists it under Days to sort out.',
    note: 'It replaces the sessions shown. Adjust any session afterwards.',
  },
  goals: {
    title: 'Goals',
    body: 'Each goal against what this schedule gives: “6 of 6 h” is met. When the schedule falls short, the reason Recommend gave is shown underneath.',
  },
  week: {
    title: 'The week',
    body: 'Days across, hours down. Shaded blocks are the times the client can come; cards are the proposed sessions. A red card has something in the way: click it to see what and change it. A card that says Except and a day is fine every other week: see Days to sort out below.',
    note: 'While it’s being drafted, hold a card and drag it to another day or time. What’s in the way there shows as you drag, and it asks before moving it somewhere with a warning.',
  },
  sortDays: {
    title: 'Days to sort out',
    body: 'Therapists who are free every week except a few single days: a one-off session, a day off, or a week over their hours. For a one-off session you see who could take it. If nobody can, move it, or start this client after that day.',
    note: 'Give it to them changes that other session right away, for that day only. You can wait until the family says yes: this is shown again when you accept.',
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
