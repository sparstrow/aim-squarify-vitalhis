import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Amounts check page. */
export const AMOUNTS_CHECK_HELP = {
  page: {
    title: 'Amounts check',
    body: 'VitalHIS works out what each session costs from its own copy of the prices, and compares it with the amount in Clockify. It shows whether VitalHIS can take over the amounts when the clinic leaves Clockify.',
    note: 'Nothing is changed here, in VitalHIS or in Clockify. Clockify’s amounts are still the real ones.',
  },
  weeks: {
    title: 'Week by week',
    body: 'The last eight weeks, Monday to Sunday, by the sessions’ dates. Click a week to see the sessions that differ. This week includes sessions still to come.',
    note: 'It’s worked out each time you open it, so a price or a session you fix shows after the next sync.',
  },
  clockify: {
    title: 'Clockify',
    body: 'What Clockify charges for the week’s billable sessions, as in its detailed report.',
  },
  vitalhis: {
    title: 'VitalHIS',
    body: 'Hours × the price on the session’s day, from the client’s price group or their custom rates. Sessions with no price here are left out of this total and listed below.',
  },
  toCheck: {
    title: 'To check',
    body: 'How many sessions have a different amount. A cent of rounding isn’t counted.',
    note: '“Waiting” sessions were changed in VitalHIS a moment ago. They’re compared after the next sync.',
  },
  matching: {
    title: 'Matching weeks in a row',
    body: 'Finished weeks, counting back from last week, where every amount is the same. Several in a row show the amounts are ready for leaving Clockify.',
  },
  differences: {
    title: 'Sessions that differ',
    body: 'Grouped by the reason, with what usually fixes it. Click a session to see its details.',
  },
} satisfies HelpMap;
