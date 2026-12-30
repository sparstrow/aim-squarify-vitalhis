import { useState } from 'react';
import { Check, Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { TIGHT } from './tool-row';
import type { GroupByOption } from './types';

/**
 * Group-by picker popover ("Group by" / "Grouped by X").
 */
export function GroupByMenu<G extends string>({
  options,
  value,
  onChange,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
}: {
  options: GroupByOption<G>[];
  value: G;
  onChange: (next: G) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = controlledOnOpenChange ?? setInternalOpen;

  const active = options.find((o) => o.key === value) ?? options[0];
  const isGrouped = value !== 'none';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant={isGrouped ? 'secondary' : 'outline'}
          size="sm"
          className={cn('h-8 gap-1.5', isGrouped && 'border-primary/30 text-primary')}
          title={isGrouped && active ? `Grouped by ${active.label} (G)` : 'Group rows (G)'}
        >
          <Layers className="size-3.5" aria-hidden="true" />
          <span className={TIGHT.label}>{isGrouped && active ? `Grouped by ${active.label}` : 'Group by'}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-48 p-1.5">
        <p className="px-2 pb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Group by</p>
        <div className="flex flex-col gap-0.5" role="menu" aria-label="Group by">
          {options.map((o) => {
            const on = o.key === value;
            return (
              <button
                key={o.key}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                onClick={() => {
                  onChange(o.key);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors duration-(--dur-instant) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  on && 'bg-primary/10 font-medium text-primary',
                )}
              >
                <span className="flex-1 truncate">{o.label}</span>
                {on && <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
