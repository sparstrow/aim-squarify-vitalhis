import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Cancellations page. */
export const CANCELLATIONS_HELP = {
  page: {
    title: 'Cancellations',
    body: 'Every session that was cancelled or missed, month by month: the client’s ones, the therapist’s ones, and who still has their free emergency cancellation. It’s read from each session’s Session Status.',
    note: 'Days the clinic was closed aren’t here: nobody cancelled those.',
  },
  kind: {
    title: 'Kind of cancellation',
    body: 'The number beside each kind is how many there are this month.',
    options: [
      { value: 'free', label: 'Free emergency', desc: 'A late cancellation that used the client’s free one. Never billed.' },
      { value: 'late', label: 'Late', desc: 'The client cancelled with too little notice.' },
      { value: 'no_show', label: 'No show', desc: 'Nobody came.' },
      { value: 'notice', label: 'Enough notice', desc: 'The client cancelled in time. Not billed.' },
      { value: 'therapist', label: 'By the therapist', desc: 'The therapist cancelled, or was on time off.' },
    ],
    note: 'Which status is which comes from Settings → Cancellations and Clockify names.',
  },
  free: {
    title: 'Free emergency cancellations',
    body: 'Clients with a session this month, and whether they still have their free one. How many each client gets per month is in Settings → Cancellations. An unused one doesn’t carry over.',
  },
  decided: {
    title: 'What was decided',
    body: 'When a therapist cancels, somebody decides: cover, another time, or the family declines. Open one that needs a decision to decide it.',
    note: 'A dash means the therapist cancelled more than a week ago and nothing was recorded.',
  },
  total: {
    title: 'This month',
    body: 'How many sessions in the month you picked, sessions still to come included.',
  },
  byMonth: {
    title: 'By month',
    body: 'The last twelve months. Click a month to see it.',
  },
  top: {
    title: 'Most in 12 months',
    body: 'Who has the most of the kind you picked, over the same twelve months. Click a name to see theirs.',
  },
  history: {
    title: '12 months',
    body: 'One bar per month. Low and pale: not used. Blue: the free one was used. Tall and orange: used, and another late one was charged. A thin line: no sessions that month.',
  },
  charged: {
    title: 'Charged',
    body: 'Late cancellations and no-shows this month that are billed.',
  },
} satisfies HelpMap;
