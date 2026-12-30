import { useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import type { OffWeeks } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { MadeList } from '@/components/series-scope';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * Before a recurring session goes to every 2 weeks (or changes weeks): what is already booked or drafted in
 * the weeks it will be off. Nothing is saved until one of the answers; closing goes back to the form.
 */
export function OffWeeksDialog({ off, saving, onAnswer, onClose }: { off: OffWeeks; saving: boolean; onAnswer: (deleteIds: string[], dropDrafts: boolean) => void; onClose: () => void }) {
  const [ticked, setTicked] = useState(() => new Set(off.sessions.map((s) => s.id)));
  const late = off.sessions.filter((s) => s.late).length;
  const removing = off.canDelete ? ticked.size : 0;
  const parts = [removing > 0 && plural(removing, 'session'), off.drafts > 0 && plural(off.drafts, 'draft')].filter(Boolean).join(' and ');
  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => saving && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={SCHEDULE_HELP.offWeeks}>Already planned in the weeks off</HelpTarget>
          </DialogTitle>
          <DialogDescription>
            {[off.sessions.length > 0 && `${plural(off.sessions.length, 'session')} booked`, off.drafts > 0 && `${plural(off.drafts, 'draft')}`].filter(Boolean).join(' and ')}
            {off.sessions.length > 0 ? '. Deleting a booked session can’t be undone.' : '.'}
          </DialogDescription>
        </DialogHeader>
        {late > 0 && (
          <p className="flex items-start gap-1.5 text-xs text-warning" role="status">
            <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            {late === 1 ? '1 starts' : `${late} start`} in less than {off.noticeHours} hours.
          </p>
        )}
        {off.sessions.length > 0 && <MadeList sessions={off.sessions} ticked={off.canDelete ? ticked : new Set()} onTicked={setTicked} disabled={saving || !off.canDelete} label="Sessions in the weeks off" />}
        <DialogFooter className="flex-wrap">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Back
          </Button>
          <Button variant="outline" onClick={() => onAnswer([], false)} disabled={saving}>
            Save and keep them
          </Button>
          {parts && (
            <Button variant="destructive" onClick={() => onAnswer(off.canDelete ? [...ticked] : [], true)} disabled={saving}>
              {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save and delete {parts}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
