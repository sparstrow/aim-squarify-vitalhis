import type { ReactNode } from 'react';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { cn } from '@/lib/utils';

export interface ProfileFact {
  icon: ReactNode;
  label: string;
  help?: HelpEntry;
  value: ReactNode;
  /** Can be long: takes the whole width of All details. */
  wide?: boolean;
}

/** The facts under All details, two to a row. */
export function DetailGrid({ facts }: { facts: ProfileFact[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
      {facts.map((f) => (
        <div key={f.label} className={cn('flex min-h-8 items-start gap-3 py-1.5 text-sm', f.wide && 'sm:col-span-2')}>
          <dt className="flex w-40 shrink-0 items-center gap-2 text-muted-foreground [&>svg]:size-3.5 [&>svg]:shrink-0">
            {f.icon}
            {f.help ? <HelpTarget help={f.help}>{f.label}</HelpTarget> : f.label}
          </dt>
          <dd className="min-w-0 flex-1 break-words">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A profile's facts, one per line with the label on the left: the Details tab on phones. */
export function DetailRows({ facts }: { facts: ProfileFact[] }) {
  return (
    <dl className="divide-y">
      {facts.map((f) => (
        <div key={f.label} className="flex min-h-11 items-center justify-between gap-4 py-2 text-sm">
          <dt className="flex shrink-0 items-center gap-2 text-muted-foreground [&>svg]:size-3.5">
            {f.icon}
            {f.help ? <HelpTarget help={f.help}>{f.label}</HelpTarget> : f.label}
          </dt>
          <dd className="flex min-w-0 flex-wrap justify-end text-right break-words">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
