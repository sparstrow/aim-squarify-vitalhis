import type { HelpMap } from '@/components/help/types';

/** ⓘ help for clients to avoid / therapists to avoid (scheduling plan step 8). */
export const EXCLUSIONS_HELP = {
  clientsToAvoid: {
    title: 'Clients to avoid',
    body: 'Clients this therapist must never be booked with. Booking, recurring sessions, draft sessions and publishing refuse the pair, and the calendar outlines any session already booked.',
    note: 'The same list shows as “Therapists to avoid” on each client’s profile. The reason and note are shown only here: booking just says “Can’t be booked with this client”.',
  },
  therapistsToAvoid: {
    title: 'Therapists to avoid',
    body: 'Therapists this client must never be booked with (for example at the family’s request). Booking, recurring sessions, draft sessions and publishing refuse the pair.',
    note: 'The same list shows as “Clients to avoid” on each therapist’s profile.',
  },
  reason: {
    title: 'Reason',
    body: 'The kind of reason the pair is kept apart. Add the details in the note.',
    options: [
      { value: 'safety', label: 'Safety', desc: 'A safety concern for the client or the therapist.' },
      { value: 'comfort', label: 'Comfort', desc: 'The therapist or the client isn’t comfortable working together.' },
      { value: 'family_request', label: 'Family request', desc: 'The family asked for a different therapist.' },
      { value: 'other', label: 'Other', desc: 'Any other reason.' },
    ],
  },
  note: {
    title: 'Note',
    body: 'A short record of why they’re kept apart and who asked (for example “family asked by email on Dec 3”), so nobody has to search old emails. Optional.',
    note: 'Shown on the therapist’s and the client’s profile to people who can see this list, never in booking or the calendar. Keep it factual and leave out clinical details.',
  },
} satisfies HelpMap;
