import { useEffect, useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { Appointment, AppointmentBulkDeleteResult, AppointmentDetail, ScopeResult } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { HelpTarget } from '@/components/help/help-target';
import { APPOINTMENTS_HELP } from '@/components/appointments-help';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { api, ApiRequestError } from '@/lib/api';
import { formatDate, formatDuration, formatTimeRange } from '@/lib/format';
import { ScopePicker, SeriesImpact, showScopeResult, useScopeState, useSeries } from '@/components/series-scope';

const plural = (n: number) => `${n} session${n === 1 ? '' : 's'}`;

function SessionLine({ a, note }: { a: Appointment | undefined; note?: string }) {
  return (
    <li className="space-y-0.5 px-3 py-2 text-sm">
      <p className="font-medium">
        {a ? `${formatDate(a.startAt)} · ${formatTimeRange(a.startAt, a.endAt)}` : 'Session'}
        {a && <span className="font-normal text-muted-foreground"> · {formatDuration(a.durationSeconds)}</span>}
      </p>
      {a && (
        <p className="truncate text-xs text-muted-foreground">
          {a.clientName ?? 'No client'}
          {a.staffName && ` · ${a.staffName}`}
        </p>
      )}
      {note && <p className="text-xs text-destructive">{note}</p>}
    </li>
  );
}

/**
 * Confirms, then deletes the selected sessions in Clockify. Lists every session first, and needs an
 * explicit tick, because Clockify has no undo.
 */
export function BulkDeleteDialog({ rows, open, onClose }: { rows: Appointment[]; open: boolean; onClose: (keepSelectedIds?: string[]) => void }) {
  const queryClient = useQueryClient();
  const id = useId();
  const [understood, setUnderstood] = useState(false);

  const del = useMutation({
    mutationFn: () => api<AppointmentBulkDeleteResult>('/appointments/bulk-delete', { method: 'POST', body: { ids: rows.map((r) => r.id) } }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      if (!r.failed) toast.success(`${plural(r.deleted)} deleted in Clockify.`);
    },
  });

  useEffect(() => {
    if (open) {
      setUnderstood(false);
      del.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = () => {
    if (del.isPending) return;
    onClose(del.data ? del.data.results.filter((r) => r.status === 'failed').map((r) => r.id) : undefined);
  };
  const byId = new Map(rows.map((r) => [r.id, r]));
  const err = del.error instanceof ApiRequestError ? del.error : null;
  const failed = del.data?.results.filter((r) => r.status === 'failed') ?? [];

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-lg" onInteractOutside={(e) => del.isPending && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="size-4 text-destructive" aria-hidden="true" />
            <HelpTarget help={APPOINTMENTS_HELP.bulkDelete}>{del.data ? 'Delete finished' : `Delete ${plural(rows.length)}?`}</HelpTarget>
          </DialogTitle>
          <DialogDescription>
            {del.data
              ? `${plural(del.data.deleted)} deleted${del.data.failed ? `, ${del.data.failed} not deleted` : ''}.`
              : 'They’re deleted in Clockify too. Clockify has no undo.'}
          </DialogDescription>
        </DialogHeader>

        {err && (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden="true" />
            <AlertTitle>Nothing was deleted</AlertTitle>
            <AlertDescription>{err.message}</AlertDescription>
          </Alert>
        )}

        {del.data ? (
          failed.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium">These weren’t deleted (they stay selected)</p>
              <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border">
                {failed.map((f) => (
                  <SessionLine key={f.id} a={byId.get(f.id)} note={f.message} />
                ))}
              </ul>
            </div>
          )
        ) : (
          <>
            <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border" aria-label="Sessions to delete">
              {rows.map((a) => (
                <SessionLine key={a.id} a={a} />
              ))}
            </ul>
            <div className="flex items-start gap-2">
              <Checkbox id={`${id}-ok`} checked={understood} onCheckedChange={(v) => setUnderstood(v === true)} disabled={del.isPending} />
              <Label htmlFor={`${id}-ok`} className="text-sm leading-snug font-normal">
                I understand {rows.length === 1 ? 'this session' : `these ${plural(rows.length)}`} will be permanently deleted in Clockify.
              </Label>
            </div>
          </>
        )}

        <DialogFooter>
          {del.data ? (
            <Button onClick={close}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={close} disabled={del.isPending}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={() => del.mutate()} disabled={!understood || del.isPending}>
                {del.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                Delete {plural(rows.length)}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Confirms, then deletes one session in Clockify (from the details pane). Needs an explicit tick,
 * because Clockify has no undo. `onClose(true)` after it's deleted.
 */
export function DeleteSessionDialog({ a, open, onClose }: { a: AppointmentDetail; open: boolean; onClose: (deleted: boolean) => void }) {
  const queryClient = useQueryClient();
  const id = useId();
  const [understood, setUnderstood] = useState(false);
  // A session of a recurring series asks which events to delete (a standing session's only with schedule.plan).
  const series = useSeries(a, 'appointments.delete');
  const scopeState = useScopeState(a.id);
  const scoped = !!series.data?.kind;
  const del = useMutation<ScopeResult | void>({
    mutationFn: () =>
      scoped && scopeState.scope !== 'one'
        ? api<ScopeResult>(`/appointments/${a.id}`, { method: 'DELETE', body: { scope: scopeState.scope, ...(scopeState.scope === 'chosen' ? { ids: [...scopeState.ticked] } : {}) } })
        : api<void>(`/appointments/${a.id}`, { method: 'DELETE' }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['appointments'], predicate: (q) => !!result || q.queryKey[1] !== 'detail' });
      void queryClient.invalidateQueries({ queryKey: ['calendar'] });
      void queryClient.invalidateQueries({ queryKey: ['clients', 'detail'] });
      void queryClient.invalidateQueries({ queryKey: ['standing-sessions'] });
      if (result) showScopeResult(result, 'deleted');
      else toast.success('Session deleted in Clockify.');
      onClose(true);
    },
    onError: (e) => {
      // Gone or changed in Clockify: the list may be out of date.
      if (e instanceof ApiRequestError && (e.code === 'not_found' || e.code === 'changed_in_clockify')) void queryClient.invalidateQueries({ queryKey: ['appointments'] });
    },
  });

  useEffect(() => {
    if (open) {
      setUnderstood(false);
      scopeState.reset();
      del.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const err = del.error instanceof ApiRequestError ? del.error : del.error ? { message: del.error.message } : null;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !del.isPending && onClose(false)}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => del.isPending && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="size-4 text-destructive" aria-hidden="true" />
            <HelpTarget help={APPOINTMENTS_HELP.deleteSession}>Delete this session?</HelpTarget>
          </DialogTitle>
          <DialogDescription>It’s deleted in Clockify too. Clockify has no undo.</DialogDescription>
        </DialogHeader>
        {err && (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden="true" />
            <AlertTitle>Not deleted</AlertTitle>
            <AlertDescription>{err.message}</AlertDescription>
          </Alert>
        )}
        <ul className="divide-y rounded-lg border" aria-label="Session to delete">
          <li className="space-y-0.5 px-3 py-2 text-sm">
            <p className="font-medium">
              {formatDate(a.startAt)} · {formatTimeRange(a.startAt, a.endAt)}
              <span className="font-normal text-muted-foreground"> · {formatDuration(a.durationSeconds)}</span>
            </p>
            <p className="text-xs break-words text-muted-foreground">
              {a.clientName ?? 'No client'}
              {a.serviceName && ` · ${a.serviceName}`}
              {a.staffName && ` · ${a.staffName}`}
            </p>
          </li>
        </ul>
        {scoped && series.data && (
          <>
            <ScopePicker series={series.data} mode="delete" scope={scopeState.scope} onScope={scopeState.setScope} ticked={scopeState.ticked} onTicked={scopeState.setTicked} disabled={del.isPending} />
            <SeriesImpact
              id={a.id}
              enabled={open}
              query={{ mode: 'delete', scope: scopeState.scope, ...(scopeState.scope === 'chosen' ? { ids: [...scopeState.ticked].sort() } : {}) }}
            />
          </>
        )}
        <div className="flex items-start gap-2">
          <Checkbox id={`${id}-ok`} checked={understood} onCheckedChange={(v) => setUnderstood(v === true)} disabled={del.isPending} />
          <Label htmlFor={`${id}-ok`} className="text-sm leading-snug font-normal">
            I understand {scoped && scopeState.scope !== 'one' ? 'these sessions' : 'this session'} will be permanently deleted in Clockify.
          </Label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose(false)} disabled={del.isPending}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => del.mutate()}
            disabled={!understood || del.isPending || series.isLoading || (scoped && scopeState.scope === 'chosen' && scopeState.ticked.size === 0)}
          >
            {del.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
            {scoped && scopeState.scope !== 'one' ? 'Delete sessions' : 'Delete session'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
