import type { HelpMap } from '@/components/help/types';

export const GENDER_HELP = {
  gender: {
    title: 'Gender',
    body: 'Female, male or not set. It’s used only for the clinic’s rule that a male therapist isn’t booked with a female client: it greys out therapists who can’t be picked and flags sessions that break the rule.',
    note: 'Not set means nothing is checked for this person. Clockify isn’t changed.',
  },
  rule: {
    title: 'No male therapists for female clients',
    body: 'On, a male therapist can’t be booked with a female client: they’re greyed out when booking, left out by the Slot Finder, and refused if tried. Sessions that are already booked stay and are flagged. Off, nothing is checked.',
    note: 'It only works for people whose gender is filled in on their profile.',
  },
  impact: {
    title: 'Sessions this flags',
    body: 'Sessions still ahead where a male therapist has a female client. Booked sessions stay in Clockify and show a warning. Drafts with the pair aren’t published, and recurring sessions make no new sessions until they get another therapist.',
  },
} satisfies HelpMap;
