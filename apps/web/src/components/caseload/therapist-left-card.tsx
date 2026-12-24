import { useState } from 'react';
import { UserX } from 'lucide-react';
import type { ClientDetail, TherapistLeft } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { OpenStaffProfile } from '@/components/open-profile-button';
import { Button } from '@/components/ui/button';
import { useCan } from '@/lib/session';
import { CASELOAD_HELP } from './help';
import { SwitchDialog, dayText } from './switch-dialog';

/** On a client's Overview: a service whose only therapist has left, with who takes over still to be chosen. */
export function TherapistLeftCard({ c }: { c: ClientDetail }) {
  const canPlan = useCan('schedule.plan');
  const [open, setOpen] = useState<TherapistLeft | null>(null);
  if (!c.therapistLeft.length) return null;
  return (
    <section role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5">
      <ul className="divide-y divide-destructive/20">
        {c.therapistLeft.map((x) => (
          <li key={`${x.serviceId}|${x.staffId}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
            <UserX className="size-5 shrink-0 text-destructive" aria-hidden="true" />
            <div className="min-w-0 flex-1 basis-60">
              <h3 className="text-sm font-medium">
                <HelpTarget help={CASELOAD_HELP.left}>
                  {x.serviceName}: {x.staffName} has left
                </HelpTarget>
                <OpenStaffProfile staffId={x.staffId} name={x.staffName} className="ml-1 align-middle" />
              </h3>
              <p className="text-sm text-muted-foreground">
                {x.lastDay ? `Last day ${dayText(x.lastDay)}. ` : 'They’re set to inactive. '}
                {canPlan ? 'Another therapist needs to take over.' : 'Another therapist needs to take over. Ask the scheduling team.'}
              </p>
            </div>
            {canPlan && (
              <Button size="sm" onClick={() => setOpen(x)}>
                Choose who takes over
              </Button>
            )}
          </li>
        ))}
      </ul>
      {open && <SwitchDialog staffId={open.staffId} only={(r) => r.clientId === c.id && r.serviceId === open.serviceId} onClose={() => setOpen(null)} />}
    </section>
  );
}
