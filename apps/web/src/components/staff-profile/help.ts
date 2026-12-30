import type { HelpMap } from '@/components/help/types';

/** ⓘ help for staff profiles, availability, time off and app access. */
export const STAFF_HELP = {
  staffList: {
    title: 'Staff',
    body: 'Everyone who logs sessions in Clockify, with the services they offer and their app access. Click a row for their details, or double-click it to open their profile. With Cards, tap a card.',
    note: 'Names follow Clockify. Whether someone is active is set here.',
  },
  layoutView: {
    title: 'Cards and List views',
    body: 'List is the table, with columns you can sort, pick and bulk-edit. Cards shows one card per person, easy to tap on a phone. Your choice is remembered on this device.',
  },
  timeOffPage: {
    title: 'Time off',
    body: 'Therapists ask for time off here, and the scheduling team approves or declines it. Approved time off shows on the calendars and warns when booking sessions then. New weekly hours are sent and approved here too, and count only once approved.',
    note: 'Time off added on a staff profile is approved straight away.',
  },
  teamRequestsTab: {
    title: 'Team requests',
    body: 'Time off and new hours your team asked for. Approve them to put them on the calendars.',
  },
  myTimeOffTab: {
    title: 'My time off',
    body: 'Ask for your own time off or send new hours, and see what was decided.',
  },
  profile: {
    title: 'Staff profile',
    body: 'Everything about one team member: their details, the sessions they’re booked for, the hours they can work, the services they offer, time off and app access.',
    note: 'Anyone who can see staff can open it; changing it needs permission to edit staff.',
  },
  switcher: {
    title: 'Switch staff member',
    body: 'The name of the person you are looking at. Click it to search for someone else and open their profile here, on the same tab.',
    note: 'The icon beside a name in the list opens that profile in a new browser tab.',
  },
  hoursBadge: {
    title: 'Hours badge',
    body: 'Appears when the weekly hours on the Availability tab are running out or haven’t started: for example “Hours end Dec 31” or “No hours after Nov 30”. How soon it shows is in Settings → Scheduling rules. Add another schedule to clear it.',
    note: 'Only shown for active staff who have had hours set.',
  },
  clinicStart: {
    title: 'At the clinic',
    body: 'How long they have worked at the clinic, from the date they joined. That date is also their first day with clients: sessions before it are flagged.',
  },
  experience: {
    title: 'Experience',
    body: 'Years since their career started, worked out from the career start date, so it goes up on its own each year.',
  },
  appAccount: {
    title: 'App account',
    body: 'The VitalHIS sign-in linked to this person. A linked account with the Staff role sees only this person’s sessions.',
    note: 'Link or unlink it from the Staff list, if you can manage accounts. Owner accounts need an owner.',
  },
  locations: {
    title: 'Locations',
    body: 'The places they have weekly hours at, with the primary location first. Edit them on the Availability tab.',
  },
  fullName: {
    title: 'Full name',
    body: 'Their full name, for letters, invoices and the team. The name at the top follows Clockify and changes there; the full name is kept here only.',
  },
  details: {
    title: 'Edit details',
    body: 'Full name, job title, when they joined, career start, last day, booking status and a note for the team. These show at the top of the profile and drive warnings on the calendars and the booking form.',
  },
  joined: {
    title: 'Joined the clinic',
    body: 'Their first day with clients. Sessions before this date are flagged on the calendars and in the booking list. A date in the future shows a “Starts …” badge.',
  },
  lastDayChanges: {
    title: 'What a last day changes',
    body: 'When a last day is saved, booking changes from Open to No new clients (other booking settings are left alone). The day after the last day, the app sets them to inactive and Not bookable, turns their app account off and sends owners and admins a notification. A last day that has already passed does all of that as soon as you save. Owner accounts are never turned off.',
    note: 'Turned back on by hand, they stay on. Saving a different last day starts it again.',
  },
  lastDay: {
    title: 'Last day',
    body: 'Set this only if they’re leaving. Saving it changes booking from Open to No new clients. After this date the calendars show their days as “Left”, sessions booked for them are flagged, and the app sets them to inactive and Not bookable and turns their app account off. A date already past does this when you save.',
    note: 'Can’t be before the day they joined. If they have an app account, only someone who can change that account can enter it.',
  },
  missing: {
    title: 'Missing information',
    body: 'What scheduling needs to know about this person and nobody has filled in yet. Each gap turns off a check or leaves them out of something, so filling it in can change what the app suggests and warns about.',
    note: 'Open their profile: the same list is on Overview, and clicking an item takes you to where it’s filled in. Nothing counts as missing for people who are inactive, Not bookable or past their last day.',
  },
  availabilityDays: {
    title: 'Availability',
    body: 'The weekdays they have working hours on, from their schedule in effect today, or the next one to start. “Not set” means they have no hours, or the ones they had have ended.',
    note: 'The hours themselves are on the Availability tab of their profile.',
  },
  whereTheyWork: {
    title: 'Where they work',
    body: 'The settings this person works in, and the locations their hours are at. Booking, the session form and the calendars warn when a session is in a setting they don’t work in.',
    note: 'Settings are edited here; locations come from their hours on the Availability tab.',
  },
  workSettings: {
    title: 'Settings',
    body: 'Clinic, In-home, Online, Community or School. A session’s setting comes from its service name (for example “ABA Direct - In home”) or a Community or School tag. A session in a setting that isn’t ticked here gets a warning and a red outline.',
    note: 'With none ticked, nothing is checked. It’s a warning only: booking is never blocked.',
  },
  weekHours: {
    title: 'Weekly hours goal',
    body: 'The least and the most hours a week this person should be booked for, for example 20–30 h. Their booked hours this week are shown against it here and under their name in the Staff week view: a tick inside the range, “under” below it and “over” above it.',
    note: 'Leave either end empty for no limit, or both to remove the goal. It’s a guide only: booking is never blocked. Changing it needs permission to edit staff.',
  },
  booking: {
    title: 'Booking',
    body: 'Whether this person can be booked for sessions. An inactive person is always Not bookable: it changes on its own when they’re set to inactive, and can’t be changed until they’re active again.',
    options: [
      { value: 'open', label: 'Open', desc: 'Can be booked with any client.' },
      { value: 'no_new_clients', label: 'No new clients', desc: 'Keeps their current clients. Booking a client they have never seen shows a warning.' },
      { value: 'not_bookable', label: 'Not bookable', desc: 'Doesn’t take sessions (e.g. supervisors). Left out of the booking form’s therapist list unless you search by name.' },
    ],
  },
  statusNote: {
    title: 'Status note',
    body: 'A short note for the team, shown under their job title, such as when a hand-over is due.',
    note: 'Never add health details. It isn’t recorded in the audit log.',
  },
  experienceInput: {
    title: 'Experience',
    body: 'Enter either the year (and month, if known) their career started, or their years of experience. Either way the start is stored, so the years keep counting up on their own.',
  },
  schedules: {
    title: 'Dated schedules',
    body: 'A set of weekly hours that applies between two dates. Use a new schedule when hours change for a term or season. Schedules for one person can’t overlap in dates; an empty date means no limit.',
    note: 'CURRENT marks the one that covers today.',
  },
  hoursCard: {
    title: 'Hours by location',
    body: 'One card per location, plus “Any location” for hours not tied to a place. Hours can’t overlap on the same day, even at different locations. A session at a place the hours don’t name is flagged “Works at … then”.',
  },
  primaryLocation: {
    title: 'Primary location',
    body: 'Their main place of work. When booking a session for them, the location is filled in from their hours that day, or from this one if the hours don’t say. A person has one primary location, and they must have hours there or at any location.',
  },
  anyLocation: {
    title: 'Any location',
    body: 'Hours that aren’t tied to one place. They match sessions at every location, so those sessions are never flagged for the wrong place.',
  },
  preferredLocation: {
    title: 'Preferred location',
    body: 'For someone who can work at any location but would rather be at one. Booking a session for them fills in this location. You can still book them at another one, without a warning.',
  },
  hoursOutside: {
    title: 'Sessions outside these hours',
    body: 'Sessions still to come that fit this person’s hours before, and won’t after you save. Saving changes only the hours. The sessions are listed under Upcoming appointment warnings, and recurring sessions show the warning in the client’s agreed schedule.',
    note: 'Sessions that were already outside their hours aren’t listed again.',
  },
  oneLocationPerDay: {
    title: 'One location per day',
    body: 'On: this person prefers to work at one location on a given day, so a session at a different location than another of their sessions that day is flagged. Off: they can move between locations, and a session closer than the clinic’s travel time (Settings) to one at another location is flagged.',
    note: 'Warnings only; nothing is blocked.',
  },
  scheduleDates: {
    title: 'Schedule dates',
    body: 'The first and last day these hours apply to. Leave a date empty for no limit. The dates can’t overlap another schedule for the same person.',
  },
  sameHoursOn: {
    title: 'Same hours on',
    body: 'Copy the hours you’re entering to other days of the week at the same time.',
  },
  addLocation: {
    title: 'Add a location',
    body: 'Locations come from the location field on Clockify sessions from the last year. Pick “Any location” for hours that aren’t tied to one place.',
  },
  services: {
    title: 'Services offered',
    body: 'The client services this person provides, kept by hand. Pickers list only these, and a session for another service, or outside its dates, gets a warning. When a session is booked for one that isn’t here, a notification asks whether to add it or ignore it as a one-off.',
    note: 'Kept in VitalHIS only: Clockify isn’t changed, and sessions never change this list. Only people who can edit staff can change it. The number under each one shows how much it’s used.',
  },
  serviceDates: {
    title: 'First and last day',
    body: 'When they offer this service, both days included. Leave one empty for no limit. Set a last day when they stop, rather than removing the service, so it stays here as Ended. Remove one only when it’s here by mistake.',
  },
  serviceHandOver: {
    title: 'Clients who need someone else',
    body: 'Clients with a recurring session with this person for a service they’re stopping, or who have only them for it. Switch hands them to another therapist from the day after. Clients they only covered aren’t listed.',
    note: 'You can do it later from the Clients tab.',
  },
  servicesOutside: {
    title: 'Sessions for a service they won’t offer then',
    body: 'Sessions still to come for a service this person offers now, and won’t on that day after you save. Saving changes only their services. The sessions are listed under Upcoming appointment warnings, and recurring sessions show the warning in the client’s agreed schedule.',
    note: 'Sessions already outside their services aren’t listed again.',
  },
  upcomingTimeOff: {
    title: 'Upcoming time off',
    body: 'Approved time off that’s coming up, and requests still waiting for a decision.',
  },
  availablePerWeek: {
    title: 'Available per week',
    body: 'Total weekly hours in the schedule that applies today. It’s what they can work, not what’s booked.',
  },
  timeOffWaiting: {
    title: 'Waiting for approval',
    body: 'Time off that hasn’t been approved yet: requests therapists sent, and ones the scheduling team added while they check with the owner. Approve it when the owner says yes, or decline it when they say no. Until then it shows on the calendars as an amber dashed “Time off requested”, so you can check before booking those days.',
    note: 'Only the scheduling team (and owners and admins) can decide.',
  },
  timeOffUpcoming: {
    title: 'Now and upcoming',
    body: 'Approved time off that is happening now or still to come. These show on the calendars as “Time off”.',
  },
  timeOffPast: {
    title: 'Past and declined',
    body: 'Approved time off that has finished, and requests that were declined. Declined requests don’t show on the calendars.',
  },
  timeOffStatus: {
    title: 'Waiting for approval',
    body: '“Waiting for approval” means the request hasn’t been decided yet. “Declined” means it was turned down and doesn’t show on the calendars. Approved time off has no badge.',
  },
  bookedSessions: {
    title: 'Sessions booked then',
    body: 'How many of this person’s sessions in Clockify fall during this time off (only inside the time blocks, for part of a day), and what was decided for them: “2 sessions to decide, 3 covered, 1 not covered”. Not covered means the family didn’t want cover, or the session was cancelled. Find cover lists who could take each one still to decide.',
    note: 'Not shown on declined time off.',
  },
  awayNow: {
    title: 'Away now',
    body: 'Approved time off that covers today. For part of a day, it shows only while the current time is inside one of the time blocks.',
  },
  timeOffType: {
    title: 'Type',
    body: 'Why they’re away: vacation, sick leave, personal, training or other. Calendars only show that the person is away, not the type.',
  },
  partOfDay: {
    title: 'Part of the day',
    body: 'Available when the first and last day are the same. Enter one or more time blocks, such as off 9–11 AM and after 2 PM; turn on “Until end of day” for the last To. Up to 8 blocks that can’t overlap.',
  },
  shortNotice: {
    title: 'Short notice',
    body: 'It was asked for fewer days before its first day than the clinic’s notice days (Settings, usually 14). Counted from the Asked on date. A reminder only: it can still be approved.',
  },
  requestedOn: {
    title: 'Asked on',
    body: 'The day the therapist asked for this time off, for example the date of their email. The notice is counted from it, so enter the real date when you add it later. It can’t be after today.',
  },
  approvedOn: {
    title: 'Approved on',
    body: 'The day the owner said yes, for example the date of their email. Optional: left empty, it’s the day it was approved in the app. It can’t be after today or before it was asked for.',
  },
  backToWaiting: {
    title: 'Move back to waiting',
    body: 'Approved or declined something by mistake? Move it back to waiting for approval, then decide again. Its approval date is cleared.',
  },
  ownerApproval: {
    title: 'Owner’s approval',
    body: '“Waiting for approval” while you check with the owner: it shows on the calendars as requested, and you approve or decline it here later. “Already approved” when the owner has said yes.',
  },
  timeOffNote: {
    title: 'Note',
    body: 'A short message for the clinic, such as who is covering. It shows on the entry in the list.',
    note: 'Never add health details. It isn’t recorded in the audit log.',
  },
  access: {
    title: 'App access',
    body: 'Lets this person sign in to VitalHIS. Invite them by email and choose a role; the role decides what they can see and change. You can change the role or turn the account off at any time.',
    note: 'Only owners and admins can see or change access.',
  },
  accessRole: {
    title: 'Role',
    body: 'What this account can see and do in VitalHIS. “What each role can do” lists the details.',
    note: 'Only an owner can change an Owner account, and you can’t change your own. You can only give a role whose access you have yourself.',
  },
  accessStatus: {
    title: 'Account status',
    body: '“Active” can sign in. “Turned off” can’t sign in but keeps its history and can be turned back on.',
  },
  savedEmail: {
    title: 'Saved email',
    body: 'Their email, kept here so you can invite them later. Saving it sends nothing; “Invite now” starts with it filled in. Sending an invite saves its address here too.',
    note: 'Only owners and admins can see or change it.',
  },
  inviteRole: {
    title: 'Access',
    body: 'The role this person gets when they accept the invite. It decides what they can see and change. You can change it later.',
  },
  paneSessions: {
    title: 'Recent and upcoming sessions',
    body: 'The next few booked sessions and the latest ones synced from Clockify, with client and service.',
    note: 'Viewing these is recorded in the audit log.',
  },
  requests: {
    title: 'Requests',
    body: 'Time off requested by therapists. Approve one to put it on the calendars, or decline it. The therapist sees the decision on their own Time off page.',
    note: 'The number on Team in the menu shows how many are waiting. Only the scheduling team (and owners and admins) can decide.',
  },
  decided: {
    title: 'Decided recently',
    body: 'Requests approved or declined in the last 60 days, with who decided. Older ones drop off this list.',
  },
  myTimeOff: {
    title: 'My time off',
    body: 'Your own time off requests. A request waits for the scheduling team; you can withdraw it until it’s decided. Once approved it shows on the calendars.',
    note: 'Your account has to be linked to your name on the Staff page.',
  },
  requestFor: {
    title: 'For',
    body: 'Which of your linked Clockify names the request is for. Choose it if you have more than one.',
  },
  export: {
    title: 'Export staff',
    body: 'Downloads the staff list as an Excel (.xlsx) file with the columns currently shown on screen, in the same order. Export the selected rows or everyone matching your current filters.',
    note: 'Every download is recorded in the audit log against your account. Needs the “Export to Excel” permission.',
  },
} satisfies HelpMap;
