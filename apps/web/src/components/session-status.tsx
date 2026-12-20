import type { SessionStatusKind, StatusOutcome, StatusPreviewResponse } from '@vitalhis/shared';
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

export interface StatusPreviewNote {
  text: string;
  tone: 'muted' | 'warning';
}

/**
 * Quiet preview line shown under the Status select in the single-session and bulk-edit forms.
 * People without `billing.status` never see "billed / not billed" wording.
 */
export function statusPreviewMessage(args: {
  data: StatusPreviewResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  seesBilling: boolean;
  manualOverride: boolean;
  /** True in bulk edit (counts across selected sessions); false in single-session edit. */
  bulk?: boolean;
  /** Known clinic policy toggle from settings, used when manualOverride applies before preview resolves. */
  policyEnabled?: boolean;
}): StatusPreviewNote | null {
  const { data, isLoading, isError, seesBilling, manualOverride, bulk = false, policyEnabled } = args;

  if (manualOverride) {
    const enabled = data ? data.enabled : policyEnabled;
    if (enabled === false) return null;
    if (enabled === true) {
      return {
        text: seesBilling
          ? 'You changed the service or billing yourself, so the cancellation policy isn’t applied.'
          : 'You changed the service yourself, so the cancellation policy isn’t applied.',
        tone: 'muted',
      };
    }
  }

  if (isError) {
    return { text: 'Couldn’t check what this status does. You can still save.', tone: 'muted' };
  }
  if (isLoading && !data) {
    return { text: 'Checking…', tone: 'muted' };
  }
  if (!data || !data.enabled || data.sessions.length === 0) return null;

  if (!bulk) {
    const s = data.sessions[0]!;
    switch (s.outcome) {
      case 'none':
        return null;
      case 'free':
        return {
          text: seesBilling ? `Free this month: saved as “${s.status}”, not billed.` : `Free this month: saved as “${s.status}”.`,
          tone: 'muted',
        };
      case 'free_over_limit':
        return {
          text: seesBilling
            ? 'This client has already used the free cancellations for this month. It will still be saved as free.'
            : 'This client has already used the free cancellations for this month.',
          tone: 'warning',
        };
      case 'fee':
        if (seesBilling) {
          return {
            text: s.service
              ? `No free cancellation left this month: billed as “${s.service}”.`
              : 'No free cancellation left this month: billed with the cancellation fee.',
            tone: 'muted',
          };
        }
        return {
          text: s.service
            ? `No free cancellation left this month: service changes to “${s.service}”.`
            : 'No free cancellation left this month: keeps the cancellation fee service.',
          tone: 'muted',
        };
      case 'not_billed':
        return seesBilling ? { text: 'Won’t be billed.', tone: 'muted' } : null;
      case 'was_not_billed':
        return seesBilling ? { text: 'This session isn’t billed, so nothing changes.', tone: 'muted' } : null;
      case 'no_fee_service':
        return {
          text: seesBilling
            ? 'No matching cancellation fee service for this client, so billing stays as it is. Set it by hand or check Settings.'
            : 'No matching cancellation fee service for this client. Tell the person who does the billing.',
          tone: 'warning',
        };
      case 'restored':
        return {
          text: seesBilling ? 'The original service and billing come back.' : 'The original service comes back.',
          tone: 'muted',
        };
    }
  }

  const counts = new Map<StatusOutcome, number>();
  for (const s of data.sessions) counts.set(s.outcome, (counts.get(s.outcome) ?? 0) + 1);
  const parts: string[] = [];
  const add = (outcome: StatusOutcome, format: (n: number) => string | null) => {
    const n = counts.get(outcome);
    if (!n) return;
    const text = format(n);
    if (text) parts.push(text);
  };
  add('free', (n) => `${n} saved as free`);
  add('free_over_limit', (n) =>
    seesBilling ? `${n} over the monthly free limit (still saved as free)` : `${n} over the monthly free limit`,
  );
  add('fee', (n) =>
    seesBilling ? `${n} billed with the cancellation fee` : `${n} switched to the cancellation fee service`,
  );
  add('no_fee_service', (n) =>
    seesBilling ? `${n} without a matching fee service (billing stays as it is)` : `${n} without a matching fee service`,
  );
  add('not_billed', (n) => (seesBilling ? `${n} not billed` : null));
  add('was_not_billed', (n) => (seesBilling ? `${n} already not billed` : null));
  add('restored', (n) =>
    seesBilling ? `${n} restored to original service and billing` : `${n} restored to original service`,
  );
  if (!parts.length) return null;
  const warn = (counts.get('free_over_limit') ?? 0) > 0 || (counts.get('no_fee_service') ?? 0) > 0;
  return { text: parts.join(' · '), tone: warn ? 'warning' : 'muted' };
}
