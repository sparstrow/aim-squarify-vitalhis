import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, CircleDashed, Plane, Plus, TriangleAlert } from 'lucide-react';
import {
  goalCounts,
  goalProgress,
  goalsInWeek,
  goalText,
  minutesText,
  type CalendarSession,
  type ClientGoal,
  type WeekGoal,
  type GoalProgress,
  type WeekGoalsResponse,
} from '@vitalhis/shared';
import { api } from '@/lib/api';
import { counted } from '@/lib/calendar';
import { useClinicSettings } from '@/lib/clinic-settings';
import { cn } from '@/lib/utils';

/** A client's goal in the shown week, with what is booked against it. */
export interface ClientGoalProgress {
  goal: ClientGoal;
  progress: GoalProgress;
}

/** Every client's goals in effect in a week (from / to: YYYY-MM-DD, inclusive). Needs schedule.plan. */
export function useWeekGoals(from: string, enabled: boolean) {
  return useQuery({
    queryKey: ['week-goals', from],
    queryFn: () => api<WeekGoalsResponse>('/schedule/goals/week', { method: 'POST', body: { weekStart: from } }),
    enabled,
    placeholderData: (prev) => prev,
  });
}

/**
 * Progress per client: each goal in effect that week against the client's finished sessions that
 * count towards it (its services, matched by name). Running timers have no end yet and don't count.
 */
export function useGoalProgress(goals: readonly WeekGoal[] | undefined, sessions: readonly CalendarSession[] | undefined, from: string, to: string) {
  const tolerance = useClinicSettings().data?.goalToleranceMinutes;
  return useMemo(() => {
    const out = new Map<string, ClientGoalProgress[]>();
    if (!goals) return out;
    const booked = new Map<string, { service: string; minutes: number }[]>();
    for (const s of counted(sessions ?? [])) {
      if (!s.clientId || !s.serviceName || !s.endAt) continue;
      const minutes = Math.round((new Date(s.endAt).getTime() - new Date(s.startAt).getTime()) / 60_000);
      booked.set(s.clientId, [...(booked.get(s.clientId) ?? []), { service: s.serviceName, minutes }]);
    }
    for (const goal of goalsInWeek(goals, from, to).values()) {
      const minutes = (booked.get(goal.clientId) ?? []).filter((b) => goalCounts(goal, b.service)).map((b) => b.minutes);
      const list = out.get(goal.clientId) ?? [];
      list.push({ goal, progress: goalProgress(goal, [...minutes, ...(goal.otherWeek ?? [])], tolerance) });
      out.set(goal.clientId, list);
    }
    for (const list of out.values()) list.sort((a, b) => a.goal.name.localeCompare(b.goal.name));
    return out;
  }, [goals, sessions, from, to, tolerance]);
}

const num = (n: number) => +n.toFixed(2);

export function progressText(p: GoalProgress, unit: ClientGoal['unit']): string {
  return unit === 'hours' ? `${num(p.booked)} of ${num(p.target)} h` : `${p.booked} of ${p.target}`;
}

const STATUS_TEXT = { met: 'Goal met', short: 'Short of the goal', over: 'Over the goal' } as const;

/**
 * Under a client's name in the week view: one line per goal with a tick, or "Add goal". Opens the
 * agreed schedule. `away`: the client has time off this week, so a short goal reads "Away".
 */
export function GoalLines({ items, onOpen, away = false }: { items: ClientGoalProgress[]; onOpen: () => void; away?: boolean }) {
  if (!items.length) {
    return (
      <button
        type="button"
        onClick={onOpen}
        className="mt-1 inline-flex items-center gap-1 rounded text-[11px] text-muted-foreground/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-9"
      >
        <Plus className="size-3" aria-hidden="true" />
        Add goal
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mt-1 block w-full space-y-0.5 rounded text-left hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-9"
      aria-label="Open the agreed schedule"
    >
      {items.map(({ goal, progress }) => {
        const isAway = away && progress.status === 'short';
        return (
        <span
          key={goal.id}
          className="flex items-center gap-1 text-[11px] leading-4"
          title={`${goal.name}: ${goalText(goal)}. ${isAway ? `Client away part of this week; ${progressText(progress, goal.unit)} booked` : STATUS_TEXT[progress.status]}${progress.lengthDiffers && goal.sessionMinutes ? `; some sessions aren’t ${minutesText(goal.sessionMinutes)}` : ''}.`}
        >
          {isAway ? (
            <Plane className="size-3 shrink-0 text-muted-foreground" aria-label="Client away this week" />
          ) : progress.status === 'met' ? (
            <Check className="size-3 shrink-0 text-primary" aria-label={STATUS_TEXT.met} />
          ) : progress.status === 'over' ? (
            <TriangleAlert className="size-3 shrink-0 text-amber-700 dark:text-warning" aria-label={STATUS_TEXT.over} />
          ) : (
            <CircleDashed className="size-3 shrink-0 text-muted-foreground" aria-label={STATUS_TEXT.short} />
          )}
          <span className="min-w-0 flex-1 truncate">{goal.name}</span>
          <span
            className={cn(
              'shrink-0 tabular-nums',
              progress.status === 'met' && 'text-foreground',
              progress.status === 'over' && 'text-amber-800 dark:text-warning',
            )}
          >
            {isAway ? 'Away' : progressText(progress, goal.unit)}
          </span>
          {progress.lengthDiffers && goal.sessionMinutes !== null && (
            <span className="shrink-0 text-amber-800 dark:text-warning" aria-label={`Some sessions aren’t ${minutesText(goal.sessionMinutes)}`}>
              ≠{minutesText(goal.sessionMinutes)}
            </span>
          )}
        </span>
        );
      })}
    </button>
  );
}
