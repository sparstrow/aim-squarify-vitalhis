import type { HelpMap } from '@/components/help/types';

/** ⓘ help for changing sessions that were made from a standing session (the scope choice and the "already made" prompt). */
export const SCOPE_HELP = {
  choice: {
    title: 'Which sessions to change',
    body: 'This session was made from the client’s standing session (their weekly session). Pick how far your change goes.',
    options: [
      { value: 'one', label: 'Only this session', desc: 'Just this one in Clockify. The standing session and the other weeks stay as they are.' },
      {
        value: 'following',
        label: 'This and following',
        desc: 'This one and every later session already made from the standing session. It also changes the client’s standing session from this date, so future weeks follow it.',
      },
      { value: 'chosen', label: 'Choose sessions', desc: 'Tick the sessions to change. The standing session stays as it is.' },
    ],
    note: 'Only the things you changed are applied to the others: a new day moves each to that day of its own week, a new time or length sets the same time or length. Tags aren’t changed on the others. A new therapist creates each session again for them and deletes the old one.',
  },
  list: {
    title: 'Sessions already made',
    body: 'The sessions already in Clockify from the same standing session, from today on. Tick the ones to change.',
  },
  made: {
    title: 'Sessions already made',
    body: 'Changing a standing session only changes the weeks not made yet. Sessions the weekly job already put in Clockify stay as they were unless you change them here.',
    note: 'Only sessions that differ from the standing session are listed. A new therapist re-creates the session for them (needs the right to book and delete sessions). Cancelled sessions are left out.',
  },
} as const satisfies HelpMap;
