import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { CalendarOff, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  HOLIDAYS_MAX,
  WEEKDAYS,
  locationHoursUpdateSchema,
  type Holiday,
  type Location,
  type LocationHoursUpdate,
  type OpeningHours,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { HelpTarget } from '@/components/help/help-target';
import { ADMIN_HELP } from '@/components/locations/help';
import { api } from '@/lib/api';
import { formatHm, locationsKey } from '@/lib/locations';

/** Weekly opening hours and holidays of one location, edited as a draft and saved together. */

const DAY_NAMES = { 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday', 7: 'Sunday' } as const;
const DEFAULT_OPEN = { opens: '08:00', closes: '18:00' };

/** "5 days a week · 8 AM–6 PM" (or "Hours vary"), for summaries. */
export function hoursSummary(hours: readonly OpeningHours[]) {
  if (!hours.length) return 'No hours set';
  const same = hours.every((h) => h.opens === hours[0]!.opens && h.closes === hours[0]!.closes);
  const days = `${hours.length} ${hours.length === 1 ? 'day' : 'days'} a week`;
  return same ? `${days} · ${formatHm(hours[0]!.opens)}–${formatHm(hours[0]!.closes)}` : `${days} · hours vary`;
}

const sameDraft = (a: LocationHoursUpdate, b: LocationHoursUpdate) => JSON.stringify(a) === JSON.stringify(b);
const fromLocation = (l: Location): LocationHoursUpdate => ({ hours: l.hours, holidays: l.holidays });

/** Keyed by location id by the caller, so the draft starts fresh per location. */
export function HoursTab({ location, canEdit }: { location: Location; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const saved = fromLocation(location);
  const [draft, setDraft] = useState<LocationHoursUpdate>(saved);
  const dirty = !sameDraft(draft, saved);

  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  const check = locationHoursUpdateSchema.safeParse(draft);
  const save = useMutation({
    mutationFn: () => api<Location>(`/locations/${location.id}/hours`, { method: 'PUT', body: draft }),
    onSuccess: async (next) => {
      setDraft(fromLocation(next));
      await queryClient.invalidateQueries({ queryKey: locationsKey });
      toast.success('Hours saved');
    },
    onError: (err) => toast.error(err.message),
  });

  const day = (d: number) => draft.hours.find((h) => h.weekday === d);
  const setDay = (d: number, next: OpeningHours | null) =>
    setDraft((x) => ({ ...x, hours: [...x.hours.filter((h) => h.weekday !== d), ...(next ? [next] : [])].sort((a, b) => a.weekday - b.weekday) }));
  const setHoliday = (i: number, patch: Partial<Holiday>) => setDraft((x) => ({ ...x, holidays: x.holidays.map((h, j) => (j === i ? { ...h, ...patch } : h)) }));
  const addHoliday = () =>
    setDraft((x) => ({ ...x, holidays: [...x.holidays, { name: '', date: format(new Date(), 'yyyy-MM-dd'), repeatsYearly: false }] }));
  const removeHoliday = (i: number) => setDraft((x) => ({ ...x, holidays: x.holidays.filter((_, j) => j !== i) }));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base"><HelpTarget help={ADMIN_HELP.weeklyHours}>Weekly hours</HelpTarget></CardTitle>
          <CardDescription>When {location.name} is open. Applies to every unit and room here.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {WEEKDAYS.map((d) => {
              const h = day(d);
              return (
                <li key={d} className="flex min-h-12 flex-wrap items-center gap-3 py-2">
                  <span className="w-28 text-sm font-medium">{DAY_NAMES[d]}</span>
                  <Switch
                    checked={!!h}
                    disabled={!canEdit}
                    onCheckedChange={(on) => setDay(d, on ? { weekday: d, ...DEFAULT_OPEN } : null)}
                    aria-label={`${DAY_NAMES[d]}: open`}
                  />
                  {h ? (
                    canEdit ? (
                      <span className="flex items-center gap-2 max-md:w-full">
                        <Input type="time" step={900} value={h.opens} onChange={(e) => setDay(d, { ...h, opens: e.target.value })} className="w-32 max-md:w-auto max-md:min-w-0 max-md:flex-1" aria-label={`${DAY_NAMES[d]} opens`} />
                        <span className="text-muted-foreground" aria-hidden="true">
                          –
                        </span>
                        <Input type="time" step={900} value={h.closes} onChange={(e) => setDay(d, { ...h, closes: e.target.value })} className="w-32 max-md:w-auto max-md:min-w-0 max-md:flex-1" aria-label={`${DAY_NAMES[d]} closes`} />
                      </span>
                    ) : (
                      <span className="text-sm tabular-nums">
                        {formatHm(h.opens)} – {formatHm(h.closes)}
                      </span>
                    )
                  ) : (
                    <span className="text-sm text-muted-foreground">Closed</span>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3">
          <div className="space-y-1.5">
            <CardTitle className="text-base"><HelpTarget help={ADMIN_HELP.holidays}>Holidays & closures</HelpTarget></CardTitle>
            <CardDescription>Days {location.name} is closed. Yearly ones repeat on the same date.</CardDescription>
          </div>
          {canEdit && (
            <Button variant="outline" size="sm" onClick={addHoliday} disabled={draft.holidays.length >= HOLIDAYS_MAX}>
              <Plus aria-hidden="true" />
              Add
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {draft.holidays.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CalendarOff className="size-4" aria-hidden="true" />
              No holidays added.
            </p>
          ) : (
            <ul className="divide-y">
              {draft.holidays.map((h, i) => (
                <li key={i} className="flex flex-wrap items-center gap-3 py-2">
                  {canEdit ? (
                    <>
                      <Input value={h.name} maxLength={80} placeholder="Name, e.g. Christmas Day" onChange={(e) => setHoliday(i, { name: e.target.value })} className="min-w-48 flex-1 max-md:min-w-0 max-md:basis-full" aria-label="Holiday name" />
                      <Input type="date" value={h.date} onChange={(e) => setHoliday(i, { date: e.target.value })} className="w-40 max-md:min-w-0 max-md:flex-1" aria-label="Date" />
                      <label className="flex items-center gap-2 text-sm">
                        <Switch checked={h.repeatsYearly} onCheckedChange={(v) => setHoliday(i, { repeatsYearly: v })} />
                        Every year
                      </label>
                      <Button variant="ghost" size="icon" onClick={() => removeHoliday(i)} aria-label={`Remove ${h.name || 'holiday'}`}>
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </>
                  ) : (
                    <>
                      <span className="flex-1 text-sm font-medium">{h.name}</span>
                      <span className="text-sm text-muted-foreground tabular-nums">
                        {format(new Date(`${h.date}T00:00:00`), h.repeatsYearly ? 'MMMM d' : 'EEE, MMM d, yyyy')}
                        {h.repeatsYearly && ' · every year'}
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {canEdit && dirty && (
        <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 rounded-lg border bg-background/95 p-3 shadow-sm backdrop-blur">
          {!check.success && (
            <p role="alert" className="mr-auto text-sm text-destructive">
              {check.error.issues[0]?.message}
            </p>
          )}
          <Button variant="outline" size="sm" onClick={() => setDraft(saved)} disabled={save.isPending}>
            Discard
          </Button>
          <Button size="sm" onClick={() => save.mutate()} disabled={!check.success || save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Save hours
          </Button>
        </div>
      )}
    </div>
  );
}
