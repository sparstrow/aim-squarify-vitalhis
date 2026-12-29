import { useEffect } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { addDays, format, isSameDay, startOfDay, startOfWeek } from 'date-fns';
import type { CalendarResponse, CalendarSession, CalendarView } from '@vitalhis/shared';
import { api } from '@/lib/api';
import { hasOpenOverlay, isTypingTarget } from '@/lib/shortcuts';

/**
 * Shared plumbing for the calendar screens (Schedule, Staff view, Client view).
 * Days are in the browser's time zone, which is the clinic's for everyone using it; weeks start Monday.
 */

export const WEEK_STARTS_ON = 1 as const;

export const weekStart = (d: Date) => startOfWeek(d, { weekStartsOn: WEEK_STARTS_ON });
/** The 7 days (Mon–Sun) of the week holding `d`. */
export const weekDays = (d: Date) => Array.from({ length: 7 }, (_, i) => addDays(weekStart(d), i));

/** Local day key, YYYY-MM-DD, for grouping sessions by day. */
export const dayKey = (d: Date | string) => format(typeof d === 'string' ? new Date(d) : d, 'yyyy-MM-dd');

/**
 * Sessions between two local days: `from` (inclusive) to `to` (exclusive), both at midnight.
 * The range may be at most CALENDAR_MAX_DAYS long (a 6-week month grid fits).
 */
export function useCalendar(view: CalendarView, from: Date, to: Date, enabled = true, staffId?: string) {
  const fromIso = startOfDay(from).toISOString();
  const toIso = startOfDay(to).toISOString();
  return useQuery({
    // Dates, and at most a staff id (staff profile): never a client.
    queryKey: ['calendar', view, fromIso, toIso, staffId ?? null],
    queryFn: () => api<CalendarResponse>('/calendar/query', { method: 'POST', body: { from: fromIso, to: toIso, view, ...(staffId ? { staffId } : {}) } }),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

/** Sessions grouped by local day key. Keeps the server's start-time order. */
export function sessionsByDay(sessions: CalendarSession[]): Map<string, CalendarSession[]> {
  const out = new Map<string, CalendarSession[]>();
  for (const s of sessions) {
    const k = dayKey(s.startAt);
    const list = out.get(k);
    if (list) list.push(s);
    else out.set(k, [s]);
  }
  return out;
}

/** Sessions that count in totals: not cancelled ones, the old place of one being moved, or ones marked as their therapist's time off (whoever has them instead counts). */
export const counted = <T extends { timeOff?: unknown; unsaved?: 'new' | 'was'; status: { kind: string } | null }>(sessions: readonly T[]): T[] => sessions.filter((s) => !s.timeOff && s.unsaved !== 'was' && s.status?.kind !== 'cancelled');

/** " · 2 cancelled" for a line of totals: the cancelled sessions on screen, which the totals leave out. */
export const cancelledNote = (sessions: readonly { status: { kind: string } | null }[]): string => {
  const n = sessions.filter((s) => s.status?.kind === 'cancelled').length;
  return n > 0 ? ` · ${n} cancelled` : '';
};

/** End of a session; a running timer (no end) counts as 30 minutes for layout. */
export const sessionEnd = (s: CalendarSession) => (s.endAt ? new Date(s.endAt) : new Date(new Date(s.startAt).getTime() + 30 * 60_000));

/** Case-insensitive match on client, service, staff, location and room. */
export function matchesSearch(s: CalendarSession, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return [s.clientName, s.serviceName, s.staffName, s.location, s.room].some((v) => v?.toLowerCase().includes(needle));
}

export const isToday = (d: Date) => isSameDay(d, new Date());

// ─── Discipline colours ───

/**
 * One tone per discipline, by its position in the (name-sorted) list. Light and dark variants.
 * Sessions with no discipline use the neutral tone. Never the only cue: chips also show the service name.
 */
const TONES = [
  { chip: 'border-sky-300 bg-sky-50 text-sky-950 dark:border-sky-700 dark:bg-sky-950/60 dark:text-sky-100', dot: 'bg-sky-500' },
  { chip: 'border-violet-300 bg-violet-50 text-violet-950 dark:border-violet-700 dark:bg-violet-950/60 dark:text-violet-100', dot: 'bg-violet-500' },
  { chip: 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-100', dot: 'bg-emerald-500' },
  { chip: 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100', dot: 'bg-amber-500' },
  { chip: 'border-rose-300 bg-rose-50 text-rose-950 dark:border-rose-700 dark:bg-rose-950/60 dark:text-rose-100', dot: 'bg-rose-500' },
  { chip: 'border-teal-300 bg-teal-50 text-teal-950 dark:border-teal-700 dark:bg-teal-950/60 dark:text-teal-100', dot: 'bg-teal-500' },
] as const;
const NEUTRAL_TONE = { chip: 'border-border bg-muted text-foreground', dot: 'bg-muted-foreground/60' } as const;
export type Tone = { chip: string; dot: string };

export function toneFor(disciplines: CalendarResponse['disciplines'], disciplineId: string | null): Tone {
  if (!disciplineId) return NEUTRAL_TONE;
  const i = disciplines.findIndex((d) => d.id === disciplineId);
  return i < 0 ? NEUTRAL_TONE : TONES[i % TONES.length]!;
}
export const NO_DISCIPLINE_TONE: Tone = NEUTRAL_TONE;

// ─── Keyboard ───

/** Where the Schedule page remembers its view (the view name only). */
export const SCHEDULE_VIEW_KEY = 'vitalhis.calendar.view';
const SCHEDULE_VIEW_LETTERS: Record<string, string> = { d: 'day', w: 'week', m: 'month', a: 'agenda' };

export interface CalendarKeyHandlers {
  onToday?: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onFocusSearch?: () => void;
  onOpenFilter?: () => void;
  onOpenAdvanced?: () => void;
  onOpenViews?: () => void;
  /** Letter → handler, e.g. { d: dayView, w: weekView }. Lower-case keys. */
  views?: Record<string, () => void>;
}

/**
 * Page shortcuts for the calendar screens (registered in lib/shortcuts.ts under "Calendar"):
 * T today, ← / → previous / next, / search, F filter, Shift+F advanced filter, V saved views, and the page's view letters. D / W / M / A that the
 * page doesn't handle open the Schedule in that view.
 * Ignored while typing in a field or while a dialog, menu or sheet is open.
 */
export function useCalendarKeys(h: CalendarKeyHandlers, enabled = true) {
  const navigate = useNavigate();
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target) || hasOpenOverlay()) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const run = (fn?: () => void) => {
        if (!fn) return;
        e.preventDefault();
        fn();
      };
      if (k === 't') run(h.onToday);
      else if (k === 'ArrowLeft') run(h.onPrev);
      else if (k === 'ArrowRight') run(h.onNext);
      else if (k === '/') run(h.onFocusSearch);
      else if (k === 'f') run(e.shiftKey ? h.onOpenAdvanced : h.onOpenFilter);
      else if (k === 'v' && !e.shiftKey) run(h.onOpenViews);
      else if (!e.shiftKey && h.views?.[k]) run(h.views[k]);
      else if (!e.shiftKey && k in SCHEDULE_VIEW_LETTERS) {
        // A view this page doesn't have (e.g. M on Staff view): open the Schedule in that view.
        run(() => {
          try {
            localStorage.setItem(SCHEDULE_VIEW_KEY, SCHEDULE_VIEW_LETTERS[k]!);
          } catch {
            // Storage unavailable: the Schedule opens in its default view.
          }
          void navigate({ to: '/calendar', state: { scheduleViewAsked: true } });
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [h, enabled, navigate]);
}
