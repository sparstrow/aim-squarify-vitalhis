import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CalendarDays, Check, ChevronsUpDown, Clock, History, KeyRound, Loader2, Stethoscope, ToggleRight, UserCog, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import {
  ROLE_LABELS,
  STAFF_RECENT_DAYS,
  type StaffLinkableUsersResponse,
  type StaffListResponse,
  type StaffMember,
  type StaffSession,
  type StaffSessionsResponse,
  type ServiceReviewAction,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { DetailRow, TagPicker } from '@/components/appointment-panel';
import { servicesQuery } from '@/components/client-panel';
import { SidePane } from '@/components/side-pane';
import { ServiceBadge, ServiceBadgeList, ServiceLegend, ServiceReviewList, ServiceStateIcon, serviceHint } from '@/components/service-badge';
import { ErrorState } from '@/components/states';
import { AccessSection } from '@/components/staff-access';
import { useManageableRoles } from '@/components/users/account-bits';
import { NotesSection } from '@/components/notes/notes-section';
import { api } from '@/lib/api';
import { formatDate, formatDuration, formatRelative, formatTimeRange } from '@/lib/format';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { HelpTarget } from '@/components/help/help-target';
import { STAFF_HELP } from '@/components/staff-profile/help';

/** Staff table cells and the staff details pane. */

export const STATUS_LABEL = (active: boolean) => (active ? 'Active' : 'Inactive');

export const staffQuery = { queryKey: ['staff'], queryFn: () => api<StaffListResponse>('/staff') };

/** One staff member, for the profile page. */
export const staffMemberQuery = (id: string) => ({ queryKey: ['staff', 'member', id], queryFn: () => api<StaffMember>(`/staff/${id}`) });

/** Put a saved member back into the list and the profile, so the table, pane and profile all show it. */
export function useReplaceMember() {
  const queryClient = useQueryClient();
  return (updated: StaffMember) => {
    queryClient.setQueryData<StaffListResponse>(staffQuery.queryKey, (d) => d && { staff: d.staff.map((s) => (s.id === updated.id ? updated : s)) });
    queryClient.setQueryData(staffMemberQuery(updated.id).queryKey, updated);
  };
}

export function StatusBadge({ active }: { active: boolean }) {
  return (
    <Badge variant="outline" className={cn('font-normal', active ? 'border-transparent bg-primary/10 text-primary' : 'text-muted-foreground')}>
      {STATUS_LABEL(active)}
    </Badge>
  );
}

export function SessionCell({ iso, empty }: { iso: string | null; empty: string }) {
  if (!iso) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <div className="leading-tight">
      <span className="block whitespace-nowrap">{formatDate(iso)}</span>
      <span className="block truncate text-[11px] text-muted-foreground">{formatRelative(iso)}</span>
    </div>
  );
}

