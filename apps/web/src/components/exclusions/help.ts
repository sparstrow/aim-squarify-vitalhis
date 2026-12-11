import type { HelpMap } from '@/components/help/types';

/** ⓘ help for clients to avoid / therapists to avoid (scheduling plan step 8). */
export const EXCLUSIONS_HELP = {
  clientsToAvoid: {
    title: 'Clients to avoid',
    body: 'Clients this therapist must never be booked with. Booking, standing sessions, draft sessions and publishing refuse the pair, and the calendar outlines any session already booked.',
    note: 'The same list shows as “Therapists to avoid” on each client’s profile. Only the reason category is kept, and only here: booking just says “Can’t be booked with this client”.',
  },
  therapistsToAvoid: {
    title: 'Therapists to avoid',
    body: 'Therapists this client must never be booked with (for example at the family’s request). Booking, standing sessions, draft sessions and publishing refuse the pair.',
    note: 'The same list shows as “Clients to avoid” on each therapist’s profile.',
  },
  reason: {
    title: 'Reason',
    body: 'Why the pair is kept apart, as a category only. Never write clinical details here.',
    options: [
      { value: 'safety', label: 'Safety', desc: 'A safety concern for the client or the therapist.' },
      { value: 'comfort', label: 'Comfort', desc: 'The therapist or the client isn’t comfortable working together.' },
      { value: 'family_request', label: 'Family request', desc: 'The family asked for a different therapist.' },
      { value: 'other', label: 'Other', desc: 'Any other reason.' },
    ],
  },
} satisfies HelpMap;
