import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { GENDER_LABELS, GENDER_NOT_SET, GENDERS, genderImpactTotal, type Gender, type GenderPreviewRequest, type GenderSaved } from '@vitalhis/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HelpTarget } from '@/components/help/help-target';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { deletedToast, GenderImpactDialog, useGenderPreview, type GenderChoice } from './impact-dialog';
import { GENDER_HELP } from './help';

/** A profile's gender, saved as soon as it's picked; asks first when sessions ahead would be flagged. */
export function GenderValue({ kind, id, gender, name }: { kind: 'staff' | 'clients'; id: string; gender: Gender | null; name: string }) {
  const canEdit = useCan(kind === 'staff' ? 'staff.edit' : 'clients.edit');
  const queryClient = useQueryClient();
  const impact = useGenderPreview();
  const body: GenderPreviewRequest = kind === 'staff' ? { change: 'staff', id } : { change: 'clients', ids: [id] };
  // Only these can break the rule.
  const risky: Gender = kind === 'staff' ? 'male' : 'female';
  const save = useMutation({
    mutationFn: async ({ next, choice }: { next: Gender | null; choice: GenderChoice }) => {
      const saved = await api<GenderSaved>(`/${kind}/${id}/gender`, { method: 'PUT', body: { gender: next } });
      return { saved, removed: await impact.finish(choice, body) };
    },
    onSuccess: ({ saved, removed }) => {
      const flagged = genderImpactTotal(saved.flagged) - (removed?.deleted ?? 0);
      toast.success(flagged > 0 ? `Gender saved. ${flagged} ${flagged === 1 ? 'session is' : 'sessions are'} flagged` : 'Gender saved');
      if (removed) deletedToast(removed);
    },
    onError: (e) => toast.error(e.message),
    // Warnings, pickers and lists that follow the rule are read again.
    onSettled: () => {
      impact.clear();
      return queryClient.invalidateQueries();
    },
  });
  const busy = save.isPending || impact.checking;
  if (!canEdit) return <span className={gender ? undefined : 'text-muted-foreground'}>{gender ? GENDER_LABELS[gender] : GENDER_NOT_SET}</span>;
  const pick = (v: string) => {
    const next = v === 'unset' ? null : (v as Gender);
    if (next === gender) return;
    if (next === risky) impact.check(body, () => save.mutate({ next, choice: 'keep' }));
    else save.mutate({ next, choice: 'keep' });
  };
  return (
    <>
      <Select value={gender ?? 'unset'} onValueChange={pick} disabled={busy}>
        <SelectTrigger size="sm" className="w-28" data-fill="gender" aria-label={`Gender of ${name}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="unset">{GENDER_NOT_SET}</SelectItem>
          {GENDERS.map((g) => (
            <SelectItem key={g} value={g}>
              {GENDER_LABELS[g]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {impact.found && (
        <GenderImpactDialog
          preview={impact.found}
          title={`Set ${name} to ${GENDER_LABELS[risky].toLowerCase()}?`}
          confirm="Save"
          busy={save.isPending}
          onCancel={impact.clear}
          onConfirm={(choice) => save.mutate({ next: risky, choice })}
        />
      )}
    </>
  );
}

/** On the staff profile's Overview. */
export function GenderCard(props: { id: string; gender: Gender | null; name: string }) {
  return (
    <Card className="gap-3">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-sm">
          <HelpTarget help={GENDER_HELP.gender}>Gender</HelpTarget>
        </CardTitle>
        <GenderValue kind="staff" {...props} />
      </CardHeader>
      {!props.gender && <CardContent className="text-sm text-muted-foreground">Not set, so the rule on male therapists and female clients isn’t checked for them.</CardContent>}
    </Card>
  );
}
