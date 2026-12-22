import { useState, type ReactNode } from 'react';
import { Check, CheckCheck, Clock, Copy, CornerUpLeft, Eye, MoreHorizontal, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { CHAT_REACTIONS, type ChatMessage, type ChatPerson, type ChatRecord } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { PendingMessage } from '@/lib/chat';
import { formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ChatAvatar } from './chat-avatar';
import { RecordCard, recordLine } from './record-card';

/** The text, with the names of people it mentions picked out. */
function MessageText({ body, mentions, me }: { body: string; mentions: ChatPerson[]; me: string | undefined }) {
  const parts: ReactNode[] = [];
  const names = [...mentions].sort((a, b) => b.name.length - a.name.length);
  let rest = body;
  while (rest) {
    const hits = names.map((p) => ({ p, at: rest.indexOf(`@${p.name}`) })).filter((h) => h.at >= 0);
    const first = hits.sort((a, b) => a.at - b.at)[0];
    if (!first) break;
    parts.push(rest.slice(0, first.at));
    parts.push(
      <span key={parts.length} className={cn('font-medium text-primary', first.p.id === me && 'rounded-sm bg-primary/15 px-0.5')}>
        @{first.p.name}
      </span>,
    );
    rest = rest.slice(first.at + first.p.name.length + 1);
  }
  parts.push(rest);
  return <p className="text-sm break-words whitespace-pre-wrap">{parts}</p>;
}

/** What a reply answers. Clicking it goes there. */
export function Quote({ author, body, records, deleted, onClick, className }: { author: string; body: string; records: ChatRecord[]; deleted?: boolean; onClick?: () => void; className?: string }) {
  const inner = (
    <>
      <span className="block truncate text-xs font-medium text-primary">{author}</span>
      <span className="line-clamp-2 text-xs break-words text-muted-foreground">{deleted ? 'Message deleted' : [body, ...records.map(recordLine)].filter(Boolean).join(' · ')}</span>
    </>
  );
  const box = cn('block w-full min-w-0 rounded-md border-l-2 border-primary bg-background/70 px-2 py-1 text-left', className);
  return onClick && !deleted ? (
    <button type="button" onClick={onClick} className={cn(box, 'hover:bg-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none')}>
      {inner}
    </button>
  ) : (
    <div className={box}>{inner}</div>
  );
}

const bubble = (mine: boolean) => cn('min-w-0 max-w-full space-y-1.5 rounded-2xl px-3 py-2', mine ? 'rounded-br-md bg-primary/10' : 'rounded-bl-md bg-muted');

export interface MessageActions {
  onReply: (m: ChatMessage) => void;
  onReact: (m: ChatMessage, emoji: (typeof CHAT_REACTIONS)[number] | null) => void;
  onCopy: (m: ChatMessage) => void;
  onEdit: (m: ChatMessage) => void;
  onDelete: (m: ChatMessage) => void;
}

export function MessageItem({
  m,
  me,
  showAuthor,
  group,
  readBy,
  others,
  highlighted,
  actions,
  onOpenRecord,
  onJump,
}: {
  m: ChatMessage;
  me: string | undefined;
  /** First of a run by the same person. */
  showAuthor: boolean;
  group: boolean;
  /** Who has read this far, not counting its author. */
  readBy: ChatPerson[];
  /** How many people could have. */
  others: number;
  highlighted: boolean;
  /** Left out when the reader can't write here. */
  actions?: MessageActions;
  onOpenRecord: (r: ChatRecord) => void;
  onJump: (seq: number) => void;
}) {
  const mine = m.author.id === me;
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false);
  const mark = m.reactions.find((r) => r.people.some((p) => p.id === me))?.emoji;
  const allRead = others > 0 && readBy.length >= others;
  const canEdit = !!m.editableUntil && Date.parse(m.editableUntil) > Date.now();
  const canDelete = !!m.deletableUntil && Date.parse(m.deletableUntil) > Date.now();

  return (
    <div
      id={`chat-message-${m.seq}`}
      className={cn('group/message flex scroll-my-24 gap-2 rounded-lg px-1 py-0.5 transition-colors duration-(--dur-slow)', mine && 'flex-row-reverse', showAuthor && 'mt-2', highlighted && 'bg-primary/15')}
    >
      {group && !mine && (showAuthor ? <ChatAvatar name={m.author.name} className="mt-1 size-8 text-xs" /> : <span className="w-8 shrink-0" />)}
      <div className={cn('flex max-w-[85%] min-w-0 flex-col md:max-w-[70%]', mine ? 'items-end' : 'items-start')}>
        {m.deleted ? (
          <p className="rounded-2xl border border-dashed px-3 py-2 text-sm text-muted-foreground italic">{mine ? 'You deleted this message' : 'Message deleted'}</p>
        ) : (
          <div className={bubble(mine)}>
            {showAuthor && group && !mine && <p className="text-xs font-semibold text-primary">{m.author.name}</p>}
            {m.replyTo && (
              <Quote author={m.replyTo.author.id === me ? 'You' : m.replyTo.author.name} body={m.replyTo.body} records={m.replyTo.records} deleted={m.replyTo.deleted} onClick={() => onJump(m.replyTo!.seq)} />
            )}
            {m.records.map((r) => (
              <RecordCard key={`${r.type}:${r.id}`} record={r} onOpen={onOpenRecord} className="w-80 max-w-full" />
            ))}
            {m.body && <MessageText body={m.body} mentions={m.mentions} me={me} />}
            <p className="flex items-center justify-end gap-1 text-[11px] leading-none text-muted-foreground tabular-nums">
              {m.editedAt && <span>Edited</span>}
              {formatTime(m.createdAt)}
              {mine &&
                (allRead ? (
                  <CheckCheck className="size-3.5 text-primary" role="img" aria-label={group ? 'Seen by everyone' : 'Seen'} />
                ) : (
                  <Check className="size-3.5" role="img" aria-label={readBy.length ? `Seen by ${readBy.length} of ${others}` : 'Sent'} />
                ))}
            </p>
          </div>
        )}
        {m.reactions.length > 0 && (
          <div className="z-10 -mt-1.5 flex flex-wrap gap-1 px-2">
            {m.reactions.map((r) => {
              const own = r.emoji === mark;
              const who = r.people.map((p) => (p.id === me ? 'You' : p.name)).join(', ');
              return (
                <button
                  key={r.emoji}
                  type="button"
                  disabled={!actions}
                  title={who}
                  aria-label={`${r.emoji} ${who}${own ? '. Remove your reaction' : ''}`}
                  onClick={() => actions?.onReact(m, own ? null : (r.emoji as (typeof CHAT_REACTIONS)[number]))}
                  className={cn('flex h-6 items-center gap-1 rounded-full border bg-background px-1.5 text-xs shadow-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', own && 'border-primary bg-primary/10')}
                >
                  {r.emoji}
                  {r.people.length > 1 && <span className="tabular-nums">{r.people.length}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {actions && !m.deleted && (
        <div
          className={cn(
            'flex shrink-0 items-center self-center transition-opacity duration-(--dur-fast) focus-within:opacity-100 group-hover/message:opacity-100',
            open || seen ? 'opacity-100' : 'opacity-0 max-md:opacity-60 [@media(hover:none)]:opacity-60',
          )}
        >
          <Dialog open={seen} onOpenChange={setSeen}>
            <DialogContent className="sm:max-w-xs">
              <DialogHeader>
                <DialogTitle>Seen by</DialogTitle>
                <DialogDescription>{readBy.length === others ? 'Everyone has seen this message.' : `${readBy.length} of ${others} ${others === 1 ? 'person has' : 'people have'} seen this message.`}</DialogDescription>
              </DialogHeader>
              {readBy.length > 0 && (
                <ul className="max-h-64 space-y-2 overflow-y-auto text-sm">
                  {readBy.map((p) => (
                    <li key={p.id} className="flex items-center gap-2">
                      <ChatAvatar name={p.name} className="size-7 text-xs" />
                      <span className="truncate">{p.id === me ? 'You' : p.name}</span>
                    </li>
                  ))}
                </ul>
              )}
            </DialogContent>
          </Dialog>
          <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground max-md:hidden" onClick={() => actions.onReply(m)} aria-label="Reply" title="Reply">
            <CornerUpLeft />
          </Button>
          <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label="React, reply and more" title="React, reply and more">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align={mine ? 'end' : 'start'} className="w-60">
              <div className="flex justify-between p-1">
                {CHAT_REACTIONS.map((e) => (
                  <DropdownMenuItem
                    key={e}
                    onSelect={() => actions.onReact(m, e === mark ? null : e)}
                    aria-label={e === mark ? `Remove ${e}` : `React ${e}`}
                    className={cn('size-9 justify-center rounded-full p-0 text-lg', e === mark && 'bg-primary/15')}
                  >
                    {e}
                  </DropdownMenuItem>
                ))}
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => actions.onReply(m)}>
                <CornerUpLeft aria-hidden="true" /> Reply
              </DropdownMenuItem>
              {m.body && (
                <DropdownMenuItem onSelect={() => actions.onCopy(m)}>
                  <Copy aria-hidden="true" /> Copy text
                </DropdownMenuItem>
              )}
              {others > 0 && (
                <DropdownMenuItem onSelect={() => setSeen(true)}>
                  <Eye aria-hidden="true" /> Seen by
                </DropdownMenuItem>
              )}
              {canEdit && (
                <DropdownMenuItem onSelect={() => actions.onEdit(m)}>
                  <Pencil aria-hidden="true" /> Edit
                </DropdownMenuItem>
              )}
              {canDelete && (
                <DropdownMenuItem variant="destructive" onSelect={() => actions.onDelete(m)}>
                  <Trash2 aria-hidden="true" /> Delete for everyone
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}

/** A message on its way, or one that didn't go. */
export function PendingItem({ p, me, onRetry, onDiscard }: { p: PendingMessage; me: string | undefined; onRetry: () => void; onDiscard: () => void }) {
  return (
    <div className="mt-1 flex flex-row-reverse px-1 py-0.5">
      <div className="flex max-w-[85%] min-w-0 flex-col items-end md:max-w-[70%]">
        <div className={cn(bubble(true), !p.failed && 'opacity-70')}>
          {p.replyTo && <Quote author={p.replyTo.author.id === me ? 'You' : p.replyTo.author.name} body={p.replyTo.body} records={p.replyTo.records} />}
          {p.records.map((r) => (
            <RecordCard key={`${r.type}:${r.id}`} record={r} />
          ))}
          {p.body && <MessageText body={p.body} mentions={p.mentions} me={me} />}
          {!p.failed && (
            <p className="flex items-center justify-end gap-1 text-[11px] leading-none text-muted-foreground">
              Sending <Clock className="size-3" aria-hidden="true" />
            </p>
          )}
        </div>
        {p.failed && (
          <div role="alert" className="mt-1 flex flex-wrap items-center justify-end gap-x-2 text-xs text-destructive">
            <span>Not sent. {p.failed}</span>
            <Button type="button" variant="outline" size="sm" className="h-7" onClick={onRetry}>
              <RotateCcw aria-hidden="true" /> Try again
            </Button>
            <Button type="button" variant="ghost" size="sm" className="h-7" onClick={onDiscard}>
              Discard
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
