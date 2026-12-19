import type { SessionStatusKind } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

export type ShownSessionStatus = { label: string; kind: SessionStatusKind } | null;

const STYLES: Record<SessionStatusKind, string> = {
  completed: 'border-transparent bg-muted text-muted-foreground',
  scheduled: 'text-muted-foreground',
  cancelled: 'border-transparent bg-destructive/10 text-destructive dark:bg-destructive/20',
  unconfirmed: 'border-transparent bg-warning/15 text-amber-700 dark:text-warning',
  other: 'border-warning/35 bg-warning/10 text-amber-800 dark:text-warning',
};

/** Session status as a text badge coloured by kind (never colour alone); null renders as "–". */
export function SessionStatusBadge({ status, className }: { status: ShownSessionStatus; className?: string }) {
  if (!status) return <span className={cn('text-muted-foreground', className)}>–</span>;
  return (
    <Badge
      variant="outline"
      title={status.label}
      className={cn('max-w-full font-normal', STYLES[status.kind], className)}
    >
      <span className="truncate">{status.label}</span>
    </Badge>
  );
}

/** Single-select for Clockify's Session Status field (edit, create and bulk-edit forms). */
export function StatusSelect({
  id,
  value,
  options,
  onChange,
  placeholder = 'Pick a status',
  disabled,
  className,
}: {
  id?: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  // Keep a saved status selectable even if it is no longer listed in Clockify's current options.
  const choices = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} className={cn('w-full', className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {choices.map((status) => (
          <SelectItem key={status} value={status}>
            {status}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
