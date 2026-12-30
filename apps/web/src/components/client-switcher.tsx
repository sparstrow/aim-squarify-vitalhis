import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { CARE_STATUS_LABELS, type CareStatus, type ClientNamesResponse } from '@vitalhis/shared';
import { clientDetailQuery } from '@/components/client-panel';
import { OpenClientProfile } from '@/components/open-profile-button';
import { PersonList, PersonSwitcher } from '@/components/person-switcher';
import { api } from '@/lib/api';
import { useProfileClientId } from '@/lib/client-profile';
import { listState, scheduleDayState, useProfileList } from '@/lib/profile-list';
import { useCan } from '@/lib/session';

/*
 * The name of the client whose profile is open, as a searchable list of every client, like the staff
 * one (staff-switcher.tsx). The client's id stays in the history entry, never in the address.
 */

const GROUPS: CareStatus[] = ['active', 'new', 'on_hold', 'discharged'];

export function ClientSwitcher({ compact = false }: { compact?: boolean }) {
  const allowed = useCan('clients.read');
  const clientId = useProfileClientId();
  const client = useQuery({ ...clientDetailQuery(clientId ?? ''), enabled: allowed && !!clientId });
  if (!allowed || !clientId || !client.data) return compact ? null : <span className="truncate font-medium">Client profile</span>;
  return (
    <PersonSwitcher name={client.data.name} noun="client" compact={compact}>
      {(close) => <ClientList clientId={clientId} onDone={close} />}
    </PersonSwitcher>
  );
}

function ClientList({ clientId, onDone }: { clientId: string; onDone: () => void }) {
  const tab = useSearch({ from: '/app/clients/profile', shouldThrow: false })?.tab;
  const { listKey } = useProfileList();
  const navigate = useNavigate();
  const names = useQuery({ queryKey: ['clients', 'names'], queryFn: () => api<ClientNamesResponse>('/clients/names') });
  const all = names.data?.clients;

  return (
    <PersonList
      noun="clients"
      empty="No client matches."
      openId={clientId}
      groups={all && [
        ...GROUPS.map((s) => ({ heading: CARE_STATUS_LABELS[s], people: all.filter((c) => !c.archived && c.careStatus === s) })),
        { heading: 'Archived', people: all.filter((c) => c.archived) },
      ]}
      error={names.error}
      onRetry={() => void names.refetch()}
      onPick={(id) => {
        onDone();
        if (id === clientId) return;
        void navigate({ to: '/clients/profile', search: tab ? { tab } : {}, state: { clientId: id, ...listState(listKey), ...scheduleDayState() } });
      }}
      newTab={(p) => <OpenClientProfile clientId={p.id} name={p.name} tab={tab} className="size-8" />}
    />
  );
}
