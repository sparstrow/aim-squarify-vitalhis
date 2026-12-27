import { useState } from 'react';
import { ArrowRight, CalendarOff } from 'lucide-react';
import type { AppointmentDetail } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { HelpTarget } from '@/components/help/help-target';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { TimeOffDecisionDialog } from './decision-dialog';
import { TIME_OFF_SESSIONS_HELP } from './help';
import { insteadText, outcomeText, outcomeTone } from './text';

/** In a session's details: what was decided while its therapist is away or cancelled, with the buttons; or which session it stands in for. */
export function TimeOffPanel({ a, onOpen }: { a: AppointmentDetail; /** Show the other session. */ onOpen?: (id: string) => void }) {
  const canEdit = useCan('appointments.edit');
  const [deciding, setDeciding] = useState(false);
  const t = a.timeOff;
  if (!t) {
    if (!a.insteadOf) return null;
    const i = a.insteadOf;
    // Its therapist cancelled: the original needs somebody again, or has somebody since.
    if (i.now) {
      const again = i.now.state === 'undecided';
      return (
        <div className={cn('mt-3 space-y-2 rounded-lg border px-3 py-2.5 text-sm', again ? 'border-warning/50 bg-warning/10' : 'bg-muted/40')}>
          <p>
            <HelpTarget help={TIME_OFF_SESSIONS_HELP.coverAgain}>{insteadText(i, a.startAt)}</HelpTarget>
          </p>
          <p className={cn('font-medium', outcomeTone(i.now))}>{again ? 'This cover was cancelled, so the session needs someone again' : `Now: ${outcomeText(i.now, i.startAt)}`}</p>
          <div className="flex flex-wrap gap-2">
            {again && canEdit && (
              <Button size="sm" onClick={() => setDeciding(true)}>
                Find cover again
              </Button>
            )}
            {onOpen && i.now.by && <OpenOther onClick={() => onOpen(i.now!.by!.id)}>{i.now.state === 'moved' ? 'Moved session' : 'Cover session'}</OpenOther>}
            {onOpen && <OpenOther onClick={() => onOpen(i.id)}>Original session</OpenOther>}
          </div>
          {deciding && <TimeOffDecisionDialog id={i.id} onClose={() => setDeciding(false)} />}
        </div>
      );
    }
    return (
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-muted/40 px-3 py-2.5 text-sm">
        <span className="min-w-0 flex-1">{insteadText(i, a.startAt)}</span>
        {onOpen && <OpenOther onClick={() => onOpen(i.id)}>Original session</OpenOther>}
      </div>
    );
  }
  const open = t.state === 'undecided';
  return (
    <div className={cn('mt-3 space-y-2 rounded-lg border px-3 py-2.5 text-sm', open && 'border-warning/50 bg-warning/10')}>
      <p className="flex items-center gap-2">
        <CalendarOff className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        {t.therapistCancelled ? <HelpTarget help={TIME_OFF_SESSIONS_HELP.cancelledOutcome}>Therapist cancelled</HelpTarget> : <HelpTarget help={TIME_OFF_SESSIONS_HELP.outcome}>Therapist time off</HelpTarget>}
      </p>
      <p className={cn('font-medium', outcomeTone(t))}>{outcomeText(t, a.startAt)}</p>
      <div className="flex flex-wrap gap-2">
        {canEdit && !a.locked && t.state !== 'covered' && t.state !== 'moved' && (
          <Button size="sm" variant={open ? 'default' : 'outline'} onClick={() => setDeciding(true)}>
            {open ? 'Decide' : 'Change'}
          </Button>
        )}
        {t.by && onOpen && <OpenOther onClick={() => onOpen(t.by!.id)}>{t.state === 'moved' ? 'Moved session' : 'Cover session'}</OpenOther>}
      </div>
      {(t.state === 'covered' || t.state === 'moved') && <p className="text-xs text-muted-foreground">To change this, change or cancel that session.</p>}
      {deciding && <TimeOffDecisionDialog id={a.id} onClose={() => setDeciding(false)} />}
    </div>
  );
}

const OpenOther = ({ onClick, children }: { onClick: () => void; children: string }) => (
  <Button size="sm" variant="outline" onClick={onClick}>
    {children}
    <ArrowRight aria-hidden="true" />
  </Button>
);
