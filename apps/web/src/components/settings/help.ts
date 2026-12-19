import type { HelpMap } from '@/components/help/types';

/** ⓘ help for Settings and its pages. */
export const SETTINGS_HELP = {
  areas: {
    title: 'Settings',
    body: 'Everything owners and admins set up for the clinic, in two areas: Organization (users, roles and the audit log) and Configuration (scheduling rules, notifications, Clockify names and Ask VitalHIS). Click the area name to switch, or search to find a page in either area.',
    note: 'You only see the pages your role can open.',
  },
  page: {
    title: 'Scheduling rules',
    body: 'Clinic-wide rules for booking, standing sessions and drafts: which checks are on, how much notice is needed, how long proposals hold, and how therapist assistants attend.',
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
    body: 'How much of a therapy session the therapist assistant covers. A therapist assistant session must cover that span for the warning to clear.',
    options: [
      { value: 'whole', label: 'Whole session', desc: 'The assistant attends from the start of the session to the end.' },
    ],
  },
  nameRules: {
    title: 'Name rules',
    body: 'Clockify has no field for “this is the assistant’s service”, “this session was cancelled” or “this session is in-home”, so the app reads them from service and tag names. These rules say which names mean what. Change them if your names in Clockify are different.',
    note: 'Capitals and punctuation don’t matter: “In-home” and “in home” are the same. Changes apply straight away, everywhere.',
  },
  assistantService: {
    title: 'Therapist assistant service',
    body: 'The exact name of the service a therapist assistant’s own session is booked as. The app uses it to tell assistant sessions apart from therapy sessions, and to warn when a client who needs an assistant has none.',
    note: 'If you rename this service in Clockify, change it here too.',
  },
  cancellationServices: {
    title: 'Cancelled: services starting with',
    body: 'A session booked as a service whose name starts with one of these is a cancellation fee: the session was cancelled. Cancelled sessions don’t need cover, don’t count as booked time, and leave the therapist free.',
  },
  cancellationTags: {
    title: 'Cancelled: tags starting with',
    body: 'For older sessions logged before the Session Status field was added: a session with a tag that starts with one of these was cancelled (“Cancel” matches “Cancellation - 24hr Notice”).',
    note: 'Newer sessions use the Session Status field instead of tags.',
  },
  statusRules: {
    title: 'Session status',
    body: 'How the app reads Clockify’s Session Status field to tell which sessions went as planned, were cancelled, or still need confirming. Change these if your status names in Clockify are different.',
    note: 'Capitals and punctuation don’t matter. Separate prefixes with commas.',
  },
  completedStatus: {
    title: 'Completed status',
    body: 'The exact Session Status name that means the session went as planned. Nobody has to mark every session completed: upcoming sessions with it or left blank show as Scheduled, and past ones show as Completed.',
  },
  cancelledStatuses: {
    title: 'Cancelled: statuses starting with',
    body: 'A session whose Session Status starts with one of these was cancelled. Cancelled sessions are struck through on calendars, don’t need cover, and leave the therapist free.',
  },
  unconfirmedStatuses: {
    title: 'Unconfirmed: statuses starting with',
    body: 'A session whose Session Status starts with one of these still needs a yes from the family or therapist. They show with a “To confirm” mark on calendars.',
  },
  feeServices: {
    title: 'Other fees: services starting with',
    body: 'Fees that aren’t therapy (late pick-up…). They aren’t added to anyone’s services and have no setting to check. Cancellation fees count as fees too.',
  },
  settingRules: {
    title: 'Session settings',
    body: 'How the app knows where a session is (Clinic, In-home, Online, Community, School), for the Where they work warnings. A tag in the Tags column decides first; otherwise a whole word in the service name (“ABA Direct - In home” is In-home).',
    note: 'Separate words with commas. A session that matches nothing has no setting and isn’t checked.',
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
