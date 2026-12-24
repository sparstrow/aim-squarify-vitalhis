import { useId, type ReactNode } from 'react';
import { AlertTriangle, ArrowRight, CalendarPlus } from 'lucide-react';
import type { ProgramBookedChoice, ProgramWeeklyPreview, ProgramWeeklyResult } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { ErrorState } from '@/components/states';
import { cn } from '@/lib/utils';
import { formatDayTimeRange, formatShortDay } from './draft';
import { PROGRAMS_HELP } from './help';
import { programWarningText } from './warnings';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A saved change to a weekly group, in one line. */
export function weeklyResultText(r: ProgramWeeklyResult): string {
  const parts = [
    r.changed ? `${plural(r.changed, 'date')} changed` : null,
    r.added ? `${plural(r.added, 'date')} added` : null,
    r.kept ? `${plural(r.kept, 'date')} left as booked` : null,
    r.rebooked ? `${plural(r.rebooked, 'session')} booked` : null,
  ].filter(Boolean);
  return parts.length ? `Saved: ${parts.join(', ')}.` : 'Saved.';
}

/**
 * The coming dates a change touches, before it is saved: what happens to each, which are booked or
 * inside the cancellation notice, and what there is to check. Booked ones need a choice.
 */
export function AffectedDates({
  preview,
  error,
  loading,
  onRetry,
  choice,
  onChoice,
  goneText,
  replaceText,
  keepText,
}: {
  preview: ProgramWeeklyPreview | undefined;
  error: Error | null;
  loading: boolean;
  onRetry: () => void;
  choice: ProgramBookedChoice;
  onChoice: (c: ProgramBookedChoice) => void;
  /** What a date without a new time means here ("No longer runs"). */
  goneText: string;
  replaceText: string;
  keepText: string;
}) {
  const name = useId();
  if (error) return <ErrorState message={error.message} onRetry={onRetry} />;
  if (!preview) return loading ? <Skeleton className="h-24 w-full" aria-label="Checking the coming dates" /> : null;

  const booked = preview.days.filter((d) => d.booked);
  const sessions = booked.every((d) => d.sessions !== null) ? booked.reduce((n, d) => n + d.sessions!, 0) : null;
  const late = booked.filter((d) => d.late).length;

  if (!preview.days.length && !preview.added.length) return <p className="text-sm text-muted-foreground">No coming dates change.</p>;

  const option = (value: ProgramBookedChoice, label: ReactNode, disabled = false) => (
    <label className={cn('flex items-start gap-2 text-sm', disabled ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer')}>
      <input type="radio" name={name} value={value} checked={choice === value} disabled={disabled} onChange={() => onChoice(value)} className="mt-1 accent-primary" />
      <span className="min-w-0">{label}</span>
    </label>
  );

  return (
    <div className={cn('space-y-3 rounded-md border bg-muted/30 p-3 transition-opacity duration-(--dur-fast)', loading && 'opacity-60')} aria-busy={loading}>
      <p className="text-sm font-medium">
        <HelpTarget help={PROGRAMS_HELP.affectedDates}>What changes on the coming dates</HelpTarget>
      </p>
      {preview.days.length > 0 && (
        <ul className="max-h-56 divide-y overflow-y-auto rounded-md border bg-background text-sm" aria-label="Dates that change">
          {preview.days.map((d) => {
            const moved = d.to && (d.to.date !== d.date || d.to.start !== d.start || d.to.minutes !== d.minutes);
            return (
              <li key={d.date} className="space-y-1 px-3 py-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium whitespace-nowrap">{formatShortDay(d.date)}</span>
                  {!d.to ? (
                    <span className="text-muted-foreground">{goneText}</span>
                  ) : moved ? (
                    <span className="inline-flex flex-wrap items-center gap-1 text-muted-foreground tabular-nums">
                      <ArrowRight className="size-3.5" aria-label="moves to" />
                      {d.to.date !== d.date && `${formatShortDay(d.to.date)}, `}
                      {formatDayTimeRange(d.to.start, d.to.minutes)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground tabular-nums">{formatDayTimeRange(d.start, d.minutes)}</span>
                  )}
                  {d.booked && (
                    <Badge variant="outline" className="font-normal">
                      {d.sessions === null ? 'Booked' : `${plural(d.sessions, 'booked session')}`}
                    </Badge>
                  )}
                  {d.late && (
                    <Badge variant="outline" className="gap-1 border-amber-500/60 bg-amber-500/10 font-normal text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="size-3" aria-hidden="true" />
                      Within {preview.noticeHours} h notice
                    </Badge>
                  )}
                </div>
                {d.warnings.map((w, i) => (
                  <p key={i} className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 break-words">
                      {w.name}: {programWarningText(w.warning)}
                    </span>
                  </p>
                ))}
              </li>
            );
          })}
        </ul>
      )}
      {preview.added.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <CalendarPlus className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          Adds {preview.added.map(formatShortDay).join(', ')}.
        </p>
      )}
      {booked.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-medium">
            {sessions === null ? `${plural(booked.length, 'of these dates is', 'of these dates are')} booked` : `${plural(sessions, 'session is', 'sessions are')} booked in Clockify`}
            {late ? `, on ${plural(late, 'date')} within the notice` : ''}. What should happen?
          </legend>
          {option('replace', replaceText, !preview.canReplace)}
          {option('keep', keepText)}
          {!preview.canReplace && <p className="text-xs text-muted-foreground">Deleting booked sessions needs an owner or admin.</p>}
        </fieldset>
      )}
    </div>
  );
}
