import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouterState, useSearch } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ClientsOrderQuery, ClientsOrderResponse } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpMap } from '@/components/help/types';
import { staffQuery } from '@/components/staff-panel';
import { api } from '@/lib/api';
import { useProfileClientId } from '@/lib/client-profile';
import { listState, scheduleDayState, useProfileList } from '@/lib/profile-list';
import { useCan } from '@/lib/session';

/**
 * Previous / Next on a client or staff profile, keeping the open tab. They follow the list the profile
 * was opened from (its filters, sort and groups); opened from anywhere else, everyone active by name,
 * or everyone when this person isn't active. In the top bar on desktop, in the profile header on phones.
 */

const PAGER_HELP = {
  clients: {
    title: 'Previous and next client',
    body: 'Go through clients one by one and stay on the same tab. The order is the Clients list you came from, with its filters and sorting.',
    note: 'If you came from somewhere else, or reloaded the page, it goes through active clients by name.',
  },
  staff: {
    title: 'Previous and next staff member',
    body: 'Go through staff one by one and stay on the same tab. The order is the Staff list you came from, with its filters and sorting.',
    note: 'If you came from somewhere else, or reloaded the page, it goes through active staff by name.',
  },
} satisfies HelpMap;

/** The order stays put while someone works through a list, even when an edit takes a client out of it. */
const clientOrderQuery = (key: string, query: ClientsOrderQuery) => ({
  queryKey: ['client-order', key],
  queryFn: () => api<ClientsOrderResponse>('/clients/order', { method: 'POST', body: query }),
  // 'static': a save that refreshes everything (such as a gender) must not re-run the list either.
  ...(key.startsWith('default') ? { staleTime: 60_000 } : { staleTime: 'static' as const, gcTime: Infinity }),
});

export function ProfilePager({ compact = false }: { compact?: boolean }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (pathname === '/clients/profile') return <ClientPager compact={compact} />;
  const staffId = /^\/staff\/([^/]+)\/?$/.exec(pathname)?.[1];
  return staffId ? <StaffPager staffId={staffId} compact={compact} /> : null;
}

function ClientPager({ compact }: { compact: boolean }) {
  const allowed = useCan('clients.read');
  const clientId = useProfileClientId();
  const tab = useSearch({ from: '/app/clients/profile', shouldThrow: false })?.tab;
  const { listKey, list } = useProfileList();
  const navigate = useNavigate();
  const from = list?.kind === 'clients' ? list.query : null;
  const order = useQuery({ ...clientOrderQuery(from && listKey ? listKey : 'default', from ?? { tab: 'active' }), enabled: allowed && !!clientId });
  const missing = !!clientId && !!order.data && !order.data.ids.includes(clientId);
  const everyone = useQuery({ ...clientOrderQuery('default-all', { tab: 'all' }), enabled: allowed && missing });
  if (!allowed || !clientId) return null;
  return (
    <PagerButtons
      ids={missing ? everyone.data?.ids : order.data?.ids}
      id={clientId}
      noun="client"
      compact={compact}
      onGo={(id) => void navigate({ to: '/clients/profile', search: tab ? { tab } : {}, state: { clientId: id, ...listState(listKey), ...scheduleDayState() } })}
    />
  );
}

function StaffPager({ staffId, compact }: { staffId: string; compact: boolean }) {
  const allowed = useCan('staff.read');
  const tab = useSearch({ from: '/app/staff/$staffId', shouldThrow: false })?.tab;
  const { listKey, list } = useProfileList();
  const navigate = useNavigate();
  const from = list?.kind === 'staff' && list.ids.includes(staffId) ? list.ids : null;
  const staff = useQuery({ ...staffQuery, enabled: allowed && !from });
  if (!allowed) return null;
  let ids = from ?? undefined;
  if (!ids && staff.data) {
    const all = [...staff.data.staff].sort((a, b) => a.name.localeCompare(b.name));
    const active = all.filter((s) => s.active);
    ids = (active.some((s) => s.id === staffId) ? active : all).map((s) => s.id);
  }
  return (
    <PagerButtons
      ids={ids}
      id={staffId}
      noun="staff member"
      compact={compact}
      onGo={(id) => void navigate({ to: '/staff/$staffId', params: { staffId: id }, search: tab ? { tab } : {}, state: { ...listState(listKey), ...scheduleDayState() } })}
    />
  );
}

function PagerButtons({ ids, id, noun, compact, onGo }: { ids: string[] | undefined; id: string; noun: 'client' | 'staff member'; compact: boolean; onGo: (id: string) => void }) {
  const at = ids ? ids.indexOf(id) : -1;
  const previous = at > 0 ? ids?.[at - 1] : undefined;
  const next = at >= 0 ? ids?.[at + 1] : undefined;
  const size = compact ? 'icon' : 'sm';
  // A staff profile's top bar also holds their name, so the words wait for a wider window.
  const words = noun === 'client' ? 'hidden lg:inline' : 'hidden xl:inline';
  return (
    <div role="group" aria-label={`Previous and next ${noun}`} className="flex shrink-0 items-center gap-1.5">
      <Button type="button" variant="outline" size={size} disabled={!previous} onClick={() => previous && onGo(previous)} aria-label={`Previous ${noun}`} title={`Previous ${noun}`}>
        <ChevronLeft aria-hidden="true" />
        {!compact && <span className={words}>Prev</span>}
      </Button>
      {!compact && ids && at >= 0 && (
        <HelpTarget help={noun === 'client' ? PAGER_HELP.clients : PAGER_HELP.staff} className="hidden xl:inline-flex">
          <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
            {(at + 1).toLocaleString()} of {ids.length.toLocaleString()}
          </span>
        </HelpTarget>
      )}
      <Button type="button" variant="outline" size={size} disabled={!next} onClick={() => next && onGo(next)} aria-label={`Next ${noun}`} title={`Next ${noun}`}>
        {!compact && <span className={words}>Next</span>}
        <ChevronRight aria-hidden="true" />
      </Button>
    </div>
  );
}
