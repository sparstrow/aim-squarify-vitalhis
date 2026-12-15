import { ArrowDown, ArrowUp } from 'lucide-react';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { cn } from '@/lib/utils';

/** A column header that sorts, with its ⓘ beside the sort button (never inside it). */
export function SortHeader({
  label,
  dir,
  onToggle,
  help,
  align,
}: {
  label: string;
  /** The direction when this column is the sorted one. */
  dir: 'asc' | 'desc' | null;
  onToggle: () => void;
  help?: HelpEntry;
  align?: 'start' | 'end';
}) {
  const Arrow = dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <span className={cn('flex min-w-0 items-center gap-0.5', align === 'end' && 'justify-end')}>
      <button
        type="button"
        onClick={onToggle}
        title={`Sort by ${label}`}
        className="inline-flex min-w-0 items-center gap-1 rounded-sm py-0.5 text-left uppercase transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="truncate">{label}</span>
        {dir && <Arrow className="size-3 shrink-0 text-primary" aria-hidden="true" />}
      </button>
      {help && (
        <HelpTarget help={help} label={label} reveal="hover">
          {null}
        </HelpTarget>
      )}
    </span>
  );
}
