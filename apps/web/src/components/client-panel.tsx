import { useEffect, useId, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CalendarDays, History, Loader2, Stethoscope, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import type { ClientDetail, ServicesResponse } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { DetailRow, TagPicker } from '@/components/appointment-panel';
import { SidePane } from '@/components/side-pane';
import { ErrorState } from '@/components/states';
import { api } from '@/lib/api';
import { formatDate, formatDuration, formatRelative, formatTimeRange } from '@/lib/format';
import { useCan } from '@/lib/session';

export const servicesQuery = {
  queryKey: ['services'],
  queryFn: () => api<ServicesResponse>('/services'),
  staleTime: 5 * 60_000,
};

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

function SessionDate({ iso, empty }: { iso: string | null; empty: string }) {
  if (!iso) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <span>
      {formatDate(iso)} <span className="text-muted-foreground">· {formatRelative(iso)}</span>
    </span>
  );
}

/** Client details beside the table, with the services they take (editable here). */
export function ClientDetailsPane({ id, onClose }: { id: string; onClose: () => void }) {
  const canEdit = useCan('clients.edit');
  const queryClient = useQueryClient();
  const fieldId = useId();
  const detail = useQuery({ queryKey: ['clients', 'detail', id], queryFn: () => api<ClientDetail>(`/clients/${id}`) });
  const services = useQuery({ ...servicesQuery, enabled: canEdit });
  const c = detail.data;

  const saved = useMemo(() => c?.services.map((s) => s.id) ?? [], [c]);
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => setPicked(saved), [saved]);
  const dirty = !!c && !sameSet(picked, saved);

  // Active services, plus any this client already has that went inactive (they may stay).
  const options = useMemo(() => {
    const all = services.data?.services ?? c?.services ?? [];
    return all.filter((s) => s.active || saved.includes(s.id)).map((s) => ({ id: s.id, name: s.active ? s.name : `${s.name} (no longer offered)` }));
  }, [services.data, c, saved]);

  const save = useMutation({
    mutationFn: (serviceIds: string[]) => api<ClientDetail>(`/clients/${id}/services`, { method: 'PUT', body: { serviceIds } }),
    onSuccess: (next) => {
      queryClient.setQueryData(['clients', 'detail', id], next);
      // Refresh the list, not this detail (a refetch would log another view).
      void queryClient.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
      toast.success('Services saved');
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <SidePane
      label="Client details"
      icon={<UserRound />}
      title={c ? c.name : 'Client details'}
      description={c ? (c.archived ? 'Archived in Clockify' : `${c.sessionsLastYear.toLocaleString()} sessions in the last 12 months`) : 'Loading…'}
      onClose={onClose}
      footer={
        canEdit && c ? (
          <>
            <Button variant="outline" onClick={() => setPicked(saved)} disabled={!dirty || save.isPending}>
              Reset
            </Button>
            <Button onClick={() => save.mutate(picked)} disabled={!dirty || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save services
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      {detail.isError ? (
        <ErrorState message={detail.error.message} onRetry={() => void detail.refetch()} />
      ) : !c ? (
        <div className="space-y-4">
          <Skeleton className="h-20 w-full" />
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : (
        <div className="space-y-5">
          <section className="space-y-2">
            <Label htmlFor={fieldId} className="flex items-center gap-2">
              <Stethoscope className="size-4 text-primary" aria-hidden="true" />
              Services taken
            </Label>
            {canEdit ? (
              services.isError ? (
                <ErrorState message={services.error.message} onRetry={() => void services.refetch()} />
              ) : (
                <TagPicker
                  id={fieldId}
                  value={picked}
                  options={options}
                  onChange={setPicked}
                  placeholder={services.isPending ? 'Loading services…' : 'Pick services'}
                  searchPlaceholder="Search services…"
                  unknownLabel="Unknown service"
                  disabled={services.isPending || save.isPending}
                />
              )
            ) : c.services.length ? (
              <div className="flex flex-wrap gap-1">
                {c.services.map((s) => (
                  <Badge key={s.id} variant="secondary" className="font-normal">
                    {s.name}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">None picked yet.</p>
            )}
            <p className="text-xs text-muted-foreground">Used for scheduling. Kept in VitalHIS only; Clockify isn’t changed.</p>
          </section>

          <div>
            <DetailRow icon={<History />} label="Last session">
              <SessionDate iso={c.lastSessionAt} empty="None yet" />
            </DetailRow>
            <DetailRow icon={<CalendarClock />} label="Next session">
              <SessionDate iso={c.nextSessionAt} empty="None booked" />
            </DetailRow>
          </div>

          <section>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
              <CalendarDays className="size-4 text-primary" aria-hidden="true" />
              Recent sessions
            </h3>
            {c.recentSessions.length ? (
              <ul className="divide-y rounded-md border">
                {c.recentSessions.map((s) => (
                  <li key={s.id} className="px-3 py-2 text-sm">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium">{formatDate(s.startAt)}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{formatDuration(s.durationSeconds)}</span>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {formatTimeRange(s.startAt, s.endAt)}
                      {s.serviceName && ` · ${s.serviceName}`}
                      {s.staffName && ` · ${s.staffName}`}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No sessions synced for this client.</p>
            )}
          </section>
        </div>
      )}
    </SidePane>
  );
}
