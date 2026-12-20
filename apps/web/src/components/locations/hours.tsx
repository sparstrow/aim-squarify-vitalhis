import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  WEEKDAYS,
  locationHoursUpdateSchema,
  type Location,
  type LocationHoursUpdate,
  type OpeningHours,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { HelpTarget } from '@/components/help/help-target';
import { ADMIN_HELP } from '@/components/locations/help';
import { EndTimeField, TimeField, offStep } from '@/components/time-field';
import { api } from '@/lib/api';
import { formatHm, locationsKey } from '@/lib/locations';

/** Weekly opening hours of one location, edited as a draft and saved together. */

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
const fromLocation = (l: Location): LocationHoursUpdate => ({ hours: l.hours });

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
  const hasOffStep = draft.hours.some((h) => offStep(h.opens, 15) || offStep(h.closes, 15));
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
                        <TimeField
                          id={`loc-opens-${d}`}
                          stepMinutes={15}
                          value={h.opens}
                          onChange={(opens) => setDay(d, { ...h, opens })}
                          className="w-32 max-md:w-auto max-md:min-w-0 max-md:flex-1"
                          aria-label={`${DAY_NAMES[d]} opens`}
                          aria-describedby={hasOffStep ? 'loc-hours-error' : undefined}
                        />
                        <span className="text-muted-foreground" aria-hidden="true">
                          –
                        </span>
                        {h.closes === '24:00' ? (
                          <EndTimeField
                            id={`loc-closes-${d}`}
                            stepMinutes={15}
                            start={h.opens}
                            value={h.closes}
                            onChange={(closes) => setDay(d, { ...h, closes })}
                            className="min-w-32 max-md:w-auto max-md:min-w-0 max-md:flex-1"
                            aria-label={`${DAY_NAMES[d]} closes`}
                            aria-describedby={hasOffStep ? 'loc-hours-error' : undefined}
                          />
                        ) : (
                          <TimeField
                            id={`loc-closes-${d}`}
                            stepMinutes={15}
                            value={h.closes}
                            onChange={(closes) => setDay(d, { ...h, closes })}
                            className="w-32 max-md:w-auto max-md:min-w-0 max-md:flex-1"
                            aria-label={`${DAY_NAMES[d]} closes`}
                            aria-describedby={hasOffStep ? 'loc-hours-error' : undefined}
                          />
                        )}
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

      <p className="text-xs text-muted-foreground">
        Holidays are in{' '}
        {canEdit ? (
          <Link to="/settings/holidays" className="underline underline-offset-4 hover:text-foreground">
            Settings → Holidays
          </Link>
        ) : (
          'Settings → Holidays'
        )}
        .
      </p>

      {canEdit && dirty && (
        <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 rounded-lg border bg-background/95 p-3 shadow-sm backdrop-blur">
          {!check.success && (
            <p id="loc-hours-error" role="alert" className="mr-auto text-sm text-destructive">
              {hasOffStep ? 'Use times on a 15-minute step.' : check.error.issues[0]?.message}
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
