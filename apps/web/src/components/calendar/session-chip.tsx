import type { CSSProperties } from 'react';
import { CLIENT_EXCLUDED_TEXT, type CalendarResponse, type CalendarSession } from '@vitalhis/shared';
import { formatTime, formatTimeRange } from '@/lib/format';
import { toneFor } from '@/lib/calendar';
import { cn } from '@/lib/utils';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { CALENDAR_HELP } from './help';
import { conflictText, useSessionConflict, useSessionWrongSetting, wrongSettingText } from './availability';

export type ChipField = 'time' | 'client' | 'service' | 'staff' | 'room';

/** Full description for the tooltip and screen readers. */
export function describeSession(s: CalendarSession): string {
  return [
    formatTimeRange(s.startAt, s.endAt),
    s.clientName ?? 'No client',
    s.serviceName ?? 'No service',
    s.staffName ? `with ${s.staffName}` : null,
    [s.location, s.room].filter(Boolean).join(' · ') || null,
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * One session as a small card, coloured by its service's discipline. A button: clicking (or
 * Enter / Space) opens the appointment details. `fields` picks what to show, in order: a row
 * that already names the client (Client view) leaves the client out.
 */
export function SessionChip({
  session: s,
  disciplines,
  fields,
  onOpen,
  selected,
  className,
  style,
  compact,
}: {
  session: CalendarSession;
  disciplines: CalendarResponse['disciplines'];
  fields: ChipField[];
  onOpen: (id: string) => void;
  selected?: boolean;
  className?: string;
  style?: CSSProperties;
  /** One line only (month grid, short blocks). */
  compact?: boolean;
}) {
  const tone = toneFor(disciplines, s.disciplineId);
  const text: Record<ChipField, string | null> = {
    time: formatTime(s.startAt),
    client: s.clientName,
    service: s.serviceName,
    staff: s.staffName,
    room: s.room,
  };
  const parts = fields.map((f) => ({ f, v: text[f] })).filter((p) => p.v);
  // Booked while the therapist is away or outside their hours: a red outline, and said in the label.
  // Draft sessions carry the server's checks instead (step 6): same red outline, reasons in the label.
  const live = useSessionConflict(s);
  const liveSetting = useSessionWrongSetting(s);
  const conflict = s.draft ? null : live;
  const issues = s.draft
    ? (s.warnings ?? [])
    : [
        ...(s.excluded ? [CLIENT_EXCLUDED_TEXT] : []),
        ...(conflict ? [conflictText(conflict)] : []),
        ...(liveSetting ? [wrongSettingText(liveSetting)] : []),
      ];
  const base = s.draft ? `Draft: ${describeSession(s)}` : describeSession(s);
  const label = issues.length ? `${base}. ${issues.join('. ')}` : base;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen(s.id);
      }}
      title={label}
      aria-label={label}
      aria-pressed={selected}
      style={style}
      className={cn(
        'block w-full min-w-0 overflow-hidden rounded-md border px-1.5 py-1 text-left text-[11px] leading-tight',
        'transition-[box-shadow,transform,filter] duration-(--dur-instant) ease-(--ease-standard) hover:brightness-[0.97] active:scale-[0.98] dark:hover:brightness-110',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        tone.chip,
        !s.endAt && 'border-dashed',
        s.draft && 'border-2 border-dashed border-primary/70',
        issues.length > 0 && 'border-destructive ring-1 ring-destructive',
        selected && 'ring-2 ring-primary',
        className,
      )}
    >
      {compact ? (
        <span className="block truncate">
          {parts.map((p, i) => (
            <span key={p.f} className={cn(p.f === 'time' && 'font-semibold tabular-nums')}>
              {i > 0 && ' · '}
              {p.v}
            </span>
          ))}
        </span>
      ) : (
        parts.map((p) => (
          <span key={p.f} className={cn('block truncate', p.f === 'time' ? 'font-semibold tabular-nums' : p.f === fields.find((f) => f !== 'time') ? 'font-medium' : 'opacity-80')}>
            {p.v}
          </span>
        ))
      )}
    </button>
  );
}

/** Colour key: one swatch per discipline, plus "No discipline" and the running-timer outline. */
export function DisciplineLegend({ disciplines, className, draft }: { disciplines: CalendarResponse['disciplines']; className?: string; /** Draft mode: key the draft outline. */ draft?: boolean }) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground', className)} aria-label="Colour key">
      {disciplines.map((d) => (
        <li key={d.id} className="flex items-center gap-1.5">
          <span className={cn('size-2.5 rounded-sm', toneFor(disciplines, d.id).dot)} aria-hidden="true" />
          {d.name}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span className={cn('size-2.5 rounded-sm', toneFor(disciplines, null).dot)} aria-hidden="true" />
        <HelpTarget help={CALENDAR_HELP.disciplineColours}>No discipline</HelpTarget>
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm border border-dashed border-muted-foreground" aria-hidden="true" />
        <HelpTarget help={CALENDAR_HELP.timerRunning}>Timer running</HelpTarget>
      </li>
      {draft && (
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm border-2 border-dashed border-primary/70" aria-hidden="true" />
          <HelpTarget help={SCHEDULE_HELP.draftMode}>Draft</HelpTarget>
        </li>
      )}
    </ul>
  );
}
