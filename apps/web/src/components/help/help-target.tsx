import { Info } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useTouch } from '@/lib/use-media';
import { cn } from '@/lib/utils';
import { HelpContent } from './help-content';
import type { HelpEntry } from './types';

/**
 * Help for one titled thing: wraps its title (or label) and adds an ⓘ after it that says what it is
 * and what it's for. Pattern from Shelfree.
 *
 * - Mouse: hovering the title or ⓘ for ~400 ms opens the popover; leaving closes it (140 ms grace so
 *   the pointer can move into it). Clicking ⓘ pins it; Esc, ✕ or a click outside closes it.
 * - Keyboard / screen reader: ⓘ is a real button ("About …", aria-expanded); focusing it opens the
 *   popover, Enter / Space pins it.
 * - Touch: ⓘ is always shown with a 44 px target and opens a bottom sheet.
 *
 * `reveal="always"` (default) shows a faint ⓘ all the time; `hover` fades it in on hover of the title
 * or of a parent with the `group/row` class (for dense rows).
 */

const HOVER_DELAY_MS = 400;
const LEAVE_GRACE_MS = 140;

export interface HelpTargetProps {
  help: HelpEntry;
  /** Accessible name: the button reads "About {label}". Default: the entry title. */
  label?: string;
  /** Current value of a setting: marks the matching option. */
  current?: string;
  reveal?: 'always' | 'hover';
  /** The title or label. */
  children: ReactNode;
  className?: string;
}

export function HelpTarget({ help, label, current, reveal = 'always', children, className }: HelpTargetProps) {
  const touch = useTouch();
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const openTimer = useRef<number | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const name = label ?? help.title;

  const clearTimers = () => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
  };
  useEffect(() => clearTimers, []);

  const close = () => {
    clearTimers();
    setOpen(false);
    setPinned(false);
  };
  const onEnter = (e: PointerEvent) => {
    if (touch || e.pointerType !== 'mouse') return;
    window.clearTimeout(closeTimer.current);
    if (open || pinned) return;
    window.clearTimeout(openTimer.current);
    openTimer.current = window.setTimeout(() => setOpen(true), HOVER_DELAY_MS);
  };
  const onLeave = (e: PointerEvent) => {
    if (touch || e.pointerType !== 'mouse') return;
    window.clearTimeout(openTimer.current);
    if (pinned) return;
    closeTimer.current = window.setTimeout(() => setOpen(false), LEAVE_GRACE_MS);
  };
  const toggle = () => {
    if (open && pinned) return close();
    clearTimers();
    setPinned(true);
    setOpen(true);
  };

  const body = <HelpContent entry={help} current={current} onClose={pinned || touch ? close : undefined} />;

  return (
    <span className={cn('inline-flex min-w-0 items-center', children === null && 'shrink-0', className)}>
      <span ref={anchorRef} className="group/help inline-flex min-w-0 items-center gap-1" onPointerEnter={onEnter} onPointerLeave={onLeave}>
        <Popover open={open && !touch}>
          <PopoverAnchor asChild>
            <span className="min-w-0">{children}</span>
          </PopoverAnchor>
          <button
            type="button"
            aria-label={`About ${name}`}
            aria-expanded={open}
            onClick={(e) => {
              // Inside clickable rows and tab buttons: don't also trigger them.
              e.stopPropagation();
              e.preventDefault();
              toggle();
            }}
            onFocus={(e) => {
              if (!touch && e.currentTarget.matches(':focus-visible')) setOpen(true);
            }}
            onBlur={() => {
              if (!pinned) close();
            }}
            className={cn(
              'inline-flex size-[22px] flex-none items-center justify-center rounded-[5px] text-muted-foreground transition-[background-color,color,opacity] duration-(--dur-fast) ease-(--ease-standard) hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-expanded:opacity-100',
              reveal === 'always' ? 'opacity-60 hover:opacity-100' : 'opacity-0 group-hover/help:opacity-100 group-hover/row:opacity-100',
              // A 44px target without taking 44px of room in the layout.
              'pointer-coarse:relative pointer-coarse:size-7 pointer-coarse:opacity-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-2',
            )}
          >
            <Info className="size-3.5" aria-hidden="true" />
          </button>
          <PopoverContent
            side="bottom"
            align="start"
            sideOffset={8}
            collisionPadding={12}
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
            onEscapeKeyDown={close}
            onInteractOutside={(e) => {
              // The ⓘ and the title handle their own clicks.
              if (anchorRef.current?.contains(e.target as Node)) return e.preventDefault();
              close();
            }}
            onPointerEnter={() => window.clearTimeout(closeTimer.current)}
            onPointerLeave={() => {
              if (!pinned) closeTimer.current = window.setTimeout(() => setOpen(false), LEAVE_GRACE_MS);
            }}
            className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-24px)] overflow-y-auto p-3 text-left font-normal normal-case tracking-normal"
          >
            {body}
          </PopoverContent>
        </Popover>
      </span>
      <Sheet open={open && touch} onOpenChange={(next) => !next && close()}>
        <SheetContent side="bottom" showCloseButton={false} className="max-h-[70vh] gap-0 overflow-y-auto rounded-t-xl p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>{help.title}</SheetTitle>
            <SheetDescription>{help.body ?? help.title}</SheetDescription>
          </SheetHeader>
          <div className="p-4">{body}</div>
        </SheetContent>
      </Sheet>
    </span>
  );
}
