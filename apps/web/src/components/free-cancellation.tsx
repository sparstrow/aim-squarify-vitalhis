import { useId, useSyncExternalStore } from 'react';
import type { CancellationResult, StatusPreviewResponse } from '@vitalhis/shared';
import { APPOINTMENTS_HELP } from '@/components/appointments-help';
import { HelpTarget } from '@/components/help/help-target';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

const dayOf = (iso: string) => new Date(`${iso}T12:00:00`);
const shortDay = new Intl.DateTimeFormat('en-CA', { month: 'long', day: 'numeric' });
const monthName = new Intl.DateTimeFormat('en-CA', { month: 'long' });

// ─── The tick box under Status ───

/**
 * "Use the free emergency cancellation", for the late statuses while the cancellation policy is on. With a status
 * just picked (`isNew`) it's ticked by itself when there is a free one left; on a session that is late already it
 * shows whether that one used it. Unticked, the fee applies and the free one is kept. `value`: what was clicked,
 * null when nothing was. Nothing when no session in the preview has that choice.
 */
export function FreeCancellationTick({ preview, value, isNew, onChange }: { preview: StatusPreviewResponse | undefined; value: boolean | null; isNew: boolean; onChange: (use: boolean | null) => void }) {
  const id = useId();
  const choices = preview?.enabled ? preview.sessions.flatMap((s) => (s.free ? [s.free] : [])) : [];
  if (!choices.length) return null;
  const several = preview!.sessions.length > 1;
  const left = choices.some((c) => c.left);
  const usedOn = choices[0]!.usedOn;
  const was = isNew || choices.some((c) => c.on);
  const checked = value ?? was;
  // Nothing to explain about one that is as it was saved.
  const asSaved = !isNew && checked === was;
  const why = left
    ? checked || asSaved
      ? null
      : `The cancellation fee applies, and ${several ? 'the clients keep their free ones' : 'the client keeps the free one'} for later in the month.`
    : several
      ? 'None of these clients has one left that month.'
      : `Already used${usedOn ? ` on ${shortDay.format(dayOf(usedOn))}` : ''}: none left that month.`;
  return (
    <div className="space-y-1 rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <Checkbox id={id} checked={left && checked} disabled={!left} onCheckedChange={(v) => onChange((v === true) === was ? null : v === true)} aria-describedby={why ? `${id}-why` : undefined} />
        <HelpTarget help={APPOINTMENTS_HELP.useFree}>
          <Label htmlFor={id} className={cn('text-sm font-medium', !left && 'text-muted-foreground')}>
            {several ? 'Use free emergency cancellations' : 'Use the free emergency cancellation'}
          </Label>
        </HelpTarget>
      </div>
      {why && (
        <p id={`${id}-why`} className="pl-6 text-xs text-muted-foreground">
          {why}
        </p>
      )}
    </div>
  );
}

// ─── The pop-up after saving ───

interface Shown {
  results: CancellationResult[];
  /** The client of a session, to list them when there are several. */
  clientOf: (sessionId: string) => string | null | undefined;
}

// Kept outside React: the form that saved closes at the same moment.
let shown: Shown | null = null;
const listeners = new Set<() => void>();
const put = (next: Shown | null) => {
  shown = next;
  listeners.forEach((l) => l());
};

/** Says what a save did with the client's free cancellation. Does nothing when it wasn't a late or free one. */
export function showCancellations(results: CancellationResult[] | undefined, clientOf: Shown['clientOf']) {
  if (results?.length) put({ results, clientOf });
}

const leftText = (r: CancellationResult) => {
  const month = monthName.format(dayOf(r.day));
  return r.freeLeft ? `${r.freeLeft} left for ${month}.` : `None left for ${month}.`;
};

function describe(r: CancellationResult, seesBilling: boolean): { title: string; text: string } {
  switch (r.outcome) {
    case 'free':
      return r.sameDay
        ? { title: 'Covered by the free emergency cancellation', text: `One was already used that day, and it covers this session too. ${leftText(r)}` }
        : { title: 'Free emergency cancellation used', text: `${seesBilling ? 'This session won’t be billed. ' : ''}${leftText(r)}` };
    case 'free_over_limit':
      return { title: 'Saved as free, over the monthly limit', text: 'The client had already used the free emergency cancellations for that month.' };
    case 'fee':
      return {
        title: seesBilling ? 'Cancellation fee charged' : 'Cancellation fee service set',
        text: r.freeLeft ? `The free emergency cancellation wasn’t used. ${leftText(r)}` : `No free emergency cancellation left for ${monthName.format(dayOf(r.day))}.`,
      };
    case 'no_fee_service':
      return {
        title: 'Free emergency cancellation not used',
        text: seesBilling
          ? 'There is no matching cancellation fee service for this client, so the billing stayed as it was. Set it by hand.'
          : 'There is no matching cancellation fee service for this client. Tell the person who does the billing.',
      };
  }
}

/** Mounted once, beside the toasts. */
export function CancellationResultDialog() {
  const now = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => shown,
  );
  const seesBilling = useCan('billing.status');
  if (!now) return null;
  const one = now.results.length === 1 ? now.results[0]! : null;
  const single = one && describe(one, seesBilling);
  const client = one && now.clientOf(one.id);
  const groups = new Map<string, CancellationResult[]>();
  for (const r of [...now.results].sort((x, y) => x.day.localeCompare(y.day))) {
    const { title } = describe(r, seesBilling);
    groups.set(title, [...(groups.get(title) ?? []), r]);
  }
  return (
    <Dialog open onOpenChange={(open) => !open && put(null)}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{single ? single.title : 'What happened with the cancellations'}</DialogTitle>
          <DialogDescription>
            {single ? `${client ? `${client}, ${shortDay.format(dayOf(one.day))}. ` : ''}${single.text}` : `${now.results.length} sessions, saved to Clockify.`}
          </DialogDescription>
        </DialogHeader>
        {!single && (
          <div className="min-h-0 space-y-4 overflow-y-auto">
            {[...groups].map(([title, list]) => (
              <section key={title} className="space-y-1.5">
                <h3 className="text-sm font-medium">
                  {title} ({list.length})
                </h3>
                <ul className="divide-y rounded-lg border">
                  {list.map((r) => (
                    <li key={r.id} className="flex justify-between gap-3 px-3 py-2 text-sm">
                      <span className="min-w-0 truncate">{now.clientOf(r.id) ?? 'Client'}</span>
                      <span className="shrink-0 text-muted-foreground">{shortDay.format(dayOf(r.day))}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        <DialogFooter>
          <Button onClick={() => put(null)}>OK</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
