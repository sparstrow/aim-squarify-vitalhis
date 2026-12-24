import type { HelpMap } from '@/components/help/types';

/** ⓘ help for Programs & events. Plain language only; never put client names or PHI here. */
export const PROGRAMS_HELP = {
  listPage: {
    title: 'Programs & events',
    body: 'Camps, and groups that repeat every week: plan the days, therapists and clients in one place, then book them to Clockify.',
    note: 'Schedulers and admins with Plan schedules can create and edit programs. Therapists see only the programs and days they are on.',
  },
  bookedStatus: {
    title: 'Booking status',
    body: 'Whether this program’s therapist hours and regular client sessions are booked in Clockify.',
    options: [
      { value: 'none', label: 'Not booked', desc: 'Nothing from this program is booked in Clockify yet.' },
      { value: 'some', label: 'Partly booked', desc: 'Some days or rows are booked in Clockify, and others still need booking.' },
      { value: 'all', label: 'Booked', desc: 'Every therapist day and regular session in this program is booked in Clockify.' },
    ],
  },
  newProgram: {
    title: 'New program',
    body: 'Start a camp, or a group that repeats every week, with its name and optional Clockify details. You add clients on the next screen.',
  },
  runs: {
    title: 'When it runs',
    body: 'Set dates is for a camp or event: you add each day yourself. Every week is for a group that keeps going, such as a skills group every Monday: its dates are made for you.',
  },
  weekly: {
    title: 'Every week',
    body: 'The day, time and lead therapist this group has every week. Its dates are made a few weeks ahead, each with the lead and the clients on the list.',
    note: 'Dates are made by the job Make sessions ahead (Settings, Scheduled jobs), as far ahead as Weeks of sessions ahead says. A week the clinic is closed is left out.',
  },
  editWeekly: {
    title: 'Change the weekly group',
    body: 'Changes the day, time, lead, place, or first and last date from now on. You see what happens to each coming date before you save. To end the group, set its last date.',
    note: 'For one date only (say, someone covers the lead), change that date under Coming dates instead.',
  },
  lead: {
    title: 'Lead therapist',
    body: 'The therapist who runs the group every week. They’re put on every new date and booked on the group’s Clockify project.',
  },
  lastDate: {
    title: 'Last date',
    body: 'The last day the group may run. Leave it empty while the group keeps going.',
  },
  affectedDates: {
    title: 'What changes on the coming dates',
    body: 'Every coming date this change touches, what happens to it, whether it’s booked in Clockify, and anything to check once it’s changed.',
  },
  comingDates: {
    title: 'Coming dates',
    body: 'The group’s dates from this week on. Change or remove one here without changing the others: a removed date isn’t made again.',
    note: 'A date that’s booked is locked. To have someone else lead one booked date, change the therapist of that session on Appointments: it shows here too.',
  },
  weeklyClients: {
    title: 'Clients',
    body: 'Everyone who comes every week. They’re put on every new date by themselves. Untick a date they miss.',
    note: 'New dates leave out clients who are away, on hold, discharged, or not started yet.',
  },
  eachWeek: {
    title: 'Each week',
    body: 'The service this client’s regular session is booked with, and the therapist or shared account it’s booked under, on every date of the group.',
  },
  leaveGroup: {
    title: 'Leaving the group',
    body: 'From this date on the client isn’t in the group. Earlier dates still show them.',
  },
  earlierDates: {
    title: 'Earlier dates',
    body: 'The group’s dates before this week, with who led and who came. They can’t be changed here.',
  },
  detailPage: {
    title: 'Program plan',
    body: 'Set up the program’s Clockify details, days, therapists and clients. Save your changes, then book everything to Clockify when ready.',
    note: 'Prepaid clients never create sessions in Clockify. Regular session clients get one billable session per ticked day.',
  },
  details: {
    title: 'Details',
    body: 'The shared Clockify project, service, tag and place used when booking therapists’ camp hours. Location and room also go on regular client sessions.',
    note: 'Once any therapist is booked, project, service and tag are locked until those sessions are deleted in Appointments.',
  },
  project: {
    title: 'Clockify project',
    body: 'The shared Clockify project that therapists’ camp hours are booked under.',
  },
  service: {
    title: 'Service',
    body: 'The Clockify task/service put on each therapist’s camp hour entry.',
  },
  tag: {
    title: 'Tag',
    body: 'The Clockify tag added to each therapist’s camp hour entry. Regular client sessions do not get this tag.',
  },
  location: {
    title: 'Location',
    body: 'Where the program takes place. Used for availability checks and added to booked Clockify entries.',
  },
  room: {
    title: 'Room',
    body: 'Optional room at the chosen location. Added to booked Clockify entries.',
  },
  daysAndTherapists: {
    title: 'Days and therapists',
    body: 'Each date the program runs, its start and end times, and which therapists work that day. Each therapist on a day becomes one Clockify entry when booked.',
    note: 'A day’s time and any booked therapist are locked once booked in Clockify.',
  },
  dayLabel: {
    title: 'Day label',
    body: 'An optional short note for that day (for example “Field trip” or “Half day”). Shown here only; not sent to Clockify.',
  },
  clients: {
    title: 'Clients',
    body: 'Everyone attending this program and which days they come. New clients start ticked on every day.',
  },
  billing: {
    title: 'Client billing',
    body: 'Choose how each client pays for this program. There is no default so nothing is billed by mistake.',
    options: [
      { value: 'prepaid', label: 'Prepaid', desc: 'Paid separately. Never creates or touches anything in Clockify.' },
      { value: 'session', label: 'Regular session', desc: 'Creates one billable session in Clockify on the client’s own project for each ticked day.' },
    ],
  },
  sessionDetails: {
    title: 'Regular session details',
    body: 'Pick the client’s service and therapist for each ticked day. Therapists already working that program day are listed first.',
  },
  bookInClockify: {
    title: 'Book in Clockify',
    body: 'Creates Clockify entries for all unbooked therapist days and all unbooked regular client sessions. Already-booked rows are skipped.',
    note: 'Requires Publish weeks and See billable status permissions.',
  },
  readOnlySchedule: {
    title: 'Program days',
    body: 'The dates, times, therapists and clients scheduled for this program.',
  },
} satisfies HelpMap;
