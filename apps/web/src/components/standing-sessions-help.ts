import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Standing sessions page. */
export const STANDING_HELP = {
  page: {
    title: 'Weekly recurring sessions',
    body: 'Every client’s regular sessions, every week or every 2 weeks: the day, time, therapist and place they’re normally booked. Each week’s draft starts from these.',
    note: 'Kept in VitalHIS only; nothing is booked in Clockify from this page.',
  },
  ownPage: {
    title: 'Weekly recurring sessions',
    body: 'The sessions you have every week or every 2 weeks, with each client’s day, time, service, location and room. What is booked on a certain date is in the Calendar.',
    note: 'You see only your own. The scheduling team changes them.',
  },
  tabs: {
    title: 'Current, To check, Ended, All',
    body: 'Current ones still have a date to come. To check are current ones with a warning. Ended ones have passed their Until date.',
  },
  day: { title: 'Day', body: 'The weekday it repeats on. The Repeats column says if that’s every week or every 2 weeks.' },
  checks: {
    title: 'Warnings',
    body: 'How many problems it has, then what they are; OK means nothing was found. It checks what may not work on the next date it falls on: the therapist’s hours, location and last day, clashes (Dyad means two clients who can share the therapist in a service that allows dyads, such as ABA Direct), the client’s time off and times, and whether an assistant is needed.',
    note: 'Warnings only. They never stop a save.',
  },
  hasWarnings: {
    title: 'Has warnings',
    body: 'The number is how many of the listed recurring sessions have a problem to look at. Click to show only those.',
    note: 'It follows the tab, search and filters you picked. “No hours set” and “Dyad” are notes, so they don’t count.',
  },
  from: { title: 'From', body: 'The first date the weekly session applies.' },
  until: { title: 'Until', body: 'The last date it applies. “Ongoing” means no end date.' },
  newOne: {
    title: 'New recurring session',
    body: 'Pick the client, then their weekly day, time, therapist and place. One recurring session is one day of the week.',
  },
  export: { title: 'Export', body: 'Download these recurring sessions as an Excel file with the columns shown. Each download is in the audit log.' },
  bulkStaff: {
    title: 'Therapist',
    body: 'Moves every selected recurring session to this therapist. Ones they can’t take with that client are left as they are. Only therapists who offer every selected session’s service are listed; press Show all therapists at the bottom of the list to pick someone else.',
  },
  bulkPlace: { title: 'Location and room', body: 'Sets both on every selected recurring session. Leaving them empty clears them.' },
  bulkEnds: {
    title: 'Until',
    body: 'The last date the selected recurring sessions apply. Use it to stop them from a date; leave it empty to make them ongoing.',
  },
  remove: {
    title: 'Remove',
    body: 'Takes away a recurring session entered by mistake. If the schedule just changed, set an Until date instead, so the record of it stays.',
  },
} satisfies HelpMap;
