import type { HelpMap } from '@/components/help/types';

/** ⓘ help for appointments: the sessions list, booking, editing, bulk edit and delete, advanced filter. */
export const APPOINTMENTS_HELP = {
  appointments: {
    title: 'Appointments',
    body: 'Every session logged in Clockify, synced into VitalHIS. Search, filter, group and save views of the list; open a session to see or edit it, or book new ones.',
    note: 'Therapists see only their own sessions.',
  },
  billable: {
    title: 'Billable',
    body: 'Whether the session counts toward invoices. Billable sessions carry an amount; non-billable ones don’t.',
    note: 'Saved in Clockify. Staff who only see their own sessions don’t see amounts.',
  },
  totals: {
    title: 'Totals',
    body: 'The hours of every session in the dates, tab and filters you picked, not just this page. Billable and non-billable add up to the total. Amount is what the billable sessions come to, with the rates from Clockify.',
    note: 'Cancelled sessions count too, as in Clockify’s detailed report. You only see the parts your role allows.',
  },
  changeTherapist: {
    title: 'Therapist',
    body: 'Who the session is with. Clockify can’t move a session to another therapist, so changing it creates the same session for the new therapist and deletes the old one. The same checks as booking apply: time off, hours, location and clients to avoid.',
    note: 'Needs the right to book and to delete sessions. For a session from a recurring session you are asked which sessions the change reaches.',
  },
  tags: {
    title: 'Tags',
    body: 'The old way to say what happened with a session. The status, session type and location say it now, so old tags can be taken off but not added. Only tags that say where a session is, such as Community, can still be added.',
    note: 'A session’s tags only count when it has no status.',
  },
  location: {
    title: 'Location',
    body: 'The clinic location the session took place at. It’s a field on the Clockify entry, filled in here or in Clockify.',
    note: 'Sessions with nothing filled in show “Not set”.',
  },
  room: {
    title: 'Room',
    body: 'The room used for the session, taken from the “Room no.” field on the Clockify entry. You can type any value; suggestions come from rooms already in use.',
    note: 'Booking checks that a known room isn’t already in use at that time.',
  },
  status: {
    title: 'Status',
    body: 'What happened with the session, from Clockify’s Session Status field. Completed is the default: upcoming sessions with it or left blank show as Scheduled, and past ones show as Completed.',
    note: 'Older sessions logged with tags before this field was added may show “–”. Changing a status only updates billing or the service when the cancellation policy is turned on in Settings; tags and times never change.',
  },
  sessionType: {
    title: 'Session type',
    body: 'Recurring: a weekly session, from the client’s recurring sessions. One-time: just for that day; add a note to say why. Coverage: a therapist standing in for someone else that day. The app fills it in, and it’s saved in Clockify.',
    note: 'A session that belongs to a recurring session gets its type by itself: Recurring, or Coverage when someone else has it that day. To make a session repeat, use Add to recurring sessions.',
  },
  coveringFor: {
    title: 'Covering for',
    body: 'Whose session it was. Leave it as Not known if you aren’t sure. Kept in VitalHIS only.',
    note: 'It’s suggested from the client’s recurring sessions when there is one at that time.',
  },
  statusEdit: {
    title: 'Status',
    body: 'What happened with the session in Clockify. Completed is the default (upcoming sessions show as Scheduled), so you only need to change it when a session was cancelled, missed, or still needs confirming.',
    note: 'When the cancellation policy is on in Settings, changing the status here can also update billing and the service (unless you change them yourself). Tags and times never change.',
  },
  useFree: {
    title: 'Free emergency cancellation',
    body: 'Each client gets a set number of free late cancellations or no-shows a month (in Settings, under Cancellations). It’s ticked by itself when the client still has one: the session is saved as free. Untick it to charge the cancellation fee and keep the free one for later in the month.',
    note: 'It shows for the late statuses only, while the cancellation policy is on. After saving, a pop-up says whether the free one was used and how many are left.',
  },
  statusCreate: {
    title: 'Status',
    body: 'The Session Status saved in Clockify. Completed is the default and upcoming sessions show as Scheduled, so leave it as is unless the session still needs confirming or another status applies.',
    note: 'Booking a new session never applies the cancellation policy — choosing a status here only sets this field, not billing, the service, tags or times. The one exception: when the clinic is closed then, only the holiday status can be booked, and the session isn’t billed.',
  },
  statusBulk: {
    title: 'Status',
    body: 'Sets Clockify’s Session Status on every selected session. Completed is the default, and upcoming sessions with it show as Scheduled.',
    note: 'When the cancellation policy is on in Settings, changing the status here can also update billing and the service on each session (unless you change them yourself). Tags and times never change.',
  },
  newSession: {
    title: 'New session',
    body: 'Books one session, or a weekly series, for a therapist. Each session is created in Clockify for that therapist and appears here and on the calendar straight away.',
    note: 'Needs the “Book sessions” permission. A session that’s already booked for the same therapist, client and time is skipped, so sending it twice never books it twice.',
  },
  therapist: {
    title: 'Therapist',
    body: 'Who the session is booked for. The session is logged under their name in Clockify.',
    note: 'Staff marked not bookable only show up when you search for them by name. A therapist marked “No new clients” gets a note if this client hasn’t had a session with them before.',
  },
  service: {
    title: 'Service',
    body: 'The kind of session, from the client’s services in Clockify. Required, because Clockify won’t accept a session without one.',
    note: 'Only the services on the client’s profile that the therapist offers are listed. Type to search, or press “Show all services” at the bottom of the list for the rest.',
  },
  therapistAssistant: {
    title: 'Therapist assistant',
    body: 'This client’s agreed schedule flags this service as needing a therapist assistant. Leave “Also book the assistant” ticked to book a separate therapist assistant session at the same time.',
    note: 'Untick it to book only the therapist. The assistant’s session is booked and billed separately.',
  },
  assistantMissing: {
    title: 'Needs a therapist assistant',
    body: 'This client needs a therapist assistant for this service, and no therapist assistant session covers this session’s time.',
    note: 'Warning only. Book a therapist assistant session for the same client covering the same time to clear it.',
  },
  recurring: {
    title: 'Repeats',
    body: 'The repeat symbol after a client’s name means the session repeats, every week or every 2 weeks: it is part of the client’s recurring session.',
    note: 'When you edit or delete it, you’re asked whether the change is for this event, this and following events, all events, or the dates you select. Sessions that already happened are never changed that way.',
  },
  addStanding: {
    title: 'Add to recurring sessions',
    body: 'Makes this appointment repeat, every week or every 2 weeks, as one of the client’s recurring sessions. You see what will happen and confirm first.',
    note: 'Appointments already booked at the same weekly time join it. The weekly job books the weeks after that.',
  },
  repeats: {
    title: 'Repeats',
    body: 'Makes a recurring session for the client on each day you pick, every week or every 2 weeks. Every 2 weeks is counted from the week of Starts on.',
    note: 'Needs the “Plan schedules” permission.',
  },
  repeatDays: {
    title: 'Repeats: days',
    body: 'Each day becomes a recurring session for the client, from the date above. The first weeks are listed below and booked now; any one can be left out, for example a holiday.',
    note: 'Make sessions ahead books the later weeks. The client must have the service on their profile.',
  },
  repeatEnds: {
    title: 'How the series ends',
    body: 'Keep going until someone ends the recurring session, or stop after a set number of sessions or on a last day.',
  },
  sessionList: {
    title: 'Sessions to book',
    body: 'Every session this will book, each checked against what we know about the therapist then: time off, hours outside their schedule, hours at another location, a day with no hours set, or another session already booked. Untick a row to leave that session out.',
    note: 'Warnings never stop a booking. The button then reads “Book … anyway”. After booking, each row shows whether it was booked, skipped as a duplicate, or failed.',
  },
  editSession: {
    title: 'Edit appointment',
    body: 'Changes the session in Clockify first; this copy is updated only once Clockify accepts it. Notes can’t be changed here.',
    note: 'Needs the “Edit sessions” permission. A session locked in Clockify, or one changed in Clockify since the last sync, can’t be saved: sync and look again.',
  },
  duration: {
    title: 'Start, end and duration',
    body: 'These move together. Type the duration in hours and minutes and the end moves; change the start and the duration stays; change the end and the duration follows. An end at or before the start means the next day.',
  },
  detailsBilling: {
    title: 'Billing',
    body: 'Whether the session is billable, and its amount when it is. The amount comes from the rate Clockify has for this session.',
    note: 'Amounts are only shown to roles that see money.',
  },
  bulkEdit: {
    title: 'Edit sessions',
    body: 'Changes the same thing on every ticked session at once. Each field has a switch, and only fields that are switched on are changed; everything else stays as it is.',
    note: 'Each session is saved to Clockify on its own. One that’s locked, running, or changed in Clockify since the last sync is skipped and stays ticked so you can retry.',
  },
  bulkClient: {
    title: 'Client & service',
    body: 'Moves every ticked session to this client, and to the service you pick (or no service).',
  },
  bulkTags: {
    title: 'Tags',
    body: 'Add these tags to each session, remove these tags from each, or replace all of a session’s tags with these. Replacing with none removes every tag.',
  },
  bulkDelete: {
    title: 'Delete sessions',
    body: 'Permanently deletes the listed sessions in Clockify, and they disappear here too. Clockify has no undo.',
    note: 'Needs the “Delete sessions” permission. Locked sessions, or ones changed in Clockify since the last sync, aren’t deleted. The result lists why.',
  },
  duplicateSession: {
    title: 'Duplicate',
    body: 'Makes a copy with the same client, therapist, service, room and length. Drag the copy to its new time or day (or type them), then book it. Nothing is saved until you do.',
    note: 'Needs the “Create sessions” permission. The copy is a one-off session, even when the original repeats weekly.',
  },
  deleteSession: {
    title: 'Delete session',
    body: 'Permanently deletes this session in Clockify, and it disappears here too. Clockify has no undo.',
    note: 'Needs the “Delete sessions” permission. A locked session, or one changed in Clockify since the last sync, can’t be deleted.',
  },
  advancedFilter: {
    title: 'Advanced filter',
    body: 'Builds a more exact filter than the quick Filter menu: several conditions on the table’s fields, and one level of groups. The list updates only when you click Show.',
  },
  matchLogic: {
    title: 'Match All or Any',
    body: '“All” keeps sessions that meet every rule; “Any” keeps sessions that meet at least one. Groups have their own setting.',
  },
  warnings: {
    title: 'Warnings',
    body: 'Problems found with this session right now, such as time off, a double booking or a closed day. Fix the cause or change the session and the warning goes away.',
    note: 'Checked every time the session is opened, the same way draft sessions are. Warnings never stop a save.',
  },
  upcomingWarnings: {
    title: 'Upcoming appointment warnings',
    body: 'This person’s coming appointments that have a problem to look at, such as time off, a double booking or a time outside the hours. Click one to see its details, or Edit to change it. It leaves the list once the problem is gone.',
    note: 'Which checks are on, and how many weeks ahead this looks, is in Settings → Scheduling rules.',
  },
  hasWarnings: {
    title: 'Has warnings',
    body: 'The number is how many of the listed sessions have a problem to look at, such as time off, a double booking, an hour outside the therapist’s hours or a closed day. Click to show only those.',
    note: 'It follows the dates, search, tab and filters you picked. Cancelled sessions aren’t checked.',
  },
  warningsColumn: {
    title: 'Warnings',
    body: 'How many problems this session has, then what they are. OK means it was checked and nothing was found. A dash means it isn’t checked: it’s cancelled, still running or not a client session.',
    note: 'Checked each time the list loads, against today’s settings, hours and time off. Which checks are on is in Settings → Scheduling rules.',
  },
  export: {
    title: 'Export appointments',
    body: 'Downloads the appointments list as an Excel (.xlsx) file with the columns currently shown on screen, in the same order. Export the selected rows, this page, or every session matching your current date range and filters.',
    note: 'Contains protected health information. Every download is recorded in the audit log against your account. Needs the “Export to Excel” permission.',
  },
} satisfies HelpMap;
