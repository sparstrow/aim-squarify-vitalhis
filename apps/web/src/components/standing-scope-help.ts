import type { HelpMap } from '@/components/help/types';

/** ⓘ help for changing sessions of a recurring series (the "which events?" choice) and the "already made" prompt. */
export const SCOPE_HELP = {
  choice: {
    title: 'Which events to change',
    body: 'This session repeats: it is part of the client’s recurring session. Pick how far your change goes. Sessions that have already happened are never changed this way.',
    options: [
      { value: 'one', label: 'This event', desc: 'Just this one in Clockify. The rest of the series (and any recurring session) stays as it is.' },
      {
        value: 'following',
        label: 'This and following events',
        desc: 'This one and every later session of the series. For a recurring session it also changes the client’s recurring session from this date, so future weeks follow it.',
      },
      {
        value: 'all',
        label: 'All events',
        desc: 'Every session of the series that hasn’t happened yet, earlier ones included. For a recurring session it also changes the recurring session from today.',
      },
      { value: 'chosen', label: 'Selected appointments', desc: 'Tick the dates to change; the same change (time, therapist, room…) is made to each. A recurring session stays as it is.' },
    ],
    note: 'Only the things you changed are applied to the others: a new day moves each by the same number of days in its own week, a new time or length sets the same time or length. Tags aren’t changed on the others. A new therapist creates each session again for them and deletes the old one.',
  },
  list: {
    title: 'Occurrences to come',
    body: 'The sessions of this series already in Clockify that haven’t happened yet, and this one. Tick the ones to change.',
  },
  joined: {
    title: 'Appointments that join',
    body: 'Appointments already booked for this client with the same therapist and service, on the same weekday and at the same time. They become part of the recurring session, so they can be changed together. Nothing about them changes now.',
  },
  upcoming: {
    title: 'Weeks to come',
    body: 'Make sessions ahead runs every week and books the recurring session for the coming weeks. Dates that clash with something already booked, or that need a look, are listed here.',
  },
  repeats: {
    title: 'Repeats',
    body: 'Every week, or every 2 weeks counted from this appointment. In the weeks between, nothing is made and the therapist is free.',
  },
  until: {
    title: 'Until',
    body: 'The last date it repeats. Leave it empty to keep going until someone ends the recurring session.',
  },
  impact: {
    title: 'Sessions affected',
    body: 'How many sessions your choice reaches, checked before you save. Risky ones are listed: locked in Clockify or on a day the clinic is closed (those will be refused), or inside the notice hours (a late change for the family).',
    note: 'The check runs again when you save, so a session that changed in the meantime is still caught.',
  },
  made: {
    title: 'Sessions already made',
    body: 'Changing a recurring session only changes the weeks not made yet. Sessions the weekly job already put in Clockify stay as they were unless you change them here.',
    note: 'Only sessions that differ from the recurring session are listed. A new therapist re-creates the session for them (needs the right to book and delete sessions). Cancelled sessions are left out.',
  },
} as const satisfies HelpMap;
