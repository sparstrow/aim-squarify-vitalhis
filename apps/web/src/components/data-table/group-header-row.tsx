import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { TableCell, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

/** Format total seconds as "33h 15m total" or "45m total" (matching prototype). */
function formatGroupTotal(totalSeconds: number): string {
  const mins = Math.round(totalSeconds / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m total`;
  if (h > 0) return `${h}h total`;
  return `${m}m total`;
}

/** Deterministic theme-safe swatch tint using CSS tokens only (no hardcoded hex). */
const SWATCH_CLASSES = [
  'bg-primary/15 text-primary',
  'bg-success/15 text-success',
  'bg-warning/15 text-warning',
  'bg-secondary text-secondary-foreground',
];

function swatchClass(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return SWATCH_CLASSES[Math.abs(h) % SWATCH_CLASSES.length]!;
}

function initialsOf(text: string): string {
  return text
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase();
}

/**
 * Collapsible group header row with chevron, optional selection checkbox,
 * coloured swatch/initial, group label (or "Not set"), count badge, and total hours.
 */
export function GroupHeaderRow({
  colSpan,
  groupKey,
  label,
  hideLabel,
  swatch,
  count,
  totalSeconds,
  collapsed,
  onToggleCollapse,
  canSelect,
  selectionState,
  onToggleSelect,
}: {
  colSpan: number;
  groupKey: string | null;
  label?: string;
  hideLabel?: boolean;
  /** Optional custom swatch (e.g. a Billable badge). Defaults to an initial circle for non-null keys. */
  swatch?: ReactNode;
  count: number;
  totalSeconds?: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  canSelect?: boolean;
  selectionState?: boolean | 'indeterminate';
  onToggleSelect?: () => void;
}) {
  const displayLabel = label ?? groupKey ?? 'Not set';
  const isEmpty = groupKey === null;

  return (
    <TableRow
      className="bg-muted/70 hover:bg-muted"
      onClick={onToggleCollapse}
      role="row"
      aria-expanded={!collapsed}
    >
      <TableCell colSpan={colSpan} className="h-10 cursor-pointer py-0 px-3">
        <div className="sticky left-3 inline-flex max-w-full items-center gap-2.5">
          {canSelect && (
            <span
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect?.();
              }}
              className="inline-flex items-center"
            >
              <Checkbox
                checked={selectionState ?? false}
                aria-label={`Select all rows in ${displayLabel}`}
              />
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse();
            }}
            className="inline-flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label={collapsed ? `Expand ${displayLabel}` : `Collapse ${displayLabel}`}
          >
            {collapsed ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
          </button>
          {swatch ? (
            swatch
          ) : !isEmpty ? (
            <span
              className={cn(
                'inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold',
                swatchClass(displayLabel),
              )}
              aria-hidden="true"
            >
              {initialsOf(displayLabel)}
            </span>
          ) : null}
          {!hideLabel && (
            <span className={cn('truncate text-sm font-semibold', isEmpty && 'font-normal italic text-muted-foreground')}>
              {displayLabel}
            </span>
          )}
          <Badge variant="outline" className="h-5 rounded-full bg-background px-2 text-[11px] font-semibold tabular-nums">
            {count.toLocaleString()}
          </Badge>
          {totalSeconds !== undefined && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {formatGroupTotal(totalSeconds)}
            </span>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}
