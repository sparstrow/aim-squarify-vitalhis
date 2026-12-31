import { useState } from 'react';
import { format } from 'date-fns';
import { AlertTriangle } from 'lucide-react';
import type { ClientAvailabilityPreview, HoursOutside, HoursPreview, ServicesPreview } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { HelpTarget } from '@/components/help/help-target';
import { clockLabel } from '@/lib/format';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { STAFF_HELP } from './help';

/**
 * Before a therapist's new hours or services, or a client's new times, are saved: the standing, booked and draft sessions they'd leave out. A
 * warning only, never a refusal: the sessions stay as they are and are flagged where they show.
 */

const ABOUT = {
  hours: { title: 'outside these hours', change: 'hours', help: STAFF_HELP.hoursOutside },
  clientTimes: { title: 'outside when they can come', change: 'times', help: SCHEDULE_HELP.clientTimesOutside },
  services: { title: 'for a service they won’t offer then', change: 'services', help: STAFF_HELP.servicesOutside },
};
type About = keyof typeof ABOUT;
type Preview = HoursPreview | ServicesPreview | ClientAvailabilityPreview;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const outsideTotal = (o: HoursOutside) => o.booked + o.drafts + o.standing;
/** "2 standing sessions, 5 booked sessions" */
export const outsideText = (o: HoursOutside) =>
  [o.standing && plural(o.standing, 'recurring session'), o.booked && plural(o.booked, 'booked session'), o.drafts && plural(o.drafts, 'draft session')].filter(Boolean).join(', ');

const at = (iso: string) => new Date(`${iso}T00:00:00`);
const GROUPS = [
  ['standing', 'standing', 'Recurring sessions'],
  ['booked', 'booked', 'Booked sessions'],
  ['draft', 'drafts', 'Draft sessions'],
] as const;

/** `ask` opens the pop-up and answers true to save anyway, false to go back. */
export function useSessionsOutside(name: string, today: string, about: About) {
  const [open, setOpen] = useState<{ preview: Preview; answer: (save: boolean) => void } | null>(null);
  const ask = (preview: Preview) => new Promise<boolean>((answer) => setOpen({ preview, answer }));
  const close = (save: boolean) => {
    open?.answer(save);
    setOpen(null);
  };
  return { ask, dialog: open && <SessionsOutsideDialog about={ABOUT[about]} name={name} today={today} preview={open.preview} onClose={close} /> };
}

function SessionsOutsideDialog({ about, name, today, preview, onClose }: { about: (typeof ABOUT)[About]; name: string; today: string; preview: Preview; onClose: (save: boolean) => void }) {
  const total = outsideTotal(preview);
  const soon = preview.sessions.filter((s) => s.kind === 'booked' && at(s.date).getTime() - at(today).getTime() < 36 * 3_600_000).length;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden="true" />
            <HelpTarget help={about.help} label={`sessions ${about.title}`}>
              {plural(total, 'session')} {about.title}
            </HelpTarget>
          </DialogTitle>
          <DialogDescription>
            You can still save. Nothing is moved or cancelled: {total === 1 ? 'it stays as it is and shows a warning' : 'they stay as they are and show a warning'} until you change {total === 1 ? 'it' : 'them'} or {name}’s {about.change}.
          </DialogDescription>
        </DialogHeader>
        {soon > 0 && <p className="text-sm font-medium text-amber-800 dark:text-warning">{plural(soon, 'booked session')} {soon === 1 ? 'is' : 'are'} today or tomorrow.</p>}
        <div className="max-h-[50vh] space-y-3 overflow-y-auto" tabIndex={0} role="region" aria-label={`Sessions ${about.title}`}>
          {GROUPS.filter(([, count]) => preview[count] > 0).map(([kind, count, title]) => {
            const listed = preview.sessions.flatMap((s) => (s.kind === kind ? [s] : []));
            // Weekly ones read Monday first.
            if (kind === 'standing') listed.sort((a, b) => ((at(a.date).getDay() + 6) % 7) - ((at(b.date).getDay() + 6) % 7) || a.start.localeCompare(b.start));
            const more = preview[count] - listed.length;
            return (
              <section key={kind} className="space-y-1.5">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {title} ({preview[count]})
                </h3>
                <ul className="divide-y rounded-md border">
                  {listed.map((s, i) => (
                    <li key={i} className="px-3 py-2 text-sm">
                      <span className="block font-medium tabular-nums">
                        {kind === 'standing' ? `${format(at(s.date), 'EEEE')}s` : format(at(s.date), 'EEE, MMM d')}, {clockLabel(s.start)} – {clockLabel(s.end)}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {['client' in s ? s.client : (s.staff ?? 'No therapist yet'), s.service, s.location, 'problem' in s && s.problem === 'wrong_location' && 'works at another location then', kind === 'standing' && `from ${format(at(s.date), 'MMM d')}`].filter(Boolean).join(' · ')}
                      </span>
                    </li>
                  ))}
                  {more > 0 && <li className="px-3 py-2 text-xs text-muted-foreground">{listed.length ? `And ${more} more.` : 'You don’t have access to their details.'}</li>}
                </ul>
              </section>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose(false)}>
            Go back
          </Button>
          <Button onClick={() => onClose(true)}>Save anyway</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
