import type { ReactNode } from 'react';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';

export interface ProfileFact {
  icon: ReactNode;
  label: string;
  help?: HelpEntry;
  value: ReactNode;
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
