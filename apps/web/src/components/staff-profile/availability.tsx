import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Clock, Loader2, MapPin, Plus, Star, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  availabilityMinutes,
  availabilityUpdateSchema,
  toMinutes,
  WEEKDAY_LABELS,
  WEEKDAYS,
  type Availability,
  type AvailabilityBlock,
  type StaffMember,
  type Weekday,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/states';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * Availability tab of a staff profile: the weekly hours someone can work, one card per location
 * (or "Any location"). Not their sessions: those are on the Schedule tab. Editing is a draft:
 * click a day to change its hours, then Save. Changing it needs staff.edit.
 */

export const availabilityQuery = (staffId: string) => ({
  queryKey: ['staff', 'availability', staffId],
  queryFn: () => api<Availability>(`/staff/${staffId}/availability`),
});

/** "39h", "7h 30m". */
export const formatMinutes = (m: number) => (m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);

/** Location key for maps: '' stands for "any location" (null). */
const keyOf = (l: string | null) => l ?? '';
const fromKey = (k: string) => (k === '' ? null : k);
const labelOf = (l: string | null) => l ?? 'Any location';

interface Draft {
  blocks: AvailabilityBlock[];
  primaryLocation: string | null;
  /** Location cards added but without hours yet. */
  extra: (string | null)[];
}

const sortBlocks = (b: AvailabilityBlock[]) =>
  [...b].sort((x, y) => (x.location ?? '').localeCompare(y.location ?? '') || x.weekday - y.weekday || toMinutes(x.start) - toMinutes(y.start));

