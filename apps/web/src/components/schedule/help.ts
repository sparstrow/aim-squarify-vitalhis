import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the scheduling assistant (agreed schedule, goals, standing sessions). */
export const SCHEDULE_HELP = {
  repeats: {
    title: 'Repeats',
    body: 'Every week, or every 2 weeks. In the weeks it’s off, nothing is made or drafted and the therapist is free at that time, so another client can have the weeks between.',
  },
  firstSession: {
    title: 'First session',
    body: 'Decides which weeks it’s on: this date, then every second week. If you change its day or time later, it stays on the same weeks.',
  },
  offWeeks: {
    title: 'Planned in the weeks off',
    body: 'These were made while the session came in those weeks too. Delete the ones the client isn’t coming to. Ones you keep stay booked, and get a warning until someone cancels or deletes them.',
    note: 'To charge for a late cancellation, keep the session and cancel it on the calendar instead.',
  },
  recurringLayout: {
    title: 'List or Calendar',
    body: 'The same recurring sessions as a list, or as a usual week with a column for each weekday. It has no dates: one that comes every 2 weeks says so. Click a session for its details.',
  },
  recurringViews: {
    title: 'List, By therapist or By client',
    body: 'The same recurring sessions as a list, or as the clinic’s usual week with a column for each weekday: a row for each therapist, or a row for each client. The week has no dates: it’s what every week should look like. Click a session for its details.',
    note: 'Key says what the colours and the red outline mean. This browser remembers what you picked.',
  },
  recurringOutline: {
    title: 'Something to check',
    body: 'A red outline means the recurring session has a warning, such as outside the therapist’s hours or clashing with another recurring session. Click it to see why. It’s a flag only; the session still stands.',
  },
  personRecurring: {
    title: 'Their usual week',
    body: 'The recurring sessions that still have a date to come, and what they add up to in a week (one every 2 weeks counts for half). Ones that start later are counted apart. Click one to see it, change it or remove it.',
    note: 'Kept in VitalHIS only. What is actually booked on a date is under Booked sessions.',
  },
  recurringHours: {
    title: 'Their working hours',
    body: 'Hatched time is outside their weekly hours; the hours and location are written under each day. It shows the hours in effect today, or the next ones to start. Time off isn’t shown, as this week has no dates.',
    note: 'Change the hours on the Availability tab.',
  },
  therapistRecurring: {
    title: 'Recurring sessions',
    body: 'The weekly sessions this therapist is normally booked for. Calendar is their usual week, one column per weekday with no dates: hatched time is outside their weekly hours, and a red outline is something to check. List shows the same ones day by day, with what to check written out.',
  },
  clientRecurring: {
    title: 'Weekly recurring sessions',
    body: 'The regular weekly sessions that deliver the goal: day, time, therapist, length and place. Calendar is their usual week, one column per weekday with no dates, where a red outline is something to check. List shows the same ones with what to check written out, and the past ones.',
    note: 'Each one is checked on its next date against the therapist’s hours, location, last day, booking status and other recurring sessions. Problems are warnings; they never stop a save.',
  },
  therapistByService: {
    title: 'Therapist',
    body: 'Once a service is picked, only the therapists who offer it are listed (their Services offered on the Staff page). To pick someone else, such as a cover therapist, press Show all therapists at the bottom of the list.',
  },
  agreedSchedule: {
    title: 'Agreed schedule',
    body: 'What was agreed with the family when the client started: how much therapy they get each week, and the regular weekly sessions that deliver it. Weekly drafts will be built from it.',
    note: 'Kept in VitalHIS only. Needs the “Plan schedules” permission.',
  },
  weeklyGoals: {
    title: 'Goal',
    body: 'The therapy agreed with the family for a discipline, in hours or sessions, a week or every 2 weeks, and the session length (e.g. 6 h as 2 h × 3). They can split it between the clinic, home and online: all of those sessions count. Supervision and assessments don’t. The week views tick each goal against what is booked that week. A goal for every 2 weeks counts both of its weeks, so the week with no session isn’t short.',
    note: 'To change a goal from a date (a renewal), add a new goal from that date: the old one ends the day before.',
  },
  standingSessions: {
    title: 'Weekly recurring sessions',
    body: 'The regular weekly sessions that deliver the goal: day, time, therapist, length and place. Each week’s draft will start from these, so a week only needs fixing for time off and cancellations.',
    note: 'Each one is checked on its next date against the therapist’s hours, location, last day, booking status and other recurring sessions. Problems are warnings; they never stop a save.',
  },
  pastStanding: {
    title: 'Show past',
    body: 'Past recurring sessions have no date left before they end. They’re hidden to keep the list short. Switch this on to see them under the current ones, greyed out and marked Past.',
  },
  tally: {
    title: 'Recurring sessions vs. goal',
    body: 'What the recurring sessions for this service add up to, compared with the goal. One that comes every 2 weeks counts for half a week. ✓ means they meet it; “4 of 6 h” means more sessions are needed; amber means over.',
  },
  draftMode: {
    title: 'Draft',
    body: 'Shows this week’s draft on top of what’s already in Clockify, so the week can be planned before it’s booked. Draft sessions have a dashed blue outline; click one to change or remove it, or drag it to another time.',
    note: 'Only people who can plan schedules see drafts. Therapists never do.',
  },
  draftWeek: {
    title: 'Draft week',
    body: 'A plan for this week (Monday to Sunday), kept in VitalHIS until it’s published to Clockify. Start it from the recurring sessions, then fix the week for time off, cancellations and make-ups.',
    note: 'Goal ticks and therapists’ hours count draft sessions together with those already in Clockify.',
  },
  draftWeekPerson: {
    title: 'Draft week',
    body: 'This person’s sessions in the week’s draft. The draft is one plan for the whole clinic, kept in VitalHIS until it’s published to Clockify; here you see and change only their part.',
    note: 'You can publish this person’s sessions on their own, also while the rest of the week is still being planned. Marking the week ready, publishing it all and discarding it are in the Calendar’s Staff and Client views, because they affect everyone.',
  },
  recommend: {
    title: 'Recommend',
    body: 'Works out up to three ways to fix this week’s draft. The recurring sessions agreed with families and therapists come first: missing ones are added, and what is in their way moves. Then it looks at sessions with a problem and at clients short of their weekly goal. It uses the same checks as the warnings. You see every change and the reason first.',
    note: 'It changes the draft only. Undo recommendation, in this bar, puts the draft back in one click. It can only suggest therapists whose hours and services are filled in, and other times only when it knows when the client can come.',
  },
  recommendLeft: {
    title: 'Still to check',
    body: 'What this option doesn’t solve, and why. These need a person: for example, asking the family, approving time off, or filling in when the client can come. A session that only doesn’t suit siblings’ pick-up or therapy days is always listed here, and keeps its warning.',
  },
  publishOneByOne: {
    title: 'Publish one by one',
    body: 'Everyone who still has sessions in this week’s draft, by therapist or by client. Publishing someone creates only their sessions in Clockify; the week doesn’t have to be marked ready first.',
    note: 'A session has a client and a therapist, so publishing a therapist also publishes those sessions for their clients. Nothing is created twice.',
  },
  addMissing: {
    title: 'Add missing recurring',
    body: 'Adds the recurring sessions this week’s draft doesn’t have yet, such as people you left out when you started it, or a recurring session added since. On a profile it adds only that person’s.',
    note: 'On a profile, this also brings back recurring sessions you removed from this draft. In the whole clinic’s draft they stay removed, and the message says how many.',
  },
  newDraft: {
    title: 'New draft',
    body: 'Where the week’s draft starts from. Usually the recurring sessions; you can also copy last week’s sessions from Clockify, copy another draft, or start empty.',
    options: [
      { value: 'standing', label: 'From recurring sessions', desc: 'Each client’s regular weekly sessions in effect that week.' },
      { value: 'last_week', label: 'Copy of last week', desc: 'Last week’s client sessions in Clockify, moved a week later.' },
      { value: 'draft', label: 'Copy of an earlier draft', desc: 'Another draft week’s sessions, on the same days and times.' },
      { value: 'empty', label: 'Empty', desc: 'Nothing to start with.' },
    ],
    note: 'A session that’s already in Clockify that week (same client, therapist, service and start, e.g. from a weekly series) isn’t drafted again. In a copy, one-time sessions are left out, and coverage goes back to the therapist who was covered. While a week is a draft, Make sessions ahead leaves booking it to you, for everyone.',
  },
  onlyDrafts: {
    title: 'Only draft sessions',
    body: 'Hides the sessions already in Clockify, so only what’s still to be booked shows.',
  },
  draftSession: {
    title: 'Draft session',
    body: 'One session in this week’s draft: client, service, therapist, day, time, length and place. It isn’t in Clockify yet.',
  },
  draftStatus: {
    title: 'Status when published',
    body: 'The clinic is closed or somebody is away then, so the session gets this Session Status by itself when the week is published. It’s worked out from the holidays and the time off, so it changes if those do.',
    note: 'A therapist’s time off counts once it’s approved. A client’s counts when the family told you with enough notice for your cancellation policy.',
  },
  draftChecks: {
    title: 'To check',
    body: 'Each draft session is checked like a booking: the therapist’s hours, location, time off, first and last day and booking status; other sessions the therapist or client already has then (in the draft or in Clockify); and whether the room has space. Sessions with a problem get a red outline; hover one to see why.',
    note: 'Checked every time the week is opened, so time off approved later shows straight away. Click the count to show only those sessions. Warnings never stop a save. Publishing leaves out sessions on a closed day that aren’t recurring, after the client’s last day, or while the client is on hold.',
  },
  clientTimeOff: {
    title: 'Time off',
    body: 'Days, or part of one day, the family says the client is away. Their recurring sessions then still go on the schedule, as cancelled by the client and not billed, the week views show the client as Away, and a goal that week reads Away instead of short.',
    note: 'Told with less notice than your cancellation policy asks? Then the session stays as usual with a warning, so you decide if it’s a late cancellation. Settings can leave these sessions out instead.',
  },
  clientOffOnTime: {
    title: 'Enough notice',
    body: 'Sessions booked in Clockify while the client is away, far enough ahead that nothing is charged. Ticked ones are cancelled for the client and stay on the calendar, shown as cancelled.',
    note: 'Untick a session that is going ahead anyway. The hours of notice and the status are set in Settings, under Cancellations.',
  },
  clientOffLate: {
    title: 'Short notice',
    body: 'These start so soon that cancelling is a late cancellation, which your policy may bill. That’s why they aren’t ticked for you: tick the ones the family agreed to.',
  },
  clientOffRestore: {
    title: 'Back to normal',
    body: 'These sessions were cancelled for the client on days they won’t be away any more. Ticked ones are booked again as they were, billing included.',
    note: 'Check first that the therapist is still free: somebody else may have been given the time.',
  },
  sessionLength: {
    title: 'Start, end and length',
    body: 'These move together. Type the length in hours and minutes and the end moves; change the start and the length stays; change the end and the length follows. Times go in steps of 5 minutes, up to 12 hours, and the session must end by midnight.',
  },
  serviceWeek: {
    title: 'Recurring',
    body: 'What the recurring sessions running this week give of this service. Together, the services of a discipline make up its goal: to change the split, change the recurring sessions.',
  },
  supervisionHours: {
    title: 'Supervision this month',
    body: 'The hours of supervision recorded in Clockify since the 1st, next to the hours a month the weekly goal calls for. Supervisors record it with a timer as it happens, so it isn’t booked and isn’t part of the weekly goal.',
    note: 'How many hours each weekly goal calls for is in Settings, under Scheduling. This is only a count: nothing is flagged when it’s short.',
  },
  sessionShape: {
    title: 'Session shape',
    body: 'How the weekly goal is split into sessions, from the goal’s session length: 6 h a week of 2 h sessions is 3 sessions. With no length set, any length is fine, and Recommend schedule picks one. Sessions of another length are noted in the week views.',
  },
  clientAvailability: {
    title: 'Client availability',
    body: 'The weekly times the family says the client can come, with a card for each place. Click a day to change its times, then Save availability.',
    note: 'Once set, booking, the session form, recurring sessions and drafts warn on a session outside these times. Recommend schedule only places sessions inside them.',
  },
  clientSchedules: {
    title: 'Dated schedules',
    body: 'The times that apply between two dates. Add a new schedule when the times change for a while, like a school term or the summer. Schedules can’t overlap in dates, so end the current one first; an empty date means no limit.',
    note: 'CURRENT marks the one that covers today.',
  },
  clientPlaceCard: {
    title: 'Times by place',
    body: 'One card for each place the family offers, or Anywhere when it doesn’t matter. The same time can be on two cards when either place is fine. Sessions are checked against the times, not the place.',
  },
  clientTimesOutside: {
    title: 'Sessions outside these times',
    body: 'Sessions still to come that fit when the client could come before, and won’t after you save. Saving changes only the times. The sessions then show a warning wherever they’re listed.',
    note: 'Sessions that were already outside, and cancelled ones, aren’t listed.',
  },
  availabilitySetting: {
    title: 'Where',
    body: 'Where the family wants sessions at these times. Any means it doesn’t matter.',
  },
  availabilityDates: {
    title: 'Dates',
    body: 'The first and last day these times apply to. Leave both empty for every week; set them for times that only hold for a while, like a school term.',
  },
  preferredStaff: {
    title: 'Therapists for this service',
    body: 'The therapists the family would like for this service, for example someone the child already knows. They come first in the Slot Finder and Recommend schedule. Only therapists who offer the service are listed, and not anyone on the client’s avoid list. Each can have a note for the team.',
    note: 'The note is for the team only. Never clinical details.',
  },
  serviceLocations: {
    title: 'Location of a service',
    body: 'Where the client has this service. It’s filled in on every session once the client and service are picked, and picking another location there gets a warning. No fixed location is for in-home and online. Until one is picked, a new session follows the therapist’s hours. Rates are not changed by it.',
  },
  therapistAssistant: {
    title: 'Therapist assistant',
    body: 'Switch it on for any service where this client needs a therapist assistant alongside the therapist. Booking then offers to book a therapist assistant session at the same time, and recurring sessions or appointments without one show a warning.',
    note: 'Warnings never block saving or booking.',
  },
  preferredAssistants: {
    title: 'Preferred assistants',
    body: 'Therapist assistants the team prefers for this client. Listed first and prefilled in the booking form. Only active staff who provide the therapist assistant service and aren’t on the client’s avoid list can be added.',
    note: 'The note is for the team only. Never clinical details.',
  },
  clientPartDay: {
    title: 'Part of the day',
    body: 'Only these hours are away, for example "no session after 3 PM". Only for a single day; leave it off for whole days.',
  },
  clientAwayReason: {
    title: 'Reason',
    body: 'Why the client is away, in broad terms. Shown to the scheduling team only; the calendar just says Away.',
    note: 'Never write clinical details in the note.',
  },
  weekStatus: {
    title: 'Week status',
    body: 'Draft: still being planned; some people may be published already. Ready: planning is done and it’s waiting to be published (move it back to draft to change it). Published: its sessions were created in Clockify. The published count is how many this week’s publishes created; a session deleted in Clockify later still counts, and isn’t published again.',
    note: 'Sessions added to a published week stay drafts until they’re published on their own. Published sessions are changed from the calendar’s session details, like any other.',
  },
  publishError: {
    title: 'Not published',
    body: 'The last publish couldn’t create this session in Clockify, for the reason shown. The rest of the week was published.',
    note: 'Publishing again only creates what’s still missing, so nothing is booked twice.',
  },
  draftScope: {
    title: 'Just this week, or from now on',
    body: 'Whether the change is a one-off for this week, or the new normal.',
    options: [
      { value: 'week', label: 'Just this week', desc: 'Only the draft changes, for example cover for time off or a make-up session.' },
      { value: 'from_now', label: 'From now on', desc: 'The client’s recurring session changes too, from this day on. Earlier weeks keep the old one.' },
    ],
    note: 'Drafts already made for later weeks aren’t changed.',
  },
  toCheck: {
    title: 'To check',
    body: 'How many recurring sessions have a warning, such as outside the therapist’s hours or clashing with another recurring session. Open each card to see why.',
  },
} satisfies HelpMap;
