import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronsLeft, ChevronsRight, Columns3, GripVertical, RotateCcw } from 'lucide-react';
import { TABLE_DENSITIES, type TableDensity } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { TIGHT } from './tool-row';
import { DENSITY_METRICS, type PinnedMap, type PinSide, type TableColumnDef } from './types';

/**
 * Unified Display popover:
 * - Row density (Compact / Standard / Comfortable, segmented with bar icons)
 * - Columns (Select all, checkboxes, drag to reorder AND move up/down buttons for keyboard users, freeze left/right)
 * - Reset columns
 */
export function DisplayMenu({
  density,
  onChangeDensity,
  allColumns,
  columns,
  defaultColumns,
  onChangeColumns,
  pinned,
  onTogglePin,
  onResetColumns,
}: {
  density: TableDensity;
  onChangeDensity: (d: TableDensity) => void;
  allColumns: TableColumnDef[];
  /** Visible non-locked column keys in order. */
  columns: string[];
  defaultColumns: string[];
  onChangeColumns: (next: string[]) => void;
  pinned: PinnedMap;
  onTogglePin: (key: string, side: PinSide) => void;
  onResetColumns: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const columnsRef = useRef(columns);
  columnsRef.current = columns;

  const lockedCols = allColumns.filter((c) => c.locked);
  const checkedCols = columns.map((k) => allColumns.find((c) => c.key === k)).filter((c): c is TableColumnDef => !!c && !c.locked);
  const uncheckedCols = allColumns.filter((c) => !c.locked && !columns.includes(c.key));

  // Document-level pointer listeners for smooth drag-reordering.
  useEffect(() => {
    if (!dragKey) return;
    const handleMove = (e: PointerEvent) => {
      let bestKey: string | null = null;
      let bestDist = Infinity;
      for (const [k, el] of Object.entries(rowRefs.current)) {
        if (!el) continue;
        const r = el.getBoundingClientRect();
        const dist = Math.abs(e.clientY - (r.top + r.height / 2));
        if (dist < bestDist) {
          bestDist = dist;
          bestKey = k;
        }
      }
      if (bestKey && bestKey !== dragKey) {
        const cur = columnsRef.current;
        const from = cur.indexOf(dragKey);
        const to = cur.indexOf(bestKey);
        if (from >= 0 && to >= 0 && from !== to) {
          const next = [...cur];
          next.splice(from, 1);
          next.splice(to, 0, dragKey);
          onChangeColumns(next);
        }
      }
    };
    const handleUp = () => setDragKey(null);
    document.addEventListener('pointermove', handleMove);
    document.addEventListener('pointerup', handleUp);
    return () => {
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', handleUp);
    };
  }, [dragKey, onChangeColumns]);

  const toggleCol = (key: string) => {
    onChangeColumns(columns.includes(key) ? columns.filter((k) => k !== key) : [...columns, key]);
  };

  const moveCol = (key: string, dir: -1 | 1) => {
    const idx = columns.indexOf(key);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= columns.length) return;
    const next = [...columns];
    next.splice(idx, 1);
    next.splice(target, 0, key);
    onChangeColumns(next);
  };

  const allKeys = [...defaultColumns, ...allColumns.filter((c) => c.optional && !c.locked).map((c) => c.key)];
  const allChecked = columns.length === allKeys.length;
  const someChecked = columns.length > 0 && !allChecked;

  const PinButtons = ({ colKey, label }: { colKey: string; label: string }) => (
    <span className="ml-auto flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      {(['left', 'right'] as const).map((side) => {
        const active = pinned[colKey] === side;
        return (
          <button
            key={side}
            type="button"
            title={active ? `Unfreeze ${label}` : `Freeze ${label} to ${side}`}
            aria-label={active ? `Unfreeze ${label}` : `Freeze ${label} to ${side}`}
            aria-pressed={active}
            onClick={() => onTogglePin(colKey, side)}
            className={cn(
              'inline-flex size-6 items-center justify-center rounded-sm border transition-colors duration-(--dur-instant) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              active
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {side === 'left' ? <ChevronsLeft className="size-3.5" aria-hidden="true" /> : <ChevronsRight className="size-3.5" aria-hidden="true" />}
          </button>
        );
      })}
    </span>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5" title="Display options">
          <Columns3 className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span className={TIGHT.label}>Display</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3">
        <p className="px-1 pb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Row density</p>
        <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Row density">
          {TABLE_DENSITIES.map((key) => {
            const m = DENSITY_METRICS[key];
            const active = density === key;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChangeDensity(key)}
                className={cn(
                  'flex flex-col items-center gap-1.5 rounded-md border px-2 py-2 text-xs transition-colors duration-(--dur-fast) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  active
                    ? 'border-primary bg-primary/10 font-medium text-primary'
                    : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <span className="flex h-3.5 w-4 flex-col justify-center gap-0.5" aria-hidden="true">
                  {Array.from({ length: m.bars }, (_, i) => (
                    <span key={i} className={cn('h-0.5 w-full rounded-full', active ? 'bg-primary' : 'bg-muted-foreground/70')} />
                  ))}
                </span>
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>

        <Separator className="my-3" />

        <div className="flex items-center justify-between px-1 pb-1.5">
          <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Columns</span>
          <span className="text-[10px] font-medium tracking-wider text-muted-foreground uppercase">Order / Freeze</span>
        </div>

        <label className="flex cursor-pointer items-center gap-2 rounded-sm px-1.5 py-1.5 text-sm font-medium hover:bg-accent">
          <span className="w-4 shrink-0" />
          <Checkbox
            checked={allChecked ? true : someChecked ? 'indeterminate' : false}
            onCheckedChange={() => onChangeColumns(allChecked ? [] : allKeys)}
          />
          <span>Select all</span>
        </label>

        <Separator className="my-1.5" />

        <div className="max-h-64 space-y-0.5 overflow-y-auto pr-0.5">
          {lockedCols.map((c) => (
            <div key={c.key} className="flex items-center gap-2 rounded-sm px-1.5 py-1.5 text-sm">
              <span className="w-4 shrink-0" />
              <Checkbox checked disabled aria-label={`${c.label} (always shown)`} />
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{c.label}</span>
              <PinButtons colKey={c.key} label={c.label} />
            </div>
          ))}

          {checkedCols.map((c, idx) => (
            <div
              key={c.key}
              ref={(el) => {
                rowRefs.current[c.key] = el;
              }}
              className={cn(
                'flex items-center gap-1.5 rounded-sm px-1.5 py-1 text-sm transition-colors duration-(--dur-instant)',
                dragKey === c.key ? 'bg-accent' : 'hover:bg-accent/60',
              )}
            >
              <span
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDragKey(c.key);
                }}
                title="Drag to reorder"
                className={cn(
                  'inline-flex size-4 shrink-0 touch-none items-center justify-center text-muted-foreground',
                  dragKey === c.key ? 'cursor-grabbing' : 'cursor-grab',
                )}
              >
                <GripVertical className="size-3.5" aria-hidden="true" />
              </span>
              <Checkbox checked onCheckedChange={() => toggleCol(c.key)} aria-label={`Show ${c.label}`} />
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              <span className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveCol(c.key, -1)}
                  aria-label={`Move ${c.label} up`}
                  title="Move up"
                  className="inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <ArrowUp className="size-3" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={idx === checkedCols.length - 1}
                  onClick={() => moveCol(c.key, 1)}
                  aria-label={`Move ${c.label} down`}
                  title="Move down"
                  className="inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <ArrowDown className="size-3" aria-hidden="true" />
                </button>
              </span>
              <PinButtons colKey={c.key} label={c.label} />
            </div>
          ))}

          {uncheckedCols.map((c) => (
            <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded-sm px-1.5 py-1.5 text-sm hover:bg-accent/60">
              <span className="w-4 shrink-0" />
              <Checkbox checked={false} onCheckedChange={() => toggleCol(c.key)} />
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{c.label}</span>
            </label>
          ))}
        </div>

        <Separator className="my-2" />
        <Button
          variant="ghost"
          size="sm"
          className="h-8 w-full justify-start gap-2 px-2 text-xs text-primary hover:text-primary"
          onClick={onResetColumns}
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
          Reset columns
        </Button>
      </PopoverContent>
    </Popover>
  );
}
