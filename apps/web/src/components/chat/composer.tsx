import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Paperclip, SendHorizontal, Smile, X } from 'lucide-react';
import { CHAT_BODY_MAX, CHAT_RECORDS_MAX, type ChatDetail, type ChatMessage, type ChatPerson, type ChatRecord, type ChatShareCheckResult } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { chatKeys, type PendingMessage } from '@/lib/chat';
import { useTouch } from '@/lib/use-media';
import { cn, randomId } from '@/lib/utils';
import { ChatAvatar } from './chat-avatar';
import { EmojiPicker } from './emoji-picker';
import { useTouchGestures } from './gestures';
import { CHAT_HELP } from './help';
import { Quote } from './message-item';
import { RecordCard } from './record-card';
import { RecordPicker, useShareTypes } from './record-picker';
import { ScheduleDialog } from './scheduled';

interface Draft {
  text: string;
  records: ChatRecord[];
  picked: ChatPerson[];
}

const TYPING_EVERY_MS = 3_000;

/** People whose "@Name" is still in the text. */
const mentioned = (text: string, picked: ChatPerson[]) => picked.filter((p, i) => text.includes(`@${p.name}`) && picked.findIndex((x) => x.id === p.id) === i);

/** Who in the chat (or this one person) can't open what's about to be shared. */
export function CantOpenNote({ records, chatId, userId }: { records: ChatRecord[]; chatId?: string; userId?: string }) {
  const refs = records.map((r) => ({ type: r.type, id: r.id }));
  const check = useQuery({
    queryKey: ['chats', 'share-check', chatId ?? userId, refs],
    queryFn: () => api<ChatShareCheckResult>('/chats/share-check', { method: 'POST', body: { records: refs, ...(chatId ? { chatId } : { userId }) } }),
    enabled: refs.length > 0 && !!(chatId || userId),
  });
  const people = check.data?.cantOpen ?? [];
  if (!refs.length || !people.length) return null;
  const shown = people.slice(0, 3).map((p) => p.name);
  const rest = people.length - shown.length;
  return (
    <div role="status" className="text-xs text-amber-700 dark:text-amber-300">
      <HelpTarget help={CHAT_HELP.cantOpen}>
        {shown.join(', ')}
        {rest > 0 && ` and ${rest} more`} can’t open {refs.length === 1 ? 'this' : 'all of these'}. They’ll see a card without a name.
      </HelpTarget>
    </div>
  );
}

