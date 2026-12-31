import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, CheckCheck, Clock, Copy, CornerUpLeft, Eye, Forward, MoreHorizontal, Pencil, Plus, RotateCcw, Sparkles, Trash2, type LucideIcon } from 'lucide-react';
import { CHAT_REACTIONS, type ChatMessage, type ChatPerson, type ChatRecord } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import type { PendingMessage } from '@/lib/chat';
import { formatTime } from '@/lib/format';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';
import { ChatAvatar, personTone } from './chat-avatar';
import { EmojiPicker } from './emoji-picker';
import { useTouchGestures } from './gestures';
import { RecordCard, recordLine } from './record-card';

/** The text, with the names of people it mentions picked out. */
export function MessageText({ body, mentions, me, children }: { body: string; mentions: ChatPerson[]; me: string | undefined; /** Room at the end of the last line for the time. */ children?: ReactNode }) {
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
  return (
    <p className="text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">
      {parts}
      {children}
    </p>
  );
}

/** What a reply answers. Clicking it goes there. */
export function Quote({ author, body, records, deleted, onClick, className }: { author: string; body: string; records: ChatRecord[]; deleted?: boolean; onClick?: () => void; className?: string }) {
  const inner = (
    <>
      <span style={personTone(author)} className="chat-tone block truncate text-xs font-medium">
        {author}
      </span>
      <span className="line-clamp-2 text-xs break-words text-muted-foreground">{deleted ? 'Message deleted' : [body, ...records.map(recordLine)].filter(Boolean).join(' · ')}</span>
    </>
  );
  const box = cn('block w-full min-w-0 rounded-lg bg-foreground/6 px-2.5 py-1.5 text-left', className);
  return onClick && !deleted ? (
    <button type="button" onClick={onClick} className={cn(box, 'transition-colors duration-(--dur-fast) hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none')}>
      {inner}
    </button>
  ) : (
    <div className={box}>{inner}</div>
  );
}

export const bubble = (mine: boolean) => cn('relative min-w-0 max-w-full space-y-1.5 rounded-2xl px-3 py-2', mine ? 'chat-bubble-mine rounded-br-md' : 'chat-bubble-other rounded-bl-md');
/** For a message that arrives while the chat is open. */
const ARRIVE = 'animate-in fade-in-0 slide-in-from-bottom-3 duration-(--dur-slow) ease-(--ease-standard)';

/** One to three emoji and nothing else are shown large. */
const ONLY_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200d|\ufe0f)+$/u;
function isBigEmoji(text: string): boolean {
  if (text.length > 40 || !ONLY_EMOJI.test(text)) return false;
  return typeof Intl.Segmenter !== 'function' || [...new Intl.Segmenter().segment(text)].length <= 3;
}

export interface MessageActions {
  onReply: (m: ChatMessage) => void;
  onReact: (m: ChatMessage, emoji: string | null) => void;
  onForward: (m: ChatMessage) => void;
  /** Left out when the person can't use the AI. */
  onAsk?: (m: ChatMessage) => void;
  onCopy: (m: ChatMessage) => void;
  onEdit: (m: ChatMessage) => void;
  onDelete: (m: ChatMessage) => void;
}

interface MenuItem {
  label: string;
  icon: LucideIcon;
  run: () => void;
  destructive?: boolean;
  /** Opens nothing, so the focus goes back to the menu's button. */
  stays?: boolean;
}

