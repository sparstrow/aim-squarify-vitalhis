import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { toast } from 'sonner';
import { genderImpactTotal, type ClinicSettings, type GenderPreview, type GenderPreviewRequest } from '@vitalhis/shared';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { HelpTarget } from '@/components/help/help-target';
import { api } from '@/lib/api';
import { clinicSettingsKey } from '@/lib/clinic-settings';
import { deletedToast, GenderImpactDialog, useGenderPreview, type GenderChoice } from './impact-dialog';
import { GENDER_HELP } from './help';

const body: GenderPreviewRequest = { change: 'setting' };
const people = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Settings → Scheduling rules: the gender rule's switch, and who it can't check yet. */
export function GenderRuleSetting({ on }: { on: boolean }) {
  const queryClient = useQueryClient();
  const impact = useGenderPreview();
  const status = useQuery({ queryKey: ['gender-rule', 'setting'], queryFn: () => api<GenderPreview>('/gender-rule/preview', { method: 'POST', body }) });
  const save = useMutation({
    mutationFn: async ({ next, choice }: { next: boolean; choice: GenderChoice }) => {
      const settings = await api<ClinicSettings>('/settings', { method: 'PUT', body: { genderRule: next } });
      return { settings, removed: await impact.finish(choice, body) };
    },
    onSuccess: ({ settings, removed }) => {
      queryClient.setQueryData(clinicSettingsKey, settings);
      toast.success('Settings saved');
      if (removed) deletedToast(removed);
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => {
      impact.clear();
      return queryClient.invalidateQueries();
    },
  });
  const p = status.data;
  const flagged = p ? genderImpactTotal(p) : 0;
  return (
    <div className="mt-5 border-t pt-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <HelpTarget help={GENDER_HELP.rule}>
            <Label htmlFor="setting-gender-rule">No male therapists for female clients</Label>
          </HelpTarget>
          <p className="text-sm text-muted-foreground">They’re greyed out when booking and left out by the Slot Finder. Sessions already booked stay and are flagged.</p>
        </div>
        <Switch
          id="setting-gender-rule"
          checked={on}
          disabled={save.isPending || impact.checking}
          onCheckedChange={(next) => (next ? impact.check(body, () => save.mutate({ next, choice: 'keep' })) : save.mutate({ next, choice: 'keep' }))}
        />
      </div>
      {on && status.isError && <p className="mt-2 text-sm text-destructive">Couldn’t check who has no gender set. Reload the page.</p>}
      {on && p && (p.notSet.staff > 0 || p.notSet.clients > 0 || flagged > 0) && (
        <ul className="mt-2 space-y-1 text-sm">
          {flagged > 0 && (
            <li>
              {people(flagged, 'session ahead breaks', 'sessions ahead break')} this rule.{' '}
              <Link to="/appointments" search={{ warnings: 1 }} className="underline underline-offset-2">
                See sessions with warnings
              </Link>
            </li>
          )}
          {p.notSet.staff > 0 && (
            <li>
              {people(p.notSet.staff, 'staff member has', 'staff members have')} no gender set, so they aren’t checked.{' '}
              <Link to="/staff" search={{ gender: 'not_set' }} className="underline underline-offset-2">
                Show them
              </Link>
            </li>
          )}
          {p.notSet.clients > 0 && (
            <li>
              {people(p.notSet.clients, 'client has', 'clients have')} no gender set, so they aren’t checked.{' '}
              <Link to="/clients" search={{ gender: 'not_set' }} className="underline underline-offset-2">
                Show them
              </Link>
            </li>
          )}
        </ul>
      )}
      {impact.found && (
        <GenderImpactDialog preview={impact.found} title="Turn this rule on?" confirm="Turn on" busy={save.isPending} onCancel={impact.clear} onConfirm={(choice) => save.mutate({ next: true, choice })} />
      )}
    </div>
  );
}