/** Where a message is written: text with @mentions, shared records, and what it replies to or edits. */
export function Composer({
  chat,
  me,
  replyTo,
  onCancelReply,
  editing,
  onCancelEdit,
  onSend,
  onSchedule,
  onEdit,
}: {
  chat: ChatDetail;
  me: string;
  replyTo: ChatMessage | null;
  onCancelReply: () => void;
  editing: ChatMessage | null;
  onCancelEdit: () => void;
  onSend: (m: Omit<PendingMessage, 'failed'>) => void;
  /** Rejects when it couldn't be saved. */
  onSchedule: (m: Omit<PendingMessage, 'failed'>, sendAt: string) => Promise<void>;
  onEdit: (m: ChatMessage, body: string, mentions: ChatPerson[]) => void;
}) {
  const queryClient = useQueryClient();
  const touch = useTouch();
  const box = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState<Draft>(() => queryClient.getQueryData<Draft>(chatKeys.draft(chat.id)) ?? { text: '', records: [], picked: [] });
  const [edit, setEdit] = useState<{ text: string; picked: ChatPerson[] }>({ text: '', picked: [] });
  const [caret, setCaret] = useState(0);
  const [picking, setPicking] = useState(false);
  const [choice, setChoice] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const canShare = useShareTypes().length > 0;
  const lastTyping = useRef(0);

  // Kept while moving between chats, in memory only: it goes with everything else on sign-out.
  useEffect(() => {
    queryClient.setQueryDefaults(chatKeys.draft(chat.id), { gcTime: Infinity });
    queryClient.setQueryData(chatKeys.draft(chat.id), draft);
  }, [queryClient, chat.id, draft]);

  const editingId = editing?.id;
  useEffect(() => {
    if (editing) setEdit({ text: editing.body, picked: editing.mentions });
    if (editing || replyTo) box.current?.focus();
    // Only when another message is picked, not when this one is refreshed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId, replyTo?.id]);

  const text = editing ? edit.text : draft.text;
  const picked = editing ? edit.picked : draft.picked;
  const setText = (t: string, person?: ChatPerson) => {
    const next = (p: ChatPerson[]) => (person ? [...p, person] : p);
    if (editing) setEdit((e) => ({ text: t, picked: next(e.picked) }));
    else setDraft((d) => ({ ...d, text: t, picked: next(d.picked) }));
  };

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, 160)}px`;
    el.style.overflowY = el.scrollHeight + 2 > 160 ? 'auto' : 'hidden';
  }, [text]);

  // "@pri" before the cursor: offer the people in the chat.
  const at = /(?:^|\s)@([^\n@]{0,30})$/.exec(text.slice(0, caret));
  const typed = at?.[1] ?? null;
  const suggestions = useMemo(() => {
    if (typed === null || typed === dismissed) return [];
    const q = typed.toLowerCase();
    return chat.members.filter((p) => p.id !== me && p.active && p.name.toLowerCase().includes(q)).slice(0, 6);
  }, [typed, dismissed, chat.members, me]);
  useEffect(() => setChoice(0), [typed]);

  const mention = (p: ChatPerson) => {
    const start = caret - typed!.length - 1;
    const before = `${text.slice(0, start)}@${p.name} `;
    setText(before + text.slice(caret), { id: p.id, name: p.name });
    setCaret(before.length);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(before.length, before.length);
    });
  };

  const [emojis, setEmojis] = useState(false);
  const emojiPicked = useRef(false);
  const addEmoji = (emoji: string) => {
    if (text.length + emoji.length > CHAT_BODY_MAX) return;
    const next = caret + emoji.length;
    setText(text.slice(0, caret) + emoji + text.slice(caret));
    setCaret(next);
    emojiPicked.current = true;
    setEmojis(false);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(next, next);
    });
  };

  const ready = editing ? !!text.trim() : !!text.trim() || draft.records.length > 0;
  const submit = () => {
    if (!ready) return;
    const body = text.trim();
    if (editing) {
      onEdit(editing, body, mentioned(body, picked));
      return;
    }
    onSend(toSend(randomId()));
    clear();
    box.current?.focus();
  };
  const toSend = (clientKey: string) => ({ clientKey, body: text.trim(), records: draft.records, mentions: mentioned(text, picked), replyTo, createdAt: new Date().toISOString() });
  const clear = () => {
    setDraft({ text: '', records: [], picked: [] });
    onCancelReply();
  };

  // A clock beside Send on a computer; pressing and holding Send with a finger.
  const [scheduling, setScheduling] = useState(false);
  const [sendMenu, setSendMenu] = useState(false);
  // One per time the dialog opens, so trying again after a lost answer doesn't schedule it twice.
  const scheduleKey = useRef('');
  const pickTime = () => {
    setSendMenu(false);
    scheduleKey.current = randomId();
    setScheduling(true);
  };
  const holdSend = useTouchGestures(ready && !editing ? { onHold: () => setSendMenu(true) } : {});

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (suggestions.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setChoice((c) => (c + (e.key === 'ArrowDown' ? 1 : suggestions.length - 1)) % suggestions.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        mention(suggestions[choice] ?? suggestions[0]!);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissed(typed);
        return;
      }
    }
    if (e.key === 'Escape' && (editing || replyTo)) {
      e.preventDefault();
      if (editing) onCancelEdit();
      else onCancelReply();
      return;
    }
    // On a phone's keyboard Enter makes a new line, and the button sends.
    if (e.key === 'Enter' && !e.shiftKey && !touch) {
      e.preventDefault();
      submit();
    }
  };

  const onType = () => {
    if (editing || Date.now() - lastTyping.current < TYPING_EVERY_MS) return;
    lastTyping.current = Date.now();
    void api(`/chats/${chat.id}/typing`, { method: 'POST' }).catch(() => {});
  };

  return (
    <div className="relative shrink-0 space-y-2 border-t bg-background p-2 md:p-3">
      {suggestions.length > 0 && (
        <ul id="chat-mentions" role="listbox" aria-label="People to mention" className="absolute bottom-full left-2 z-20 mb-1 w-64 rounded-lg border bg-popover p-1 shadow-md animate-in fade-in-0 slide-in-from-bottom-1 duration-(--dur-fast)">
          {suggestions.map((p, i) => (
            <li
              key={p.id}
              id={`chat-mention-${i}`}
              role="option"
              aria-selected={i === choice}
              // Keeps the cursor in the text.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => mention(p)}
              className={cn('flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent', i === choice && 'bg-accent')}
            >
              <ChatAvatar name={p.name} className="size-6 text-[10px]" />
              <span className="truncate">{p.name}</span>
            </li>
          ))}
        </ul>
      )}
      {(editing || replyTo) && (
        <div className="flex items-center gap-2 rounded-lg bg-muted p-1.5 animate-in fade-in-0 slide-in-from-bottom-1 duration-(--dur-base) ease-(--ease-standard)">
          {editing ? (
            <p className="flex-1 px-2 text-sm font-medium">Editing your message</p>
          ) : (
            <Quote author={`Replying to ${replyTo!.author.id === me ? 'yourself' : replyTo!.author.name}`} body={replyTo!.body} records={replyTo!.records} />
          )}
          <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" onClick={editing ? onCancelEdit : onCancelReply} aria-label={editing ? 'Cancel editing' : 'Cancel reply'}>
            <X />
          </Button>
        </div>
      )}
      {!editing && draft.records.length > 0 && (
        <div className="space-y-2">
          <div className="max-h-48 space-y-2 overflow-y-auto">
            {draft.records.map((r) => (
              <RecordCard key={`${r.type}:${r.id}`} record={r} className="max-w-md animate-in fade-in-0 slide-in-from-bottom-2 duration-(--dur-base) ease-(--ease-standard)" onRemove={() => setDraft((d) => ({ ...d, records: d.records.filter((x) => x !== r) }))} />
            ))}
          </div>
          <CantOpenNote records={draft.records} chatId={chat.id} />
        </div>
      )}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {canShare && !editing && (
          <Button
            type="button"
            variant="outline"
            className="h-10 shrink-0 max-md:w-10 max-md:px-0"
            onClick={() => setPicking(true)}
            disabled={draft.records.length >= CHAT_RECORDS_MAX}
            aria-label="Share an appointment, client or staff member"
            title="Share an appointment, client or staff member"
          >
            <Paperclip aria-hidden="true" />
            <span className="max-md:hidden">Share</span>
          </Button>
        )}
        {/* A phone's keyboard has its own. */}
        <Popover open={emojis} onOpenChange={setEmojis}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="size-10 shrink-0 text-muted-foreground max-md:hidden [@media(hover:none)]:hidden" aria-label="Add an emoji" title="Add an emoji">
              <Smile />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" side="top" collisionPadding={8} className="w-80 p-2" onCloseAutoFocus={(e) => {
              // Back to the text after picking one; to the button when it was only closed.
              if (emojiPicked.current) e.preventDefault();
              emojiPicked.current = false;
            }}>
            <EmojiPicker onPick={addEmoji} autoFocus />
          </PopoverContent>
        </Popover>
        <Textarea
          ref={box}
          rows={1}
          value={text}
          maxLength={CHAT_BODY_MAX}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            setDismissed(null);
            onType();
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          placeholder="Write a message"
          aria-label="Write a message"
          aria-autocomplete="list"
          aria-controls={suggestions.length ? 'chat-mentions' : undefined}
          aria-activedescendant={suggestions.length ? `chat-mention-${choice}` : undefined}
          className="max-h-40 min-h-10 flex-1 resize-none py-2"
          autoFocus={!touch}
        />
        {!editing && (
          <Button type="button" variant="ghost" size="icon" className="size-10 shrink-0 text-muted-foreground max-md:hidden [@media(hover:none)]:hidden" disabled={!ready} onClick={pickTime} aria-label="Schedule message" title="Schedule message">
            <Clock />
          </Button>
        )}
        <Popover open={sendMenu} onOpenChange={setSendMenu}>
          {/* Keeps the cursor in the text: lifting the finger would move the focus here and close the menu. */}
          <PopoverAnchor asChild>
            <div ref={holdSend.ref} {...holdSend.handlers} onMouseDown={(e) => e.preventDefault()} className="shrink-0 touch-manipulation select-none [-webkit-touch-callout:none]">
              <Button type="submit" size="icon" className="size-10 shrink-0 rounded-full transition-[scale,background-color,opacity] duration-(--dur-fast) active:scale-90" disabled={!ready} aria-label={editing ? 'Save changes' : 'Send'} title={editing ? 'Save changes' : 'Send (Enter)'}>
                <SendHorizontal />
              </Button>
            </div>
          </PopoverAnchor>
          {/* The focus stays in the text, so a phone's keyboard doesn't close and move everything. */}
          <PopoverContent align="end" side="top" sideOffset={8} collisionPadding={8} className="w-auto p-1" onOpenAutoFocus={(e) => e.preventDefault()}>
            <Button type="button" variant="ghost" className="h-11 px-3 font-normal" onClick={pickTime}>
              <Clock aria-hidden="true" /> Schedule message
            </Button>
          </PopoverContent>
        </Popover>
      </form>
      <ScheduleDialog
        open={scheduling}
        onClose={() => setScheduling(false)}
        onSchedule={async (sendAt) => {
          await onSchedule(toSend(scheduleKey.current), sendAt);
          clear();
        }}
      />
      <RecordPicker
        open={picking}
        onClose={() => setPicking(false)}
        onPick={(r) => {
          setDraft((d) => ({ ...d, records: d.records.some((x) => x.type === r.type && x.id === r.id) ? d.records : [...d.records, r] }));
          setPicking(false);
          requestAnimationFrame(() => box.current?.focus());
        }}
      />
    </div>
  );
}
