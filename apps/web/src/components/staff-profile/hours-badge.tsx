import { differenceInCalendarDays, format } from 'date-fns';
import { BOOKING_STATUS_LABELS, hoursCoverage, type StaffMember } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { todayIso } from './time-off';

/** How soon before a schedule's last day the badge shows. */
const ENDS_SOON_DAYS = 21;

const day = (iso: string) => new Date(`${iso}T00:00:00`);
const short = (iso: string) => format(day(iso), day(iso).getFullYear() === new Date().getFullYear() ? 'MMM d' : 'MMM d, yyyy');

/**
 * "Hours end Dec 31", "No hours after Nov 30", "Hours start Jan 5": shown when an active person's
 * availability schedules run out soon or have run out. Nothing when hours run on or none were set.
 */
export function hoursBadgeText(member: Pick<StaffMember, 'active' | 'hoursSchedules'>): { text: string; urgent: boolean } | null {
  if (!member.active) return null;
  const today = todayIso();
  const c = hoursCoverage(member.hoursSchedules, today);
  if (c.state === 'ends') {
    const left = differenceInCalendarDays(day(c.lastDay), day(today));
    return left <= ENDS_SOON_DAYS ? { text: `Hours end ${short(c.lastDay)}`, urgent: false } : null;
  }
  if (c.state === 'gap') {
    if (c.lastDay && c.nextStart) return { text: `No hours until ${short(c.nextStart)}`, urgent: true };
    if (c.lastDay) return { text: `No hours after ${short(c.lastDay)}`, urgent: true };
    if (c.nextStart) return { text: `Hours start ${short(c.nextStart)}`, urgent: false };
  }
  return null;
}

export function HoursBadge({ member, className }: { member: Pick<StaffMember, 'active' | 'hoursSchedules'>; className?: string }) {
  const b = hoursBadgeText(member);
  if (!b) return null;
  return (
    <Badge
      variant="outline"
      title="From their availability schedules (Availability tab)"
      className={cn(
        'shrink-0 px-1.5 py-0 text-[10.5px] font-medium',
        b.urgent ? 'border-destructive/30 bg-destructive/10 text-destructive' : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
        className,
      )}
    >
      {b.text}
    </Badge>
  );
}

/** How soon before their last day someone counts as "Leaving soon" (Staff page filter). */
export const LEAVING_SOON_DAYS = 30;

/** left (last day passed), leaving_soon (within LEAVING_SOON_DAYS), or null. */
export function leavingState(member: Pick<StaffMember, 'lastDay'>, today = todayIso()): 'left' | 'leaving_soon' | null {
  if (!member.lastDay) return null;
  if (member.lastDay < today) return 'left';
  return differenceInCalendarDays(day(member.lastDay), day(today)) <= LEAVING_SOON_DAYS ? 'leaving_soon' : null;
}

const pill = 'shrink-0 px-1.5 py-0 text-[10.5px] font-medium';
const red = 'border-destructive/30 bg-destructive/10 text-destructive';
const amber = 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400';

/**
 * "Last day Dec 17" (red), "Left Oct 30", "Starts Dec 1", "No new clients", "Not bookable": from the
 * profile's Edit details. Nothing when none apply.
 */
export function StaffStatusBadges({ member, className }: { member: Pick<StaffMember, 'lastDay' | 'clinicStartOn' | 'bookingStatus' | 'statusNote'>; className?: string }) {
  const today = todayIso();
  const title = member.statusNote ?? undefined;
  return (
    <>
      {member.clinicStartOn && member.clinicStartOn > today && (
        <Badge variant="outline" title={title} className={cn(pill, amber, className)}>
          Starts {short(member.clinicStartOn)}
        </Badge>
      )}
      {member.lastDay && (
        <Badge variant="outline" title={title} className={cn(pill, member.lastDay < today ? 'text-muted-foreground' : red, className)}>
          {member.lastDay < today ? 'Left' : 'Last day'} {short(member.lastDay)}
        </Badge>
      )}
      {member.bookingStatus !== 'open' && (
        <Badge variant="outline" title={title} className={cn(pill, member.bookingStatus === 'no_new_clients' ? amber : 'text-muted-foreground', className)}>
          {BOOKING_STATUS_LABELS[member.bookingStatus]}
        </Badge>
      )}
    </>
  );
}
