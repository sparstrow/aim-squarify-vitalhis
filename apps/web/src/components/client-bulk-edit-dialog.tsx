import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { CARE_STATUSES, CARE_STATUS_LABELS, type CareStatus, type ClientBulkResult, type ClientBulkUpdate } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { TagPicker } from '@/components/appointment-panel';
import { priceGroupsQuery, servicesQuery } from '@/components/client-panel';
import { HelpTarget } from '@/components/help/help-target';
import { CLIENTS_HELP } from '@/components/clients-help';
import { useCan } from '@/lib/session';
import { api } from '@/lib/api';

const KEEP = 'keep';
const NO_GROUP = 'none';
type ServicesMode = typeof KEEP | 'add' | 'remove';

/** Change status, price group and services for many clients at once. Fields left on "No change" are untouched. */
export function ClientBulkEditDialog({ ids, open, onClose }: { ids: string[]; open: boolean; onClose: (done: boolean) => void }) {
  const queryClient = useQueryClient();
  // Price groups are billing data: only with billing.edit.
  const canSetGroup = useCan('billing.edit');
  const groups = useQuery({ ...priceGroupsQuery, enabled: open && canSetGroup });
  const services = useQuery({ ...servicesQuery, enabled: open });

  const [status, setStatus] = useState<CareStatus | typeof KEEP>(KEEP);
  const [group, setGroup] = useState<string>(KEEP);
  const [servicesMode, setServicesMode] = useState<ServicesMode>(KEEP);
  const [serviceIds, setServiceIds] = useState<string[]>([]);

  // Adding offers services still on offer; removing offers any client service.
  const serviceOptions = useMemo(
    () =>
      (services.data?.services ?? [])
        .filter((s) => s.kind === 'client' && (servicesMode === 'remove' || s.active))
        .map((s) => ({ id: s.id, name: s.active ? s.name : `${s.name} (no longer offered)` })),
    [services.data, servicesMode],
  );

  const changes: ClientBulkUpdate['changes'] = {
    ...(status !== KEEP ? { careStatus: status } : {}),
    ...(group !== KEEP ? { priceGroupId: group === NO_GROUP ? null : group } : {}),
    ...(servicesMode !== KEEP && serviceIds.length ? { services: { mode: servicesMode, serviceIds } } : {}),
  };
  const hasChange = Object.keys(changes).length > 0;
  const servicesIncomplete = servicesMode !== KEEP && serviceIds.length === 0;

  const save = useMutation({
    mutationFn: () => api<ClientBulkResult>('/clients/bulk-update', { method: 'POST', body: { ids, changes } }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['clients'] });
      void queryClient.invalidateQueries({ queryKey: ['services', 'catalog'] });
      toast.success(
        r.updated
          ? `${r.updated} ${r.updated === 1 ? 'client' : 'clients'} updated${r.unchanged ? ` (${r.unchanged} already matched)` : ''}`
          : 'Nothing to change: they already matched',
      );
      onClose(true);
    },
    onError: (err) => toast.error(err.message),
  });

  const noun = ids.length === 1 ? 'client' : 'clients';

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !save.isPending && onClose(false)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={CLIENTS_HELP.bulkEdit}>
              Edit {ids.length.toLocaleString()} {noun}
            </HelpTarget>
          </DialogTitle>
          <DialogDescription>Only the fields you change are applied. Kept in VitalHIS; Clockify isn’t changed.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="bulk-status">
              <HelpTarget help={CLIENTS_HELP.status}>Status</HelpTarget>
            </Label>
            <Select value={status} onValueChange={(v) => setStatus(v as CareStatus | typeof KEEP)}>
              <SelectTrigger id="bulk-status" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={KEEP}>No change</SelectItem>
                <SelectSeparator />
                {CARE_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {CARE_STATUS_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {canSetGroup && (
          <div className="space-y-1.5">
            <Label htmlFor="bulk-group">
              <HelpTarget help={CLIENTS_HELP.priceGroup}>Price group</HelpTarget>
            </Label>
            <Select value={group} onValueChange={setGroup} disabled={!groups.data}>
              <SelectTrigger id="bulk-group" className="w-full">
                <SelectValue placeholder={groups.isError ? 'Couldn’t load price groups' : 'Loading…'} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={KEEP}>No change</SelectItem>
                <SelectSeparator />
                {groups.data?.priceGroups.map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {g.name}
                  </SelectItem>
                ))}
                <SelectSeparator />
                <SelectItem value={NO_GROUP}>Not assigned</SelectItem>
              </SelectContent>
            </Select>
          </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="bulk-services-mode">
              <HelpTarget help={CLIENTS_HELP.bulkServices} label="services taken">
                Services taken
              </HelpTarget>
            </Label>
            <Select
              value={servicesMode}
              onValueChange={(v) => {
                setServicesMode(v as ServicesMode);
                setServiceIds([]);
              }}
            >
              <SelectTrigger id="bulk-services-mode" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={KEEP}>No change</SelectItem>
                <SelectSeparator />
                <SelectItem value="add">Add services</SelectItem>
                <SelectItem value="remove">Remove services</SelectItem>
              </SelectContent>
            </Select>
            {servicesMode !== KEEP && (
              <TagPicker
                id="bulk-services"
                value={serviceIds}
                options={serviceOptions}
                onChange={setServiceIds}
                placeholder={services.isPending ? 'Loading services…' : servicesMode === 'add' ? 'Services to add' : 'Services to remove'}
                searchPlaceholder="Search services…"
                unknownLabel="Unknown service"
                disabled={services.isPending}
              />
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onClose(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} disabled={!hasChange || servicesIncomplete || save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Update {ids.length.toLocaleString()} {noun}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
