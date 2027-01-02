import { useState } from 'react';
import { CANCELLATION_KINDS, type CancellationCounts, type CancellationKind, type Cancellations, type CancelledSession, type FreeCancellationClient, type TimeOffState } from '@vitalhis/shared';
import { Card } from '@/components/ui/card';
import { HelpTarget } from '@/components/help/help-target';
import { cn } from '@/lib/utils';
import { CANCELLATIONS_HELP as HELP } from './help';

export type KindFilter = CancellationKind | 'all';

export const KIND_LABELS: Record<CancellationKind, string> = { free: 'Free emergency', late: 'Late', no_show: 'No show', therapist: 'By the therapist', notice: 'Enough notice', other: 'Other' };
export const KIND_COLORS: Record<CancellationKind, string> = {
  free: 'var(--cancel-free)', late: 'var(--cancel-late)', no_show: 'var(--cancel-no-show)', therapist: 'var(--cancel-therapist)', notice: 'var(--cancel-notice)', other: 'var(--cancel-other)',
};
/** Numbers on a bar: whichever of the two reads on that colour, the same in both themes. */
const ON_DARK = new Set(['no_show', 'therapist', 'undecided']);

const monthDate = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1);
const longMonth = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const shortMonth = new Intl.DateTimeFormat(undefined, { month: 'short' });
export const monthLabel = (m: string) => longMonth.format(monthDate(m));
const monthShort = (m: string) => shortMonth.format(monthDate(m));

export const sumOf = (c: CancellationCounts, kind: KindFilter) => (kind === 'all' ? CANCELLATION_KINDS.reduce((n, k) => n + (c[k] ?? 0), 0) : (c[kind] ?? 0));

/** What each decision is called in the tabs, the badges and the bar. */
export const DECIDED: Record<TimeOffState, { label: string; color: string }> = {
  undecided: { label: 'Needs a decision', color: 'var(--cancel-therapist)' },
  covered: { label: 'Covered', color: 'color-mix(in oklab, var(--cancel-therapist) 45%, white)' },
  moved: { label: 'Moved', color: 'color-mix(in oklab, var(--cancel-therapist) 22%, white)' },
  declined: { label: 'Family declined', color: '#d4d4d4' },
  clinic_cancelled: { label: 'Clinic cancelled', color: '#b8b8b8' },
  cancelled: { label: 'Family cancelled the cover', color: '#9c9c9c' },
};

export const Dot = ({ color }: { color: string }) => <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />;

interface Part {
  id: string;
  label: string;
  n: number;
  color: string;
}

/** Where a client stands with their free ones this month. */
export const freeState = (c: FreeCancellationClient) => (c.left > 0 ? 'left' : c.billed ? 'charged' : 'used');

function partsOf(data: Cancellations, kind: KindFilter, leftWord: string): Part[] {
  if (kind === 'free') {
    const n = (s: ReturnType<typeof freeState>) => data.clients.filter((c) => freeState(c) === s).length;
    return [
      { id: 'left', label: leftWord, n: n('left'), color: 'var(--cancel-free-left)' },
      { id: 'used', label: 'Used', n: n('used'), color: KIND_COLORS.free },
      { id: 'charged', label: 'Used, then charged', n: n('charged'), color: KIND_COLORS.late },
    ];
  }
  if (kind === 'all') return CANCELLATION_KINDS.map((k) => ({ id: k, label: KIND_LABELS[k], n: data.sessions.filter((s) => s.kind === k).length, color: KIND_COLORS[k] }));
  if (kind !== 'therapist') return [];
  return (Object.keys(DECIDED) as TimeOffState[]).map((s) => ({ id: s, ...DECIDED[s], n: data.sessions.filter((x) => x.kind === 'therapist' && x.timeOff?.state === s).length }));
}

