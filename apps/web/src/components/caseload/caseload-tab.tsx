import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Lock, Users } from 'lucide-react';
import { CASELOAD_GROUPS, CASELOAD_WEEKS, REGULAR_WEEKS_OF, WEEKDAY_LABELS, type CaseloadGroup, type CaseloadRow, type StaffMember, type Weekday } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile } from '@/components/open-profile-button';
import type { HelpEntry } from '@/components/help/types';
import { EmptyState, ErrorState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useOpenClientProfile } from '@/lib/client-profile';
import { clockLabel } from '@/lib/format';
import { CASELOAD_HELP } from './help';
import { SwitchDialog, caseloadQuery, dayText, rowKey } from './switch-dialog';

const ONLY_THEM = (
  <Badge variant="outline" className="border-primary/40 font-normal text-primary">
    <Lock aria-hidden="true" />
    Only them
  </Badge>
);

const GROUPS: Record<CaseloadGroup, { title: string; text: string; help: HelpEntry }> = {
  regular: { title: 'Regular clients', text: 'These need someone else when this therapist leaves or stops.', help: CASELOAD_HELP.regular },
  no_standing: { title: 'No recurring session', text: 'They see each other, but it isn’t a recurring session. Open the client to add one, or switch them too.', help: CASELOAD_HELP.noStanding },
  coverage: { title: 'Coverage only', text: `Stood in for someone else in the last ${CASELOAD_WEEKS} weeks. No switch needed.`, help: CASELOAD_HELP.coverage },
  idle: { title: 'Listed, no recent sessions', text: 'On the client’s services, with nothing lately or ahead. Check whether they’re still theirs.', help: CASELOAD_HELP.idle },
};
const ALL = '__all__';
const hoursText = (minutes: number) => `${Math.round((minutes / 60) * 10) / 10} h`;

