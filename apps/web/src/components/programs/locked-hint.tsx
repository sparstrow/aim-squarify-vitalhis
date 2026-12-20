import type { ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export const LOCKED_BOOKED_ROW_REASON = 'Already booked in Clockify. Delete its session on Appointments first.';
export const LOCKED_BOOKED_DAY_REASON = 'This day has a booked session in Clockify. Delete its session on Appointments first.';
export const LOCKED_BOOKED_DETAILS_REASON = 'Locked because this program already has booked sessions in Clockify.';

/**
 * Wraps a locked/disabled control in a focusable tooltip trigger so both keyboard (Tab/Focus)
 * and mouse users can read why the control is locked.
 */
export function LockedHint({
  locked,
  reason,
  children,
  className,
}: {
  locked: boolean;
  reason: string;
  children: ReactNode;
  className?: string;
}) {
  if (!locked) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          aria-label={reason}
          className={cn(
            'inline-flex max-w-full cursor-not-allowed rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            className,
          )}
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{reason}</TooltipContent>
    </Tooltip>
  );
}

/** Consistent emerald "Booked" badge for booked therapist and client rows. */
export function BookedBadge({ className }: { className?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'shrink-0 gap-1 border-emerald-600/50 bg-emerald-600/10 text-emerald-700 dark:text-emerald-400',
        className,
      )}
    >
      <CheckCircle2 className="size-3" aria-hidden="true" />
      Booked
    </Badge>
  );
}
