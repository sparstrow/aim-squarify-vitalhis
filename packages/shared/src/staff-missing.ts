import { notEnded, type StaffMember } from './staff.ts';
import { scheduleOn } from './staff-profile.ts';

/**
 * Missing information on staff: what scheduling needs to know about a therapist and nobody has filled
 * in yet. One list for the Missing info column, filter and export on the Staff page and the list on
 * the profile's Overview tab, like client-missing.ts for clients.
 * Which of these count as needed is clinic policy: it could become a setting.
 */
export const STAFF_MISSING = ['services', 'hours', 'weekHours', 'workSettings', 'gender'] as const;
export type StaffMissing = (typeof STAFF_MISSING)[number];

export const STAFF_MISSING_LABELS: Record<StaffMissing, string> = {
  services: 'Services offered',
  hours: 'Availability',
  weekHours: 'Weekly hours goal',
  workSettings: 'Where they work',
  gender: 'Gender',
};

/** What the gap does to the schedule, in one line. */
export const STAFF_MISSING_WHY: Record<StaffMissing, string> = {
  services: 'They aren’t offered when a service is picked for a session.',
  hours: 'Sessions aren’t checked against the hours they can work.',
  weekHours: 'Nothing shows if their week has too few or too many hours.',
  workSettings: 'Sessions in a setting they don’t work in aren’t flagged.',
  gender: 'The rule on male therapists and female clients can’t be checked.',
};

type Hours = StaffMember['hoursSchedules'];

/** The approved hours in effect today, else the next ones to start; null when there are none (or all ended). */
export function hoursNowOrNext(schedules: Hours, today: string): Hours[number] | null {
  const next = schedules.filter((s) => s.startsOn !== null && s.startsOn > today).sort((a, b) => (a.startsOn! < b.startsOn! ? -1 : 1))[0];
  return scheduleOn(schedules, today) ?? next ?? null;
}

/** Inactive, Not bookable and past their last day: nobody is booking them, so nothing counts as missing. */
export const needsStaffInfo = (s: Pick<StaffMember, 'active' | 'bookingStatus' | 'lastDay'>, today: string) =>
  s.active && s.bookingStatus !== 'not_bookable' && (s.lastDay === null || s.lastDay >= today);

/** `whereTheyWork` is the clinic setting: while it's off, the settings they work in aren't used. */
export function staffMissing(
  s: Pick<StaffMember, 'active' | 'bookingStatus' | 'lastDay' | 'services' | 'hoursSchedules' | 'minWeekHours' | 'maxWeekHours' | 'workSettings' | 'gender'>,
  opts: { today: string; whereTheyWork: boolean },
): StaffMissing[] {
  if (!needsStaffInfo(s, opts.today)) return [];
  const gone: Record<StaffMissing, boolean> = {
    services: notEnded(s.services, opts.today).length === 0,
    hours: hoursNowOrNext(s.hoursSchedules, opts.today) === null,
    weekHours: s.minWeekHours === null && s.maxWeekHours === null,
    workSettings: opts.whereTheyWork && s.workSettings.length === 0,
    gender: s.gender === null,
  };
  return STAFF_MISSING.filter((k) => gone[k]);
}
