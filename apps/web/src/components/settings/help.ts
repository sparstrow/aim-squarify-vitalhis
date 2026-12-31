import type { HelpMap } from '@/components/help/types';

/** ⓘ help for Settings and its pages. */
export const SETTINGS_HELP = {
  areas: {
    title: 'Settings',
    body: 'Everything owners and admins set up for the clinic, in two areas: Organization (users, roles, sign-in security, the audit log and scheduled jobs) and Configuration (scheduling rules, holidays, cancellations, notifications, Clockify names and Ask VitalHIS). Click an area to switch, or search to find a page in either area.',
    note: 'You only see the pages your role can open.',
  },
  signIn: {
    title: 'Sign-in security',
    body: 'How long a sign-in lasts when nobody is using it. It protects client information on a computer someone has walked away from.',
    note: 'Owners and admins can change it, for everyone at once. Every change is in the audit log.',
  },
  idleSignOut: {
    title: 'Sign out after inactivity',
    body: 'After this long without moving the mouse, typing or touching the screen, everyone is signed out. They get a warning one minute before. Activity in one tab counts for all the tabs open in that browser. A shorter time is safer.',
    note: 'With a time set, a sign-in also ends after 12 hours. Off: there is no time limit, and only signing out or closing the browser ends it. Tabs already open follow a change within a few minutes.',
  },
  page: {
    title: 'Scheduling rules',
    body: 'Clinic-wide rules for booking, recurring sessions and drafts: which checks are on, how much notice is needed, how long proposals hold, and how therapist assistants attend.',
    note: 'Owners and admins can change them. Every change is in the audit log.',
  },
  features: {
    title: 'Features',
    body: 'Features that can be switched off until the clinic is ready to use them. Switching one off hides it and stops its warnings; nothing saved is deleted.',
  },
  whereTheyWork: {
    title: 'Where they work',
    body: 'The Where they work card on staff profiles, and the warnings when a session is in a setting (Clinic, In-home, Online, Community, School) the therapist doesn’t work in: in booking, the session form, calendars, recurring and draft sessions.',
    note: 'While off, settings already ticked are kept and come back when it’s switched on.',
  },
  siblingsTogether: {
    title: 'Keep siblings together',
    body: 'Linked brothers and sisters are picked up at the same time, so no child waits for the other and the family isn’t billed for waiting. Any services can fill the time, and they can arrive at different times.',
    note: 'Link siblings on a client’s profile. Warnings only; nothing is blocked.',
  },
  appointmentWarnings: {
    title: 'Appointment warnings',
    body: 'Which checks give a warning, in booking, the session form, calendars, drafts, recurring sessions, programs and the upcoming warnings on profiles. Switch one off if the clinic doesn’t work that way. None of them stops a save.',
    note: 'Double bookings (except on Group program accounts), approved time off, last days, paused services, full rooms and holidays are always checked. The Slot Finder and Recommend schedule still look for people who work then.',
  },
  checkHours: {
    title: 'Therapist’s hours',
    body: 'Warns when a session is outside the therapist’s weekly hours, or when they have no hours set to check against.',
    note: 'Hours are on the Availability tab of a staff profile.',
  },
  checkWorkLocation: {
    title: 'Where the therapist is',
    body: 'Warns when a session is at one location while the therapist’s hours at that time are at another.',
  },
  checkPendingTimeOff: {
    title: 'Time off waiting for approval',
    body: 'Warns about time off a therapist has asked for that nobody has approved or declined yet. Approved time off always gives a warning.',
  },
  checkClientAvailability: {
    title: 'When the client can come',
    body: 'Warns when a session is outside the times the client can come. Clients with no times set aren’t checked.',
    note: 'The times are on the Availability tab of a client profile.',
  },
  warningWeeks: {
    title: 'Upcoming warnings: weeks ahead',
    body: 'How many weeks of appointments the Upcoming appointment warnings on client and staff profiles look through, starting today.',
  },
  groupAccounts: {
    title: 'Group program accounts',
    body: 'When clients of a group program are booked under one shared account (the therapist who runs it is booked separately), put that account here. Any number of clients can then be booked under it at the same time without a double-booking warning, in booking, calendars, drafts, recurring sessions and the Slot Finder.',
    note: 'Only for shared accounts, not for a therapist who sees clients. The same client twice at one time is still flagged, and so is a client who is with someone else then.',
  },
  groupAccountRemove: {
    title: 'Taking an account off',
    body: 'The app checks this account like any therapist again, so sessions with different clients at the same time can show as double-booked. They stay as they are; find them with the Has warnings filter on Appointments and on Weekly recurring sessions.',
  },
  supervisionHours: {
    title: 'Supervision hours',
    body: 'How many hours of supervision a client should get each month, from the hours a week agreed for the discipline. A client’s profile shows this number next to the supervision recorded in Clockify that month. The first row that fits counts.',
    note: '“Up to 6” includes exactly 6 hours; “Under 3” doesn’t include 3. It’s only a count: supervision isn’t booked, and nobody is warned when it’s short. Which services are supervision is under Clockify names.',
  },
  timeWindows: {
    title: 'Limits and reminders',
    body: 'How far ahead the app looks, how early it reminds you, and how exact booked time has to be.',
  },
  goalToleranceMinutes: {
    title: 'Goal tolerance',
    body: 'How many minutes the booked time in a week may be over or under a client’s goal and still count as met. The same is allowed on the agreed session length.',
    note: 'Clockify times often drift by a minute or two.',
  },
  proposalCheckWeeks: {
    title: 'Proposal check weeks',
    body: 'How many weeks a proposed or recommended schedule is checked over, so time off, a last day or sessions already booked in those weeks count.',
  },
  resumeReminderDays: {
    title: 'Paused service reminder',
    body: 'How many days before a paused service is due back the reminder to confirm with the family appears.',
    note: 'Each pause is reminded once.',
  },
  leavingSoonDays: {
    title: 'Leaving soon',
    body: 'How many days before their last day a therapist counts as Leaving soon in the Staff page filter.',
  },
  hoursEndSoonDays: {
    title: 'Hours end soon',
    body: 'How many days before a therapist’s weekly hours run out the “Hours end” badge shows on the Staff page and their profile.',
  },
  autoSessionWeeks: {
    title: 'Weeks of sessions ahead',
    body: 'How many weeks ahead the Make sessions ahead job creates sessions from recurring sessions. It runs on the schedule set in Scheduled jobs.',
    note: 'Sessions on a clinic holiday are made as a holiday, not billed. It leaves out clients who haven’t started, have finished, or are on hold.',
  },
  travelGapMinutes: {
    title: 'Travel time between locations',
    body: 'How many minutes a therapist needs to get from one clinic location to another. When someone works at more than one location, a session at a different location than their nearest session that day, with less time than this between them, is flagged. It shows in booking, the session form, drafts, recurring sessions and the Slot Finder.',
    note: 'Set 0 to turn the travel warning off. Warnings only; nothing is blocked.',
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
    note: 'Capitals and punctuation don’t matter: “In-home” and “in home” are the same. Changes apply everywhere once you save them.',
  },
  assistantService: {
    title: 'Therapist assistant service',
    body: 'The exact name of the service a therapist assistant’s own session is booked as. The app uses it to tell assistant sessions apart from therapy sessions, and to warn when a client who needs an assistant has none.',
    note: 'If you rename this service in Clockify, change it here too.',
  },
  supervisionServices: {
    title: 'Supervision: services starting with',
    body: 'A supervising therapist comes in during a client’s session to observe, so the client has two therapists at once. For services that start with one of these, that isn’t shown as a double booking when the other session is the same therapy, such as ABA.',
    note: 'Two supervisors at once, or supervision during another therapy, still gives a warning. Empty: every second therapist does.',
  },
  cancellationServices: {
    title: 'Cancelled: services starting with',
    body: 'A session booked as a service whose name starts with one of these is a cancellation fee: the session was cancelled. Cancelled sessions don’t need cover, don’t count as booked time, and leave the therapist free.',
  },
  cancellationTags: {
    title: 'Cancelled: tags starting with',
    body: 'For older sessions logged before the Session Status field was added: a session with a tag that starts with one of these was cancelled (“Cancel” matches “Cancellation - 24hr Notice”). Separate names with commas.',
    note: 'Newer sessions use the Session Status field instead of tags.',
  },
  statusRules: {
    title: 'Session status',
    body: 'How the app reads Clockify’s Session Status field to tell which sessions went as planned, were cancelled, or still need confirming. Change these if your status names in Clockify are different.',
    note: 'Capitals and punctuation don’t matter. Put each name on its own line.',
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
  holidayStatus: {
    title: 'Holiday status',
    body: 'The exact Session Status name for sessions on a day the clinic is closed. Recurring sessions get it by themselves, and Settings → Holidays uses it to mark sessions booked earlier.',
    note: 'Must match a choice in Clockify’s Session Status field. If it doesn’t, nothing can be saved on a closed day and the mark button on Holidays tells you so.',
  },
  holidayTag: {
    title: 'Holiday tag',
    body: 'The exact name of the Clockify tag the app adds to sessions it saves on a day the clinic is closed, beside the holiday status.',
    note: 'If Clockify has no tag with this name, the sessions are saved without it.',
  },
  therapistOffStatus: {
    title: 'Therapist time off status',
    body: 'The exact Session Status name for a session its therapist is away for. It stays on the calendar, isn’t billed, and shows who covers it.',
    note: 'Must match a choice in Clockify’s Session Status field. If it doesn’t, sessions can’t be marked and the pop-up says so.',
  },
  therapistCancelStatuses: {
    title: 'Therapist cancelled: statuses starting with',
    body: 'The therapist, not the family, cancelled a session with one of these, so the client still needs someone: it asks for a decision, as during time off. When it was a covering session, the original one goes back to “Needs a decision”. Any other cancellation counts as the family’s.',
  },
  markTimeOffSessions: {
    title: 'Mark sessions during time off',
    body: 'Make sessions ahead, and publishing a week, also make the sessions of a therapist who is on approved time off. With this on, those get the status “Therapist time off”: not billed, and waiting for you to decide who covers them.',
    note: 'Off: they’re made as normal sessions with a warning. Time off still waiting for approval never marks anything; when it’s approved, a pop-up offers to.',
  },
  markClientAwaySessions: {
    title: 'Keep sessions while a client is away',
    body: 'With this on, a recurring session during a client’s time off still goes on the schedule, with the “Status with enough notice” from Cancellations: shown as cancelled, not billed, and the therapist is free. You see what was missed instead of a gap.',
    note: 'If the family told you with less notice than your policy asks, it goes on as a normal session with a warning, and you decide. Off: those sessions are left out.',
  },
  regularWeeks: {
    title: 'Regular without a recurring session',
    body: 'On a therapist’s Clients tab, a client with a recurring session is always regular. With this on, so is one who had a session with them in at least this many of the last 4 weeks. Regular clients are the ones offered for a switch when the therapist leaves or stops a service.',
    note: 'Coverage doesn’t count. A cancelled session does, and a week with a clinic closure isn’t held against anyone. Off: only recurring sessions count; leave it off while many therapists are away.',
  },
  sessionTypeRules: {
    title: 'Session type',
    body: 'Which option in Clockify’s Session Type field means Recurring (called Standing in Clockify), One-time and Coverage. The app saves the first match and reads any of them.',
    note: 'Change these only if the options in Clockify are renamed. If none match, a type can’t be picked here.',
  },
  coverageTags: {
    title: 'Coverage: tags',
    body: 'Sessions with one of these tags, and nothing in the Session Type field, count as coverage. For sessions from before the field. The app never adds these tags.',
  },
  therapyRules: {
    title: 'Therapies',
    body: 'Words in a discipline’s or service’s name that say which therapy it is. Used by the session days set on a client (stack therapies on one day, or OT and speech apart from ABA) to warn when a session breaks it.',
    note: 'The discipline is read first, then the service name. Whole words only: “OT” doesn’t match “Other”.',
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
  cancellations: {
    title: 'Cancellations',
    body: 'Controls whether changing a session’s status in VitalHIS automatically updates billing and switches to a cancellation fee service. Off by default.',
    note: 'Only applies to status changes made in VitalHIS. Changes made directly in Clockify never trigger it, and booking a new session never applies it.',
  },
  statusBillingEnabled: {
    title: 'Set billing from the session status',
    body: 'When turned on, changing a session’s status in the edit or bulk-edit form applies the rules on this page to whether the session is billed and which service it uses. Booking a new session never applies them.',
    note: 'While off, you can still edit and save the rules on this page, but nothing runs until you switch this on. Changes made directly in Clockify never trigger it.',
  },
  cancellationStatuses: {
    title: 'What each status does',
    body: 'Groups Clockify Session Status names by what they do to billing. Matching checks the start of the status name and ignores capitals and punctuation.',
    note: 'Put each name on its own line. Changing back to a normal status restores the original service and billing.',
  },
  notBilledStatuses: {
    title: 'Not billed: statuses starting with',
    body: 'Sessions changed to one of these statuses are marked non-billable while keeping their original service (for example, more than 24 hours’ notice or therapist cancellation). Put each name on its own line.',
  },
  lateFeeStatuses: {
    title: 'Late cancellation: statuses starting with',
    body: 'Sessions changed to one of these statuses (such as less than 24 hours’ notice or No Show) are saved as free if the client has one left this month; otherwise they are billed with the matching cancellation fee service.',
    note: 'A session that wasn’t billed to begin with stays non-billable and doesn’t use a free cancellation.',
  },
  latePercent: {
    title: 'Late cancellation charge',
    body: 'What a late cancellation costs, as a percentage of the service’s normal price. At 50, a 3-hour session at $60 an hour costs $90 instead of $180. It’s the same for every service (0 to 100). VitalHIS uses it in the amounts it works out itself (Amounts check), also while the cancellation policy is off.',
    note: 'Until the clinic leaves Clockify, the real charge is the price of the Cancellation Fee service there. If you change one, change the other, or the Amounts check shows a difference.',
  },
  freeCancellations: {
    title: 'Free cancellations',
    body: 'How many late cancellations each client gets without charge per calendar month (in the clinic’s time zone), and which status they are saved under.',
  },
  freePerMonth: {
    title: 'Free cancellations per month',
    body: 'How many free late cancellations a client gets in a calendar month (0 to 31). Set to 0 to apply the cancellation fee on every late cancellation.',
  },
  freeCovers: {
    title: 'One free cancellation covers',
    body: 'Whether one free cancellation covers every late cancellation for that client on the same day, or only one session.',
    options: [
      { value: 'day', label: 'The whole day', desc: 'All late cancellations for the client on the same day count as one free cancellation.' },
      { value: 'session', label: 'One session', desc: 'Each free late cancellation counts toward the monthly limit on its own.' },
    ],
  },
  freeStatus: {
    title: 'Free cancellation status',
    body: 'The exact Clockify Session Status name saved when a late cancellation is covered as free (for example, “Free Emergency Cancellation”).',
    note: 'Must match a choice in Clockify’s Session Status field. Picking this status by hand still saves it as not billed, and warns if the client has already used their free cancellations for the month.',
  },
  clientCancellations: {
    title: 'Client cancellations',
    body: 'When a client pauses or ends one service, their booked sessions for it can be cancelled for them in one step. These settings decide what counts as enough notice and which Session Status each session is saved as.',
    note: 'Sessions that start sooner than the notice are late cancellations: the late cancellation rules decide whether they’re free or billed a fee, and they’re only cancelled if you tick the box.',
  },
  noticeHours: {
    title: 'Notice needed (hours)',
    body: 'How many hours before a session a cancellation counts as having enough notice. Sessions that start sooner than this are late cancellations. The clinic’s policy is 24; it can be 1 to 168.',
  },
  clientCancelStatus: {
    title: 'Status with enough notice',
    body: 'The exact Clockify Session Status name saved on a session cancelled with enough notice (for example, “Cancellation - More than 24hr Notice (Non-Billable)”).',
    note: 'Must match a choice in Clockify’s Session Status field.',
  },
  clientLateStatus: {
    title: 'Status with short notice',
    body: 'The exact Clockify Session Status name saved on a session cancelled inside the notice hours (for example, “Cancellation - Less than 24hr Notice (Billable)”). The late-cancellation rules then decide whether it is free or billed a fee.',
    note: 'Must match a choice in Clockify’s Session Status field.',
  },
  invoicing: {
    title: 'Invoices',
    body: 'What client invoices say, when they’re due, and which sessions stay off them. The invoices themselves are on the Invoices page.',
  },
  invoiceBasics: {
    title: 'Every invoice',
    body: 'The title, due date and rounding used for each new draft. Invoices already made keep what they say.',
  },
  invoiceTitle: {
    title: 'Title',
    body: 'The heading families see in Square, for example “ABA Therapy Week of March 23 2026”. {group} becomes ABA, OT and so on, and {date} the week’s Monday.',
    note: 'VitalHIS uses the title to notice an invoice that is already in Square. While the local invoicing app is still in use, keep both titles the same.',
  },
  invoiceFeeTitle: {
    title: 'Title for late cancellation fees',
    body: 'Late cancellations and no-shows go on their own invoice with this title. Its lines always say they are a fee, because no therapy took place. {date} becomes the week’s Monday.',
  },
  invoiceDueDays: {
    title: 'Days until it’s due',
    body: 'Counted from the day the draft is made; 0 means due the same day. If a draft is sent after its due date, the date is counted again from the day it’s sent.',
  },
  invoiceRounding: {
    title: 'Round time to',
    body: 'Each session’s time is rounded to the nearest step on the invoice. At 15 minutes, 1 h 5 min is billed as 1 h. The session keeps its real time.',
  },
  invoiceSkip: {
    title: 'What is billed',
    body: 'The Session Status decides whether a session goes on an invoice. Tags only count for older sessions that have no status.',
  },
  invoiceStatuses: {
    title: 'By Session Status',
    body: 'A session is billed, charged as a cancellation fee, or left off by its status. To be confirmed ones wait under “Review first” on the Invoices page. So does a session whose status doesn’t match its tag or service, and one with a status that isn’t listed here.',
    note: 'The free emergency cancellation is a status too, so it’s never billed. The lists are on Settings → Cancellations and Clockify names.',
  },
  invoiceSkipTags: {
    title: 'Tags on sessions without a status',
    body: 'An older session without a Session Status is left off when it has one of these tags. When it does have a status, a tag from this list that disagrees puts the session under “Review first”. One name on each line, exactly as in Clockify.',
  },
  invoiceSkipServices: {
    title: 'Services never billed',
    body: 'Sessions of these services are listed under “Not on an invoice”, even when they’re marked billable. One name on each line, exactly as in Clockify.',
  },
  invoiceGroups: {
    title: 'Invoice groups',
    body: 'Which services go together on one invoice, and what each is called there. A client with ABA and OT gets two invoices a week. A service in no group can’t be invoiced.',
  },
  invoiceDescription: {
    title: 'Text on the invoice',
    body: 'Printed on every invoice of this group, such as the supervisor’s name and registration number that insurance and funding ask for.',
  },
  cancellationFees: {
    title: 'Cancellation fee services',
    body: 'Maps each therapy service to the cancellation fee service that replaces it when a late cancellation is billed. The 50% rate lives on that fee service in Clockify.',
    note: 'Matches the start of the service name (longest match wins; capitals and punctuation don’t matter). If a client has no matching fee service, billing stays as it is.',
  },
  holidays: {
    title: 'Holidays',
    body: 'One list of the days, or parts of a day, the clinic or a location is closed. Recurring sessions then go on the schedule with the holiday status and tag, not billed, so everyone can see them. Nothing else is booked, moved or published in a closed time, the Slot Finder leaves the day out, and the calendar marks it.',
    note: 'Needs the Edit locations permission. Changes apply straight away and are recorded in the audit log.',
  },
  holidaysCard: {
    title: 'Closed days',
    body: 'Upcoming closures are listed by their next date; past ones stay collapsed under Over. Sessions booked before a holiday was added are never changed automatically.',
  },
  holidayWhere: {
    title: 'Where',
    body: 'Whole clinic closes every session, including in-home and online ones. Picking one location only closes sessions at that location and leaves the rest open.',
  },
  holidayAllDay: {
    title: 'Closed all day',
    body: 'On closes the whole day. Turn it off for a half day or partial closure (such as closing from 1:00 PM to the end of the day).',
  },
  holidayRepeats: {
    title: 'Every year',
    body: 'Repeats on the same date every year starting from the date you entered. A Feb 29 holiday only falls in leap years.',
  },
  holidayMark: {
    title: 'Mark booked sessions',
    body: 'Changes the Session Status in Clockify of every non-cancelled session still booked on this holiday’s next date. If the cancellation policy is on, billing follows it.',
    note: 'Needs the Edit sessions permission.',
  },
} satisfies HelpMap;
