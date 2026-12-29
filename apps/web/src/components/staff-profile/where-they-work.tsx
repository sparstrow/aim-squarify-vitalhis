import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Loader2, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { WORK_SETTING_LABELS, WORK_SETTINGS, type StaffMember, type StaffWorkSettingsUpdate, type WorkSetting } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useReplaceMember } from '@/components/staff-panel';
import { HelpTarget } from '@/components/help/help-target';
import { api } from '@/lib/api';
import { STAFF_HELP } from './help';

/**
 * Where they work (scheduling plan step 5) on the staff profile Overview: the settings they work in
 * (Clinic, In-home, Online, Community, School), with its own small edit dialog, and the locations
 * their hours are at (edited on the Availability tab). Booking warns on a session in another setting.
 */
export function WhereTheyWorkCard({ member, canEdit, locations, onHours }: { member: StaffMember; canEdit: boolean; locations: ReactNode; onHours: () => void }) {
  const [editing, setEditing] = useState(false);
  const set = member.workSettings;

  return (
    <Card className="gap-2 py-3">
      <CardHeader className="flex flex-row items-center justify-between px-4">
        <CardTitle className="text-sm">
          <HelpTarget help={STAFF_HELP.whereTheyWork}>Where they work</HelpTarget>
        </CardTitle>
        {canEdit && (
          <Button variant="link" size="sm" className="h-auto gap-1 p-0" data-fill="workSettings" onClick={() => setEditing(true)}>
            {set.length ? (
              <>
                <Pencil className="size-3" aria-hidden="true" />
                Edit
              </>
            ) : (
              'Set settings'
            )}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 px-4 text-sm">
        <div className="space-y-1">
          <HelpTarget help={STAFF_HELP.workSettings}>
            <span className="text-xs text-muted-foreground">Settings</span>
          </HelpTarget>
          {set.length ? (
            <ul className="flex flex-wrap gap-1.5" aria-label="Settings they work in">
              {set.map((s) => (
                <li key={s}>
                  <Badge variant="secondary">{WORK_SETTING_LABELS[s]}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">Not set, so sessions in any setting are fine.</p>
          )}
        </div>
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <HelpTarget help={STAFF_HELP.locations}>
              <span className="text-xs text-muted-foreground">Locations</span>
            </HelpTarget>
            <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onHours}>
              Edit hours
            </Button>
          </div>
          <div>{locations}</div>
        </div>
      </CardContent>
      {editing && <WorkSettingsDialog member={member} onClose={() => setEditing(false)} />}
    </Card>
  );
}

function WorkSettingsDialog({ member, onClose }: { member: StaffMember; onClose: () => void }) {
  const replaceMember = useReplaceMember();
  const [picked, setPicked] = useState<WorkSetting[]>(member.workSettings);
  const body: StaffWorkSettingsUpdate = { workSettings: WORK_SETTINGS.filter((s) => picked.includes(s)) };
  const save = useMutation({
    mutationFn: () => api<StaffMember>(`/staff/${member.id}/work-settings`, { method: 'PUT', body }),
    onSuccess: (updated) => {
      replaceMember(updated);
      toast.success('Where they work saved');
      onClose();
    },
  });
  const toggle = (s: WorkSetting, on: boolean) => setPicked((p) => (on ? [...p, s] : p.filter((x) => x !== s)));
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!save.isPending) save.mutate();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={STAFF_HELP.workSettings}>Settings they work in</HelpTarget>
          </DialogTitle>
          <DialogDescription>Tick every setting {member.name} works in. Booking warns when a session is in another one.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <fieldset className="space-y-2.5">
            <legend className="sr-only">Settings</legend>
            {WORK_SETTINGS.map((s) => (
              <div key={s} className="flex items-center gap-2.5">
                <Checkbox id={`work-setting-${s}`} checked={picked.includes(s)} onCheckedChange={(v) => toggle(s, v === true)} />
                <Label htmlFor={`work-setting-${s}`} className="font-normal">
                  {WORK_SETTING_LABELS[s]}
                </Label>
              </div>
            ))}
          </fieldset>
          <p className="text-xs text-muted-foreground">Leave all unticked if it doesn’t matter: nothing is checked then.</p>
          {save.isError && (
            <p className="text-sm text-destructive" role="alert">
              {save.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
