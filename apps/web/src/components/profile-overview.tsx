import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown, MessageCircle, NotebookPen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CHAT_HELP } from '@/components/chat/help';
import { RecordChats, useRecordChats } from '@/components/chat/record-chats';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { NOTES_HELP } from '@/components/notes/help';
import { NotesSection, notesQuery } from '@/components/notes/notes-section';
import { useMedia } from '@/lib/use-media';
import { cn } from '@/lib/utils';

/** The Overview of a client's and a therapist's profile: the layout and the parts both have. */

/** The Summary with what to act on beside it, so both are in sight; one under the other where it's narrow. `children` go under the Summary. */
export function OverviewColumns({ summary, beside, children }: { summary: ReactNode; beside: ReactNode; children: ReactNode }) {
  return (
    <div className="@container">
      <div className={cn('grid grid-cols-1 items-start gap-4 *:min-w-0', !!beside && '@5xl:grid-cols-[minmax(0,1.75fr)_minmax(20rem,1fr)] @5xl:grid-rows-[auto_1fr]')}>
        {summary}
        {!!beside && <div className="space-y-4 @5xl:row-span-2">{beside}</div>}
        <div className="space-y-4">{children}</div>
      </div>
    </div>
  );
}

/** Beside the Summary's title: what to go and check, each opening its tab. Nothing when all is well. */
export function ToCheckButtons<Tab extends string>({ items, onTab }: { items: { count: number; one: string; many: string; tab: Tab }[]; onTab: (t: Tab) => void }) {
  const shown = items.filter((i) => i.count > 0);
  if (!shown.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {shown.map((i) => (
        <Button key={i.one} variant="outline" size="sm" className="h-7 border-warning/40 bg-warning/10 px-2.5 text-xs text-warning hover:bg-warning/20 hover:text-warning" onClick={() => onTab(i.tab)}>
          <AlertTriangle className="size-3.5" aria-hidden="true" />
          {i.count} {i.count === 1 ? i.one : i.many}
        </Button>
      ))}
    </div>
  );
}

/** One line until it's opened, so what comes after stays in sight. It isn't closed again: a note being typed would be lost. */
function FoldedSection({ icon, title, count, text, help, open: startOpen, children }: { icon: ReactNode; title: string; count?: number; text: string; help: HelpEntry; open: boolean; children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (opened) box.current?.focus({ preventScroll: true });
  }, [opened]);
  if (startOpen || opened)
    return (
      <div ref={box} tabIndex={-1} className="p-4 outline-none">
        {children}
      </div>
    );
  return (
    <div className="flex items-center pr-3">
      <button
        type="button"
        aria-expanded={false}
        onClick={() => setOpened(true)}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-4 text-left text-sm transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset [&>svg]:size-4 [&>svg]:shrink-0"
      >
        {icon}
        <span className="font-medium">{title}</span>
        {!!count && <span className="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums">{count}</span>}
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{text}</span>
        <ChevronDown className="text-muted-foreground" aria-hidden="true" />
      </button>
      <HelpTarget help={help} label={title}>
        {null}
      </HelpTarget>
    </div>
  );
}

/** Notes and, with `chats`, conversations: open where the screen is tall enough, else a line each. */
export function NotesAndChats({ type, id, name, chats: withChats }: { type: 'client' | 'staff'; id: string; name: string; chats?: boolean }) {
  const tall = useMedia('(min-width: 768px) and (min-height: 800px)');
  const [open] = useState(tall);
  const notes = useQuery(notesQuery(type, id));
  const chats = useRecordChats(type, id);
  const valid = (notes.data?.notes ?? []).filter((n) => n.status === 'valid').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const shares = chats.query.data?.shares.length ?? 0;
  return (
    <Card className="gap-0 divide-y overflow-hidden py-0">
      <FoldedSection open={open} icon={<NotebookPen className="text-primary" aria-hidden="true" />} title="Notes" count={valid.length} text={valid[0] ? valid[0].body.trim() : notes.data ? 'None yet. Click to add one.' : ''} help={NOTES_HELP.notesSection}>
        <NotesSection entityType={type} entityId={id} recordName={name} />
      </FoldedSection>
      {withChats && chats.allowed && (
        <FoldedSection open={open} icon={<MessageCircle className="text-primary" aria-hidden="true" />} title="Conversations" count={shares} text={shares ? 'Chats where they were shared' : chats.query.data ? 'Not shared in any of your chats yet' : ''} help={CHAT_HELP.conversations}>
          <RecordChats type={type} id={id} label={name} />
        </FoldedSection>
      )}
    </Card>
  );
}
