import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Plus, Repeat, Tent } from 'lucide-react';
import { APPOINTMENT_READ_PERMISSIONS, type ProgramSummary } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RowCards, type TableColumnDef } from '@/components/data-table';
import { HelpTarget } from '@/components/help/help-target';
import { BOOKED_STATUS_META, formatDateRange, formatProgramDate } from '@/components/programs/draft';
import { PROGRAMS_HELP } from '@/components/programs/help';
import { weeklyLabel } from '@/components/programs/weekly-text';
import { NewProgramDialog } from '@/components/programs/new-program-dialog';
import { useProgramsList } from '@/components/programs/queries';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { useCan, useCanAny } from '@/lib/session';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';

const COLUMNS: Pick<TableColumnDef, 'key' | 'label'>[] = [
  { key: 'name', label: 'Program' },
  { key: 'dates', label: 'Dates' },
  { key: 'days', label: 'Days' },
  { key: 'staff', label: 'Therapists' },
  { key: 'clients', label: 'Clients' },
  { key: 'status', label: 'Status' },
];

function StatusBadge({ state }: { state: ProgramSummary['bookedState'] }) {
  const meta = BOOKED_STATUS_META[state];
  return (
    <Badge variant="outline" className={cn('whitespace-nowrap', meta.className)}>
      {meta.label}
    </Badge>
  );
}

function renderCell(key: string, p: ProgramSummary) {
  switch (key) {
    case 'name':
      return <span className="block truncate font-medium">{p.name}</span>;
    case 'dates':
      return p.weekly ? (
        <span className="text-muted-foreground tabular-nums">
          <Repeat className="mr-1.5 inline size-3.5 align-text-bottom" aria-hidden="true" />
          {weeklyLabel(p.weekly)}
          {p.weekly.endsOn && ` until ${formatProgramDate(p.weekly.endsOn)}`}
          <span className="block text-xs">Led by {p.weekly.leadName}</span>
        </span>
      ) : (
        <span className="whitespace-nowrap text-muted-foreground tabular-nums">{formatDateRange(p.firstDate, p.lastDate)}</span>
      );
    case 'days':
      return <span className="tabular-nums">{p.dayCount}</span>;
    case 'staff':
      return <span className="tabular-nums">{p.staffCount}</span>;
    case 'clients':
      return <span className="tabular-nums">{p.clientCount}</span>;
    case 'status':
      return <StatusBadge state={p.bookedState} />;
    default:
      return null;
  }
}

export function ProgramsPage() {
  const allowed = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  const canPlan = useCan('schedule.plan');
  const isOwnOnly = !useCan('appointments.read') && useCan('appointments.read_own');
  const phone = usePhone();
  const navigate = useNavigate();
  const [newOpen, setNewOpen] = useState(false);

  const list = useProgramsList(allowed);

  if (!allowed) return <NoAccess />;

  const programs = list.data?.programs ?? [];
  const openProgram = (p: ProgramSummary) => void navigate({ to: '/programs/$programId', params: { programId: p.id } });

  const newButton = canPlan ? (
    <Button size="sm" onClick={() => setNewOpen(true)}>
      <Plus aria-hidden="true" />
      New program
    </Button>
  ) : undefined;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      <PageHeader
        title="Programs & events"
        description={
          isOwnOnly
            ? 'Camps and weekly groups you’re assigned to.'
            : 'Camps, and groups that repeat every week: days, therapists, clients and Clockify booking.'
        }
        help={PROGRAMS_HELP.listPage}
        actions={newButton}
      />

      {list.isError ? (
        <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />
      ) : list.isPending ? (
        <Card className="gap-0 overflow-hidden py-0">
          {phone ? (
            <RowCards
              rows={[]}
              columns={COLUMNS}
              titleKey="name"
              badgeKey="status"
              renderCell={renderCell}
              rowId={(p: ProgramSummary) => p.id}
              rowLabel={(p: ProgramSummary) => p.name}
              loading
              label="Programs & events"
            />
          ) : (
            <div className="space-y-2 p-4" aria-busy="true" aria-label="Loading programs">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          )}
        </Card>
      ) : programs.length === 0 ? (
        <EmptyState
          icon={<Tent />}
          title="No programs yet"
          action={
            canPlan ? (
              <Button size="sm" onClick={() => setNewOpen(true)}>
                <Plus aria-hidden="true" />
                New program
              </Button>
            ) : undefined
          }
        >
          {canPlan
            ? 'Create a camp, or a group that repeats every week, to plan its days, therapists and clients.'
            : isOwnOnly
              ? 'Programs and events you’re scheduled on will appear here.'
              : 'Camps and weekly groups will appear here once a planner creates them.'}
        </EmptyState>
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          {phone ? (
            <RowCards
              rows={programs}
              columns={COLUMNS}
              titleKey="name"
              badgeKey="status"
              wideKeys={['dates']}
              renderCell={renderCell}
              rowId={(p) => p.id}
              rowLabel={(p) => p.name}
              onOpen={openProgram}
              label="Programs & events"
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Program</TableHead>
                  <TableHead>Dates</TableHead>
                  <TableHead className="w-20 text-right">Days</TableHead>
                  <TableHead className="w-28 text-right">Therapists</TableHead>
                  <TableHead className="w-24 text-right">Clients</TableHead>
                  <TableHead className="w-36">
                    <HelpTarget help={PROGRAMS_HELP.bookedStatus}>Status</HelpTarget>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {programs.map((p) => (
                  <TableRow
                    key={p.id}
                    tabIndex={0}
                    aria-label={`Open ${p.name}`}
                    onClick={() => openProgram(p)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openProgram(p);
                      }
                    }}
                    className="cursor-pointer transition-colors duration-(--dur-instant) focus-visible:bg-accent focus-visible:outline-none"
                  >
                    <TableCell className="max-w-72 font-medium">{renderCell('name', p)}</TableCell>
                    <TableCell>{renderCell('dates', p)}</TableCell>
                    <TableCell className="text-right">{renderCell('days', p)}</TableCell>
                    <TableCell className="text-right">{renderCell('staff', p)}</TableCell>
                    <TableCell className="text-right">{renderCell('clients', p)}</TableCell>
                    <TableCell>{renderCell('status', p)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      )}

      {canPlan && <NewProgramDialog open={newOpen} onOpenChange={setNewOpen} />}
    </div>
  );
}
