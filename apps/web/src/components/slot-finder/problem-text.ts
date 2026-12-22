import { CLIENT_EXCLUDED_TEXT, GENDER_RULE_TEXT, keepTherapistText, travelGapText, WORK_SETTING_LABELS, type SlotCandidate, type SlotProblem } from '@vitalhis/shared';
import { formatHm } from '@/lib/locations';

/** What stands in a therapist's way, in words. Used by the Slot Finder and sick-day cover. */

const shortDate = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
export const day = (iso: string) => shortDate.format(new Date(`${iso}T00:00:00`));
export const hours = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} h`;

/**
 * One problem in words. `total` = days asked, to say which days when it isn't all of them.
 * `dyadWith`: who they're booked with, when this client could join as a dyad.
 */
export function problemText(p: SlotProblem, total: number, dyadWith?: SlotCandidate['dyadWith']): string {
  const which = p.dates.length && p.dates.length < total ? `: ${p.dates.map(day).join(', ')}` : '';
  switch (p.kind) {
    case 'no_service':
      return 'Doesn’t offer this service';
    case 'not_bookable':
      return 'Not bookable';
    case 'new_client':
      return 'Not taking new clients';
    case 'excluded':
      return CLIENT_EXCLUDED_TEXT;
    case 'gender_rule':
      return GENDER_RULE_TEXT;
    case 'wrong_setting':
      return `Doesn’t work ${p.setting ? WORK_SETTING_LABELS[p.setting] : 'in this setting'}`;
    case 'not_employed':
      return p.when === 'before_start' ? `Starts ${day(p.date!)}` : `Last day ${day(p.date!)}`;
    case 'time_off':
      return `${p.status === 'pending' ? 'Asked for time off' : 'Away'}${which || (total > 1 ? '' : ' that day')}`;
    case 'no_hours':
      return `No hours set${which}`;
    case 'outside_hours':
      return p.hours?.length ? `Works ${p.hours.map((h) => `${formatHm(h.start)}–${formatHm(h.end)}`).join(', ')}${which}` : `Doesn’t work that day${which}`;
    case 'wrong_location':
      return `Works at ${p.locations?.join(', ') ?? 'another location'} then${which}`;
    case 'keep_therapist':
      return keepTherapistText(p.names ?? []);
    case 'booked':
      return dyadWith ? `Could be a dyad with ${dyadWith.clientName}, ${formatHm(dyadWith.start)}–${formatHm(dyadWith.end)}${which}` : `Already booked then${which}`;
    case 'over_max':
      return `Would be ${hours(p.weekHours ?? 0)}, max ${hours(p.max ?? 0)} a week${which}`;
    case 'travel_gap':
      return p.travel ? `${travelGapText(p.travel)}${which}` : `Too little time to travel from another location${which}`;
    case 'on_hold':
      return `On hold for a proposal${which}`;
  }
}
