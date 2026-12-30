import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Clients page, the client details pane and the client profile. */
export const CLIENTS_HELP = {
  contacts: {
    title: 'Parents and contacts',
    body: 'The parents or guardians the clinic writes to, with their email and phone number. When an email comes in from a parent, search their name or email on the Clients page to find the child.',
    note: 'Kept in VitalHIS only, not in Clockify. Add as many as the family needs.',
  },
  parentName: {
    title: 'Parent name',
    body: 'The parent or guardian the clinic writes to: the first one added for the client. “+1” and so on means there are more; click the client to see them all. “None added” means no parent has been entered yet.',
    note: 'Add or change parents in the client’s details, under Parents and contacts.',
  },
  parentEmail: {
    title: 'Parent email',
    body: 'The email address of the parent shown beside it. “No email” means that parent was added without one.',
  },
  contactRelationship: {
    title: 'Relationship',
    body: 'How they’re related to the client, e.g. Mother, Father or Guardian. Pick one of the suggestions or type your own.',
  },
  search: {
    title: 'Search',
    body: 'Finds clients by their name, or by a parent’s name or email. Paste the address from a parent’s email to find their child.',
  },
  tabs: {
    title: 'Active, New, On hold, Stopped service, Archived, All',
    body: 'The first four are each client’s status. Archived has those archived in Clockify, whatever their status, and All has everyone.',
  },
  clients: {
    title: 'Clients',
    body: 'Everyone the clinic sees, with their status, services taken and last and next session. Click a row for their details, or double-click it to open their profile. With Cards, tap a card.',
    note: 'Add client makes them here and in Clockify. Clients are renamed and archived in Clockify and synced here. Status, price group and services taken are kept in VitalHIS only.',
  },
  switcher: {
    title: 'Switch client',
    body: 'The name of the client you are looking at. Click it to search for another client and open their profile here, on the same tab.',
    note: 'The icon beside a name in the list opens that profile in a new browser tab.',
  },
  addName: {
    title: 'Name',
    body: 'The client’s full name, written the way your other clients are, for example with their initials in brackets. It becomes the project’s name in Clockify.',
    note: 'To change it later, rename the project in Clockify; the new name shows here after the next sync.',
  },
  addTemplate: {
    title: 'Template',
    body: 'The price list the client starts with. Clockify copies the template’s services, prices and team to the new client, and VitalHIS puts them on the price group of the same name.',
    note: 'Only projects marked as a template in Clockify are listed. The services the client really takes are picked on their profile.',
  },
  layoutView: {
    title: 'Cards and List views',
    body: 'List is the table, with columns you can sort, pick and bulk-edit. Cards shows one card per client, easy to tap on a phone. Your choice is remembered on this device.',
  },
  flags: {
    title: 'Flags',
    body: 'Things to remember about this client’s schedule. Set one and the app warns whoever is changing their sessions or looking for cover. Nothing is blocked.',
    note: 'Changes here are saved only when you click Save; Cancel puts back what was saved. Kept in VitalHIS only. Nothing is changed in Clockify.',
  },
  noticeBeforeChange: {
    title: 'Give notice before a change',
    body: 'The family wants to hear first. Moving a session, changing a recurring session or looking for cover reminds you to tell them.',
  },
  keepTherapist: {
    title: 'Only them',
    body: 'Switch on to say only the therapists listed here should see this client for this service. Sick-day cover suggests nobody else, and booking someone else warns but can still be saved. Off, the listed therapists are only put first.',
    note: 'It applies to this service only; the client’s other services are not affected.',
  },
  sessionDays: {
    title: 'Session days',
    body: 'How this client’s therapies should fall across the week. Recurring sessions and week drafts warn when they don’t, and Recommend schedule tries fitting times first.',
    options: [
      { value: 'unset', label: 'Not set', desc: 'Nothing is checked.' },
      { value: 'stack', label: 'Stack on the same day', desc: 'Each OT or speech session is next to another of their sessions.' },
      { value: 'split', label: 'OT and speech one day, ABA another', desc: 'OT and speech are back to back, on a day without ABA.' },
    ],
  },
  siblings: {
    title: 'Siblings',
    body: 'Brothers and sisters who come together: picked up at the same time, with any services before it, so no child waits. They can arrive at different times. The one who comes on fewer days should match the other’s pick-up.',
    note: 'Linking here links both profiles. The warnings can be turned off for the clinic on the Settings page.',
  },
  dyad: {
    title: 'Dyad',
    body: 'Whether this client can share a therapist with another client at the same time. Only two clients set to Yes, in the same service that allows dyads (such as ABA Direct), make a dyad; anything else is shown as double-booked.',
    note: 'Sick-day cover only suggests a dyad for clients set to Yes in a service that allows dyads. Kept in VitalHIS only.',
    options: [
      { value: 'unset', label: 'Not set', desc: 'Nobody has said yet, so no dyads are suggested.' },
      { value: 'yes', label: 'Yes', desc: 'Can share a therapist.' },
      { value: 'no_parents', label: 'No, the parents said no', desc: 'Pairing them warns.' },
      { value: 'no_clinician', label: 'No, a clinician said no', desc: 'Pairing them warns.' },
    ],
  },
  dateOfBirth: {
    title: 'Date of birth and age',
    body: 'When this client was born, from their registration form, and how old they are today.',
    note: 'Only the date is kept. The age is worked out from it, so it changes on their birthday by itself. Under two it shows in months.',
  },
  startDate: {
    title: 'Start date',
    body: 'The day this client starts service. Recurring sessions start from it, and sessions made ahead automatically never come before it.',
    note: 'It can’t be after the last day. Sessions already booked in Clockify are not changed.',
  },
  missing: {
    title: 'Missing information',
    body: 'What scheduling needs to know about this client and nobody has filled in yet. Each gap turns off a check or leaves them out of something, so filling it in can change what the app suggests and warns about.',
    note: 'Open the client’s profile: the same list is on Overview, and clicking an item takes you to where it’s filled in. Nothing counts as missing for clients who stopped service or are archived.',
  },
  lastDay: {
    title: 'Last day',
    body: 'The last day this client receives therapy, if they’ve told you. The day after it, their status changes to Stopped service on its own and owners and admins are notified.',
    note: 'A date that has already passed changes the status as soon as you save. Their recurring sessions stay as a record, but none is drafted or published after this day. Sessions already booked in Clockify are not removed.',
  },
  status: {
    title: 'Status',
    body: 'Where the client is in care. New clients from Clockify start as New. After that it’s set here by hand, or to Stopped service the day after a last day, and doesn’t change anything in Clockify.',
    options: [
      { value: 'new', label: 'New', desc: 'Just added from Clockify. Fill in their details, then change the status.' },
      { value: 'active', label: 'Active', desc: 'Currently receiving therapy.' },
      { value: 'on_hold', label: 'On hold', desc: 'Paused for now, expected to come back. Nothing is drafted or published for them; their recurring sessions stay on the profile.' },
      { value: 'discharged', label: 'Stopped service', desc: 'No longer receiving therapy.' },
    ],
    note: 'Separate from “Archived in Clockify”, which follows the client’s project in Clockify. Needs the “Edit clients” permission to change.',
  },
  priceGroup: {
    title: 'Price group',
    body: 'Which set of hourly rates the client is billed from: one of the price groups on the Services page, or Custom rates for a client whose rates were changed by hand.',
    note: 'Rates themselves are set in Clockify. Only people with billing access see or change price groups.',
  },
  rateMatch: {
    title: 'Clockify rates check',
    body: 'Compares the client’s rates in Clockify with each price group’s. A warning means their rates match a different group than the one they’re on.',
    note: 'Use the “Use …” shortcut to move them to the matching group, or leave them if the difference is intended.',
  },
  servicesTaken: {
    title: 'Services',
    body: 'The therapy services this client receives, such as ABA or Speech, one row each. They’re picked here because Clockify gives almost every client the same list of tasks. Scheduling will use them.',
    note: 'Internal services (admin and similar staff time) aren’t offered. Kept in VitalHIS only; Clockify isn’t changed.',
  },
  servicesAndGoals: {
    title: 'Services and weekly goals',
    body: 'What this client takes and how much of it was agreed with the family, in a block per discipline. On the left is the discipline’s weekly goal, and how much of it the recurring sessions below give. On the right are its services, each with its location (which fills in their sessions), its therapists and its share of the week. The pencil beside a name changes the goal or the service. The … menu on a service pauses, ends or removes it.',
    note: 'Kept in VitalHIS only; Clockify isn’t changed.',
  },
  serviceSymbols: {
    title: 'Where a service came from',
    body: 'The small symbol on each service shows how it got on the list: added by a person, added by a person and used in sessions, or added automatically from Clockify sessions. An amber warning means it needs review.',
    note: 'Hover a service to see how many sessions use it and when the last one was.',
  },
  serviceHold: {
    title: 'Service on hold',
    body: 'This one service is paused from that day, for example while the family is away or between programs. Sessions before it stay, and their other services carry on. Until someone presses Resume, nothing can be booked for it from that day on and new drafts leave it out. A reminder is raised before the return date, if there is one.',
    note: 'Every pause is kept: open “earlier pauses” under the service to see when they stopped and came back. Needs the “Edit clients” permission to change.',
  },
  resumeSessions: {
    title: 'Sessions to bring back',
    body: 'The recurring sessions that are missing because of the pause, from the first day back to the last week that has a schedule. Tick the ones to have again. Ones with something to check, such as the therapist being busy now, start unticked.',
    note: 'Cancelled sessions get their usual status back. The others are booked again, or added to the draft of a week that isn’t published yet.',
  },
  pauseFrom: {
    title: 'On hold from',
    body: 'The first day without sessions. It can be ahead: sessions before it stay on the schedule. It can also be a day that has passed, if you’re entering it late.',
  },
  pauseUntil: {
    title: 'Expected back on',
    body: 'The day the family thinks they’ll restart. Leave it empty if they don’t know yet. The pause doesn’t end by itself: you’re reminded before this day to confirm with them and set the first day back.',
  },
  serviceEnded: {
    title: 'Service ended',
    body: 'This service finished on that day. Sessions after it are no longer made; the service stays listed so the clinic knows what they used to take. Bring back undoes it.',
  },
  serviceReview: {
    title: 'Services that need review',
    body: 'Clockify sessions added these services, but no session uses them any more. A session was probably logged under the wrong service and then corrected or deleted. Remove takes it off the client; Keep confirms they really take it.',
    note: 'Needs the “Edit clients” permission. Open notifications list the same items.',
  },
  archived: {
    title: 'Archived in Clockify',
    body: 'The client’s project is archived in Clockify. They show under the Archived tab here instead of Active.',
    note: 'Archive or restore the project in Clockify; this app doesn’t change it.',
  },
  lastSession: {
    title: 'Last session',
    body: 'The date of the client’s most recent past session, from Clockify.',
  },
  nextSession: {
    title: 'Next session',
    body: 'The date of the client’s next booked session, from Clockify. “None booked” means nothing is scheduled ahead.',
  },
  sessionsLastYear: {
    title: 'Sessions in the last 12 months',
    body: 'How many sessions Clockify has for this client over the past year. A quick sense of how active they are.',
  },
  recentSessions: {
    title: 'Recent sessions',
    body: 'The client’s 10 latest sessions with date, time, length, service and therapist. Open the schedule for the full picture.',
  },
  bulkEdit: {
    title: 'Edit several clients',
    body: 'Change status, price group or services taken for all the selected clients at once. Anything left on “No change” is untouched.',
    note: 'Clients that already match are skipped. Clockify isn’t changed.',
  },
  bulkServices: {
    title: 'Add or remove services',
    body: 'Add services to every selected client, or remove services from every selected client. The services each client already has are kept.',
  },
  export: {
    title: 'Export clients',
    body: 'Downloads the client list as an Excel (.xlsx) file with the columns currently shown on screen (except Parent name and Parent email), in the same order. Export the selected rows, this page, or everyone matching your current filters.',
    note: 'Contains protected health information. Every download is recorded in the audit log against your account. Needs the “Export to Excel” permission.',
  },
} satisfies HelpMap;
