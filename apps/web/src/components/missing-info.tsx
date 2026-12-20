import { ChevronRight, CircleAlert } from 'lucide-react';
import { CLIENT_MISSING_LABELS, CLIENT_MISSING_WHY, PLAN_ONLY_MISSING, type ClientMissing } from '@vitalhis/shared';
import { Card, CardContent } from '@/components/ui/card';
import { HelpTarget } from '@/components/help/help-target';
import { CLIENTS_HELP } from '@/components/clients-help';
import { useCan } from '@/lib/session';

/** How long to wait for the place to load (the agreed schedule is read when its tab opens). */
const FILL_WAIT_MS = 5000;
const FILL_POLL_MS = 80;
let waiting: ReturnType<typeof setInterval> | undefined;

/**
 * Go to where one missing thing is filled in: the control marked `data-fill="<key>"`. A button opens
 * its pop-up; a list is scrolled to and focused. Waits for it, as its tab may still be opening.
 */
export function openFill(key: ClientMissing) {
  clearInterval(waiting);
  const until = Date.now() + FILL_WAIT_MS;
  waiting = setInterval(() => {
    const el = document.querySelector<HTMLButtonElement>(`[data-fill="${key}"]`);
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
export function MissingInfoCard({ missing, onFill }: { missing: readonly ClientMissing[]; onFill: (key: ClientMissing) => void }) {
  const canEdit = useCan('clients.edit');
  const canPlan = useCan('schedule.plan');
  const canFill = (k: ClientMissing) => (PLAN_ONLY_MISSING.includes(k) ? canPlan : canEdit);
  // Goals and standing sessions are per service.
  const serviceFirst = (k: ClientMissing) => (k === 'goal' || k === 'standing') && missing.includes('services');
  return (
    <Card>
      <CardContent className="space-y-3 max-md:px-4">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <CircleAlert className="size-4 text-warning" aria-hidden="true" />
            <HelpTarget help={CLIENTS_HELP.missing}>Missing information</HelpTarget>
            <span className="font-normal text-muted-foreground tabular-nums">{missing.length}</span>
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">Scheduling needs these. Click one to fill it in.</p>
        </div>
        <ul className="grid gap-x-6 md:grid-cols-2">
          {missing.map((k) => {
            const body = (
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{CLIENT_MISSING_LABELS[k]}</span>
                <span className="block text-xs text-muted-foreground">{serviceFirst(k) ? 'Add a service first.' : CLIENT_MISSING_WHY[k]}</span>
              </span>
            );
            return (
              <li key={k} className="border-t">
                {canFill(k) && !serviceFirst(k) ? (
                  <button
                    type="button"
                    onClick={() => onFill(k)}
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
