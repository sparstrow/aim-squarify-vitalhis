import { AlertTriangle, Check, Loader2, RefreshCw, Trash2, UserCheck, UserRound } from 'lucide-react';
import type { LinkedService, ServiceReviewAction } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { HelpTarget } from '@/components/help/help-target';
import { CLIENTS_HELP } from '@/components/clients-help';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Where a service on a client or staff profile came from, as a small symbol:
 *   user          added by someone, no sessions yet (e.g. a new client set up ahead of time)
 *   user_in_use   added by someone, and sessions use it
 *   sessions      added because sessions used it
 *   review        sessions added it and no session uses it any more: Remove or Keep
 */
export type ServiceState = 'user' | 'user_in_use' | 'sessions' | 'review';

export function serviceState(s: LinkedService): ServiceState {
  if (s.needsReview) return 'review';
  if (s.source === 'sessions') return 'sessions';
  return s.sessions > 0 ? 'user_in_use' : 'user';
}

const sessionsText = (s: LinkedService) =>
  s.sessions ? `${s.sessions.toLocaleString()} ${s.sessions === 1 ? 'session' : 'sessions'}${s.lastSessionAt ? `, last ${formatDate(s.lastSessionAt)}` : ''}` : 'no sessions yet';

/** One line for a tooltip or screen reader. */
export function serviceHint(s: LinkedService): string {
  switch (serviceState(s)) {
    case 'review':
      return 'Needs review: added from Clockify sessions, but no session uses it now. It may have been logged by mistake.';
    case 'sessions':
      return `From Clockify sessions · ${sessionsText(s)}`;
    default:
      return `Added by ${s.addedBy ?? 'a user'} · ${sessionsText(s)}`;
  }
}

export function ServiceStateIcon({ service, className }: { service: LinkedService; className?: string }) {
  const state = serviceState(service);
  const Icon = state === 'review' ? AlertTriangle : state === 'sessions' ? RefreshCw : state === 'user_in_use' ? UserCheck : UserRound;
  return (
    <Icon
      className={cn('size-3 shrink-0', state === 'review' ? 'text-amber-600 dark:text-warning' : 'text-muted-foreground', className)}
      aria-hidden="true"
    />
  );
}

export function ServiceBadge({ service, className }: { service: LinkedService; className?: string }) {
  const review = service.needsReview;
  return (
    <Badge
      variant={review ? 'outline' : 'secondary'}
      className={cn('max-w-36 gap-1 font-normal', review && 'border-amber-500/50 bg-warning/15 text-amber-800 dark:text-warning', className)}
      title={`${service.name}. ${serviceHint(service)}`}
    >
      <ServiceStateIcon service={service} />
      <span className="truncate">{service.name}</span>
      <span className="sr-only">. {serviceHint(service)}</span>
    </Badge>
  );
}

/** Up to `max` badges then "+n"; services that need review come first. */
export function ServiceBadgeList({ services, max = 3, empty = 'None yet' }: { services: LinkedService[]; max?: number; empty?: string }) {
  if (!services.length) return <span className="text-muted-foreground">{empty}</span>;
  const ordered = [...services].sort((a, b) => Number(b.needsReview) - Number(a.needsReview));
  const shown = ordered.slice(0, max);
  return (
    <span className="flex min-w-0 items-center gap-1 overflow-hidden max-md:flex-wrap">
      {shown.map((s) => (
        <ServiceBadge key={s.id} service={s} />
      ))}
      {services.length > shown.length && (
        <Badge variant="outline" className="shrink-0 font-normal text-muted-foreground" title={ordered.slice(max).map((s) => s.name).join(', ')}>
          +{services.length - shown.length}
        </Badge>
      )}
    </span>
  );
}

/** The four symbols, explained. */
export function ServiceLegend({ className }: { className?: string }) {
  const item = (icon: React.ReactNode, label: string) => (
    <span className="inline-flex items-center gap-1">
      {icon}
      {label}
    </span>
  );
  return (
    <p className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground', className)}>
      <HelpTarget help={CLIENTS_HELP.serviceSymbols}>Symbols</HelpTarget>
      {item(<UserRound className="size-3" aria-hidden="true" />, 'Added by a user')}
      {item(<UserCheck className="size-3" aria-hidden="true" />, 'Added by a user, in use')}
      {item(<RefreshCw className="size-3" aria-hidden="true" />, 'From Clockify sessions')}
      {item(<AlertTriangle className="size-3 text-amber-600 dark:text-warning" aria-hidden="true" />, 'Needs review')}
    </p>
  );
}

/**
 * Services that need review, each with the problem and Remove / Keep. Shown in the client and staff
 * panes. `pendingId` is the service being saved.
 */
export function ServiceReviewList(props: {
  services: LinkedService[];
  canEdit: boolean;
  pendingId: string | null;
  onReview: (serviceId: string, action: ServiceReviewAction['action']) => void;
}) {
  const review = props.services.filter((s) => s.needsReview);
  if (!review.length) return null;
  return (
    <div className="space-y-2 rounded-md border border-amber-500/40 bg-warning/10 p-3" role="region" aria-label="Services that need review">
      <p className="flex items-center gap-2 text-sm font-medium text-amber-800 dark:text-warning">
        <AlertTriangle className="size-4" aria-hidden="true" />
        <HelpTarget help={CLIENTS_HELP.serviceReview}>{review.length === 1 ? '1 service needs review' : `${review.length} services need review`}</HelpTarget>
      </p>
      <p className="text-xs text-muted-foreground">
        Clockify sessions added {review.length === 1 ? 'this' : 'these'}, but no session uses {review.length === 1 ? 'it' : 'them'} any more. A session was probably logged under the
        wrong service and then corrected or deleted.
      </p>
      <ul className="space-y-1.5">
        {review.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-2 rounded-md bg-card px-2.5 py-1.5 text-sm">
            <span className="min-w-0 truncate font-medium" title={s.name}>
              {s.name}
            </span>
            {props.canEdit && (
              <span className="flex shrink-0 gap-1">
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={props.pendingId !== null} onClick={() => props.onReview(s.id, 'remove')}>
                  {props.pendingId === s.id ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                  Remove
                </Button>
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={props.pendingId !== null} onClick={() => props.onReview(s.id, 'keep')}>
                  <Check aria-hidden="true" />
                  Keep
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
