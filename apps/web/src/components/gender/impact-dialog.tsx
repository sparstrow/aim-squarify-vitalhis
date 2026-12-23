import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { genderImpactTotal, type AppointmentBulkDeleteResult, type GenderPreview, type GenderPreviewRequest } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { HelpTarget } from '@/components/help/help-target';
import { api } from '@/lib/api';
import { GENDER_HELP } from './help';

/** What to do with the booked sessions a change flags. */
export type GenderChoice = 'keep' | 'delete';
type Removed = { deleted: number; failed: number };

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const fetchPreview = (body: GenderPreviewRequest) => api<GenderPreview>('/gender-rule/preview', { method: 'POST', body });

/**
 * Before a change that can break the gender rule: ask the server which sessions it flags. With none,
 * `direct` runs at once; otherwise `found` holds them for GenderImpactDialog.
 */
export function useGenderPreview() {
  const [found, setFound] = useState<GenderPreview | null>(null);
  const look = useMutation({ mutationFn: fetchPreview, onError: (e) => toast.error(e.message) });
  return {
    found,
    checking: look.isPending,
    clear: () => setFound(null),
    check: (body: GenderPreviewRequest, direct: () => void) =>
      look.mutate(body, { onSuccess: (p) => (genderImpactTotal(p) > 0 ? setFound(p) : direct()) }),
    /** After the change is saved. Deletes the booked sessions when asked, from a fresh list: time has passed. */
    finish: async (choice: GenderChoice, body: GenderPreviewRequest): Promise<Removed | null> => {
      if (choice !== 'delete') return null;
      const { bookedIds } = await fetchPreview(body);
      if (!bookedIds.length) return { deleted: 0, failed: 0 };
      const r = await api<AppointmentBulkDeleteResult>('/appointments/bulk-delete', { method: 'POST', body: { ids: bookedIds } });
      return { deleted: r.deleted, failed: r.failed };
    },
  };
}

export function deletedToast(r: Removed) {
  if (r.deleted) toast.success(`${plural(r.deleted, 'booked session')} deleted`);
  if (r.failed) toast.error(`${plural(r.failed, 'session')} couldn’t be deleted. Do ${r.failed === 1 ? 'it' : 'them'} from Appointments.`);
}

/** The sessions a change flags, what happens to each kind, and what to do with the booked ones. */
export function GenderImpactDialog({
  preview: p,
  title,
  confirm,
  busy,
  onCancel,
  onConfirm,
}: {
  preview: GenderPreview;
  title: string;
  confirm: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (choice: GenderChoice) => void;
}) {
  const id = useId();
  const [choice, setChoice] = useState<GenderChoice>('keep');
  const capped = p.bookedIds.length < p.booked;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={GENDER_HELP.impact}>{title}</HelpTarget>
          </DialogTitle>
          <DialogDescription>The clinic doesn’t book a male therapist with a female client, and these sessions still do.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 rounded-md border border-warning/50 bg-warning/10 p-3 text-sm" role="alert">
          <p className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-warning">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            {plural(genderImpactTotal(p), 'session')} ahead
          </p>
          <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
            {p.booked > 0 && (
              <li>
                {plural(p.booked, 'booked session')}
                {p.bookedLate > 0 && <span className="font-medium text-foreground"> ({p.bookedLate} within {p.noticeHours} hours)</span>}: {choice === 'delete' ? 'deleted from Clockify' : `${p.booked === 1 ? 'stays' : 'stay'} booked, with a warning`}
              </li>
            )}
            {p.drafts > 0 && <li>{plural(p.drafts, 'draft session')}: not published until the therapist is changed</li>}
            {p.standing > 0 && (
              <li>
                {plural(p.standing, 'recurring session')}: {p.standing === 1 ? 'makes' : 'make'} no new sessions until the therapist is changed
              </li>
            )}
            {p.programs > 0 && <li>{plural(p.programs, 'program session')} not booked yet: can’t be booked until the therapist is changed</li>}
          </ul>
          {!!p.pairs?.length && (
            <ul className="max-h-40 space-y-1 overflow-y-auto border-t border-warning/30 pt-2" aria-label="Clients and therapists">
              {p.pairs.map((x) => (
                <li key={`${x.staffId}|${x.clientId}`} className="flex justify-between gap-3">
                  <span className="min-w-0">
                    {x.clientName} <span className="text-muted-foreground">with {x.staffName}</span>
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">{x.booked ? `${x.booked} booked` : `${x.planned} planned`}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {p.bookedIds.length > 0 && (
          <fieldset className="space-y-1.5 text-sm" disabled={busy}>
            <legend className="mb-1 font-medium">What should happen to the booked sessions?</legend>
            {(
              [
                ['keep', 'Keep them, and change the therapists one by one'],
                ['delete', capped ? `Delete the next ${p.bookedIds.length} from Clockify` : 'Delete them from Clockify'],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="flex items-center gap-2">
                <input type="radio" name={id} checked={choice === v} onChange={() => setChoice(v)} className="accent-primary" />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant={choice === 'delete' ? 'destructive' : 'default'} onClick={() => onConfirm(choice)} disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {confirm}
            {choice === 'delete' && ' and delete sessions'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