export function CancellationCharts({
  data, sessions, kind, leftWord, open, onMonth, onPerson,
}: {
  data: Cancellations;
  /** The month's sessions of the picked kind. */
  sessions: readonly CancelledSession[];
  kind: KindFilter;
  leftWord: string;
  /** False: on a phone only the month's total shows. */
  open: boolean;
  onMonth: (m: string) => void;
  onPerson: (p: { id: string; name: string }, who: 'client' | 'therapist') => void;
}) {
  const parts = partsOf(data, kind, leftWord).filter((p) => p.n > 0);
  const free = kind === 'free';
  const left = data.clients.filter((c) => c.left > 0).length;
  const people = new Set(sessions.map((s) => s.clientId)).size;
  const at = data.months.findIndex((m) => m.month === data.month);
  const before = data.months[at - 1];

  return (
    <section aria-label="Charts" className="grid shrink-0 gap-3 md:grid-cols-2 lg:grid-cols-[17rem_minmax(0,1fr)_17rem]">
      <Card className="gap-2.5 px-4 py-3">
        <p className="flex items-baseline gap-2">
          <span className="text-3xl leading-none font-semibold tracking-tight">{free ? left : sessions.length}</span>
          <HelpTarget help={free ? HELP.free : HELP.total} className="text-xs text-muted-foreground">
            {free ? `of ${data.clients.length} ${data.clients.length === 1 ? 'client' : 'clients'} ${data.month < data.thisMonth ? 'didn’t use theirs' : 'still have theirs'}` : `from ${people} ${people === 1 ? 'client' : 'clients'}`}
          </HelpTarget>
        </p>
        {parts.length > 0 ? (
          <>
            <div role="img" aria-label={parts.map((p) => `${p.label}: ${p.n}`).join(', ')} className="flex h-6 gap-0.5">
              {parts.map((p) => (
                <span key={p.id} title={`${p.label}: ${p.n}`} className={cn('flex min-w-0 items-center overflow-hidden rounded-sm px-1.5 text-xs font-semibold', ON_DARK.has(p.id) ? 'text-white' : p.id === 'left' ? 'text-foreground' : 'text-neutral-950')} style={{ background: p.color, flex: `${p.n} 1 0` }}>
                  {p.n}
                </span>
              ))}
            </div>
            <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
              {parts.map((p) => (
                <li key={p.id} className="flex items-center gap-1.5">
                  <Dot color={p.color} />
                  {p.label}
                </li>
              ))}
            </ul>
          </>
        ) : (
          before && !free && <p className="text-xs text-muted-foreground">{`${sumOf(before.counts, kind)} in ${monthLabel(before.month)}`}</p>
        )}
      </Card>
      <MonthsCard className={cn('md:max-lg:order-last md:max-lg:col-span-2', !open && 'max-md:hidden')} data={data} kind={kind} onMonth={onMonth} />
      <TopCard className={cn(!open && 'max-md:hidden')} data={data} kind={kind} onPerson={onPerson} />
    </section>
  );
}

const PLOT = 88;
const niceMax = (n: number) => [4, 8, 12, 16, 20, 30, 40, 60, 80, 100, 150, 200, 300, 400, 600, 800, 1000].find((x) => x >= n) ?? Math.ceil(n / 500) * 500;

