import type { HelpMap } from '@/components/help/types';

/** Help for sessions during a therapist's time off. Never client names or notes. */
export const TIME_OFF_SESSIONS_HELP = {
  coverAgain: {
    title: 'A cover that was cancelled',
    body: 'This session stood in for a therapist who is away, and then its own therapist cancelled. Find cover again opens the same choices as on the original session. Once somebody has it, this says who.',
  },
  cancelledNotAway: {
    title: 'Cancelled, or away?',
    body: 'A therapist’s cancellation only ends this session: they still show as free at that time. Their time off is what says they can’t be booked, for example when they’re sick.',
    note: 'With time off entered, they aren’t offered as cover, in the Slot Finder or in Recommend for those hours.',
  },
  outcome: {
    title: 'Therapist time off',
    body: 'The therapist is away then, so this session isn’t happening with them and isn’t billed. It stays on their calendar to show what was decided: covered by someone else, moved to another day, or not covered because the family didn’t want it or the clinic cancelled it.',
    note: 'It follows the session booked in its place. If that one is moved or given to someone else, this changes too. If its therapist can’t come, a new decision is needed.',
  },
  cancelledOutcome: {
    title: 'Therapist cancelled',
    body: 'The therapist, not the family, cancelled this session, so the client still needs someone. Decide who covers it, move it to another day, or record that the family didn’t want cover or the clinic cancelled it.',
    note: 'It follows the session booked in its place, as with time off. If they’re away, add their time off too: a cancellation alone leaves their time open.',
  },
  decide: {
    title: 'Decide what happens',
    body: 'Ask the family, then record the answer here. If the clinic had to cancel, pick The clinic cancelled it. Covering or moving books the new session in Clockify, as long as this one and links the two. It’s the same service, unless you pick another place to have it that day.',
    note: 'Cover is saved as Coverage for the therapist who is away. A session moved to another day is saved as One-time.',
  },
  otherWay: {
    title: 'Service that day',
    body: 'The same therapy somewhere else, for this date only: at the clinic instead of at home, or the other way round. Listed when a therapist is free for it at the same time. The family agrees to it first.',
    note: 'The hours still count towards their weekly goal. The session gets that service’s price. Their recurring session and their services stay as they are.',
  },
  whoCovers: {
    title: 'Who covers',
    body: 'Therapists who offer the service and are free then come first, best fit at the top. The others are listed too, with what’s in the way when it’s known.',
    note: 'For another day or time the list isn’t checked in advance: the warnings under the form say if the one you pick is busy or away.',
  },
  affected: {
    title: 'Sessions during this time off',
    body: 'The therapist’s sessions in Clockify at that time. Ticked ones get the status “Therapist time off” (sick leave: “Therapist Cancellation”): they stay on the calendar, aren’t billed, and wait for you to decide who covers them.',
    note: 'Untick a session that is going ahead anyway. You can mark it later by changing its status.',
  },
  restore: {
    title: 'Back to normal',
    body: 'These sessions were marked for this time off, but the therapist won’t be away then any more. Ticked ones go back to how they were, billing included.',
    note: 'A session somebody else already has starts unticked. If you put it back, cancel the other one too, or the client is booked twice.',
  },
} satisfies HelpMap;
