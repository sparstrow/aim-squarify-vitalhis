import { useInfiniteQuery } from '@tanstack/react-query';
import { Loader2, ScrollText } from 'lucide-react';
import type { AuditEvent, AuditListResponse } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { ADMIN_HELP } from '@/components/locations/help';
import { api } from '@/lib/api';
import { AUDIT_ACTION_LABELS } from '@/lib/audit-labels';
import { useCan } from '@/lib/session';

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

const OUTCOME_STYLE: Record<AuditEvent['outcome'], string> = {
  success: 'border-transparent bg-success/10 text-success',
  failure: 'border-transparent bg-warning/10 text-warning',
  denied: 'border-transparent bg-destructive/10 text-destructive',
};
const OUTCOME_LABEL: Record<AuditEvent['outcome'], string> = { success: 'Success', failure: 'Failed', denied: 'Denied' };

export function AuditLogPage() {
  const allowed = useCan('audit.read');
  const query = useInfiniteQuery({
    queryKey: ['audit-events'],
    enabled: allowed,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<AuditListResponse>(`/audit-events?limit=50${pageParam ? `&before=${pageParam}` : ''}`),
    getNextPageParam: (last) => last.nextCursor,
    refetchOnWindowFocus: false,
  });

  if (!allowed) return <NoAccess />;

  const events = query.data?.pages.flatMap((p) => p.events) ?? [];

  return (
    <>
      <PageHeader
        help={ADMIN_HELP.auditLog}
        title="Audit log"
        description="Every sign-in and every access to protected records. Entries can’t be edited or deleted."
      />
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !query.isPending && events.length === 0 ? (
        <EmptyState icon={<ScrollText />} title="No events yet">Events appear here as people use the app.</EmptyState>
      ) : (
        <>
        <Card className="gap-0 overflow-hidden py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-48">When</TableHead>
                <TableHead>User</TableHead>
                <TableHead>Event</TableHead>
                <TableHead className="w-24"><HelpTarget help={ADMIN_HELP.auditResult}>Result</HelpTarget></TableHead>
                <TableHead className="hidden lg:table-cell"><HelpTarget help={ADMIN_HELP.auditRecord}>Record</HelpTarget></TableHead>
                <TableHead className="hidden md:table-cell w-36">IP address</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.isPending
                ? Array.from({ length: 8 }, (_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 6 }, (__, j) => (
                        <TableCell key={j} className={j === 4 ? 'hidden lg:table-cell' : j === 5 ? 'hidden md:table-cell' : undefined}>
                          <Skeleton className="h-4 w-full max-w-32" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                : events.map((e) => (
                    <TableRow key={e.id}>
                      <TableCell className="whitespace-nowrap tabular-nums" title={e.occurredAt}>
                        {dateFmt.format(new Date(e.occurredAt))}
                      </TableCell>
                      <TableCell className="max-w-56 truncate">{e.actorEmail ?? <span className="text-muted-foreground">{e.metadata.via === 'cli' ? 'Command line' : 'Unknown'}</span>}</TableCell>
                      <TableCell>{AUDIT_ACTION_LABELS[e.action] ?? e.action}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={OUTCOME_STYLE[e.outcome]}>{OUTCOME_LABEL[e.outcome]}</Badge>
                      </TableCell>
                      <TableCell className="hidden max-w-48 truncate font-mono text-xs text-muted-foreground lg:table-cell">
                        {e.entityType ? `${e.entityType}${e.entityId ? `:${e.entityId}` : ''}` : '—'}
                      </TableCell>
                      <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">{e.ipAddress ?? '—'}</TableCell>
                    </TableRow>
                  ))}
            </TableBody>
          </Table>
          {query.hasNextPage && (
            <div className="flex justify-center border-t p-3">
              <Button variant="outline" size="sm" onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}>
                {query.isFetchingNextPage && <Loader2 className="animate-spin" aria-hidden="true" />}
                Load older events
              </Button>
            </div>
          )}
        </Card>
        </>
      )}
    </>
  );
}
