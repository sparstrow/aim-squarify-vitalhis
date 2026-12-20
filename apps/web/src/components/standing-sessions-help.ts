import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Standing sessions page. */
export const STANDING_HELP = {
  page: {
    title: 'Standing sessions',
    body: 'Every client’s regular weekly sessions: the day, time, therapist and place they’re normally booked. Each week’s draft starts from these.',
    note: 'Kept in VitalHIS only; nothing is booked in Clockify from this page.',
  },
  tabs: {
    title: 'Current, To check, Ended, All',
    body: 'Current ones still have a date to come. To check are current ones with a warning. Ended ones have passed their Until date.',
  },
  day: { title: 'Day', body: 'The weekday it repeats on, every week.' },
  checks: {
    title: 'Checks',
    body: 'What may not work on the next date it falls on: the therapist’s hours, location and last day, clashes (Dyad means two clients who can share the therapist in a service that allows dyads, such as ABA Direct), the client’s time off and times, and whether an assistant is needed.',
    note: 'Warnings only. They never stop a save.',
  },
  from: { title: 'From', body: 'The first date the weekly session applies.' },
  until: { title: 'Until', body: 'The last date it applies. “Ongoing” means no end date.' },
  newOne: {
    title: 'New standing session',
    body: 'Pick the client, then their weekly day, time, therapist and place. One standing session is one day of the week.',
  },
  export: { title: 'Export', body: 'Download these standing sessions as an Excel file with the columns shown. Each download is in the audit log.' },
  bulkStaff: {
    title: 'Therapist',
    body: 'Moves every selected standing session to this therapist. Ones they can’t take with that client are left as they are. Only therapists who offer every selected session’s service are listed; press Show all therapists at the bottom of the list to pick someone else.',
  },
  bulkPlace: { title: 'Location and room', body: 'Sets both on every selected standing session. Leaving them empty clears them.' },
  bulkEnds: {
    title: 'Until',
    body: 'The last date the selected standing sessions apply. Use it to stop them from a date; leave it empty to make them ongoing.',
  },
  remove: {
    title: 'Remove',
    body: 'Takes away a standing session entered by mistake. If the schedule just changed, set an Until date instead, so the record of it stays.',
  },
} satisfies HelpMap;
