import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DetailGrid, type ProfileFact } from '@/components/profile-details';
import { cn } from '@/lib/utils';

/**
 * The top of a client or staff profile, in one row so the page below starts high on a small laptop:
 * who they are and what matters every day. Everything else is under All details. It goes by its own
 * width: `BarFact`s give way first (`from`), badges and flags never do (the row wraps instead).
 */
export function ProfileBar({
  back,
  initials,
  children,
  actions,
  details,
  extra,
  open,
  onOpenChange,
}: {
  back: ReactNode;
  initials: string;
  children: ReactNode;
  actions?: ReactNode;
  /** All details, with `extra` under them. */
  details: ProfileFact[];
  extra?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <div className="@container -mt-1.5 shrink-0">
      <div className="flex min-h-9 items-start gap-x-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          {back}
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-hidden="true">
            {initials}
          </span>
          {children}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <Popover open={open} onOpenChange={onOpenChange}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="h-9">
                All details
                <ChevronDown className={cn('text-muted-foreground transition-transform duration-(--dur-fast)', open && 'rotate-180')} aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              aria-label="All details"
              className="max-h-(--radix-popover-content-available-height) w-[52rem] max-w-[calc(100vw-2rem)] space-y-3 overflow-y-auto"
              // The panel itself, not its first ⓘ.
              onOpenAutoFocus={(e) => {
                e.preventDefault();
                (e.currentTarget as HTMLElement).focus();
              }}
            >
              <DetailGrid facts={details} />
              {extra && <div className="border-t pt-3">{extra}</div>}
            </PopoverContent>
          </Popover>
        </div>
      </div>
    </div>
  );
}

const FROM = { sm: '@max-2xl:hidden', md: '@max-5xl:hidden', lg: '@max-6xl:hidden', xl: '@max-[88rem]:hidden' };

/** One short fact in the bar, with a line before it. Left out when the bar is narrower than `from`. */
export function BarFact({ label, from, title, className, children }: { label?: string; from: keyof typeof FROM; title?: string; className?: string; children: ReactNode }) {
  return (
    <span title={title} className={cn('flex min-w-0 items-center gap-1.5 border-l pl-3 text-sm whitespace-nowrap', FROM[from], className)}>
      {label && <span className="text-muted-foreground">{label}</span>}
      {children}
    </span>
  );
}
