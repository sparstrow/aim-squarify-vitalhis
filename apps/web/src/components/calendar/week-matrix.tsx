import { useMemo, type MouseEvent, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import type { CalendarResponse, CalendarSession, ClosedDay } from '@vitalhis/shared';
import { dayKey, isToday } from '@/lib/calendar';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';
import { DayStrip, useWeekDay } from './day-strip';
import { SessionChip, type ChipField } from './session-chip';
import { PENDING_OFF_CHIP, TIME_OFF_TEXT, dayOffText, dayStatus, partOffText, useStaffAvailability } from './availability';
import { ClientDayLabels, clientDay, type ClientDays } from './client-days';
import { dropTarget, useSlotMenu } from './session-edit';
import { ClosedDayBadges, ClosedDayBanner, closedOnDay, hasClinicClosure } from './closed-days';

export interface MatrixRow {
  id: string;
  /** Row name (staff or client). */
  label: string;
  /** Under the name: a badge, a role, a count. */
  sub?: ReactNode;
  /** Beside the name, e.g. an "open profile" button. */
  action?: ReactNode;
  /** Sessions for this row in the shown week, any order. */
  sessions: CalendarSession[];
  /** A staff row: mark the days they're away or not working. */
  staffId?: string;
  /** False: no "+" in this row's cells (e.g. the unknown-staff row). */
  addable?: boolean;
  /** A client row: "Left" after their last day, "Away" on their time off. */
  client?: ClientDays;
}

const dayName = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const longDay = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const dayNum = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

/**
 * Rows = people, columns = the 7 days of a week, each cell listing that person's sessions that day
 * as chips in start order. Sticky name column and day header; both axes scroll. Row height fits the
 * busiest day. Used by Staff view (Week) and Client view.
 */
export function WeekMatrix({
  days,
  rows,
  rowHeaderLabel,
  corner,
  disciplines,
  fields,
  onOpen,
  selectedId,
  onCellOpen,
  cellOpenLabel = 'New session',
  closed,
  undated = false,
}: {
  days: Date[];
  rows: MatrixRow[];
  /** Header of the name column, e.g. "Staff" or "Client". */
  rowHeaderLabel: string;
  /** Shown in the corner in place of that header, which stays for screen readers. */
  corner?: ReactNode;
  disciplines: CalendarResponse['disciplines'];
  fields: ChipField[];
  onOpen: (id: string) => void;
  selectedId?: string | null;
  /** Clicking a cell's empty space (or its "+"), e.g. to book a session for that row and day. */
  onCellOpen?: (row: MatrixRow, day: Date) => void;
  /** What the "+" does, for its label ("New session", "Add a draft session"). */
  cellOpenLabel?: string;
  /** Clinic or location closures in the shown week. */
  closed?: readonly ClosedDay[];
  /** A usual week: weekdays only, no dates. */
  undated?: boolean;
}) {
  const dayText = (d: Date) => (undated ? longDay : dayNum).format(d);
  const phone = usePhone();
  const [selectedDay, setSelectedDay] = useWeekDay(days);
  const daysWithSessions = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      for (const s of r.sessions) set.add(dayKey(s.startAt));
    }
    return set;
  }, [rows]);

  if (phone) {
    const selectedKey = dayKey(selectedDay);
    const selectedClosed = closedOnDay(closed, selectedKey);
    const selectedClinicClosed = hasClinicClosure(selectedClosed);
    return (
      <div className="flex flex-col gap-3">
        <DayStrip days={days} selected={selectedDay} onSelect={setSelectedDay} hasSessions={daysWithSessions} closed={closed} undated={undated} />
        <ClosedDayBanner closed={selectedClosed} />
        <div className="flex flex-col gap-2" role="list" aria-label={`Sessions by ${rowHeaderLabel.toLowerCase()} for ${dayText(selectedDay)}`}>
          {rows.map((r) => {
            const daySessions = r.sessions.filter((s) => dayKey(s.startAt) === selectedKey);
            return (
              <section key={r.id} role="listitem" className="min-w-0 overflow-hidden rounded-xl border bg-card">
                <div className="border-b bg-muted/30 px-3 py-2">
                  <div className="flex min-w-0 items-center gap-1">
                    <span className="block min-w-0 flex-1 truncate text-sm font-medium" title={r.label}>
                      {r.label}
                    </span>
                    {r.action}
                  </div>
                  {r.sub && <div className="mt-0.5 text-xs text-muted-foreground">{r.sub}</div>}
                </div>
                <MatrixCell
                  variant="card"
                  day={selectedDay}
                  staffId={r.staffId}
                  client={r.client}
                  clinicClosed={selectedClinicClosed}
                  sessions={daySessions}
                  disciplines={disciplines}
                  fields={fields}
                  onOpen={onOpen}
                  selectedId={selectedId}
                  onAdd={onCellOpen && r.addable !== false ? () => onCellOpen(r, selectedDay) : undefined}
                  addLabel={`${cellOpenLabel}: ${r.label}, ${dayNum.format(selectedDay)}`}
                />
              </section>
            );
          })}
        </div>
      </div>
    );
  }

  const gridTemplate = `minmax(11rem, 14rem) repeat(${days.length}, minmax(8.5rem, 1fr))`;
  return (
    <div data-drag-scroll className="min-h-0 flex-1 overflow-auto rounded-xl border bg-card" role="grid" aria-label={`Sessions by ${rowHeaderLabel.toLowerCase()} and day`} aria-rowcount={rows.length + 1}>
      <div className="grid" style={{ gridTemplateColumns: gridTemplate, minWidth: `calc(11rem + ${days.length * 8.5}rem)` }}>
        <div role="columnheader" className="sticky top-0 left-0 z-30 border-r border-b bg-muted px-3 py-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          {corner ? <span className="sr-only">{rowHeaderLabel}</span> : rowHeaderLabel}
          {corner}
        </div>
        {days.map((d) => {
          const today = isToday(d);
          const dayClosed = closedOnDay(closed, d);
          return (
            <div key={dayKey(d)} role="columnheader" className={cn('sticky top-0 z-20 min-w-0 border-b border-l bg-muted px-2 py-1.5 text-xs', today && 'text-primary')}>
              <span className="block text-[11px] font-semibold tracking-wider uppercase">{dayName.format(d)}</span>
              {!undated && <span className={cn('block tabular-nums', today ? 'font-semibold' : 'text-muted-foreground')}>{dayNum.format(d)}</span>}
              <ClosedDayBadges closed={dayClosed} />
            </div>
          );
        })}

        {rows.map((r) => {
          const byDay = new Map<string, CalendarSession[]>();
          for (const s of r.sessions) {
            const k = dayKey(s.startAt);
            byDay.set(k, [...(byDay.get(k) ?? []), s]);
          }
          return (
            <div key={r.id} role="row" className="contents">
              <div role="rowheader" className="sticky left-0 z-10 min-w-0 border-r border-b bg-card px-3 py-2">
                <div className="flex min-w-0 items-start gap-1">
                  <span className="block min-w-0 flex-1 truncate text-sm font-medium" title={r.label}>
                    {r.label}
                  </span>
                  {r.action}
                </div>
                {r.sub && <div className="mt-0.5 text-xs text-muted-foreground">{r.sub}</div>}
              </div>
              {days.map((d) => (
                <MatrixCell
                  key={dayKey(d)}
                  day={d}
                  staffId={r.staffId}
                  client={r.client}
                  clinicClosed={hasClinicClosure(closedOnDay(closed, d))}
                  sessions={byDay.get(dayKey(d)) ?? []}
                  disciplines={disciplines}
                  fields={fields}
                  onOpen={onOpen}
                  selectedId={selectedId}
                  onAdd={onCellOpen && r.addable !== false ? () => onCellOpen(r, d) : undefined}
                  addLabel={`${cellOpenLabel}: ${r.label}, ${dayNum.format(d)}`}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MatrixCell({
  day,
  staffId,
  sessions,
  disciplines,
  fields,
  onOpen,
  selectedId,
  onAdd,
  addLabel,
  client,
  clinicClosed,
  variant = 'grid',
}: {
  day: Date;
  staffId?: string;
  client?: ClientDays;
  clinicClosed?: boolean;
  sessions: CalendarSession[];
  disciplines: CalendarResponse['disciplines'];
  fields: ChipField[];
  onOpen: (id: string) => void;
  selectedId?: string | null;
  onAdd?: () => void;
  addLabel: string;
  variant?: 'grid' | 'card';
}) {
  const card = variant === 'card';
  const openSlotMenu = useSlotMenu();
  const status = dayStatus(useStaffAvailability(staffId), day);
  const list = [...sessions].sort((a, b) => a.startAt.localeCompare(b.startAt));
  const off = status?.timeOff;
  const clientStatus = clientDay(client, day);
  // Empty space in the cell opens a new session; clicks on a session chip (a button) don't.
  const onCellClick = onAdd && ((e: MouseEvent) => !(e.target as HTMLElement).closest('button') && onAdd());
  return (
    <div
      role={card ? undefined : 'gridcell'}
      onClick={onCellClick}
      onContextMenu={onAdd && ((e) => !e.defaultPrevented && openSlotMenu(e, addLabel, onAdd))}
      {...dropTarget(day, staffId)}
      className={cn(
        'group/cell flex min-w-0 flex-col gap-1',
        card ? 'gap-1.5 p-2.5' : 'border-b border-l p-1',
        onAdd && 'cursor-pointer hover:bg-muted/40',
        !card && isToday(day) && 'bg-primary/[0.03]',
        clinicClosed && 'bg-closed',
        (off?.status === 'approved' || status?.dayOff || clientStatus?.allDay) && 'bg-unavailable',
        off?.status === 'pending' && 'bg-warning/[0.06]',
        off?.status === 'approved' && 'bg-destructive/10',
      )}
    >
      {off && (
        <span className={cn('block rounded px-1.5 py-0.5 text-[10.5px] font-semibold', off.status === 'approved' ? 'bg-destructive text-white' : PENDING_OFF_CHIP)}>
          {TIME_OFF_TEXT[off.status]}
        </span>
      )}
      {!off && status?.dayOff && <span className="block px-1 text-[10.5px] font-medium text-destructive/80">{dayOffText(status)}</span>}
      <ClientDayLabels status={clientStatus} />
      {status?.partOff.map((t) => (
        <span
          key={`${t.hours[0]?.start}-${t.status}`}
          className={cn('block truncate rounded px-1.5 py-0.5 text-[10.5px] font-semibold', t.status === 'approved' ? 'bg-destructive/15 text-destructive' : PENDING_OFF_CHIP)}
        >
          {partOffText(t)}
        </span>
      ))}
      {list.length
        ? list.map((s) => (
            <SessionChip
              key={s.id}
              session={s}
              disciplines={disciplines}
              fields={fields}
              onOpen={onOpen}
              selected={s.id === selectedId}
              className={card ? 'px-2.5 py-1.5 text-xs pointer-coarse:min-h-9' : undefined}
            />
          ))
        : !off &&
          !status?.dayOff &&
          !clientStatus &&
          !onAdd && (
            <span className="block px-1 py-1 text-xs text-muted-foreground/50" aria-label="No sessions">
              —
            </span>
          )}
      {onAdd && (
        <button
          type="button"
          onClick={onAdd}
          aria-label={addLabel}
          title={addLabel}
          className={cn(
            'group/add flex min-h-7 flex-1 items-center justify-center rounded border border-dashed border-transparent text-muted-foreground/40 transition-colors duration-(--dur-fast) group-hover/cell:border-border group-hover/cell:text-muted-foreground focus-visible:border-ring focus-visible:text-foreground focus-visible:outline-none',
            'pointer-coarse:min-h-9 pointer-coarse:border-border/70 pointer-coarse:text-muted-foreground',
            card && 'min-h-9 border-border/70 text-muted-foreground',
          )}
        >
          {list.length ? (
            <Plus className={cn('size-3.5 opacity-0 group-hover/cell:opacity-100 group-focus-visible/add:opacity-100 pointer-coarse:opacity-100', card && 'opacity-100')} aria-hidden="true" />
          ) : (
            <span className={cn('text-xs group-hover/cell:hidden group-focus-visible/add:hidden pointer-coarse:hidden', card && 'hidden')} aria-hidden="true">
              —
            </span>
          )}
          {!list.length && <Plus className={cn('hidden size-3.5 group-hover/cell:block group-focus-visible/add:block pointer-coarse:block', card && 'block')} aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}
