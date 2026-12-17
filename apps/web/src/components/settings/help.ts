import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Settings page. */
export const SETTINGS_HELP = {
  page: {
    title: 'Settings',
    body: 'Clinic-wide switches that turn features on or off for everyone.',
    note: 'Owners and admins can change them. Every change is in the audit log.',
  },
  features: {
    title: 'Features',
    body: 'Features that can be switched off until the clinic is ready to use them. Switching one off hides it and stops its warnings; nothing saved is deleted.',
  },
  whereTheyWork: {
    title: 'Where they work',
    body: 'The Where they work card on staff profiles, and the warnings when a session is in a setting (Clinic, In-home, Online, Community, School) the therapist doesn’t work in: in booking, the session form, calendars, standing and draft sessions.',
    note: 'While off, settings already ticked are kept and come back when it’s switched on.',
  },
  siblingsTogether: {
    title: 'Keep siblings together',
    body: 'Linked brothers and sisters are picked up at the same time, so no child waits for the other and the family isn’t billed for waiting. Any services can fill the time, and they can arrive at different times.',
    note: 'Link siblings on a client’s profile. Warnings only; nothing is blocked.',
  },
  therapistAssistant: {
    title: 'Therapist assistant',
    body: 'Clinic-wide rule for how therapist assistants cover sessions when a client needs one alongside a service.',
  },
  assistantCoverage: {
    title: 'Therapist assistant attends',
    body: 'How much of a therapy session the therapist assistant covers. A Therapy Assistance session must cover that span for the warning to clear.',
    options: [
      { value: 'whole', label: 'Whole session', desc: 'The assistant attends from the start of the session to the end.' },
    ],
  },
  notifications: {
    title: 'Notifications',
    body: 'Which things the app tells owners and admins about, in the bell and on the Notifications page. Grouped by part of the app.',
    note: 'Switching one off only stops new notifications. The change itself still happens, and is in the audit log.',
  },
  clientLeft: {
    title: 'A client’s last day has passed',
    body: 'The day after a client’s last day, the app sets their status to Stopped service. With this on, owners and admins get a notification when that happens.',
  },
  staffLeft: {
    title: 'A therapist’s last day has passed',
    body: 'The day after a therapist’s last day, the app sets them to inactive and turns their app account off. With this on, owners and admins get a notification when that happens.',
  },
} satisfies HelpMap;
