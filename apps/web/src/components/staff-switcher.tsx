import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Check, ChevronsUpDown } from 'lucide-react';
import type { StaffMember } from '@vitalhis/shared';
import { OpenStaffProfile } from '@/components/open-profile-button';
import { staffMemberQuery, staffQuery } from '@/components/staff-panel';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { listState, scheduleDayState, useProfileList } from '@/lib/profile-list';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

/*
 * The name of the staff member whose profile is open, as a searchable list of everyone on staff.
 * Picking someone opens their profile here, on the same tab; the icon beside them opens it in a new
 * browser tab. In the top bar on desktop, beside the name in the profile header on phones.
 */

const shownName = (s: StaffMember) => s.fullName ?? s.name;

export function StaffSwitcher({ staffId, compact = false }: { staffId: string; compact?: boolean }) {
  const allowed = useCan('staff.read');
  const [open, setOpen] = useState(false);
  const member = useQuery({ ...staffMemberQuery(staffId), enabled: allowed });
  if (!allowed || !member.data) return compact ? null : <span className="truncate font-medium">Staff profile</span>;
  const name = shownName(member.data);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {compact ? (
          <Button type="button" variant="ghost" size="icon" className="shrink-0 text-muted-foreground" aria-label="Switch staff member" title="Switch staff member">
            <ChevronsUpDown aria-hidden="true" />
          </Button>
        ) : (
          <Button type="button" variant="ghost" size="sm" className="min-w-0 shrink gap-1.5 px-1.5 text-sm" aria-label={`${name}. Switch staff member`} title="Switch staff member">
            <span className="truncate">{name}</span>
            <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-[min(20rem,calc(100vw-1.5rem))] p-0" align="start" collisionPadding={12}>
        <StaffList staffId={staffId} onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** Mounted only while the list is open, so the search starts empty each time. */
function StaffList({ staffId, onDone }: { staffId: string; onDone: () => void }) {
  const tab = useSearch({ from: '/app/staff/$staffId', shouldThrow: false })?.tab;
  const { listKey } = useProfileList();
  const navigate = useNavigate();
  const staff = useQuery(staffQuery);
  const [search, setSearch] = useState('');

  if (staff.isError) {
    return (
      <div className="space-y-2 p-4 text-sm">
        <p role="alert">{staff.error.message}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void staff.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = [...(staff.data?.staff ?? [])]
    .filter((s) => {
      const text = `${s.fullName ?? ''} ${s.name}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => shownName(a).localeCompare(shownName(b)));
  const groups = [
    { heading: 'Staff', people: found.filter((s) => s.active) },
    { heading: 'Not active', people: found.filter((s) => !s.active) },
  ].filter((g) => g.people.length > 0);

  const go = (id: string) => {
    onDone();
    if (id === staffId) return;
    void navigate({ to: '/staff/$staffId', params: { staffId: id }, search: tab ? { tab } : {}, state: { ...listState(listKey), ...scheduleDayState() } });
  };

  return (
    <Command shouldFilter={false} label="Search staff">
      <CommandInput placeholder="Search staff…" value={search} onValueChange={setSearch} />
      <CommandList>
        {staff.isPending ? (
          <p className="py-6 text-center text-sm text-muted-foreground" aria-busy="true">
            Loading staff…
          </p>
        ) : (
          <CommandEmpty>No staff member matches.</CommandEmpty>
        )}
        {groups.map((g) => (
          <CommandGroup key={g.heading} heading={g.heading}>
            {g.people.map((s) => (
              <CommandItem key={s.id} value={s.id} onSelect={() => go(s.id)} className="cursor-pointer py-1">
                <Check className={cn(s.id !== staffId && 'opacity-0')} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">
                  {shownName(s)}
                  {s.id === staffId && <span className="sr-only"> (open now)</span>}
                </span>
                <OpenStaffProfile staffId={s.id} name={shownName(s)} tab={tab} className="size-8" />
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}
