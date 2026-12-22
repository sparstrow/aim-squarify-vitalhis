import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Lock, Users } from 'lucide-react';
import type { CaseloadRow, StaffMember } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { EmptyState, ErrorState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { useOpenClientProfile } from '@/lib/client-profile';
import { CASELOAD_HELP } from './help';
import { SwitchDialog, caseloadQuery, dayText, rowKey } from './switch-dialog';

const ONLY_THEM = (
  <Badge variant="outline" className="border-primary/40 font-normal text-primary">
    <Lock aria-hidden="true" />
    Only them
  </Badge>
);

/** Staff profile, Clients tab: who they're listed for per service, and switching clients to someone else. */
export function CaseloadTab({ member }: { member: StaffMember }) {
  const caseload = useQuery(caseloadQuery(member.id));
  const openClient = useOpenClientProfile();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [switching, setSwitching] = useState(false);

  if (caseload.isError) return <ErrorState message={caseload.error.message} onRetry={() => void caseload.refetch()} />;
  if (!caseload.data) return <Skeleton className="h-64 w-full max-w-4xl" aria-label="Loading clients" />;
  const rows = caseload.data.rows;
  if (!rows.length) {
    return (
      <EmptyState icon={<Users />} title="No clients listed">
        Open a client’s Agreed schedule tab, click the pencil on a service and add {member.name} as its therapist.
      </EmptyState>
    );
  }

  // Someone already handed over has nothing left to switch here.
  const open = rows.filter((r) => !r.endsOn);
  const chosen = open.filter((r) => picked.has(rowKey(r)));
  // One ⓘ is enough for a long list.
  const firstKept = rows.find((r) => r.keep);
  const services = [...new Map(rows.map((r) => [r.serviceId, r.serviceName]))];
  const toggle = (list: CaseloadRow[], on: boolean) =>
    setPicked((was) => {
      const next = new Set(was);
      for (const r of list) if (on) next.add(rowKey(r)); else next.delete(rowKey(r));
      return next;
    });

  return (
    <Card className="max-w-4xl">
      <CardContent className="space-y-4 max-md:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Users className="size-4 text-primary" aria-hidden="true" />
            <HelpTarget help={CASELOAD_HELP.clients}>Clients</HelpTarget>
            <span className="font-normal text-muted-foreground tabular-nums">{new Set(rows.map((r) => r.clientId)).size}</span>
          </h3>
          <div className="flex items-center gap-1.5">
            <HelpTarget help={CASELOAD_HELP.switch}>
              <span className="sr-only">Switch clients</span>
            </HelpTarget>
            <Button size="sm" variant={chosen.length ? 'default' : 'outline'} disabled={!chosen.length} onClick={() => setSwitching(true)}>
              <ArrowLeftRight aria-hidden="true" />
              {chosen.length ? `Switch ${chosen.length}` : 'Switch clients'}
            </Button>
          </div>
        </div>
        {open.length > 0 && !chosen.length && <p className="text-sm text-muted-foreground">Tick the clients to hand to someone else.</p>}

        {services.map(([serviceId, name]) => {
          const list = rows.filter((r) => r.serviceId === serviceId);
          const free = list.filter((r) => !r.endsOn);
          const on = free.filter((r) => picked.has(rowKey(r))).length;
          return (
            <section key={serviceId} aria-label={name} className="overflow-hidden rounded-md border">
              <label className="flex items-center gap-3 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                <Checkbox checked={on === 0 ? false : on === free.length ? true : 'indeterminate'} disabled={!free.length} onCheckedChange={(v) => toggle(free, v === true)} aria-label={`All clients for ${name}`} />
                <span className="font-medium text-foreground">{name}</span>
                <span className="tabular-nums">{list.length}</span>
              </label>
              <ul className="divide-y border-t">
                {list.map((r) => (
                  <li key={rowKey(r)} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <Checkbox checked={picked.has(rowKey(r)) && !r.endsOn} disabled={!!r.endsOn} onCheckedChange={(v) => toggle([r], v === true)} aria-label={`Switch ${r.clientName}`} />
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                      <button type="button" className="min-w-0 truncate rounded-sm font-medium underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={() => openClient(r.clientId, 'agreed')}>
                        {r.clientName}
                      </button>
                      {r.keep && (r === firstKept ? <HelpTarget help={CASELOAD_HELP.onlyThem}>{ONLY_THEM}</HelpTarget> : ONLY_THEM)}
                      {r.careStatus === 'on_hold' && <Badge variant="secondary" className="font-normal">On hold</Badge>}
                      {(r.startsOn || r.endsOn) && (
                        <span className="text-xs text-muted-foreground">
                          {r.startsOn && `From ${dayText(r.startsOn)}`}
                          {r.startsOn && r.endsOn && ' '}
                          {r.endsOn && `${r.startsOn ? 'until' : 'Until'} ${dayText(r.endsOn)}${r.next.length ? `, then ${r.next.map((n) => n.name).join(', ')}` : ''}`}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </CardContent>
      {switching && (
        <SwitchDialog
          staffId={member.id}
          only={(r) => picked.has(rowKey(r)) && !r.endsOn}
          onClose={() => {
            setSwitching(false);
            setPicked(new Set());
          }}
        />
      )}
    </Card>
  );
}