export function StatusCell({ member, canEdit }: { member: StaffMember; canEdit: boolean }) {
  const replaceMember = useReplaceMember();
  const save = useMutation({
    mutationFn: (active: boolean) => api<StaffMember>(`/staff/${member.id}`, { method: 'PATCH', body: { active } }),
    onSuccess: (updated) => {
      replaceMember(updated);
      toast.success(`Marked ${member.name} ${updated.active ? 'active' : 'inactive'}`);
    },
    onError: (err) => toast.error(err.message),
  });
  if (!canEdit) return <StatusBadge active={member.active} />;
  return (
    <Select value={member.active ? 'active' : 'inactive'} onValueChange={(v) => save.mutate(v === 'active')} disabled={save.isPending}>
      <SelectTrigger size="sm" className="h-7 w-28 text-xs" aria-label={`Status of ${member.name}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="active">Active</SelectItem>
        <SelectItem value="inactive">Inactive</SelectItem>
      </SelectContent>
    </Select>
  );
}

export function ServiceChips({ services }: { services: StaffMember['services'] }) {
  return <ServiceBadgeList services={services} max={2} />;
}

/** Services this staff member offers. Picks are saved when the list closes. */
export function ServicesCell({ member, canEdit }: { member: StaffMember; canEdit: boolean }) {
  const replaceMember = useReplaceMember();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const services = useQuery({ ...servicesQuery, enabled: canEdit && open });
  const save = useMutation({
    mutationFn: (serviceIds: string[]) => api<StaffMember>(`/staff/${member.id}/services`, { method: 'PUT', body: { serviceIds } }),
    onSuccess: (updated) => {
      replaceMember(updated);
      toast.success(`Saved services for ${member.name}`);
    },
    onError: (err) => toast.error(err.message),
  });
  const title = member.services.map((s) => s.name).join(', ') || undefined;
  if (!canEdit) {
    return (
      <span className="block" title={title}>
        <ServiceChips services={member.services} />
      </span>
    );
  }
  const current = member.services.map((s) => s.id);
  // Offered client services, plus any already picked that are no longer offered.
  const options = [
    ...(services.data?.services ?? []).filter((s) => s.kind === 'client' && s.active).map((s) => ({ id: s.id, name: s.name })),
    ...member.services.filter((m) => !services.data?.services.some((s) => s.id === m.id && s.kind === 'client' && s.active)),
  ];
  const onOpenChange = (next: boolean) => {
    if (next) setDraft(current);
    else {
      const changed = draft.length !== current.length || draft.some((id) => !current.includes(id));
      if (changed) save.mutate(draft);
    }
    setOpen(next);
  };
  const toggle = (id: string) => setDraft((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-full justify-between gap-1 px-1.5 font-normal"
          disabled={save.isPending}
          title={title}
          aria-label={`Services offered by ${member.name}`}
        >
          <ServiceChips services={member.services} />
          <ChevronsUpDown className="shrink-0 text-muted-foreground" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search services…" />
          <CommandList>
            {services.isPending ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">Loading services…</p>
            ) : services.isError ? (
              <p className="px-3 py-6 text-center text-sm text-destructive">Couldn’t load services.</p>
            ) : (
              <>
                <CommandEmpty>No match.</CommandEmpty>
                <CommandGroup>
                  {options.map((o) => (
                    <CommandItem key={o.id} value={`${o.name} ${o.id}`} onSelect={() => toggle(o.id)}>
                      <Check className={cn(draft.includes(o.id) ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                      {o.name}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">Saved when you close this list.</p>
      </PopoverContent>
    </Popover>
  );
}

const NOT_LINKED = 'none';
const linkableUsersQuery = {
  queryKey: ['staff', 'linkable-users'],
  queryFn: () => api<StaffLinkableUsersResponse>('/staff/linkable-users'),
  staleTime: 60_000,
};

/** The app account that sees this staff member's sessions. Linking needs Edit staff and Manage accounts, and an account this person may change. */
export function AccountCell({ member, canEdit: canEditStaff }: { member: StaffMember; canEdit: boolean }) {
  const canManage = useCan('users.manage');
  const canEdit = canEditStaff && canManage;
  const manageable = useManageableRoles(canEdit);
  const queryClient = useQueryClient();
  const replaceMember = useReplaceMember();
  const users = useQuery({ ...linkableUsersQuery, enabled: canEdit });
  const save = useMutation({
    mutationFn: (userId: string | null) => api<StaffMember>(`/staff/${member.id}/user`, { method: 'PUT', body: { userId } }),
    onSuccess: (updated) => {
      replaceMember(updated);
      // The Access section below and the Users page show the same link.
      void queryClient.invalidateQueries({ queryKey: ['staff', 'access', member.id] });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      toast.success(updated.user ? `Linked ${member.name} to ${updated.user.name}` : `Unlinked ${member.name}`);
    },
    onError: (err) => toast.error(err.message),
  });
  if (!canEdit) {
    return member.user ? <span className="block truncate">{member.user.name}</span> : <span className="text-muted-foreground">Not linked</span>;
  }
  const options = users.data?.users ?? [];
  const currentRole = options.find((u) => u.id === member.user?.id)?.role;
  const locked = !!currentRole && !manageable.includes(currentRole);
  // Keep the current account listed even if it was turned off since.
  const current = member.user && !options.some((u) => u.id === member.user!.id) ? [{ id: member.user.id, name: member.user.name, email: '', role: 'staff' as const }] : [];
  return (
    <Select
      value={member.user?.id ?? NOT_LINKED}
      onValueChange={(v) => save.mutate(v === NOT_LINKED ? null : v)}
      disabled={save.isPending || users.isPending || locked}
    >
      <SelectTrigger size="sm" className="h-7 w-full max-w-48 text-xs" aria-label={`App account for ${member.name}`}>
        <SelectValue placeholder={users.isError ? 'Couldn’t load accounts' : 'Loading…'} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NOT_LINKED}>
          <span className="text-muted-foreground">Not linked</span>
        </SelectItem>
        <SelectSeparator />
        {[...current, ...options].map((u) => (
          <SelectItem key={u.id} value={u.id} disabled={!manageable.includes(u.role)}>
            {u.name}
            {u.email && <span className="text-muted-foreground"> · {ROLE_LABELS[u.role]}</span>}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ─── Details pane ───

function SessionList({ sessions, empty }: { sessions: StaffSession[]; empty: string }) {
  if (!sessions.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y rounded-md border">
      {sessions.map((s) => (
        <li key={s.id} className="px-3 py-2 text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium">{formatDate(s.startAt)}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{formatDuration(s.durationSeconds)}</span>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {formatTimeRange(s.startAt, s.endAt)}
            {s.clientName && ` · ${s.clientName}`}
            {s.serviceName && ` · ${s.serviceName}`}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Picks for a member's services, saved together; also the per-service review (keep / remove). */
export function useServicesEditor(member: StaffMember, canEdit: boolean) {
  const replaceMember = useReplaceMember();
  const queryClient = useQueryClient();
  const services = useQuery({ ...servicesQuery, enabled: canEdit });

  const saved = member.services.map((s) => s.id);
  const savedKey = saved.join();
  const [picked, setPicked] = useState<string[]>(saved);
  // A save from the table cell (or here) resets the picks to what is stored.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setPicked(saved), [savedKey]);
  const dirty = picked.length !== saved.length || picked.some((id) => !saved.includes(id));

  const options = [
    ...(services.data?.services ?? []).filter((s) => s.kind === 'client' && s.active).map((s) => ({ id: s.id, name: s.name })),
    ...member.services.filter((m) => !services.data?.services.some((s) => s.id === m.id && s.kind === 'client' && s.active)),
  ];

  const save = useMutation({
    mutationFn: (serviceIds: string[]) => api<StaffMember>(`/staff/${member.id}/services`, { method: 'PUT', body: { serviceIds } }),
    onSuccess: (updated) => {
      replaceMember(updated);
      toast.success('Services saved');
    },
    onError: (err) => toast.error(err.message),
  });
  const review = useMutation({
    mutationFn: ({ serviceId, action }: { serviceId: string; action: ServiceReviewAction['action'] }) =>
      api<StaffMember>(`/staff/${member.id}/services/${serviceId}/review`, { method: 'POST', body: { action } }),
    onSuccess: (updated, { action }) => {
      replaceMember(updated);
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast.success(action === 'remove' ? 'Service removed' : 'Service kept');
    },
    onError: (err) => toast.error(err.message),
  });
  return {
    member,
    canEdit,
    services,
    options,
    picked,
    setPicked,
    dirty,
    reset: () => setPicked(saved),
    save: () => save.mutate(picked),
    saving: save.isPending,
    review,
  };
}
export type ServicesEditor = ReturnType<typeof useServicesEditor>;

/** Services offered: a picker (or the list, read-only), services to review, and the legend. */
export function ServicesEditorBody({ editor, id }: { editor: ServicesEditor; id: string }) {
  const { member, canEdit, services, options, picked, setPicked, saving, review } = editor;
  const linked = (sid: string) => member.services.find((s) => s.id === sid);
  return (
    <>
      {canEdit ? (
        services.isError ? (
          <ErrorState message={services.error.message} onRetry={() => void services.refetch()} />
        ) : (
          <TagPicker
            id={id}
            fill="services"
            value={picked}
            options={options}
            onChange={setPicked}
            tagDecor={(sid) => {
              const l = linked(sid);
              return l
                ? { icon: <ServiceStateIcon service={l} />, title: serviceHint(l), className: l.needsReview ? 'bg-warning/15 text-amber-800 dark:text-warning' : undefined }
                : undefined;
            }}
            placeholder={services.isPending ? 'Loading services…' : 'Pick services'}
            searchPlaceholder="Search services…"
            unknownLabel="Unknown service"
            disabled={services.isPending || saving}
          />
        )
      ) : member.services.length ? (
        <div className="flex flex-wrap gap-1">
          {member.services.map((s) => (
            <ServiceBadge key={s.id} service={s} className="max-w-full" />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">None picked yet.</p>
      )}
      <ServiceReviewList
        services={member.services}
        canEdit={canEdit}
        pendingId={review.isPending ? (review.variables?.serviceId ?? null) : null}
        onReview={(serviceId, action) => review.mutate({ serviceId, action })}
      />
      <ServiceLegend />
      <p className="text-xs text-muted-foreground">Kept in VitalHIS only; Clockify isn’t changed.</p>
    </>
  );
}

/** Beside the Staff table: status, services offered, app account, and the member's sessions. */
export function StaffDetailsPane({ member, canEdit, onClose, onOpenProfile }: { member: StaffMember; canEdit: boolean; onClose: () => void; onOpenProfile: () => void }) {
  const sessions = useQuery({
    queryKey: ['staff', 'sessions', member.id],
    queryFn: () => api<StaffSessionsResponse>(`/staff/${member.id}/sessions`),
  });
  const editor = useServicesEditor(member, canEdit);

  return (
    <SidePane
      label="Staff details"
      icon={<UserCog />}
      title={member.name}
      description={`${STATUS_LABEL(member.active)} · ${member.recentSessions.toLocaleString()} sessions in the last ${STAFF_RECENT_DAYS} days`}
      onClose={onClose}
      footer={
        canEdit ? (
          <>
            <Button variant="outline" onClick={editor.reset} disabled={!editor.dirty || editor.saving}>
              Reset
            </Button>
            <Button onClick={editor.save} disabled={!editor.dirty || editor.saving}>
              {editor.saving && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save services
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      <div className="space-y-5">
        <Button variant="outline" size="sm" className="w-full" onClick={onOpenProfile}>
          <UserRound aria-hidden="true" />
          View profile
        </Button>
        <div>
          <DetailRow icon={<ToggleRight />} label="Status">
            <StatusCell member={member} canEdit={canEdit} />
          </DetailRow>
          <DetailRow icon={<KeyRound />} label="App account">
            <AccountCell member={member} canEdit={canEdit} />
          </DetailRow>
        </div>

        <AccessSection member={member} />

        <section className="space-y-2">
          <Label htmlFor="staff-pane-services" className="flex items-center gap-2">
            <Stethoscope className="size-4 text-primary" aria-hidden="true" />
            <HelpTarget help={STAFF_HELP.services}>Services offered</HelpTarget>
          </Label>
          <ServicesEditorBody editor={editor} id="staff-pane-services" />
        </section>

        <NotesSection entityType="staff" entityId={member.id} recordName={member.fullName ?? member.name} />

        <div>
          <DetailRow icon={<History />} label="Last session">
            {member.lastSessionAt ? `${formatDate(member.lastSessionAt)} · ${formatRelative(member.lastSessionAt)}` : <span className="text-muted-foreground">None synced</span>}
          </DetailRow>
          <DetailRow icon={<CalendarClock />} label="Next session">
            {member.nextSessionAt ? `${formatDate(member.nextSessionAt)} · ${formatRelative(member.nextSessionAt)}` : <span className="text-muted-foreground">None booked</span>}
          </DetailRow>
          <DetailRow icon={<Clock />} label={`Hours (${STAFF_RECENT_DAYS} d)`}>
            <span className="tabular-nums">{(member.recentSeconds / 3600).toFixed(1)} h</span>
          </DetailRow>
        </div>

        {sessions.isError ? (
          <ErrorState message={sessions.error.message} onRetry={() => void sessions.refetch()} />
        ) : !sessions.data ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : (
          <>
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
                <CalendarClock className="size-4 text-primary" aria-hidden="true" />
                <HelpTarget help={STAFF_HELP.paneSessions} label="upcoming sessions">
                  Upcoming sessions
                </HelpTarget>
              </h3>
              <SessionList sessions={sessions.data.upcoming} empty="None booked." />
            </section>
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
                <CalendarDays className="size-4 text-primary" aria-hidden="true" />
                <HelpTarget help={STAFF_HELP.paneSessions} label="recent sessions">
                  Recent sessions
                </HelpTarget>
              </h3>
              <SessionList sessions={sessions.data.recent} empty="No sessions synced for this staff member." />
            </section>
          </>
        )}
      </div>
    </SidePane>
  );
}
