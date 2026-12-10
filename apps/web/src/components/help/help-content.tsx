import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { HelpEntry } from './types';

/** The body shared by the popover and the touch sheet. */
export function HelpContent({ entry, current, onClose }: { entry: HelpEntry; /** Marks the matching option. */ current?: string; /** Shows a ✕ (pinned popovers, touch). */ onClose?: () => void }) {
  return (
    <div className="flex flex-col gap-2 text-[12.5px] leading-normal">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 text-[13px] font-semibold">{entry.title}</div>
        {onClose && (
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="-mt-0.5 -mr-1 inline-flex size-6 flex-none items-center justify-center rounded-md text-muted-foreground transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
      {entry.body && <p className="m-0 text-muted-foreground">{entry.body}</p>}
      {entry.options && entry.options.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {entry.options.map((o) => {
            const isCurrent = o.value === current;
            return (
              <li key={o.value} className="flex items-start gap-2" aria-current={isCurrent || undefined}>
                <span aria-hidden="true" className={cn('mt-1.5 size-[7px] flex-none rounded-full border-[1.5px]', isCurrent ? 'border-primary bg-primary' : 'border-input')} />
                <span className="min-w-0">
                  <span className="font-medium">{o.label}</span>
                  {isCurrent && <span className="ml-1.5 text-[11px] text-muted-foreground">Current</span>}
                  <span className="block text-muted-foreground">{o.desc}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {entry.note && <p className="m-0 rounded-md bg-muted px-2 py-1.5 text-[11.5px] text-muted-foreground">{entry.note}</p>}
    </div>
  );
}
