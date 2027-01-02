import { useQuery } from '@tanstack/react-query';
import { CalendarX2 } from 'lucide-react';
import type { CancellationHistory } from '@vitalhis/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { OpenClientProfile } from '@/components/open-profile-button';
import { SidePane } from '@/components/side-pane';
import { ErrorState } from '@/components/states';
import { api } from '@/lib/api';
import { Dot, KIND_COLORS, KIND_LABELS, monthLabel } from './charts';
import { OutcomeBadge, sessionWhen } from './outcome';

/** One client's cancellations of every kind, over the twelve months of the page. A session opens its details. */
export function CancellationHistoryPane({ client, month, onClose, onOpen }: { client: { id: string; name: string }; month: string; onClose: () => void; onOpen: (id: string) => void }) {
  const q = useQuery({ queryKey: ['appointments', 'cancellations', 'client', client.id, month], queryFn: () => api<CancellationHistory>(`/cancellations/clients/${client.id}?month=${month}`) });
  return (
    <SidePane
      label="Client’s cancellations"
      icon={<CalendarX2 />}
      title={
        <span className="flex items-center gap-1">
          <span className="truncate">{client.name}</span>
          <OpenClientProfile clientId={client.id} name={client.name} className="size-7" />
        </span>
      }
      description={q.data ? `${q.data.sessions.length} cancelled since ${monthLabel(q.data.from)}` : 'Loading…'}
      onClose={onClose}
    >
      {q.isPending ? (
        <div className="space-y-2" role="status" aria-label="Loading cancellations">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : q.isError ? (
        <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />
      ) : q.data.sessions.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing cancelled in these months.</p>
      ) : (
        <ul className="-m-4 divide-y">
          {q.data.sessions.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => onOpen(s.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{sessionWhen(s.startAt)}</span>
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Dot color={KIND_COLORS[s.kind]} />
                    {[KIND_LABELS[s.kind], s.staffName].filter(Boolean).join(', ')}
                  </span>
                </span>
                <OutcomeBadge session={s} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </SidePane>
  );
}