export function MessageItem({
  m,
  me,
  showAuthor,
  group,
  readBy,
  others,
  highlighted,
  arrived,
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
  /** Came in while the chat was open, from someone else. */
  arrived: boolean;
  /** Left out when the reader can't write here. */
  actions?: MessageActions;
  onOpenRecord: (r: ChatRecord) => void;
  onJump: (seq: number) => void;
}) {
  const mine = m.author.id === me;
  const phone = usePhone();
  const [menu, setMenu] = useState(false);
  const [picking, setPicking] = useState(false);
  const [seen, setSeen] = useState(false);
  const mark = m.reactions.find((r) => r.people.some((p) => p.id === me))?.emoji;
  const allRead = others > 0 && readBy.length >= others;
  const canEdit = !!m.editableUntil && Date.parse(m.editableUntil) > Date.now();
  const canDelete = !!m.deletableUntil && Date.parse(m.deletableUntil) > Date.now();
  const big = !m.deleted && !m.records.length && !m.replyTo && !m.forwarded && isBigEmoji(m.body);
  const active = !!actions && !m.deleted;
  const gestures = useTouchGestures(active ? { onHold: () => setMenu(true), onSwipe: () => actions.onReply(m) } : {});
  // Reactions pop in when someone adds one, not when the chat opens.
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
  }, []);

  // Run once the menu has closed and let go of the focus, or it would take it back from what the action opens.
  const after = useRef<(() => void) | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // Played once: not again when the chat is hidden and shown, or loaded again.
  const [arriving, setArriving] = useState(arrived);

  const react = (emoji: string) => {
    setMenu(false);
    setPicking(false);
    actions?.onReact(m, emoji === mark ? null : emoji);
  };
  const items: MenuItem[] = !actions
    ? []
    : [
        { label: 'Reply', icon: CornerUpLeft, run: () => actions.onReply(m) },
        { label: 'Forward', icon: Forward, run: () => actions.onForward(m) },
        ...(m.body ? [{ label: 'Copy text', icon: Copy, run: () => actions.onCopy(m), stays: true }] : []),
        ...(actions.onAsk ? [{ label: 'Ask VitalHIS AI', icon: Sparkles, run: () => actions.onAsk!(m) }] : []),
        ...(others > 0 ? [{ label: 'Seen by', icon: Eye, run: () => setSeen(true) }] : []),
        ...(canEdit ? [{ label: 'Edit', icon: Pencil, run: () => actions.onEdit(m) }] : []),
        ...(canDelete ? [{ label: 'Delete for everyone', icon: Trash2, run: () => actions.onDelete(m), destructive: true }] : []),
      ];

  const meta = (
    <>
      {m.editedAt && <span>Edited</span>}
      {formatTime(m.createdAt)}
      {mine &&
        (allRead ? (
          <CheckCheck className="size-3.5 text-primary animate-in fade-in-0 duration-(--dur-base)" role="img" aria-label={group ? 'Seen by everyone' : 'Seen'} />
        ) : (
          <Check className="size-3.5" role="img" aria-label={readBy.length ? `Seen by ${readBy.length} of ${others}` : 'Sent'} />
        ))}
    </>
  );
  const metaClass = 'flex items-center gap-1 text-[11px] leading-none whitespace-nowrap text-muted-foreground tabular-nums select-none';

  return (
    <div
      id={`chat-message-${m.seq}`}
      // The whole row, so a short message is as easy to swipe as a long one.
      {...gestures.handlers}
      className={cn('group/message flex scroll-my-24 gap-2 rounded-lg px-1 py-0.5 transition-colors duration-(--dur-slow)', mine && 'flex-row-reverse', showAuthor && 'mt-2', highlighted && 'bg-primary/15', arriving && ARRIVE, active && 'touch-pan-y touch-pinch-zoom')}
      onAnimationEnd={(e) => e.target === e.currentTarget && setArriving(false)}
    >
      {group && !mine && (showAuthor ? <ChatAvatar name={m.author.name} className="mt-1 size-8 text-xs" /> : <span className="w-8 shrink-0" />)}
      <div
        ref={gestures.ref}
        className={cn('chat-swipe relative flex max-w-[85%] min-w-0 flex-col md:max-w-[70%]', mine ? 'items-end' : 'items-start')}
      >
        {active && (
          <span className="chat-swipe-hint pointer-events-none absolute top-1/2 right-full mr-2 flex size-8 items-center justify-center rounded-full bg-muted text-foreground" aria-hidden="true">
            <CornerUpLeft className="size-4" />
          </span>
        )}
        {m.deleted ? (
          <p className="rounded-2xl border border-dashed px-3 py-2 text-sm text-muted-foreground italic">{mine ? 'You deleted this message' : 'Message deleted'}</p>
        ) : big ? (
          <div className="space-y-1 px-1">
            {showAuthor && group && !mine && <AuthorName name={m.author.name} />}
            <p className="text-5xl leading-tight">{m.body}</p>
            <p className={cn(metaClass, mine && 'justify-end')}>{meta}</p>
          </div>
        ) : (
          <div className={bubble(mine)}>
            {showAuthor && group && !mine && <AuthorName name={m.author.name} />}
            {m.forwarded && (
              <p className="flex items-center gap-1 text-xs text-muted-foreground italic">
                <Forward className="size-3" aria-hidden="true" /> Forwarded
              </p>
            )}
            {m.replyTo && (
              <Quote author={m.replyTo.author.id === me ? 'You' : m.replyTo.author.name} body={m.replyTo.body} records={m.replyTo.records} deleted={m.replyTo.deleted} onClick={() => onJump(m.replyTo!.seq)} />
            )}
            {m.records.map((r) => (
              <RecordCard key={`${r.type}:${r.id}`} record={r} onOpen={onOpenRecord} className="w-80 max-w-full" />
            ))}
            {m.body ? (
              <>
                {/* The time sits at the end of the last line when it fits, and under it when it doesn't. */}
                <MessageText body={m.body} mentions={m.mentions} me={me}>
                  <span className={cn(metaClass, 'invisible ml-2 inline-flex h-0')} aria-hidden="true">
                    {meta}
                  </span>
                </MessageText>
                <p className={cn(metaClass, 'absolute right-3 bottom-2')}>{meta}</p>
              </>
            ) : (
              <p className={cn(metaClass, 'justify-end')}>{meta}</p>
            )}
          </div>
        )}
        {m.reactions.length > 0 && (
          <div className="z-10 -mt-1.5 flex flex-wrap gap-1 px-2">
            {m.reactions.map((r) => (
              <Reaction key={r.emoji} emoji={r.emoji} people={r.people} me={me} pop={shown.current} onToggle={actions && (() => react(r.emoji))} />
            ))}
          </div>
        )}
      </div>
      {active && (
        <div
          className={cn(
            'flex shrink-0 items-center self-center transition-opacity duration-(--dur-fast) focus-within:opacity-100 group-hover/message:opacity-100',
            menu || picking || seen ? 'opacity-100' : 'opacity-0 max-md:opacity-80 [@media(hover:none)]:opacity-80',
          )}
        >
          <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground max-md:hidden" onClick={() => actions.onReply(m)} aria-label="Reply" title="Reply">
            <CornerUpLeft />
          </Button>
          {phone ? (
            <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" onClick={() => setMenu(true)} aria-label="React, reply and more">
              <MoreHorizontal />
            </Button>
          ) : (
            <Popover open={picking} onOpenChange={setPicking}>
              <DropdownMenu open={menu} onOpenChange={setMenu}>
                <PopoverAnchor asChild>
                  <DropdownMenuTrigger asChild>
                    <Button ref={trigger} type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label="React, reply and more" title="React, reply and more">
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                </PopoverAnchor>
                <DropdownMenuContent
                  align={mine ? 'end' : 'start'}
                  className="w-76"
                  onCloseAutoFocus={(e) => {
                    const run = after.current;
                    after.current = null;
                    if (!run) return;
                    e.preventDefault();
                    run();
                  }}
                >
                  <div className="flex justify-between p-1">
                    {CHAT_REACTIONS.map((e) => (
                      <DropdownMenuItem key={e} onSelect={() => react(e)} aria-label={e === mark ? `Remove ${e}` : `React ${e}`} className={cn('chat-emoji size-9 justify-center rounded-full p-0 text-xl', e === mark && 'bg-primary/20')}>
                        {e}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuItem onSelect={() => (after.current = () => setPicking(true))} aria-label="More emoji" className="size-9 justify-center rounded-full bg-muted p-0">
                      <Plus aria-hidden="true" />
                    </DropdownMenuItem>
                  </div>
                  <DropdownMenuSeparator />
                  {items.map((i) => (
                    <DropdownMenuItem key={i.label} variant={i.destructive ? 'destructive' : 'default'} onSelect={() => (i.stays ? i.run() : (after.current = i.run))}>
                      <i.icon aria-hidden="true" /> {i.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <PopoverContent
                align={mine ? 'end' : 'start'}
                collisionPadding={8}
                className="w-80 p-2"
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  trigger.current?.focus();
                }}
              >
                <EmojiPicker onPick={react} autoFocus />
              </PopoverContent>
            </Popover>
          )}
          <SeenBy open={seen} onOpenChange={setSeen} readBy={readBy} others={others} me={me} />
        </div>
      )}
      {active && phone && (
        <MessageSheet
          m={m}
          open={menu}
          onOpenChange={setMenu}
          mark={mark}
          items={items}
          onReact={react}
        />
      )}
    </div>
  );
}

function AuthorName({ name }: { name: string }) {
  return (
    <p style={personTone(name)} className="chat-tone truncate text-xs font-semibold">
      {name}
    </p>
  );
}

function Reaction({ emoji, people, me, pop, onToggle }: { emoji: string; people: ChatPerson[]; me: string | undefined; pop: boolean; onToggle?: () => void }) {
  // Decided once, or a later update would play it again.
  const [popping] = useState(pop);
  const own = people.some((p) => p.id === me);
  const who = people.map((p) => (p.id === me ? 'You' : p.name)).join(', ');
  return (
    <button
      type="button"
      disabled={!onToggle}
      title={who}
      aria-label={`${emoji} ${who}${own ? '. Remove your reaction' : ''}`}
      onClick={onToggle}
      className={cn(
        'flex h-6 items-center gap-1 rounded-full border bg-background px-1.5 text-sm leading-none shadow-xs transition-[background-color,scale] duration-(--dur-fast) active:scale-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        own && 'border-primary/60 bg-[color-mix(in_oklab,var(--primary)_18%,var(--background))]',
        popping && 'animate-in fade-in-0 zoom-in-50 duration-(--dur-slow) ease-(--ease-standard)',
      )}
    >
      {emoji}
      {people.length > 1 && <span className="text-xs tabular-nums">{people.length}</span>}
    </button>
  );
}

/** A message's menu on a phone: from the bottom, with room for a finger. */
function MessageSheet({ m, open, onOpenChange, mark, items, onReact }: { m: ChatMessage; open: boolean; onOpenChange: (o: boolean) => void; mark: string | undefined; items: MenuItem[]; onReact: (emoji: string) => void }) {
  const [more, setMore] = useState(false);
  const after = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (open) setMore(false);
  }, [open]);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" showCloseButton={false} className="gap-3 rounded-t-2xl p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] data-[state=closed]:duration-(--dur-base) data-[state=open]:duration-(--dur-slow)"
        onCloseAutoFocus={(e) => {
          const run = after.current;
          after.current = null;
          if (!run) return;
          e.preventDefault();
          run();
        }}
      >
        <span className="mx-auto h-1 w-9 rounded-full bg-muted-foreground/40" aria-hidden="true" />
        <SheetTitle className="sr-only">Message options</SheetTitle>
        <SheetDescription className="sr-only">React, reply and more</SheetDescription>
        {more ? (
          <>
            <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => setMore(false)}>
              <ArrowLeft aria-hidden="true" /> Back
            </Button>
            <EmojiPicker onPick={onReact} className="h-[50dvh] animate-in fade-in-0 duration-(--dur-base)" />
          </>
        ) : (
          <>
            <Quote author={m.author.name} body={m.body} records={m.records} className="bg-muted" />
            <div className="flex justify-between">
              {CHAT_REACTIONS.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => onReact(e)}
                  aria-label={e === mark ? `Remove ${e}` : `React ${e}`}
                  className={cn('chat-emoji flex size-10 items-center justify-center rounded-full text-2xl leading-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', e === mark && 'bg-primary/20')}
                >
                  {e}
                </button>
              ))}
              <button type="button" onClick={() => setMore(true)} aria-label="More emoji" className="flex size-10 items-center justify-center rounded-full bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <Plus className="size-5" aria-hidden="true" />
              </button>
            </div>
            <ul className="overflow-hidden rounded-xl bg-muted/60">
              {items.map((i) => (
                <li key={i.label} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (i.stays) i.run();
                      // Once the sheet has let go of the focus, so what opens next keeps it.
                      else after.current = i.run;
                      onOpenChange(false);
                    }}
                    className={cn('flex h-12 w-full items-center gap-3 px-4 text-left active:bg-accent focus-visible:bg-accent focus-visible:outline-none', i.destructive && 'text-destructive')}
                  >
                    <i.icon className="size-5 shrink-0" aria-hidden="true" />
                    {i.label}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function SeenBy({ open, onOpenChange, readBy, others, me }: { open: boolean; onOpenChange: (o: boolean) => void; readBy: ChatPerson[]; others: number; me: string | undefined }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
  );
}

/** Someone is typing. */
export function TypingBubble() {
  return (
    <div className="mt-2 flex px-1 animate-in fade-in-0 slide-in-from-bottom-2 duration-(--dur-base) ease-(--ease-standard)" aria-hidden="true">
      <span className="chat-bubble-other flex h-9 items-center gap-1 rounded-2xl rounded-bl-md px-3">
        <span className="chat-dot" />
        <span className="chat-dot" />
        <span className="chat-dot" />
      </span>
    </div>
  );
}

/** A message on its way, or one that didn't go. */
export function PendingItem({ p, me, onRetry, onDiscard }: { p: PendingMessage; me: string | undefined; onRetry: () => void; onDiscard: () => void }) {
  return (
    <div className={cn('mt-1 flex flex-row-reverse px-1 py-0.5', ARRIVE)}>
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
