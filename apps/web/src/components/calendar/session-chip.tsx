import { Fragment, type CSSProperties } from 'react';
import { Repeat } from 'lucide-react';
import { GENDER_RULE_TEXT, CLIENT_EXCLUDED_TEXT, type CalendarResponse, type CalendarSession } from '@vitalhis/shared';
import { formatDuration, formatTime, formatTimeRange } from '@/lib/format';
import { toneFor } from '@/lib/calendar';
import { cn } from '@/lib/utils';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { MARK_TEXT } from '@/components/series-scope';
import { typeText } from '@/components/session-type';
import { insteadText, OUTCOME_SHORT, outcomeText, outcomeTone } from '@/components/time-off-sessions/text';
import { CALENDAR_HELP } from './help';
import { useCalendarEdit, useSessionMenu } from './session-edit';
import { conflictText, useSessionConflict, useSessionWrongSetting, wrongSettingText } from './availability';

/** `time`: start, end and how long it lasts. `place`: location and room. */
export type ChipField = 'time' | 'client' | 'service' | 'staff' | 'room' | 'place';

/** Full description for the tooltip and screen readers. */
export function describeSession(s: CalendarSession): string {
  const statusLabel = s.status && s.status.kind !== 'scheduled' && s.status.kind !== 'completed' ? s.status.label : null;
  return [
    formatTimeRange(s.startAt, s.endAt),
    s.clientName ?? 'No client',
    s.serviceName ?? 'No service',
    s.staffName ? `with ${s.staffName}` : null,
    [s.location, s.room].filter(Boolean).join(' · ') || null,
    statusLabel,
    s.timeOff ? outcomeText(s.timeOff, s.startAt) : null,
    s.insteadOf?.kind === 'move' || (s.insteadOf && !s.insteadOf.sameTime) ? insteadText(s.insteadOf, s.startAt) : null,
    s.type === 'coverage' ? typeText(s) : null,
    s.recurring ? MARK_TEXT[s.recurring] : null,
    s.note,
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
  edges,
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
  /** Where it's placed by time: its top and bottom edges can be dragged to change when it starts and ends. */
  edges?: boolean;
}) {
  const edit = useCalendarEdit();
  const openMenu = useSessionMenu();
  const movable = !!edit?.movable(s);
  const waiting = s.unsaved === 'new';
  const tone = toneFor(disciplines, s.disciplineId);
  const range = formatTimeRange(s.startAt, s.endAt);
  // A running timer has no end yet, so no length either.
  const duration = s.endAt ? formatDuration((Date.parse(s.endAt) - Date.parse(s.startAt)) / 1000) : null;
  const text: Record<ChipField, string | null> = {
    time: range,
    client: s.clientName,
    service: s.serviceName,
    staff: s.staffName,
    room: s.room,
    place: [s.location, s.room].filter(Boolean).join(' · ') || null,
  };
  const parts = fields.map((f) => ({ f, v: text[f] })).filter((p) => p.v);
  // Booked while the therapist is away or outside their hours: a red outline, and said in the label.
  // Draft sessions carry the server's checks instead (step 6): same red outline, reasons in the label.
  const live = useSessionConflict(s);
  const liveSetting = useSessionWrongSetting(s);
  // Marked as their time off: being away is the point, not a problem.
  // While a draft is being changed, its saved checks say nothing about the new time: these do.
  const checked = s.draft && !waiting;
  const conflict = checked || s.timeOff || s.unsaved === 'was' ? null : live;
  const issues = checked
    ? (s.warnings ?? [])
    : [
        ...(s.excluded ? [CLIENT_EXCLUDED_TEXT] : []),
        ...(s.genderRule ? [GENDER_RULE_TEXT] : []),
        ...(conflict ? [conflictText(conflict)] : []),
        ...(liveSetting ? [wrongSettingText(liveSetting)] : []),
        ...(s.warnings ?? []),
      ];
  const base = `${waiting ? 'Not saved yet: ' : s.unsaved ? 'Being moved from here: ' : ''}${s.draft ? 'Draft: ' : ''}${describeSession(s)}`;
  const label = issues.length ? `${base}. ${issues.join('. ')}` : base;
  const statusKind = s.status?.kind ?? null;
  const off = s.timeOff;
  const cancelled = statusKind === 'cancelled' && !off;
  const unconfirmed = statusKind === 'unconfirmed';
  const other = statusKind === 'other';
  const covers = s.type === 'coverage';
  const statusMark = off ? s.status!.label : cancelled ? 'Cancelled' : unconfirmed ? 'To confirm' : other ? s.status!.label : covers ? 'Coverage' : null;
  const primaryField = fields.find((f) => f !== 'time');
  // Always the top right corner, so it lines up from card to card. Its meaning is in the label. Left out of a very narrow card, where the time needs the room.
  const repeats = s.recurring ? <Repeat className="ml-auto hidden size-3 shrink-0 opacity-70 @min-[4.5rem]:block" aria-hidden="true" /> : null;
  const markClass = (tone: string) => cn(compact ? 'max-w-[55%] shrink-0' : 'max-w-full', 'truncate rounded px-1 text-[9.5px] leading-tight font-semibold', tone);
  // A session in its therapist's time off, in a word: for the month and very narrow cards.
  const offBadge = off ? (
    <span
      className={markClass(
        off.state === 'undecided'
          ? 'bg-warning/20 text-amber-800 dark:text-warning'
          : off.state === 'covered' || off.state === 'moved'
            ? 'bg-success/15 text-emerald-700 dark:text-success'
            : 'bg-muted text-muted-foreground',
      )}
    >
      {OUTCOME_SHORT[off.state]}
    </span>
  ) : null;
  const markBadge =
    off && compact ? (
      offBadge
    ) : statusMark ? (
      <span
        className={markClass(
          cancelled || off
            ? 'bg-destructive/15 text-destructive'
            : unconfirmed
              ? 'bg-warning/20 text-amber-800 dark:text-warning'
              : covers && !other
                ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                : 'bg-warning/15 text-amber-800 dark:text-warning',
        )}
      >
        {statusMark}
      </span>
    ) : null;
  // What was decided, or whose session this one stands in for.
  const more = off ? outcomeText(off, s.startAt) : s.insteadOf ? insteadText(s.insteadOf, s.startAt) : covers && s.coveringFor ? `For ${s.coveringFor.name}` : (s.note ?? null);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen(s.id);
      }}
      onPointerDown={movable ? (e) => edit!.begin(s, ((e.target as HTMLElement).dataset.edge as 'start' | 'end' | undefined) ?? 'move', e) : undefined}
      onContextMenu={(e) => openMenu(e, s, onOpen)}
      title={label}
      aria-label={label}
      aria-pressed={selected}
      data-unsaved={waiting || undefined}
      style={style}
      className={cn(
        'group/chip @container block w-full min-w-0 overflow-hidden rounded-md border px-1.5 py-1 text-left text-[11px] leading-tight',
        'transition-[box-shadow,transform,filter] duration-(--dur-instant) ease-(--ease-standard) hover:brightness-[0.97] active:scale-[0.98] dark:hover:brightness-110',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        tone.chip,
        cancelled && 'opacity-60',
        off && (off.state === 'undecided' ? 'border-dashed border-warning dark:border-warning' : 'opacity-85'),
        !s.endAt && 'border-dashed',
        s.draft && 'border-2 border-dashed border-primary/70',
        issues.length > 0 && 'border-destructive ring-1 ring-destructive',
        selected && 'ring-2 ring-primary',
        movable && 'cursor-grab',
        s.unsaved === 'was' && 'border-dashed opacity-35',
        waiting && cn('border-dashed shadow-lg ring-2 backdrop-blur-xl', issues.length ? 'border-destructive ring-destructive' : 'border-primary ring-primary'),
        className,
      )}
    >
      {compact ? (
        <span className="flex items-center gap-1">
          <span className={cn('min-w-0 truncate', cancelled && 'line-through')}>
            {parts.map((p, i) => (
              <span key={p.f} className={cn(p.f === 'time' && 'font-semibold tabular-nums')}>
                {i > 0 && ' · '}
                {p.f === 'time' ? (
                  <>
                    <span className="@min-[10rem]:hidden">{formatTime(s.startAt)}</span>
                    <span className="hidden @min-[10rem]:inline">{p.v}</span>
                  </>
                ) : (
                  p.v
                )}
              </span>
            ))}
            {duration && <span className="tabular-nums opacity-70"> · {duration}</span>}
          </span>
          {markBadge}
          {repeats}
        </span>
      ) : (
        parts.map((p, i) => {
          const isPrimary = p.f === primaryField;
          const isTime = p.f === 'time';
          const struck = cancelled && (isTime || isPrimary);
          const lineClass = cn(
            isTime ? 'font-semibold tabular-nums' : isPrimary ? 'font-medium' : 'opacity-80',
            struck && 'line-through',
          );
          // On a narrow card the length drops under the times. Where the card's height is the time it takes
          // (`edges`), it goes to the bottom instead, so a short block keeps the name.
          const line = isTime ? (
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5">
              <span className="min-w-0">{p.v}</span>
              {duration && <span className={cn('font-normal whitespace-nowrap opacity-70', edges && 'hidden @min-[10rem]:inline')}>{duration}</span>}
            </span>
          ) : (
            p.v
          );
          return (
            <Fragment key={p.f}>
              {i === 0 && (repeats || off) ? (
                <span className="flex items-start gap-1">
                  <span className={cn('min-w-0', isTime ? 'flex flex-1' : 'truncate', lineClass)}>{line}</span>
                  {/* Beside the time when there's room: a short block then still shows who has it. */}
                  {off && <span className="hidden min-w-0 @min-[15rem]:flex">{markBadge}</span>}
                  {repeats}
                </span>
              ) : (
                <span className={cn(isTime ? 'flex' : 'block truncate', lineClass)}>{line}</span>
              )}
              {/* On its own line, so it never squeezes out the time in a narrow column. */}
              {i === Math.min(1, parts.length - 1) && markBadge && (
                <span className={cn('flex', off && '@min-[15rem]:hidden')}>
                  {off ? (
                    <>
                      <span className="flex min-w-0 @min-[5.5rem]:hidden">{offBadge}</span>
                      <span className="hidden min-w-0 @min-[5.5rem]:flex">{markBadge}</span>
                    </>
                  ) : (
                    markBadge
                  )}
                </span>
              )}
              {i === Math.min(1, parts.length - 1) && more && <span className={cn('line-clamp-2 text-[10.5px] font-medium', off ? outcomeTone(off) : 'opacity-80')}>{more}</span>}
            </Fragment>
          );
        })
      )}
      {!compact && edges && duration && <span className="block truncate opacity-70 @min-[10rem]:hidden">{duration}</span>}
      {movable &&
        edges &&
        (['start', 'end'] as const).map((edge) => (
          <span key={edge} data-edge={edge} className={cn('absolute inset-x-0 cursor-ns-resize', edge === 'start' ? 'top-0' : 'bottom-0', compact ? 'h-1.5' : 'h-2.5')}>
            <span className={cn('pointer-events-none absolute inset-x-[35%] h-[3px] rounded-full bg-current opacity-0 transition-opacity duration-(--dur-fast) group-hover/chip:opacity-50', edge === 'start' ? 'top-px' : 'bottom-px')} />
          </span>
        ))}
    </button>
  );
}