function MonthsCard({ data, kind, onMonth, className }: { data: Cancellations; kind: KindFilter; onMonth: (m: string) => void; className?: string }) {
  const [hover, setHover] = useState<string | null>(null);
  // Beside the free ones: what was charged because there was none left.
  const withCharged = kind === 'free' && data.months.some((m) => m.billed !== undefined);
  const series = (m: Cancellations['months'][number]) =>
    withCharged
      ? [{ id: 'free', n: m.counts.free ?? 0, label: 'free', color: KIND_COLORS.free }, { id: 'billed', n: m.billed ?? 0, label: 'charged', color: KIND_COLORS.late }]
      : (kind === 'all' ? CANCELLATION_KINDS : [kind]).map((k) => ({ id: k, n: m.counts[k] ?? 0, label: KIND_LABELS[k].toLowerCase(), color: KIND_COLORS[k] }));
  const totals = data.months.map((m) => series(m).reduce((n, s) => n + s.n, 0));
  const max = niceMax(Math.max(...totals));
  const say = (i: number) => {
    const m = data.months[i]!;
    const some = series(m).filter((s) => s.n > 0);
    return `${monthLabel(m.month)}: ${some.length > 1 || withCharged ? series(m).filter((s) => withCharged || s.n > 0).map((s) => `${s.n} ${s.label}`).join(', ') : totals[i]}`;
  };
  const shown = data.months.findIndex((m) => m.month === (hover ?? data.month));

  return (
    <Card className={cn('min-w-0 gap-2.5 px-4 py-3', className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="text-xs font-semibold">
          <HelpTarget help={HELP.byMonth}>By month</HelpTarget>
        </h2>
        <p aria-live="polite" className="text-xs text-muted-foreground">
          {shown >= 0 && say(shown)}
        </p>
      </div>
      <div className="flex gap-2">
        <div aria-hidden="true" className="relative w-6 text-right text-[11px] text-muted-foreground tabular-nums" style={{ height: PLOT }}>
          {[max, max / 2, 0].map((n, i) => (
            <span key={n} className="absolute right-0 -translate-y-1/2" style={{ top: (i * PLOT) / 2 }}>
              {n}
            </span>
          ))}
        </div>
        <div className="relative grid min-w-0 flex-1 grid-cols-12">
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 border-t border-b" style={{ height: PLOT }}>
            <div className="h-1/2 border-b" />
          </div>
          {data.months.map((m, i) => {
            const on = m.month === data.month;
            const bars = series(m).filter((s) => s.n > 0).reverse();
            return (
              <button
                key={m.month}
                type="button"
                aria-label={say(i)}
                aria-pressed={on}
                onClick={() => onMonth(m.month)}
                onMouseEnter={() => setHover(m.month)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(m.month)}
                onBlur={() => setHover(null)}
                className={cn('relative min-w-0 rounded-md pb-0.5 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring', on && 'bg-primary/10 hover:bg-primary/15')}
              >
                <span className="flex flex-col items-center justify-end gap-0.5" style={{ height: PLOT }}>
                  {bars.map((s, j) => (
                    <span key={s.id} className={cn('w-3/5 max-w-5', j === 0 && 'rounded-t-sm')} style={{ background: s.color, height: Math.max(2, (s.n * PLOT) / max - (j < bars.length - 1 ? 2 : 0)) }} />
                  ))}
                </span>
                <span className={cn('block pt-1 text-[11px] leading-4', on ? 'font-semibold' : 'text-muted-foreground')}>{monthShort(m.month)}</span>
              </button>
            );
          })}
        </div>
      </div>
    </Card>
  );
}

const TOP = 5;
function TopCard({ data, kind, onPerson, className }: { data: Cancellations; kind: KindFilter; onPerson: (p: { id: string; name: string }, who: 'client' | 'therapist') => void; className?: string }) {
  const who = kind === 'therapist' ? 'therapist' : 'client';
  const top = (who === 'therapist' ? data.byTherapist : data.byClient)
    .map((p) => ({ ...p, n: sumOf(p.counts, kind) }))
    .filter((p) => p.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, TOP);
  return (
    <Card className={cn('min-w-0 gap-1.5 px-4 py-3', className)}>
      <h2 className="text-xs font-semibold">
        <HelpTarget help={HELP.top}>{who === 'therapist' ? 'Therapists, 12 months' : 'Most in 12 months'}</HelpTarget>
      </h2>
      {top.length === 0 && <p className="text-xs text-muted-foreground">None in these months.</p>}
      <ul className="space-y-1">
        {top.map((p) => (
          <li key={p.id} className="flex items-center gap-2 text-xs">
            <button type="button" title={p.name} onClick={() => onPerson(p, who)} className="w-28 shrink-0 truncate rounded-sm text-left hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              {p.name}
            </button>
            <span aria-hidden="true" className="min-w-0 flex-1">
              <span className="block h-2 rounded-r-sm" style={{ width: `${(p.n / top[0]!.n) * 100}%`, background: kind === 'all' ? 'var(--cancel-other)' : KIND_COLORS[kind] }} />
            </span>
            <span className="w-6 text-right tabular-nums">{p.n}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** A client's twelve months of free emergency cancellations, one small bar each. */
export function FreeStrip({ client, months }: { client: FreeCancellationClient; months: Cancellations['months'] }) {
  const used = client.history.filter((h) => h && h.used > 0).length;
  return (
    <span role="img" aria-label={`Used in ${used} of the last 12 months`} className="inline-flex h-5 items-end gap-0.5">
      {client.history.map((h, i) => {
        const charged = !!h && h.used > 0 && !!h.billed;
        const text = !h ? 'no sessions' : h.used === 0 ? 'not used' : charged ? `used, ${h.billed} charged` : 'used';
        return (
          <span
            key={months[i]!.month}
            title={`${monthLabel(months[i]!.month)}: ${text}`}
            className="w-[7px] rounded-xs"
            style={{ height: !h ? 1 : h.used === 0 ? 4 : charged ? 20 : 12, background: !h ? 'var(--border)' : h.used === 0 ? 'var(--cancel-free-left)' : charged ? KIND_COLORS.late : KIND_COLORS.free }}
          />
        );
      })}
    </span>
  );
}
