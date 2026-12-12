import { useQuery } from '@tanstack/react-query';
import { addDays, format, startOfWeek } from 'date-fns';
import { toMinutes, type LocationsResponse, type LocationUsageResponse } from '@vitalhis/shared';
import { api } from '@/lib/api';

export const locationsKey = ['locations'] as const;
export const locationsQuery = { queryKey: locationsKey, queryFn: () => api<LocationsResponse>('/locations') };

/** Monday of the week `date` is in, as yyyy-MM-dd. */
export const weekOf = (date: Date) => format(startOfWeek(date, { weekStartsOn: 1 }), 'yyyy-MM-dd');
export const weekEnd = (monday: string) => format(addDays(new Date(`${monday}T00:00:00`), 6), 'yyyy-MM-dd');

/** Sessions and how full each place got in the week starting `monday` (counts only). */
export function useLocationUsage(monday: string, enabled: boolean) {
  const to = weekEnd(monday);
  return useQuery({
    queryKey: [...locationsKey, 'usage', monday],
    queryFn: () => api<LocationUsageResponse>(`/locations/usage?from=${monday}&to=${to}`),
    enabled,
    placeholderData: (prev) => prev,
  });
}

/** How Clockify values are compared (same as the API). */
export const normValue = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** "08:00" → "8 AM", "13:30" → "1:30 PM", "24:00" → "12 AM". */
export function formatHm(t: string) {
  const m = toMinutes(t) % (24 * 60);
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/** A colour per discipline, by its place in the list. Falls back to neutral. */
const TONES = [
  { dot: 'bg-primary', tile: 'border-primary/50 bg-primary/10 text-primary' },
  { dot: 'bg-violet-500', tile: 'border-violet-500/50 bg-violet-500/10 text-violet-700 dark:text-violet-300' },
  { dot: 'bg-amber-500', tile: 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300' },
  { dot: 'bg-emerald-500', tile: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
  { dot: 'bg-rose-500', tile: 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300' },
] as const;
const NEUTRAL = { dot: 'bg-muted-foreground', tile: 'border-border bg-muted text-muted-foreground' };

export function disciplineTone(disciplines: LocationsResponse['disciplines'], id: string | undefined) {
  const i = id ? disciplines.findIndex((d) => d.id === id) : -1;
  return i >= 0 ? TONES[i % TONES.length]! : NEUTRAL;
}
