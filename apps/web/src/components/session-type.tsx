import { useId } from 'react';
import { SESSION_TYPE_LABELS, SESSION_TYPE_NOT_SET, WEEKDAY_LABELS, type NamedOption, type SessionType, type SessionTypeInfo, type Weekday } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Combobox } from '@/components/appointment-panel';
import { HelpTarget } from '@/components/help/help-target';
import { APPOINTMENTS_HELP } from '@/components/appointments-help';
import { clockLabel } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Session type: Standing, One-time or Coverage, and who was covered. */

/** "for Ann", "moved from Tue 4:00 PM", or null. */
export const typeDetail = (t: SessionTypeInfo): string | null =>
  t.coveringFor ? `for ${t.coveringFor.name}` : t.movedFrom ? `moved from ${WEEKDAY_LABELS[t.movedFrom.weekday as Weekday]} ${clockLabel(t.movedFrom.start)}` : null;

/** "Coverage for Ann", in one line. */
export const typeText = (t: SessionTypeInfo): string => (t.type ? [SESSION_TYPE_LABELS[t.type], typeDetail(t)].filter(Boolean).join(' ') : SESSION_TYPE_NOT_SET);

export function SessionTypeBadge({ t, className }: { t: SessionTypeInfo; className?: string }) {
  const more = typeDetail(t);
  return (
    <span className={cn('flex min-w-0 items-center gap-1.5', className)} title={typeText(t)}>
      <Badge
        variant="outline"
        className={cn(
          'shrink-0 font-normal',
          t.type === 'coverage' ? 'border-transparent bg-violet-500/15 text-violet-700 dark:text-violet-300' : t.type === 'standing' ? 'border-transparent bg-primary/10 text-primary' : 'text-muted-foreground',
        )}
      >
        {t.type ? SESSION_TYPE_LABELS[t.type] : SESSION_TYPE_NOT_SET}
      </Badge>
      {more && <span className="truncate text-xs text-muted-foreground">{more}</span>}
    </span>
  );
}

const NONE = '__none__';

/** Pick a type and, for coverage, who was covered. `therapistId`: whose session it is, so they can't cover themselves. */
export function SessionTypeField({
  type,
  coveringFor,
  therapists,
  therapistId,
  onChange,
  disabled,
  keepStanding,
  hideLabel,
}: {
  type: SessionType | null;
  coveringFor: string | null;
  therapists: readonly NamedOption[];
  therapistId: string | null;
  onChange: (next: { type: SessionType | null; coveringFor: string | null }) => void;
  disabled?: boolean;
  /** Saved as Standing in Clockify with no standing session here: it can stay so. */
  keepStanding?: boolean;
  hideLabel?: boolean;
}) {
  const id = useId();
  const options: (SessionType | null)[] = [...(keepStanding ? (['standing'] as const) : []), 'one_time', 'coverage', null];
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <HelpTarget help={APPOINTMENTS_HELP.sessionType} label="Session type">
          <Label htmlFor={`${id}-type`} className={hideLabel ? 'sr-only' : undefined}>
            Session type
          </Label>
        </HelpTarget>
        <Select value={type ?? NONE} onValueChange={(v) => onChange({ type: v === NONE ? null : (v as SessionType), coveringFor: v === 'coverage' ? coveringFor : null })} disabled={disabled}>
          <SelectTrigger id={`${id}-type`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o ?? NONE} value={o ?? NONE}>
                {o ? SESSION_TYPE_LABELS[o] : SESSION_TYPE_NOT_SET}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {type === 'coverage' && (
        <div className="space-y-1.5">
          <HelpTarget help={APPOINTMENTS_HELP.coveringFor} label="Covering for">
            <Label htmlFor={`${id}-for`}>Covering for</Label>
          </HelpTarget>
          <Combobox
            id={`${id}-for`}
            value={coveringFor ?? NONE}
            options={[{ id: NONE, name: 'Not known' }, ...therapists.filter((s) => s.id !== therapistId)]}
            placeholder="Pick a therapist"
            searchPlaceholder="Search therapists…"
            onChange={(v) => onChange({ type, coveringFor: v === NONE ? null : v })}
            disabled={disabled}
          />
        </div>
      )}
    </div>
  );
}
