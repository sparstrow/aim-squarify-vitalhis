import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { InvoiceLine } from '@vitalhis/shared';
import { Checkbox } from '@/components/ui/checkbox';
import { Money } from '@/lib/amounts';
import { cn } from '@/lib/utils';

export const hoursLabel = (h: number) => `${Number(h.toFixed(2))} h`;

/** One invoice in a list: a tick box, who it's for, badges, the amount, and its lines when opened. */
export function InvoiceRow({
  name,
  detail,
  badges,
  amount,
  currency,
  check,
  actions,
  error,
  children,
}: {
  name: string;
  detail: ReactNode;
  badges?: ReactNode;
  amount: number;
  currency: string;
  /** Left out: this list has no tick boxes. */
  check?: { checked: boolean; disabled: boolean; label: string; onChange: (v: boolean) => void };
  actions?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <div className="flex items-center gap-2 pr-2">
        {check && (
          <span className="flex w-9 shrink-0 justify-end max-sm:w-7">
            <Checkbox checked={check.checked} disabled={check.disabled} aria-label={check.label} onCheckedChange={(v) => check.onChange(v === true)} />
          </span>
        )}
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={cn('flex min-w-0 flex-1 items-center gap-2 py-2 pr-1 text-left hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset', !check && 'pl-3')}
        >
          <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-fast)', open && 'rotate-90')} aria-hidden="true" />
          <span className="flex min-w-0 flex-1 gap-2 max-sm:flex-col max-sm:gap-0.5">
            <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{name}</span>
            <span className="block text-xs text-muted-foreground">{detail}</span>
            {badges && <span className="mt-1 flex flex-wrap gap-1">{badges}</span>}
          </span>
          <span className="shrink-0 self-center text-sm font-medium tabular-nums max-sm:self-start">
            <Money cents={amount} currency={currency} />
          </span>
          </span>
        </button>
        {actions}
      </div>
      {error && <p role="alert" className="pb-2 pl-12 text-xs text-destructive">{error}</p>}
      {open && <div className="space-y-3 border-t bg-muted/30 px-4 py-3 text-sm sm:pl-12">{children}</div>}
    </li>
  );
}

export function InvoiceLines({ title, lines, currency, fees }: { title: string; lines: readonly InvoiceLine[]; currency: string; fees: boolean }) {
  return (
    <div className="space-y-1">
      <p className="font-medium">{title}</p>
      <ul className="space-y-0.5">
        {lines.map((l, i) => (
          <li key={i} className="flex justify-between gap-4 tabular-nums">
            <span className="min-w-0">
              {l.name}
              {!fees && (
                <span className="text-muted-foreground">
                  {' '}
                  · {hoursLabel(l.quantity)} × <Money cents={l.rateCents} currency={currency} />
                </span>
              )}
            </span>
            <Money cents={l.amountCents} currency={currency} />
          </li>
        ))}
      </ul>
    </div>
  );
}
