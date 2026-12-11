import type { Guide } from './types';

/**
 * Knowledge center guides. Each new feature adds one (or updates one) with screenshots from the
 * demo clinic (apps/api/src/demo, made-up people only). Images live in public/knowledge/.
 */
export const GUIDES: Guide[] = [
  {
    id: 'time-off-requests',
    area: 'Staff',
    title: 'Ask for and approve time off',
    summary:
      'Therapists ask for days (or part of a day) away on the Time off page. The scheduling team approves or declines each request; approved time off shows on the calendars and warns when booking.',
    who: 'Therapists ask · Scheduling team, admins and owners approve',
    steps: [
      'Therapist: open Time off in the sidebar and click Request time off.',
      'Pick the kind (Vacation, Sick, Personal, Training, Other), the first and last day, and the times if it’s only part of a day. Add a short note if it helps. Never write health details.',
      'Click Send request. It shows under My time off as “Waiting for approval”; you can withdraw it until it’s decided.',
      'Scheduling team: the number next to Time off in the sidebar counts requests waiting. Open Time off to see them under Requests.',
      'Check the badges on each request (short notice, sessions booked then), then click Approve or Decline.',
      'Move or cancel any sessions booked during approved time off. The calendars show the time off in red.',
    ],
    situations: [
      { when: 'A request starts sooner than the clinic’s notice days', shows: 'A red “Short notice (5 days)” badge. It’s a reminder only: you can still approve it.' },
      { when: 'The therapist has sessions booked during the time off', shows: 'An amber “3 sessions booked then” badge. Approving doesn’t move them; reassign or cancel them yourself.' },
      { when: 'Nothing is waiting', shows: '“All caught up” in the Requests card, and no number in the sidebar.' },
      { when: 'Someone already decided the request', shows: '“Someone already decided this request. Reload the page.” Nothing changes.' },
      { when: 'A therapist’s account isn’t linked to their name', shows: '“Your account isn’t linked to Clockify yet.” An owner or admin links it from the staff profile’s Access tab.' },
    ],
    shots: [
      { src: 'time-off-page.jpg', caption: 'The Time off page for the scheduling team: time-off requests at the top, new hours below.' },
      { src: 'short-notice.png', caption: 'Requests sent four and seven days ahead show “Short notice”, with the number of days.' },
    ],
  },
  {
    id: 'notice-rule',
    area: 'Admin',
    title: 'Set the notice rule',
    summary:
      'The clinic asks for two weeks’ notice for time off and new hours. The number of days is a clinic setting: requests sent later are marked “Short notice”, and new hours can’t start sooner.',
    who: 'Owners and admins',
    steps: ['Open Settings in the sidebar.', 'In Notice days, type the number of days (0 to 90). 14 is two weeks; 0 turns the rule off.', 'Click outside the box or press Enter. “Settings saved” confirms it.'],
    situations: [
      { when: 'A time-off request comes in with less notice', shows: 'A red “Short notice” badge on the request, for the scheduling team only. Therapists can still send it.' },
      { when: 'A therapist sends new hours', shows: 'The start date can’t be earlier than today plus the notice days. The form shows the earliest start; the server refuses earlier ones.' },
      { when: 'You type a number outside 0–90', shows: 'The box goes back to the saved number. Nothing is saved.' },
    ],
    shots: [{ src: 'settings-notice.png', caption: 'Settings: the Notice days field under Features.' }],
  },
  {
    id: 'send-new-hours',
    area: 'Staff',
    title: 'Send new hours (therapists)',
    summary:
      'When your availability changes (a new term, school, a second job), send your new weekly hours from a date. They wait for the scheduling team and only count once approved.',
    who: 'Therapists (accounts linked to their name)',
    steps: [
      'Open Time off in the sidebar and find My hours. It shows the hours the team has set for you now.',
      'Click Send new hours.',
      'Pick the start date. The earliest allowed date is shown: today plus the clinic’s notice days, or the day after your hours are locked until.',
      'Add an end date only if the hours are for a while (a term, exams). Without one they carry on.',
      'Tick each day you can work and set the times and the location. Untick days you can’t work.',
      'Add a short note for the team if it helps, then click Send for approval.',
      'Your hours show under Sent as “Waiting for approval”. Withdraw them if you need to change something, then send again.',
    ],
    situations: [
      { when: 'The start date is too soon', shows: 'The date turns red with “The earliest start is …”, and Send stays off. The server also refuses it.' },
      { when: 'Your hours are locked', shows: 'A “Locked until …” badge on My hours. New hours can only start the day after.' },
      { when: 'You already sent new hours that are waiting', shows: 'Send new hours is greyed out. Withdraw the waiting ones first.' },
      { when: 'The team approves them', shows: 'They show as “Approved” under Sent, and become your hours from the start date.' },
      { when: 'The team declines them', shows: 'They show as “Declined”. Your hours stay as they were; talk to the scheduling team.' },
    ],
    shots: [
      { src: 'my-hours.png', caption: 'My hours: the current hours, and new hours sent and waiting for approval. Withdraw them to change something.' },
      { src: 'send-hours-dialog.png', caption: 'Send new hours: start date, optional end, and the hours for each day.' },
    ],
  },
  {
    id: 'approve-new-hours',
    area: 'Staff',
    title: 'Approve new hours and lock hours',
    summary:
      'New hours from therapists wait on the Time off page (and on their profile’s Availability tab). Approving replaces their hours from the first day; you can also lock hours so they can’t be changed for a while.',
    who: 'Scheduling team, admins and owners',
    steps: [
      'Open Time off. The New hours card lists what therapists sent, soonest first. The sidebar number includes them.',
      'Read the hours, the dates and the note. Check the badges: short notice, sessions booked outside the new hours, and any lock.',
      'Click Approve to make them count, or Decline to keep the current hours.',
      'Move the sessions that no longer fit (the badge counted them) on the calendar.',
      'To lock hours: open the staff profile, Availability tab, pick the schedule, click Edit dates, and set Locked until. Save dates.',
    ],
    situations: [
      { when: 'New hours are waiting', shows: 'They don’t count for booking, checks or the calendars yet. The profile’s Availability tab shows them in an amber “Waiting for approval” card.' },
      { when: 'Booked sessions fall outside the new hours', shows: 'An amber “2 booked sessions outside the new hours” badge.' },
      { when: 'You approve hours with an end date inside current hours', shows: 'The current schedule is split: it stops the day before, and carries on the day after the new hours end.' },
      { when: 'You approve hours with no end date', shows: 'The current schedule ends the day before the new hours start. Later schedules inside the new dates are replaced.' },
      { when: 'A schedule is locked', shows: 'A lock icon on its chip on the Availability tab. Therapists can’t send new hours starting before the date; you can still change them.' },
    ],
    shots: [
      { src: 'new-hours-request.png', caption: 'A new-hours request with its badges, ready to approve or decline.' },
      { src: 'profile-waiting.png', caption: 'The staff profile’s Availability tab: new hours waiting above the current schedule.' },
      { src: 'lock-dialog.png', caption: 'Edit dates on a schedule: set Locked until.' },
    ],
  },
];
