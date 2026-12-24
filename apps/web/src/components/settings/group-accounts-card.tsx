import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, Trash2, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import { GROUP_ACCOUNTS_MAX, type ClinicSettings, type GroupAccountImpact } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Combobox } from '@/components/appointment-panel';
import { HelpTarget } from '@/components/help/help-target';
import { staffQuery } from '@/components/staff-panel';
import { ErrorState } from '@/components/states';
import { api } from '@/lib/api';
import { clinicSettingsKey, useClinicSettings } from '@/lib/clinic-settings';
import { SETTINGS_HELP } from './help';

type Account = { id: string; name: string };
const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
const total = (i: GroupAccountImpact) => i.booked + i.drafts + i.standing;

/** Settings → Scheduling rules: the accounts group program clients are booked under, where several clients at once is fine. */
export function GroupAccountsCard() {
  const settings = useClinicSettings();
  const staff = useQuery(staffQuery);
  const queryClient = useQueryClient();
  /** The account being taken off, once the server said which sessions it affects. */
  const [removing, setRemoving] = useState<{ account: Account; impact: GroupAccountImpact } | null>(null);

  const save = useMutation({
    mutationFn: (groupStaffIds: string[]) => api<ClinicSettings>('/settings', { method: 'PUT', body: { groupStaffIds } }),
    onSuccess: (next) => {
      queryClient.setQueryData(clinicSettingsKey, next);
      toast.success('Settings saved');
      setRemoving(null);
      // Warnings everywhere depend on the list.
      void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== clinicSettingsKey[0] });
    },
    onError: (e) => toast.error(e.message),
  });
  const ids = settings.data?.groupStaffIds ?? [];
  const without = (id: string) => ids.filter((x) => x !== id);
  const look = useMutation({
    mutationFn: (account: Account) => api<GroupAccountImpact>('/settings/group-accounts/preview', { method: 'POST', body: { staffId: account.id } }),
    onSuccess: (impact, account) => (total(impact) > 0 ? setRemoving({ account, impact }) : save.mutate(without(account.id))),
    onError: (e) => toast.error(e.message),
  });
  const busy = save.isPending || look.isPending;

  const all = staff.data?.staff ?? [];
  const listed: Account[] = ids.map((id) => ({ id, name: all.find((s) => s.id === id)?.name ?? 'Removed account' }));
  const options = all.filter((s) => s.active && !ids.includes(s.id)).map(({ id, name }) => ({ id, name }));
  const failed = settings.isError ? settings : staff.isError ? staff : null;

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <HelpTarget help={SETTINGS_HELP.groupAccounts}>Group program accounts</HelpTarget>
        </CardTitle>
        <CardDescription>Accounts that group clients are booked under. Several clients at the same time there isn’t a double-booking.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed ? (
          <ErrorState message={failed.error!.message} onRetry={() => void failed.refetch()} />
        ) : !settings.data || !staff.data ? (
          <Skeleton className="h-20 w-full" />
        ) : (
          <>
            {listed.length ? (
              <ul className="divide-y rounded-md border" aria-label="Group program accounts">
                {listed.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 py-1.5 pr-1.5 pl-3 text-sm">
                    <UsersRound className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate font-medium">{a.name}</span>
                    <Button variant="ghost" size="icon" className="size-8" disabled={busy} onClick={() => look.mutate(a)} aria-label={`Take ${a.name} off the list`}>
                      {look.isPending && look.variables.id === a.id ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Trash2 className="size-4" aria-hidden="true" />}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">None. Everyone with two clients at the same time is checked for a double-booking.</p>
            )}
            {ids.length < GROUP_ACCOUNTS_MAX && (
              <div className="space-y-2">
                <Label htmlFor="group-account-add">Add an account</Label>
                <Combobox id="group-account-add" value="" options={options} placeholder="Pick from the staff list" disabled={busy} onChange={(id) => id && save.mutate([...ids, id])} />
              </div>
            )}
          </>
        )}
      </CardContent>
      {removing && (
        <RemoveDialog name={removing.account.name} impact={removing.impact} busy={save.isPending} onCancel={() => setRemoving(null)} onConfirm={() => save.mutate(without(removing.account.id))} />
      )}
    </Card>
  );
}

/** Taking an account off checks its sessions at the same time again: which ones, and what happens to them. */
function RemoveDialog({ name, impact: i, busy, onCancel, onConfirm }: { name: string; impact: GroupAccountImpact; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={SETTINGS_HELP.groupAccountRemove}>Take {name} off the list?</HelpTarget>
          </DialogTitle>
          <DialogDescription>These sessions are at the same time as another client’s, so they’ll be checked for a double-booking again.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-sm" role="alert">
          <p className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-warning">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            {plural(total(i), 'session')} ahead
          </p>
          <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
            {i.standing > 0 && <li>{plural(i.standing, 'recurring session')}</li>}
            {i.drafts > 0 && <li>{plural(i.drafts, 'draft session')}</li>}
            {i.booked > 0 && <li>{plural(i.booked, 'booked session')}</li>}
          </ul>
        </div>
        <p className="text-sm text-muted-foreground">Nothing is cancelled or moved. Two clients who can share a therapist still show as a dyad.</p>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            Keep on the list
          </Button>
          <Button onClick={onConfirm} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            Take off
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
