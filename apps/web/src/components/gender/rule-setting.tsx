import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { toast } from 'sonner';
import { genderImpactTotal, type ClinicSettings, type GenderPreview, type GenderPreviewRequest } from '@vitalhis/shared';
import { Switch } from '@/components/ui/switch';
import { SettingRow } from '@/components/settings/parts';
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
  const problems = on && p ? (
    <ul className="flex flex-wrap gap-x-4 gap-y-0.5 pt-0.5 text-xs">
      {flagged > 0 && (
        <li className="font-medium text-amber-800 dark:text-warning">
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
  ) : on && status.isError ? (
    <p className="text-xs text-destructive">Couldn’t check who has no gender set. Reload the page.</p>
  ) : null;
  return (
    <>
      <SettingRow
        wide
        id="setting-gender-rule"
        label="No male therapists for female clients"
        help={GENDER_HELP.rule}
        description="They’re greyed out when booking and left out by the Slot Finder. Sessions already booked stay and are flagged."
        note={problems}
      >
        <Switch
          id="setting-gender-rule"
          checked={on}
          disabled={save.isPending || impact.checking}
          onCheckedChange={(next) => (next ? impact.check(body, () => save.mutate({ next, choice: 'keep' })) : save.mutate({ next, choice: 'keep' }))}
        />
      </SettingRow>
      {impact.found && (
        <GenderImpactDialog preview={impact.found} title="Turn this rule on?" confirm="Turn on" busy={save.isPending} onCancel={impact.clear} onConfirm={(choice) => save.mutate({ next: true, choice })} />
      )}
    </>
  );
}
