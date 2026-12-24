import { useMemo } from 'react';
import type { ProgramOptions } from '@vitalhis/shared';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import type { DraftClient } from './draft';
import { PROGRAMS_HELP } from './help';
import { useProgramClientServices } from './queries';

const NONE = '__none__';
const LEAD = '__lead__';

/** The service and therapist a regular session client has every week in a weekly group. */
export function EachWeek({
  client,
  leadName,
  staff,
  staffNameById,
  onChange,
}: {
  client: DraftClient;
  leadName: string;
  staff: ProgramOptions['staff'];
  staffNameById: ReadonlyMap<string, string>;
  onChange: (patch: { staffId?: string | null; serviceId?: string | null }) => void;
}) {
  const services = useProgramClientServices(client.clientId, true);
  // Shared accounts first: that's where a group's clients are usually booked.
  const sorted = useMemo(() => [...staff].sort((a, b) => Number(b.group) - Number(a.group)), [staff]);
  const missing = client.serviceId && services.data && !services.data.services.some((s) => s.id === client.serviceId) ? client.serviceName : null;
  return (
    <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[auto_1fr_1fr]">
      <span className="text-xs font-medium text-muted-foreground">
        <HelpTarget help={PROGRAMS_HELP.eachWeek}>Each week</HelpTarget>
      </span>
      {services.isPending ? (
        <Skeleton className="h-8 w-full" />
      ) : (
        <Select value={client.serviceId ?? NONE} onValueChange={(v) => onChange({ serviceId: v === NONE ? null : v })} disabled={services.isError}>
          <SelectTrigger size="sm" className="h-8 w-full text-xs" aria-label={`Service for ${client.name} each week`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{services.isError ? 'Couldn’t load services' : services.data.services.length ? 'Pick a service' : 'No services on this client'}</SelectItem>
            {client.serviceId && missing && <SelectItem value={client.serviceId}>{missing}</SelectItem>}
            {services.data?.services.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Select value={client.staffId ?? LEAD} onValueChange={(v) => onChange({ staffId: v === LEAD ? null : v })}>
        <SelectTrigger size="sm" className="h-8 w-full text-xs" aria-label={`Booked under, for ${client.name} each week`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={LEAD}>With the lead ({leadName})</SelectItem>
          {client.staffId && !staff.some((s) => s.id === client.staffId) && <SelectItem value={client.staffId}>{staffNameById.get(client.staffId) ?? 'Therapist'}</SelectItem>}
          {sorted.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {s.name}
              {s.group ? ' (group account)' : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