/** Colour key: one swatch per discipline, plus "No discipline"; and what the outlines and symbols on a session mean. */
export function DisciplineLegend({
  disciplines,
  className,
  draft,
  only,
  part,
}: {
  disciplines: CalendarResponse['disciplines'];
  className?: string;
  /** Only the colours, or only the outlines and symbols; left out, both. */
  part?: 'colours' | 'marks';
  /** Draft mode: key the draft outline. */
  draft?: boolean;
  /** Key only what these sessions use (one person's calendar); left out, everything. */
  only?: readonly CalendarSession[];
}) {
  const uses = (test: (s: CalendarSession) => boolean) => !only || only.some(test);
  const [colours, marks] = [part !== 'marks', part !== 'colours'];
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground', className)} aria-label={part === 'marks' ? 'Session marks key' : 'Colour key'}>
      {colours && disciplines.filter((d) => uses((s) => s.disciplineId === d.id)).map((d) => (
        <li key={d.id} className="flex items-center gap-1.5">
          <span className={cn('size-2.5 rounded-sm', toneFor(disciplines, d.id).dot)} aria-hidden="true" />
          {d.name}
        </li>
      ))}
      {colours && uses((s) => !s.disciplineId) && (
        <li className="flex items-center gap-1.5">
          <span className={cn('size-2.5 rounded-sm', toneFor(disciplines, null).dot)} aria-hidden="true" />
          <HelpTarget help={CALENDAR_HELP.disciplineColours}>No discipline</HelpTarget>
        </li>
      )}
      {marks && uses((s) => !s.endAt) && (
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm border border-dashed border-muted-foreground" aria-hidden="true" />
          <HelpTarget help={CALENDAR_HELP.timerRunning}>Timer running</HelpTarget>
        </li>
      )}
      {marks && uses((s) => !!s.recurring) && (
        <li className="flex items-center gap-1.5">
          <Repeat className="size-3" aria-hidden="true" />
          <HelpTarget help={CALENDAR_HELP.repeats}>Repeats weekly</HelpTarget>
        </li>
      )}
      {marks && draft && (
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm border-2 border-dashed border-primary/70" aria-hidden="true" />
          <HelpTarget help={SCHEDULE_HELP.draftMode}>Draft</HelpTarget>
        </li>
      )}
    </ul>
  );
}
