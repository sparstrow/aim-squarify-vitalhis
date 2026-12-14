import { CARE_STATUS_LABELS, type CareStatus } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const STYLES: Record<CareStatus, string> = {
  new: 'border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  active: 'border-transparent bg-primary/10 text-primary',
  on_hold: 'border-transparent bg-warning/15 text-amber-700 dark:text-warning',
  discharged: 'text-muted-foreground',
};

/** New / Active / On hold / Stopped service, as a small badge. */
export function CareStatusBadge({ status, className }: { status: CareStatus; className?: string }) {
  return (
    <Badge variant="outline" className={cn('font-normal', STYLES[status], className)}>
      {CARE_STATUS_LABELS[status]}
    </Badge>
  );
}
