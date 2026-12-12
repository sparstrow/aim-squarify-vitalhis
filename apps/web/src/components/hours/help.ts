import type { HelpMap } from '@/components/help/types';

/** ⓘ help for notice rules and new hours (scheduling plan step 9). */
export const HOURS_HELP = {
  shortNotice: {
    title: 'Short notice',
    body: 'This request was sent fewer days before its first day than the clinic’s notice rule asks for (set on the Settings page). You can still approve it.',
  },
  noticeDays: {
    title: 'Notice days',
    body: 'How many days ahead therapists should ask for time off or send new hours. Time-off requests sent later show “Short notice”, and new hours can’t start sooner than this.',
    note: 'The clinic rule is two weeks (14 days). 0 turns the rule off.',
  },
  hoursRequests: {
    title: 'New hours',
    body: 'Weekly hours therapists sent for a new stretch of time (a new term, a new job, school). They don’t count until you approve them. Approving replaces the therapist’s hours from the first day (to the last day, if there is one).',
    note: 'Check the “outside the new hours” count first: those booked sessions would need to move.',
  },
  outside: {
    title: 'Sessions outside the new hours',
    body: 'Sessions already booked from the first day of the new hours that fall outside them. Move or reassign them before or after approving.',
  },
  locked: {
    title: 'Locked',
    body: 'The clinic locked these hours until this date (for example the six-month rule). The therapist can’t send new hours starting before then. The scheduling team can still change them.',
  },
  lockedUntil: {
    title: 'Locked until',
    body: 'Optional. Until this date the therapist can’t send new hours that start inside this schedule. Leave empty for no lock.',
  },
  myHours: {
    title: 'My hours',
    body: 'The weekly hours you can work, as the scheduling team set them. To change them, send new hours from a date: they wait for approval and only count once approved.',
    note: 'New hours need the clinic’s notice (usually two weeks), and can’t start while your hours are locked.',
  },
  sendHours: {
    title: 'Send new hours',
    body: 'Your hours from a start date, for each day of the week. Leave a day unticked if you can’t work it. Add an end date if they’re only for a while (a term, exams).',
  },
  waiting: {
    title: 'Waiting for approval',
    body: 'New hours this person sent. They don’t count for booking or the calendars until someone approves them on the Time off page or here.',
  },
} satisfies HelpMap;
