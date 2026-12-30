import { AlertTriangle, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { TIGHT } from '@/components/data-table/tool-row';
import { cn } from '@/lib/utils';

/** A table's Warnings cell: how many problems a session has, then what they are. A note alone is shown greyed. */
export function WarningsCell({ problems, note }: { problems: string[]; note?: string }) {
  if (!problems.length) {
    if (note) return <span className="block truncate text-muted-foreground">{note}</span>;
    return (
      <span className="flex items-center gap-1 text-muted-foreground">
        <Check className="size-3.5" aria-hidden="true" /> OK
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400" title={problems.join('\n')}>
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 font-semibold tabular-nums">
        <AlertTriangle className="size-3" aria-hidden="true" />
        {problems.length}
        <span className="sr-only">{problems.length === 1 ? 'warning:' : 'warnings:'}</span>
      </span>
      <span className="truncate font-medium max-md:whitespace-normal">{problems.join(' · ')}</span>
    </span>
  );
}

/** Shows only the rows with a warning. The number is how many of the listed ones have one, on or off. */
export function HasWarningsButton({ on, count, onToggle, help }: { on: boolean; count: number | undefined; onToggle: () => void; help: HelpEntry }) {
  return (
    <span className="inline-flex items-center">
      <Button type="button" variant={on ? 'secondary' : 'outline'} size="sm" className="h-8 gap-1.5 text-xs" aria-pressed={on} title="Has warnings" onClick={onToggle}>
        <AlertTriangle className={cn('size-3.5', on ? 'text-destructive' : 'text-muted-foreground')} aria-hidden="true" />
        <span className={TIGHT.detail}>Has warnings</span>
        {count !== undefined && (
          <span
            className={cn(
              'rounded-full px-1.5 py-0.5 text-[11px] leading-none font-semibold tabular-nums',
              count > 0 ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400' : 'bg-muted text-muted-foreground',
            )}
          >
            {count.toLocaleString()}
          </span>
        )}
      </Button>
      <HelpTarget help={help} label="Has warnings">
        {null}
      </HelpTarget>
    </span>
  );
}