export function AvailabilityTab({ member, canEdit }: { member: StaffMember; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const query = useQuery(availabilityQuery(member.id));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<{ location: string | null; weekday: Weekday } | null>(null);
  const [adding, setAdding] = useState(false);

  const saved = query.data;
  const current: Draft | null = draft ?? (saved ? { blocks: saved.blocks, primaryLocation: saved.primaryLocation, extra: [] } : null);
  const dirty = !!draft && !!saved && (JSON.stringify(sortBlocks(draft.blocks)) !== JSON.stringify(sortBlocks(saved.blocks)) || draft.primaryLocation !== saved.primaryLocation);

  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  const save = useMutation({
    mutationFn: (body: { blocks: AvailabilityBlock[]; primaryLocation: string | null }) =>
      api<Availability>(`/staff/${member.id}/availability`, { method: 'PUT', body }),
    onSuccess: (next) => {
      queryClient.setQueryData(availabilityQuery(member.id).queryKey, next);
      void queryClient.invalidateQueries({ queryKey: ['calendar'] });
      setDraft(null);
      toast.success('Availability saved');
    },
    onError: (err) => toast.error(err.message),
  });

  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  if (!saved || !current) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading availability">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  const update = (fn: (d: Draft) => Draft) => setDraft(fn(current));
  const locations = [...new Set([...current.blocks.map((b) => keyOf(b.location)), ...current.extra.map(keyOf)])]
    .map(fromKey)
    .sort((a, b) => (a === current.primaryLocation ? -1 : b === current.primaryLocation ? 1 : a === null ? -1 : b === null ? 1 : a.localeCompare(b)));
  const named = locations.filter((l): l is string => l !== null);
  const total = availabilityMinutes(current.blocks);

  const onSave = () => {
    const body = { blocks: sortBlocks(current.blocks), primaryLocation: current.primaryLocation };
    const check = availabilityUpdateSchema.safeParse(body);
    if (!check.success) {
      toast.error(check.error.issues[0]?.message ?? 'Check the hours.');
      return;
    }
    save.mutate(body);
  };

  const removeLocation = (loc: string | null) =>
    update((d) => ({
      blocks: d.blocks.filter((b) => b.location !== loc),
      primaryLocation: d.primaryLocation === loc ? null : d.primaryLocation,
      extra: d.extra.filter((x) => x !== loc),
    }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Clock className="size-4" aria-hidden="true" />
          <span>
            <strong className="text-foreground">{formatMinutes(total)}</strong> a week
            {named.length > 1 && ` across ${named.length} locations`}. When {member.name} can work; their sessions are on the Schedule tab.
          </span>
        </p>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {dirty ? (
              <>
                <Button variant="outline" size="sm" onClick={() => setDraft(null)} disabled={save.isPending}>
                  Discard
                </Button>
                <Button size="sm" onClick={onSave} disabled={save.isPending}>
                  {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                  Save availability
                </Button>
              </>
            ) : (
              locations.length > 0 && (
                <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
                  <Plus aria-hidden="true" />
                  Add location
                </Button>
              )
            )}
          </div>
        )}
      </div>

      {locations.length === 0 ? (
        <EmptyState
          icon={<CalendarClock />}
          title="No availability set"
          action={
            canEdit && (
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus aria-hidden="true" />
                Add hours
              </Button>
            )
          }
        >
          {canEdit ? 'Add the weekly hours this person can work, for each location they work at.' : 'Nobody has added the hours this person can work yet.'}
        </EmptyState>
      ) : (
        locations.map((loc) => {
          const blocks = current.blocks.filter((b) => b.location === loc);
          const primary = loc !== null && loc === current.primaryLocation;
          return (
            <Card key={keyOf(loc)} className="gap-3 py-4">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 px-4">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <MapPin className="size-4 text-muted-foreground" aria-hidden="true" />
                  {labelOf(loc)}
                  {primary && named.length > 1 && (
                    <Badge variant="secondary" className="bg-primary/10 px-1.5 py-0 text-[9px] font-bold tracking-wide text-primary">
                      PRIMARY
                    </Badge>
                  )}
                </CardTitle>
                <div className="flex items-center gap-1">
                  <span className="mr-2 text-xs text-muted-foreground tabular-nums">{formatMinutes(availabilityMinutes(blocks))} / week</span>
                  {canEdit && loc !== null && !primary && named.length > 1 && blocks.length > 0 && (
                    <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => update((d) => ({ ...d, primaryLocation: loc }))}>
                      <Star aria-hidden="true" />
                      Make primary
                    </Button>
                  )}
                  {canEdit && (
                    <Button variant="ghost" size="icon" className="size-7" onClick={() => removeLocation(loc)} aria-label={`Remove ${labelOf(loc)}`} title="Remove this location">
                      <Trash2 aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="px-4">
                <WeekTimeline blocks={blocks} canEdit={canEdit} onDay={(weekday) => setEditing({ location: loc, weekday })} />
              </CardContent>
            </Card>
          );
        })
      )}

      {editing && (
        <DayDialog
          key={`${keyOf(editing.location)}:${editing.weekday}`}
          location={editing.location}
          weekday={editing.weekday}
          blocks={current.blocks}
          onClose={() => setEditing(null)}
          onApply={(days, ranges) => {
            update((d) => ({
              ...d,
              blocks: [
                ...d.blocks.filter((b) => !(b.location === editing.location && days.includes(b.weekday as Weekday))),
                ...days.flatMap((weekday) => ranges.map((r) => ({ location: editing.location, weekday, ...r }))),
              ],
              // A first named location becomes primary.
              primaryLocation: d.primaryLocation ?? (editing.location !== null && ranges.length ? editing.location : null),
            }));
            setEditing(null);
          }}
        />
      )}
      {adding && (
        <AddLocationDialog
          known={saved.knownLocations}
          used={locations}
          onClose={() => setAdding(false)}
          onAdd={(loc) => {
            update((d) => ({ ...d, extra: [...d.extra, loc] }));
            setAdding(false);
            setEditing({ location: loc, weekday: 1 });
          }}
        />
      )}
    </div>
  );
}

// ─── Timeline: one track per weekday, bars where they can work ───

function WeekTimeline({ blocks, canEdit, onDay }: { blocks: AvailabilityBlock[]; canEdit: boolean; onDay: (d: Weekday) => void }) {
  // 06:00–21:00, widened to fit any block.
  const startH = Math.min(6, ...blocks.map((b) => Math.floor(toMinutes(b.start) / 60)));
  const endH = Math.max(21, ...blocks.map((b) => Math.ceil(toMinutes(b.end) / 60)));
  const span = (endH - startH) * 60;
  const marks = Array.from({ length: Math.floor((endH - startH) / 3) + 1 }, (_, i) => startH + i * 3);
  const pct = (m: number) => ((m - startH * 60) / span) * 100;

  return (
    <div className="space-y-1.5">
      <div className="relative ml-14 h-4 text-[10.5px] text-muted-foreground tabular-nums" aria-hidden="true">
        {marks.map((h) => (
          <span key={h} className="absolute -translate-x-1/2 first:translate-x-0 last:-translate-x-full" style={{ left: `${pct(h * 60)}%` }}>
            {String(h).padStart(2, '0')}:00
          </span>
        ))}
      </div>
      {WEEKDAYS.map((d) => {
        const day = blocks.filter((b) => b.weekday === d).sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
        const text = day.length ? day.map((b) => `${b.start}–${b.end}`).join(', ') : 'Off';
        const track = (
          <>
            <span
              className="absolute inset-0 rounded-md bg-muted/70"
              style={{ backgroundImage: `repeating-linear-gradient(90deg, transparent 0, transparent calc(${100 / (endH - startH)}% - 1px), var(--border) calc(${100 / (endH - startH)}% - 1px), var(--border) ${100 / (endH - startH)}%)` }}
              aria-hidden="true"
            />
            {day.map((b) => (
              <span
                key={b.start}
                className="absolute inset-y-0.5 flex min-w-9 items-center justify-center overflow-hidden rounded-md bg-primary text-[10.5px] font-semibold whitespace-nowrap text-primary-foreground tabular-nums shadow-xs"
                style={{ left: `${pct(toMinutes(b.start))}%`, width: `${Math.max(2, ((toMinutes(b.end) - toMinutes(b.start)) / span) * 100)}%` }}
              >
                <span className="truncate px-1.5">
                  {b.start}–{b.end}
                </span>
              </span>
            ))}
            {!day.length && (
              <span className="absolute inset-0 flex items-center justify-center text-[11px] text-muted-foreground">{canEdit ? 'Off · click to add' : 'Off'}</span>
            )}
          </>
        );
        return (
          <div key={d} className="flex items-center gap-2">
            <span className="w-12 shrink-0 text-xs text-muted-foreground">{WEEKDAY_LABELS[d]}</span>
            {canEdit ? (
              <button
                type="button"
                onClick={() => onDay(d)}
                aria-label={`${WEEKDAY_LABELS[d]}: ${text}. Change hours`}
                className="relative h-7 flex-1 rounded-md border border-transparent transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:border-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {track}
              </button>
            ) : (
              <div className="relative h-7 flex-1" role="img" aria-label={`${WEEKDAY_LABELS[d]}: ${text}`}>
                {track}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Edit one day (and copy it to others) ───

type Range = { start: string; end: string };

function DayDialog({
  location,
  weekday,
  blocks,
  onClose,
  onApply,
}: {
  location: string | null;
  weekday: Weekday;
  blocks: AvailabilityBlock[];
  onClose: () => void;
  onApply: (days: Weekday[], ranges: Range[]) => void;
}) {
  const [ranges, setRanges] = useState<Range[]>(() =>
    blocks
      .filter((b) => b.location === location && b.weekday === weekday)
      .sort((a, b) => toMinutes(a.start) - toMinutes(b.start))
      .map(({ start, end }) => ({ start, end })),
  );
  const [days, setDays] = useState<Weekday[]>([weekday]);

  const setRange = (i: number, patch: Partial<Range>) => setRanges((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const sorted = [...ranges].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
  const error = (() => {
    for (const r of sorted) if (!/^\d\d:(00|15|30|45)$/.test(r.start) || !/^\d\d:(00|15|30|45)$/.test(r.end)) return 'Use times on a 15-minute step.';
    for (const r of sorted) if (toMinutes(r.start) >= toMinutes(r.end)) return 'Each start must be before its end.';
    for (let i = 1; i < sorted.length; i++) if (toMinutes(sorted[i]!.start) < toMinutes(sorted[i - 1]!.end)) return 'These hours overlap.';
    // Other locations on the same days: one person can't be in two places.
    for (const d of days)
      for (const b of blocks)
        if (b.weekday === d && b.location !== location && sorted.some((r) => toMinutes(r.start) < toMinutes(b.end) && toMinutes(b.start) < toMinutes(r.end)))
          return `${WEEKDAY_LABELS[d]} overlaps hours at ${labelOf(b.location)} (${b.start}–${b.end}).`;
    return null;
  })();
  const toggleDay = (d: Weekday) => setDays((x) => (d === weekday ? x : x.includes(d) ? x.filter((y) => y !== d) : [...x, d]));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {WEEKDAY_LABELS[weekday]} · {labelOf(location)}
          </DialogTitle>
          <DialogDescription>The hours they can work this day. Leave it empty for a day off.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {ranges.length === 0 && <p className="text-sm text-muted-foreground">Off this day.</p>}
          {ranges.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <Label htmlFor={`avail-start-${i}`} className="sr-only">
                From
              </Label>
              <Input id={`avail-start-${i}`} type="time" step={900} value={r.start} onChange={(e) => setRange(i, { start: e.target.value })} className="w-32" />
              <span className="text-muted-foreground">–</span>
              <Label htmlFor={`avail-end-${i}`} className="sr-only">
                To
              </Label>
              <Input id={`avail-end-${i}`} type="time" step={900} value={r.end} onChange={(e) => setRange(i, { end: e.target.value })} className="w-32" />
              <Button variant="ghost" size="icon" onClick={() => setRanges((x) => x.filter((_, j) => j !== i))} aria-label="Remove these hours">
                <X aria-hidden="true" />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRanges((x) => [...x, x.length ? { start: x[x.length - 1]!.end < '20:00' ? x[x.length - 1]!.end : '17:00', end: '21:00' } : { start: '09:00', end: '17:00' }])}
          >
            <Plus aria-hidden="true" />
            Add hours
          </Button>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Same hours on</legend>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days.includes(d)}
                disabled={d === weekday}
                onClick={() => toggleDay(d)}
                className={cn(
                  'h-8 min-w-11 rounded-md border px-2 text-xs font-medium transition-colors duration-(--dur-fast) ease-(--ease-standard) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  days.includes(d) ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
                  d === weekday && 'cursor-default',
                )}
              >
                {WEEKDAY_LABELS[d]}
              </button>
            ))}
          </div>
          <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setDays([weekday, ...([1, 2, 3, 4, 5] as Weekday[]).filter((d) => d !== weekday)])}>
            Weekdays
          </Button>
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onApply(days, sorted)} disabled={!!error}>
            Apply{days.length > 1 ? ` to ${days.length} days` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Add a location card ───

const ANY = '__any__';

function AddLocationDialog({ known, used, onClose, onAdd }: { known: string[]; used: (string | null)[]; onClose: () => void; onAdd: (loc: string | null) => void }) {
  const options = [...(used.includes(null) ? [] : [ANY]), ...known.filter((k) => !used.includes(k))];
  const [value, setValue] = useState(options[0] ?? '');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Add a location</DialogTitle>
          <DialogDescription>Locations come from the location field on Clockify sessions. “Any location” is for hours not tied to one.</DialogDescription>
        </DialogHeader>
        {options.length === 0 ? (
          <p className="text-sm text-muted-foreground">Every known location already has a card.</p>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="avail-location">Location</Label>
            <Select value={value} onValueChange={setValue}>
              <SelectTrigger id="avail-location" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((o) => (
                  <SelectItem key={o} value={o}>
                    {o === ANY ? 'Any location' : o}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onAdd(value === ANY ? null : value)} disabled={!options.length}>
            Add and set hours
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
