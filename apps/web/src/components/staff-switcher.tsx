import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { StaffMember } from '@vitalhis/shared';
import { OpenStaffProfile } from '@/components/open-profile-button';
import { PersonList, PersonSwitcher } from '@/components/person-switcher';
import { staffMemberQuery, staffQuery } from '@/components/staff-panel';
import { listState, scheduleDayState, useProfileList } from '@/lib/profile-list';
import { useCan } from '@/lib/session';

/*
 * The name of the staff member whose profile is open, as a searchable list of everyone on staff.
 * Picking someone opens their profile here, on the same tab; the icon beside them opens it in a new
 * browser tab. In the top bar on desktop, beside the name in the profile header on phones.
 */

const shownName = (s: StaffMember) => s.fullName ?? s.name;

export function StaffSwitcher({ staffId, compact = false }: { staffId: string; compact?: boolean }) {
  const allowed = useCan('staff.read');
  const member = useQuery({ ...staffMemberQuery(staffId), enabled: allowed });
  if (!allowed || !member.data) return compact ? null : <span className="truncate font-medium">Staff profile</span>;
  return (
    <PersonSwitcher name={shownName(member.data)} noun="staff member" compact={compact}>
      {(close) => <StaffList staffId={staffId} onDone={close} />}
    </PersonSwitcher>
  );
}

function StaffList({ staffId, onDone }: { staffId: string; onDone: () => void }) {
  const tab = useSearch({ from: '/app/staff/$staffId', shouldThrow: false })?.tab;
  const { listKey } = useProfileList();
  const navigate = useNavigate();
  const staff = useQuery(staffQuery);
  const people = (active: boolean) => (staff.data?.staff ?? []).filter((s) => s.active === active).map((s) => ({ id: s.id, name: shownName(s), also: s.name }));

  return (
    <PersonList
      noun="staff"
      empty="No staff member matches."
      openId={staffId}
      groups={staff.data && [
        { heading: 'Staff', people: people(true) },
        { heading: 'Not active', people: people(false) },
      ]}
      error={staff.error}
      onRetry={() => void staff.refetch()}
      onPick={(id) => {
        onDone();
        if (id === staffId) return;
        void navigate({ to: '/staff/$staffId', params: { staffId: id }, search: tab ? { tab } : {}, state: { ...listState(listKey), ...scheduleDayState() } });
      }}
      newTab={(p) => <OpenStaffProfile staffId={p.id} name={p.name} tab={tab} className="size-8" />}
    />
  );
}
