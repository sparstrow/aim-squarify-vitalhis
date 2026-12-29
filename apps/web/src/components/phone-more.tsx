import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * Less-used controls in a wrapping toolbar (or a legend): on a phone they fold behind one button; from
 * `md` up they sit in the row as if this wasn't here. Put it inside a `flex flex-wrap` row.
 */
export function PhoneMore({ label = 'More', icon, children, className, buttonClassName }: { label?: string; icon?: ReactNode; children: ReactNode; /** Classes for the opened phone row. */ className?: string; buttonClassName?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <Button type="button" variant="outline" size="sm" className={cn('gap-1.5 text-xs md:hidden', buttonClassName)} aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {icon ?? <SlidersHorizontal className="size-3.5 text-muted-foreground" aria-hidden="true" />}
        {label}
        <ChevronDown className={cn('size-3.5 text-muted-foreground transition-transform duration-(--dur-fast)', open && 'rotate-180')} aria-hidden="true" />
      </Button>
      <div id={id} className={cn('md:contents', open ? 'max-md:flex max-md:w-full max-md:flex-wrap max-md:items-center max-md:gap-2' : 'max-md:hidden', className)}>
        {children}
      </div>
    </>
  );
}
