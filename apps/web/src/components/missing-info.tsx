import { ChevronRight, CircleAlert } from 'lucide-react';
import { CLIENT_MISSING_LABELS, CLIENT_MISSING_WHY, PLAN_ONLY_MISSING, STAFF_MISSING_LABELS, STAFF_MISSING_WHY, type ClientMissing, type StaffMissing } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { CLIENTS_HELP } from '@/components/clients-help';
import { STAFF_HELP } from '@/components/staff-profile/help';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

/** How long to wait for the place to load (the agreed schedule is read when its tab opens). */
const FILL_WAIT_MS = 5000;
const FILL_POLL_MS = 80;
let waiting: ReturnType<typeof setInterval> | undefined;

/**
 * Go to where one missing thing is filled in: the control marked `data-fill="<key>"` (several keys with spaces between). A button opens
 * its pop-up; a list is scrolled to and focused. Waits for it, as its tab may still be opening.
 */
export function openFill(key: ClientMissing | StaffMissing) {
  clearInterval(waiting);
  const until = Date.now() + FILL_WAIT_MS;
  waiting = setInterval(() => {
    const el = document.querySelector<HTMLButtonElement>(`[data-fill~="${key}"]`);
    if (el && !el.disabled) {
      clearInterval(waiting);
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'center' });
      el.focus({ preventScroll: true });
      // A list keeps its ring until it's left, so it's easy to spot.
      if (el.getAttribute('role') === 'combobox') {
        el.classList.add('ring-3', 'ring-ring/50', 'border-ring');
        el.addEventListener('blur', () => el.classList.remove('ring-3', 'ring-ring/50', 'border-ring'), { once: true });
      } else el.click();
    } else if (Date.now() > until) clearInterval(waiting);
  }, FILL_POLL_MS);
}

/** On a client's Overview: what scheduling needs and isn't filled in, each taking you to where it goes. */
export function ClientMissingCard({ missing, onFill, where }: { missing: readonly ClientMissing[]; onFill: (key: ClientMissing) => void; /** The name of the place it's filled in, e.g. "Availability". */ where: (key: ClientMissing) => string }) {
  const canEdit = useCan('clients.edit');
  const canPlan = useCan('schedule.plan');
  // Goals and standing sessions are per service.
  const serviceFirst = (k: ClientMissing) => (k === 'goal' || k === 'standing') && missing.includes('services');
  return (
    <MissingInfoCard
      dense
      help={CLIENTS_HELP.missing}
      items={missing.map((k) => ({
        key: k,
        label: CLIENT_MISSING_LABELS[k],
        where: where(k),
        why: serviceFirst(k) ? 'Add a service first.' : CLIENT_MISSING_WHY[k],
        onFill: (PLAN_ONLY_MISSING.includes(k) ? canPlan : canEdit) && !serviceFirst(k) ? () => onFill(k) : undefined,
      }))}
    />
  );
}

/** The same on a staff profile's Overview. */
export function StaffMissingCard({ missing, onFill }: { missing: readonly StaffMissing[]; onFill: (key: StaffMissing) => void }) {
  const canEdit = useCan('staff.edit');
  return (
    <MissingInfoCard
      help={STAFF_HELP.missing}
      items={missing.map((k) => ({ key: k, label: STAFF_MISSING_LABELS[k], why: STAFF_MISSING_WHY[k], onFill: canEdit ? () => onFill(k) : undefined }))}
    />
  );
}

/** An item without `onFill` is shown for reading (this account can't change it). */
function MissingInfoCard({ help, items, dense }: { help: HelpEntry; items: { key: string; label: string; why: string; where?: string; onFill?: () => void }[]; /** One line each, with where it's filled in; why it matters shows on hover, and under it on phones. */ dense?: boolean }) {
  if (dense)
    return (
      <Card className="gap-0 overflow-hidden py-0">
        <h3 className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold">
          <CircleAlert className="size-4 text-warning" aria-hidden="true" />
          <HelpTarget help={help}>Missing information</HelpTarget>
          <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">
            {items.length} {items.length === 1 ? 'item' : 'items'}
          </span>
        </h3>
        <ul>
          {items.map((i) => {
            const body = (
              <span className="min-w-0 flex-1">
                <span className="block text-sm">{i.label}</span>
                <span className="block text-xs text-muted-foreground md:sr-only">{i.why}</span>
              </span>
            );
            const row = 'flex w-full items-center gap-2 px-4 py-1.5 text-left max-md:py-2.5';
            return (
              <li key={i.key} className="border-t" title={i.why}>
                {i.onFill ? (
                  <button type="button" onClick={i.onFill} className={cn(row, 'transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset')}>
                    {body}
                    <span className="shrink-0 text-xs text-primary">{i.where}</span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </button>
                ) : (
                  <div className={row}>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    );
  return (
    <Card>
      <CardContent className="space-y-3 max-md:px-4">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <CircleAlert className="size-4 text-warning" aria-hidden="true" />
            <HelpTarget help={help}>Missing information</HelpTarget>
            <span className="font-normal text-muted-foreground tabular-nums">{items.length}</span>
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">{items.some((i) => i.onFill) ? 'Scheduling needs these. Click one to fill it in.' : 'Scheduling needs these.'}</p>
        </div>
        <ul className="grid gap-x-6 md:grid-cols-2">
          {items.map((i) => {
            const body = (
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{i.label}</span>
                <span className="block text-xs text-muted-foreground">{i.why}</span>
              </span>
            );
            return (
              <li key={i.key} className="border-t">
                {i.onFill ? (
                  <button
                    type="button"
                    onClick={i.onFill}
                    className="flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {body}
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </button>
                ) : (
                  <div className="flex items-center gap-3 px-2 py-2.5">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

// ─── Table cells ───

/** A value, or a grey "Not set". */
export function ValueCell({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="text-muted-foreground">Not set</span>;
  return (
    <span className="block truncate" title={value}>
      {value}
    </span>
  );
}

/** How many things scheduling needs aren't filled in, and which. `needed` is false when nobody schedules them. */
export function MissingCell({ labels, needed }: { labels: string[]; needed: boolean }) {
  if (!needed) return <span className="text-muted-foreground">—</span>;
  if (!labels.length) return <span className="text-muted-foreground">Nothing missing</span>;
  const names = labels.join(', ');
  return (
    <span className="flex items-center gap-1.5 overflow-hidden" title={names}>
      <Badge variant="outline" className="shrink-0 border-transparent bg-warning/15 font-normal text-foreground tabular-nums">
        {labels.length}
      </Badge>
      <span className="truncate">{names}</span>
    </span>
  );
}

/** "3 missing" on a card; nothing when all is filled in. */
export function MissingBadge({ labels }: { labels: string[] }) {
  if (!labels.length) return null;
  return (
    <Badge variant="outline" className="border-transparent bg-warning/15 font-normal text-foreground" title={labels.join(', ')}>
      {labels.length} missing
    </Badge>
  );
}
