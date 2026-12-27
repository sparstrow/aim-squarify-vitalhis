import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the smart therapist picker. */
export const PICKER_HELP = {
  picker: {
    title: 'Pick a therapist',
    body: 'Every therapist for the session as it’s filled in, in the order to ask them. Free first, best match on top: the client’s preferred therapists, those who already see them, those who want more hours, then the least booked. After them, everyone else with what is in the way.',
    note: 'Choose only fills in the form: nothing is saved until you save it there. Looking is recorded in the audit log.',
  },
  available: {
    title: 'Available',
    body: 'Free at this time, offers the service, and nothing else in the way.',
  },
  almost: {
    title: 'One thing in the way',
    body: 'People who are there but have a warning come first, then those who could have both clients at once (a dyad), then those who are busy or away.',
    note: 'A dyad needs both clients set to Yes for dyads, in the same service. Whether to do it is your call.',
  },
  cant: {
    title: 'Not a good match',
    body: 'More than one thing in the way first, then those ruled out whatever the time, such as not offering the service or being on the client’s avoid list.',
  },
  hours: {
    title: 'Hours this week',
    body: 'Hours they have the week of the (first) day, without this session and without cancelled ones, with their weekly minimum and maximum when set. If you plan schedules, draft sessions count too.',
  },
  cover: {
    title: 'Who could cover it',
    body: 'Who could take over the session this therapist already has then, so they’re free for this one. Free people first, then those with one thing in the way or who could have both clients (a dyad).',
    note: 'Give it to them changes that other session right away. This session still needs saving in its own form.',
  },
} satisfies HelpMap;
