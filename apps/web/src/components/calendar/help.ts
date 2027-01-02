import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Calendar screens (Schedule, Staff view, Client view). */
export const CALENDAR_HELP = {
  calendar: {
    title: 'Calendar',
    body: 'The sessions logged in Clockify, shown three ways: the Schedule (day, week, month or agenda), the Staff view (one row per therapist, to see who is busy) and the Client view (one row per client, to see who still needs sessions). Click a session to see its details, or right-click it for more. Drag a session to another time or day, or drag its top or bottom edge to change how long it is: the form opens beside the calendar, and nothing changes until you save it there. Draft sessions work the same.',
    note: 'Sessions live in Clockify: New session books them there, and edits are saved there. Cancel puts a dragged session back where it was. Staff accounts see only their own sessions.',
  },
  mine: {
    title: 'My calendar',
    body: 'Your own sessions, by day, week, month or as a list (Agenda). Click a session for its details. Your time off and the hours you don’t work are marked too, when they are set.',
    note: 'Something wrong or missing? Tell the scheduling team: sessions are booked and changed by them.',
  },
  upNext: {
    title: 'Now and next',
    body: 'The session you are in now, if any, and the next one in the dates shown. Cancelled sessions and ones marked as your time off are left out.',
  },
  myHours: {
    title: 'Not working',
    body: 'Hatched time is outside your weekly hours, or before your first day or after your last.',
    note: 'If your hours are wrong, tell the scheduling team.',
  },
  myTimeOff: {
    title: 'Your time off',
    body: 'A red band is time off that has been approved. An amber dashed mark is time off you asked for that is still waiting for an answer.',
    note: 'Ask for time off on the Time off page.',
  },
  myBookedUnavailable: {
    title: 'Booked when unavailable',
    body: 'A red outline on a session means it falls in your time off, outside your hours or at a location you don’t work at that day. Hover it to see why, and check with the scheduling team.',
  },
  onlyStaff: {
    title: 'Only staff with sessions',
    body: 'On, the list leaves out staff with no sessions in the range shown. Off (the default), everyone is listed.',
    note: 'Your choice is remembered in this browser for next time.',
  },
  onlyClients: {
    title: 'Only clients with sessions',
    body: 'On, the list leaves out clients with no sessions this week, so it stays short. Off (the default), every client in care is listed. Clients with a weekly goal stay listed either way.',
    note: 'Your choice is remembered in this browser for next time.',
  },
  filter: {
    title: 'Filter',
    body: 'Shows only the sessions you want to see: by location, session type, status, setting (clinic, in-home, online…), discipline, service, staff, client or room. Tick several values of one field to see any of them; fields add up. In the Staff and Client views, only the people with a matching session stay listed. The number beside each value is how many sessions have it in the dates shown.',
    note: 'Each field lists every choice, with 0 beside one that no session in these dates has, so you can pick it first and move the dates after. In the Client view, planners can also filter by Goal. Advanced (Shift+F) combines conditions: any of them, groups, “is not”. Views (V) keeps your filters under a name, for you only. Weekly goals and hours goals always count every session, whatever is filtered.',
  },
  showing: {
    title: 'What the calendar shows',
    body: 'Booked sessions are what is in Clockify on the dates shown. Recurring sessions are the usual week, one column per weekday with no dates.',
  },
  fullDay: {
    title: 'Full day',
    body: 'The calendar opens on the hours that have sessions, so none is out of sight. Full day shows 7 AM to 8 PM, for example to book a session in the evening.',
    note: 'Your choice is remembered in this browser for every calendar. When something still doesn’t fit, a button on the calendar says how many are above or below.',
  },
  weekSummary: {
    title: 'Totals for this range',
    body: 'How many sessions are shown, and their total hours. Sessions still running (no end time yet) are counted but add no hours until they finish. Cancelled sessions aren’t in the totals (how many are shown is said beside them), nor are the ones marked “Therapist time off”: the ones booked in their place are. It follows your search and filters.',
  },
  clientSummary: {
    title: 'Totals for this week',
    body: 'How many clients are listed, how many sessions they have, and the hours of those sessions (cancelled ones aren’t in the totals: how many are shown is said beside them). “Goals not met” counts the clients whose weekly goal is short of or over what was agreed. It follows your search and filters.',
  },
  disciplineColours: {
    title: 'Session colours',
    body: 'Each session is coloured by the discipline of its service. Grey means the service has no discipline set.',
  },
  timerRunning: {
    title: 'Timer running',
    body: 'A dashed outline means the session has no end time yet: the timer is still running in Clockify. It shows its real length once it is stopped.',
  },
  repeats: {
    title: 'Repeats',
    body: 'The repeat symbol in the corner of a session means it is part of a recurring session, so it happens every week or every 2 weeks.',
    note: 'Very narrow cards in the Schedule leave the symbol out: hover one to see it. To make a session repeat, open it and click Add to recurring sessions.',
  },
  unavailable: {
    title: 'Unavailable',
    body: 'Hatched time is when the therapist isn’t working: outside their weekly hours, before their first day or after their last. Staff with no weekly hours set are never marked.',
    note: 'Hours are set on the Availability tab of the staff profile.',
  },
  timeOff: {
    title: 'Time off',
    body: 'A red band is time off the therapist has been approved for. Don’t book them then.',
  },
  timeOffRequested: {
    title: 'Time off requested',
    body: 'An amber dashed mark is time off that is still waiting for approval. You can still book those days, but check with the team first: if it’s approved, the sessions will need cover.',
  },
  bookedUnavailable: {
    title: 'Booked when unavailable',
    body: 'A red outline on a session means it falls in time off, outside the therapist’s hours or at a location they don’t work at that day. Hover it to see why. It’s a flag only; the session still stands.',
  },
  clientLeft: {
    title: 'Left',
    body: 'The days after the client’s last day of service.',
    note: 'The last day is set on the Overview of their profile.',
  },
  clientAway: {
    title: 'Client away',
    body: 'Days or times the client is away. New drafts leave those sessions out.',
    note: 'Time off is added on the Availability tab of the client’s profile.',
  },
  closed: {
    title: 'Clinic closed',
    body: 'A holiday or closure from Settings → Holidays. Whole-clinic closures shade the day or closed hours; a single location’s closure is named in the day header without shading.',
    note: 'Nothing new can be booked then. Sessions already booked stay shown and clickable.',
  },
  weekHoursGoal: {
    title: 'Weekly hours goal',
    body: 'The least and most hours a week this therapist should be booked for, set on the Overview of their staff profile. A tick means this week’s booked hours are inside it; “under” means fewer, “over” means more.',
    note: 'Counts their sessions in this week, all services included. Timers still running add no hours until they stop.',
  },
  inactive: {
    title: 'Inactive',
    body: 'This person is no longer active staff. They are listed because they have sessions in this range.',
  },
  careStatus: {
    title: 'Care status',
    body: 'Shown for clients who aren’t marked active: “New” (just added from Clockify, details not filled in yet), “On hold” (care paused for now) or “Stopped service” (discharged). They are listed here while they still have sessions in the range.',
  },
} satisfies HelpMap;
