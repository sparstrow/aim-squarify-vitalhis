import type { ReactNode } from 'react';
import type { CalendarResponse, CalendarSession } from '@vitalhis/shared';
import { dayKey, isToday } from '@/lib/calendar';
import { cn } from '@/lib/utils';
import { SessionChip, type ChipField } from './session-chip';
import { TIME_OFF_TEXT, dayOffText, dayStatus, partOffText, useStaffAvailability } from './availability';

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
}

const dayName = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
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
  disciplines,
  fields,
  onOpen,
  selectedId,
}: {
  days: Date[];
  rows: MatrixRow[];
  /** Header of the name column, e.g. "Staff" or "Client". */
  rowHeaderLabel: string;
  disciplines: CalendarResponse['disciplines'];
  fields: ChipField[];
  onOpen: (id: string) => void;
  selectedId?: string | null;
}) {
  const gridTemplate = `minmax(11rem, 14rem) repeat(${days.length}, minmax(8.5rem, 1fr))`;
  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-xl border bg-card" role="grid" aria-label={`Sessions by ${rowHeaderLabel.toLowerCase()} and day`} aria-rowcount={rows.length + 1}>
      <div className="grid" style={{ gridTemplateColumns: gridTemplate, minWidth: `calc(11rem + ${days.length * 8.5}rem)` }}>
        <div role="columnheader" className="sticky top-0 left-0 z-30 border-r border-b bg-muted px-3 py-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          {rowHeaderLabel}
        </div>
        {days.map((d) => {
          const today = isToday(d);
          return (
            <div key={dayKey(d)} role="columnheader" className={cn('sticky top-0 z-20 border-b border-l bg-muted px-2 py-1.5 text-xs', today && 'text-primary')}>
              <span className="block text-[11px] font-semibold tracking-wider uppercase">{dayName.format(d)}</span>
              <span className={cn('block tabular-nums', today ? 'font-semibold' : 'text-muted-foreground')}>{dayNum.format(d)}</span>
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
                <MatrixCell key={dayKey(d)} day={d} staffId={r.staffId} sessions={byDay.get(dayKey(d)) ?? []} disciplines={disciplines} fields={fields} onOpen={onOpen} selectedId={selectedId} />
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
}: {
  day: Date;
  staffId?: string;
  sessions: CalendarSession[];
  disciplines: CalendarResponse['disciplines'];
  fields: ChipField[];
  onOpen: (id: string) => void;
  selectedId?: string | null;
}) {
  const status = dayStatus(useStaffAvailability(staffId), day);
  const list = [...sessions].sort((a, b) => a.startAt.localeCompare(b.startAt));
  const off = status?.timeOff;
  return (
    <div
      role="gridcell"
      className={cn(
        'min-w-0 space-y-1 border-b border-l p-1',
        isToday(day) && 'bg-primary/[0.03]',
        (off || status?.dayOff) && 'bg-unavailable',
        off?.status === 'approved' && 'bg-destructive/10',
      )}
    >
      {off && (
        <span className={cn('block rounded px-1.5 py-0.5 text-[10.5px] font-semibold', off.status === 'approved' ? 'bg-destructive text-white' : 'border border-dashed border-destructive/60 text-destructive')}>
          {TIME_OFF_TEXT[off.status]}
        </span>
      )}
      {!off && status?.dayOff && <span className="block px-1 text-[10.5px] font-medium text-destructive/80">{dayOffText(status)}</span>}
      {status?.partOff.map((t) => (
        <span
          key={`${t.hours[0]?.start}-${t.status}`}
          className={cn('block truncate rounded px-1.5 py-0.5 text-[10.5px] font-semibold', t.status === 'approved' ? 'bg-destructive/15 text-destructive' : 'border border-dashed border-destructive/60 text-destructive')}
        >
          {partOffText(t)}
        </span>
      ))}
      {list.length
        ? list.map((s) => <SessionChip key={s.id} session={s} disciplines={disciplines} fields={fields} onOpen={onOpen} selected={s.id === selectedId} />)
        : !off &&
          !status?.dayOff && (
            <span className="block px-1 py-1 text-xs text-muted-foreground/50" aria-label="No sessions">
              —
            </span>
          )}
    </div>
  );
}
