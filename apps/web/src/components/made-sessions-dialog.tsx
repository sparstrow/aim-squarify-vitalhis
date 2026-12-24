import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2 } from 'lucide-react';
import type { MadeMode, ScopeResult, StandingMadeQuery, StandingMadeResponse } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { MadeList, showScopeResult } from '@/components/series-scope';
import { SCOPE_HELP } from '@/components/standing-scope-help';
import { api, ApiRequestError } from '@/lib/api';
import { useCan } from '@/lib/session';

export interface MadeTarget {
  /** The standing sessions that were changed or removed. */
  standingSessionIds: string[];
  /** Sessions already made on or after this date (YYYY-MM-DD). */
  from: string;
  mode: MadeMode;
}

/** Can this person change (update) or delete sessions already made from a standing session? */
export function useCanTouchMade(mode: MadeMode) {
  const plan = useCan('schedule.plan');
  const edit = useCan('appointments.edit');
  const del = useCan('appointments.delete');
  return plan && (mode === 'update' ? edit : del);
}

const plural = (n: number) => `${n} session${n === 1 ? '' : 's'}`;
const dateText = (iso: string) => new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric' }).format(new Date(`${iso}T00:00:00`));

/**
 * After a standing session was changed (or removed): "Also change the N sessions already made from <date>?",
 * a tickable list, Change them / Leave them. Nothing is shown when none were made or the list can't be read
 * and the person skips it. `onFinished` is called once it is settled either way.
 */
export function MadeSessionsDialog({ target, onFinished }: { target: MadeTarget | null; onFinished: () => void }) {
  const queryClient = useQueryClient();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const list = useQuery({
    queryKey: ['standing-sessions', 'made', target?.standingSessionIds, target?.from, target?.mode],
    queryFn: () => api<StandingMadeResponse>('/standing-sessions/made', { method: 'POST', body: target! satisfies StandingMadeQuery }),
    enabled: !!target,
    retry: false,
    gcTime: 0,
  });
  const sessions = list.data?.sessions ?? [];

  useEffect(() => {
    if (list.data) setTicked(new Set(list.data.sessions.map((s) => s.id)));
    if (list.data && list.data.sessions.length === 0) onFinished();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data]);

  const apply = useMutation({
    mutationFn: () => api<ScopeResult>('/standing-sessions/apply-made', { method: 'POST', body: { mode: target!.mode, entryIds: [...ticked] } }),
    onSuccess: (r) => {
      showScopeResult(r, target!.mode === 'delete' ? 'deleted' : 'changed');
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      void queryClient.invalidateQueries({ queryKey: ['calendar'] });
      void queryClient.invalidateQueries({ queryKey: ['clients', 'detail'] });
      onFinished();
    },
  });

  const open = !!target && (sessions.length > 0 || list.isError);
  if (!open) return null;
  const del = target.mode === 'delete';
  const err = apply.error instanceof ApiRequestError ? apply.error : null;
  return (
    <Dialog open onOpenChange={(o) => !o && !apply.isPending && onFinished()}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => apply.isPending && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={SCOPE_HELP.made}>
              {list.isError ? 'Sessions already made' : `Also ${del ? 'delete' : 'change'} the ${plural(sessions.length)} already made from ${dateText(target.from)}?`}
            </HelpTarget>
          </DialogTitle>
          <DialogDescription>
            {del
              ? 'They are in Clockify already. Deleting them there can’t be undone.'
              : 'The recurring session only decides the weeks not made yet. Change them too so they match.'}
          </DialogDescription>
        </DialogHeader>
        {list.isError && (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden="true" />
            <AlertTitle>Couldn’t check the sessions already made</AlertTitle>
            <AlertDescription>{list.error.message}</AlertDescription>
          </Alert>
        )}
        {list.isPending && <Skeleton className="h-24 w-full" />}
        {err && (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden="true" />
            <AlertTitle>Not changed</AlertTitle>
            <AlertDescription>{err.message}</AlertDescription>
          </Alert>
        )}
        {sessions.length > 0 && <MadeList sessions={sessions} ticked={ticked} onTicked={setTicked} disabled={apply.isPending} nameClients label="Sessions already made" />}
        <DialogFooter>
          <Button variant="outline" onClick={onFinished} disabled={apply.isPending}>
            {list.isError ? 'Continue' : 'Leave them'}
          </Button>
          {sessions.length > 0 && (
            <Button variant={del ? 'destructive' : 'default'} onClick={() => apply.mutate()} disabled={ticked.size === 0 || apply.isPending}>
              {apply.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {del ? 'Delete' : 'Change'} {ticked.size === sessions.length ? 'them' : plural(ticked.size)}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Hold the target to ask about; `ask` opens the prompt, `element` goes anywhere in the tree. */
export function useMadePrompt(onFinished?: () => void) {
  const [target, setTarget] = useState<MadeTarget | null>(null);
  return {
    ask: (t: MadeTarget) => setTarget(t),
    element: (
      <MadeSessionsDialog
        target={target}
        onFinished={() => {
          setTarget(null);
          onFinished?.();
        }}
      />
    ),
  };
}
