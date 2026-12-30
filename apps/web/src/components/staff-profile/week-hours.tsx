import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check, Loader2, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { WEEK_HOURS_MAX, weekHoursLabel, weekHoursStatus, type StaffMember, type StaffWeekHoursUpdate } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useReplaceMember } from '@/components/staff-panel';
import { HelpTarget } from '@/components/help/help-target';
import { api } from '@/lib/api';
import { formatHours } from '@/lib/format';
import { cn } from '@/lib/utils';
import { STAFF_HELP } from './help';

/**
 * Weekly hours goal (scheduling assistant step 4) on the staff profile Overview: the min–max hours a
 * week, this week's booked hours against it, and its own small edit dialog.
 */

/** Plain-language problem with the goal, or null. */
export function weekHoursIssue(min: number | null, max: number | null): string | null {
  for (const v of [min, max]) {
    if (v === null) continue;
    if (!Number.isFinite(v) || v < 0 || v > WEEK_HOURS_MAX) return `Enter hours from 0 to ${WEEK_HOURS_MAX}.`;
    if (v * 2 !== Math.round(v * 2)) return 'Use whole or half hours.';
  }
  if (max === 0) return 'The maximum must be more than 0.';
  if (min !== null && max !== null && min > max) return 'The minimum can’t be more than the maximum.';
  return null;
}

const STATUS_TEXT = { in: 'within the goal', under: 'under the goal', over: 'over the goal' } as const;

/**
 * The card. `weekSeconds` is this week's finished session time (undefined while loading, null when
 * the viewer can't see sessions).
 */
export function WeekHoursCard({ member, canEdit, weekSeconds }: { member: StaffMember; canEdit: boolean; weekSeconds: number | null | undefined }) {
  const [editing, setEditing] = useState(false);
  const label = weekHoursLabel(member.minWeekHours, member.maxWeekHours);
  const status = label && typeof weekSeconds === 'number' ? weekHoursStatus(weekSeconds / 3600, member.minWeekHours, member.maxWeekHours) : null;

  return (
    <Card className="gap-2 py-3">
      <CardHeader className="flex flex-row items-center justify-between px-4">
        <CardTitle className="text-sm">
          <HelpTarget help={STAFF_HELP.weekHours}>Weekly hours goal</HelpTarget>
        </CardTitle>
        {canEdit && (
          <Button variant="link" size="sm" className="h-auto gap-1 p-0" data-fill="weekHours" onClick={() => setEditing(true)}>
            {label ? (
              <>
                <Pencil className="size-3" aria-hidden="true" />
                Edit
              </>
            ) : (
              'Set goal'
            )}
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4">
        {!label ? (
          <p className="text-sm text-muted-foreground">No goal set.{canEdit ? ' Set the least and most hours a week they should be booked for.' : ''}</p>
        ) : (
          <>
            <p className="text-lg leading-tight font-semibold tabular-nums">{label}</p>
            {weekSeconds === undefined ? (
              <Skeleton className="h-5 w-40" />
            ) : weekSeconds !== null && status ? (
              <p
                className={cn(
                  'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs',
                  status === 'in' && 'text-emerald-700 dark:text-emerald-400',
                  status === 'under' && 'bg-muted text-muted-foreground',
                  status === 'over' && 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
                )}
              >
                {status === 'in' && <Check className="size-3" aria-hidden="true" />}
                {formatHours(weekSeconds)} booked this week · {STATUS_TEXT[status]}
              </p>
            ) : null}
          </>
        )}
      </CardContent>
      {editing && <WeekHoursDialog member={member} onClose={() => setEditing(false)} />}
    </Card>
  );
}

function WeekHoursDialog({ member, onClose }: { member: StaffMember; onClose: () => void }) {
  const replaceMember = useReplaceMember();
  const [minHours, setMinHours] = useState(member.minWeekHours === null ? '' : String(member.minWeekHours));
  const [maxHours, setMaxHours] = useState(member.maxWeekHours === null ? '' : String(member.maxWeekHours));
  const body: StaffWeekHoursUpdate = {
    minWeekHours: minHours.trim() ? Number(minHours) : null,
    maxWeekHours: maxHours.trim() ? Number(maxHours) : null,
  };
  const issue = weekHoursIssue(body.minWeekHours, body.maxWeekHours);
  const save = useMutation({
    mutationFn: () => api<StaffMember>(`/staff/${member.id}/week-hours`, { method: 'PUT', body }),
    onSuccess: (updated) => {
      replaceMember(updated);
      toast.success('Weekly hours goal saved');
      onClose();
    },
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!issue && !save.isPending) save.mutate();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={STAFF_HELP.weekHours}>Weekly hours goal</HelpTarget>
          </DialogTitle>
          <DialogDescription>The least and most hours a week {member.name} should be booked for.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="flex items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="week-hours-min">Min</Label>
              <Input id="week-hours-min" type="number" inputMode="decimal" min={0} max={WEEK_HOURS_MAX} step={0.5} value={minHours} onChange={(e) => setMinHours(e.target.value)} className="w-24" aria-invalid={!!issue} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="week-hours-max">Max</Label>
              <Input id="week-hours-max" type="number" inputMode="decimal" min={0.5} max={WEEK_HOURS_MAX} step={0.5} value={maxHours} onChange={(e) => setMaxHours(e.target.value)} className="w-24" aria-invalid={!!issue} />
            </div>
            <span className="pb-2 text-sm text-muted-foreground">hours a week</span>
          </div>
          <p className={issue ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} role={issue ? 'alert' : undefined}>
            {issue ?? 'Leave either empty for no limit. Empty both to remove the goal.'}
          </p>
          {save.isError && (
            <p className="text-sm text-destructive" role="alert">
              {save.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!!issue || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