/** What there is to know about one client, in a line. */
function facts(r: CaseloadRow): string {
  const c = r.coverage;
  return [
    r.standing.map((s) => `${WEEKDAY_LABELS[s.weekday as Weekday]} ${clockLabel(s.start)}${s.everyWeeks === 2 ? ' every 2 weeks' : ''}`).join(', '),
    r.group === 'no_standing' && `Seen ${r.weeksSeen} of the last ${REGULAR_WEEKS_OF} weeks`,
    c && `${r.group === 'coverage' ? 'Covered' : 'Also covered'} ${c.count === 1 ? 'once' : `${c.count} times`}, ${hoursText(c.minutes)}${c.for.length ? `, for ${c.for.join(', ')}` : ''}`,
    r.lastOn && `Last ${dayText(r.lastOn)}`,
    r.nextOn && `Next ${dayText(r.nextOn)}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Staff profile, Clients tab: who really needs this therapist, who they only covered, and switching clients to someone else. */
export function CaseloadTab({ member, service, onService }: { member: StaffMember; /** Only this service's clients; null = all. */ service: string | null; onService: (id: string | null) => void }) {
  const caseload = useQuery(caseloadQuery(member.id));
  const openClient = useOpenClientProfile();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [switching, setSwitching] = useState(false);

  if (caseload.isError) return <ErrorState message={caseload.error.message} onRetry={() => void caseload.refetch()} />;
  if (!caseload.data) return <Skeleton className="h-64 w-full max-w-4xl" aria-label="Loading clients" />;
  const all = caseload.data.rows;
  if (!all.length) {
    return (
      <EmptyState icon={<Users />} title="No clients yet">
        {member.name} has no recurring sessions, no client sessions in the last {CASELOAD_WEEKS} weeks, and isn’t on any client’s services. To add them to one, open the client’s Goals and Services tab and click the pencil on a service.
      </EmptyState>
    );
  }

  const services = [...new Map(all.map((r) => [r.serviceId, r.serviceName]))].sort((a, b) => a[1].localeCompare(b[1]));
  const only = service && services.some(([id]) => id === service) ? service : null;
  const rows = only ? all.filter((r) => r.serviceId === only) : all;
  // Coverage isn't theirs to hand over, and someone already handed over has nothing left to switch.
  const canSwitch = (r: CaseloadRow) => !r.endsOn && r.group !== 'coverage';
  const chosen = rows.filter((r) => canSwitch(r) && picked.has(rowKey(r)));
  const firstKept = rows.find((r) => r.keep);
  const toggle = (list: CaseloadRow[], on: boolean) =>
    setPicked((was) => {
      const next = new Set(was);
      for (const r of list) if (on) next.add(rowKey(r)); else next.delete(rowKey(r));
      return next;
    });

  return (
    <Card className="max-w-4xl">
      <CardContent className="space-y-5 max-md:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Users className="size-4 text-primary" aria-hidden="true" />
            <HelpTarget help={CASELOAD_HELP.clients}>Clients</HelpTarget>
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            {services.length > 1 && (
              <Select value={only ?? ALL} onValueChange={(v) => onService(v === ALL ? null : v)}>
                <SelectTrigger size="sm" className="max-w-56" aria-label="Service">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All services</SelectItem>
                  {services.map(([id, name]) => (
                    <SelectItem key={id} value={id}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <HelpTarget help={CASELOAD_HELP.switch}>
              <span className="sr-only">Switch clients</span>
            </HelpTarget>
            <Button size="sm" variant={chosen.length ? 'default' : 'outline'} disabled={!chosen.length} onClick={() => setSwitching(true)}>
              <ArrowLeftRight aria-hidden="true" />
              {chosen.length ? `Switch ${chosen.length}` : 'Switch clients'}
            </Button>
          </div>
        </div>

        {CASELOAD_GROUPS.map((g) => {
          const list = rows.filter((r) => r.group === g);
          if (!list.length) return null;
          const { title, text, help } = GROUPS[g];
          const free = list.filter(canSwitch);
          const on = free.filter((r) => picked.has(rowKey(r))).length;
          return (
            <section key={g} aria-label={title} className="space-y-2">
              <div>
                <h4 className="flex items-center gap-2 text-sm font-medium">
                  <HelpTarget help={help}>{title}</HelpTarget>
                  <span className="font-normal text-muted-foreground tabular-nums">{new Set(list.map((r) => r.clientId)).size}</span>
                </h4>
                <p className="text-xs text-muted-foreground">{text}</p>
              </div>
              <div className="overflow-hidden rounded-md border">
                {free.length > 1 && (
                  <label className="flex items-center gap-3 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
                    <Checkbox checked={on === 0 ? false : on === free.length ? true : 'indeterminate'} onCheckedChange={(v) => toggle(free, v === true)} aria-label={`All: ${title}`} />
                    Select all
                  </label>
                )}
                <ul className="divide-y">
                  {list.map((r) => (
                    <li key={rowKey(r)} className="flex items-start gap-3 px-3 py-2 text-sm">
                      {g !== 'coverage' && (
                        <Checkbox className="mt-0.5" checked={picked.has(rowKey(r)) && !r.endsOn} disabled={!!r.endsOn} onCheckedChange={(v) => toggle([r], v === true)} aria-label={`Switch ${r.clientName}, ${r.serviceName}`} />
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <button type="button" className="min-w-0 truncate rounded-sm font-medium underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={() => openClient(r.clientId, 'agreed')}>
                            {r.clientName}
                          </button>
                          <OpenClientProfile clientId={r.clientId} name={r.clientName} tab="agreed" />
                          <span className="text-xs text-muted-foreground">{r.serviceName}</span>
                          {r.keep && (r === firstKept ? <HelpTarget help={CASELOAD_HELP.onlyThem}>{ONLY_THEM}</HelpTarget> : ONLY_THEM)}
                          {!r.listed && g !== 'coverage' && (
                            <Badge variant="outline" className="font-normal text-muted-foreground">
                              Not listed
                            </Badge>
                          )}
                          {r.careStatus === 'on_hold' && <Badge variant="secondary" className="font-normal">On hold</Badge>}
                        </div>
                        <p className="text-xs text-muted-foreground empty:hidden">{facts(r)}</p>
                        {(r.startsOn || r.endsOn) && (
                          <p className="text-xs text-muted-foreground">
                            {r.startsOn && `From ${dayText(r.startsOn)}`}
                            {r.startsOn && r.endsOn && ' '}
                            {r.endsOn && `${r.startsOn ? 'until' : 'Until'} ${dayText(r.endsOn)}${r.next.length ? `, then ${r.next.map((n) => n.name).join(', ')}` : ''}`}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          );
        })}
      </CardContent>
      {switching && (
        <SwitchDialog
          staffId={member.id}
          only={(r) => canSwitch(r) && (!only || r.serviceId === only) && picked.has(rowKey(r))}
          onClose={() => {
            setSwitching(false);
            setPicked(new Set());
          }}
        />
      )}
    </Card>
  );
}
