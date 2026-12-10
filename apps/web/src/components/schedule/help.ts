import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the scheduling assistant (agreed schedule, goals, standing sessions). */
export const SCHEDULE_HELP = {
  agreedSchedule: {
    title: 'Agreed schedule',
    body: 'What was agreed with the family when the client started: how much therapy they get each week, and the regular weekly sessions that deliver it. Weekly drafts will be built from it.',
    note: 'Kept in VitalHIS only. Needs the “Plan schedules” permission.',
  },
  weeklyGoals: {
    title: 'Weekly goals',
    body: 'The amount of each service agreed with the family, in hours or sessions a week, and the session length (e.g. 6 h as 2 h × 3). The week views tick each goal against what is booked that week.',
    note: 'To change a goal from a date (a renewal), add a new goal from that date: the old one ends the day before.',
  },
  standingSessions: {
    title: 'Standing sessions',
    body: 'The regular weekly sessions that deliver the goal: day, time, therapist, length and place. Each week’s draft will start from these, so a week only needs fixing for time off and cancellations.',
    note: 'Each one is checked on its next date against the therapist’s hours, location, last day, booking status and other standing sessions. Problems are warnings; they never stop a save.',
  },
  tally: {
    title: 'Standing sessions vs. goal',
    body: 'What the standing sessions for this service add up to in a normal week, compared with the goal. ✓ means they meet it; “4 of 6 h” means more sessions are needed; amber means over.',
  },
  toCheck: {
    title: 'To check',
    body: 'How many standing sessions have a warning, such as outside the therapist’s hours or clashing with another standing session. Open each card to see why.',
  },
} satisfies HelpMap;
