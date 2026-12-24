import { useId, useState } from 'react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ProgramBookedChoice, ProgramDetail, ProgramWeeklyPreview, ProgramWeeklyResult } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiRequestError } from '@/lib/api';
import { toInputDate } from '@/lib/date-ranges';
import { AffectedDates, weeklyResultText } from './affected-dates';

/** Take a client out of a weekly group from a date on. The dates they came before stay on record. */
export function LeaveDialog({
  detail,
  client,
  onClose,
  onSaved,
}: {
  detail: ProgramDetail;
  client: { clientId: string; name: string };
  onClose: () => void;
  onSaved: (next: ProgramDetail) => void;
}) {
  const id = useId();
  const today = toInputDate(new Date());
  const [from, setFrom] = useState(today);
  const [picked, setPicked] = useState<ProgramBookedChoice | null>(null);
  const url = `/programs/${encodeURIComponent(detail.id)}/clients/${encodeURIComponent(client.clientId)}/leave`;

  const preview = useQuery({
    queryKey: ['programs', 'leave-preview', detail.id, detail.version, client.clientId, from],
    queryFn: () => api<ProgramWeeklyPreview>(`${url}/preview`, { method: 'POST', body: { version: detail.version, from } }),
    enabled: !!from,
    placeholderData: keepPreviousData,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const p = preview.data;
  const choice: ProgramBookedChoice = p && !p.canReplace ? 'keep' : (picked ?? 'replace');

  const save = useMutation({
    mutationFn: () => api<ProgramWeeklyResult>(url, { method: 'POST', body: { version: detail.version, from, ...(p?.days.some((d) => d.booked) ? { booked: choice } : {}) } }),
    onSuccess: (r) => {
      toast.success(weeklyResultText(r));
      if (r.failed) toast.error(`${r.failed} ${r.failed === 1 ? 'session' : 'sessions'} couldn’t be deleted in Clockify. Check the coming dates.`);
      onSaved(r.detail);
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && err.code === 'booked_affected') void preview.refetch();
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Take {client.name} out of the group?</DialogTitle>
          <DialogDescription>They come off every date from the one you pick, and aren’t on new dates. Dates before it stay as they were.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-from`}>Not in the group from</Label>
            <Input id={`${id}-from`} type="date" min={today} value={from} onChange={(e) => setFrom(e.target.value)} className="sm:w-48" />
          </div>
          <AffectedDates
            preview={p}
            error={preview.error}
            loading={preview.isFetching}
            onRetry={() => void preview.refetch()}
            choice={choice}
            onChoice={setPicked}
            goneText="Comes off this date"
            replaceText="Delete their booked sessions in Clockify."
            keepText="Leave the booked sessions as they are. To cancel one for the family, or charge a late cancellation, do it on Appointments."
          />
          {save.isError && (
            <p className="text-sm text-destructive" role="alert">
              {save.error.message}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" disabled={!from || !p || preview.isFetching || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Take out
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
