import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, BellOff, Info, Loader2, MessagesSquare, Search } from 'lucide-react';
import { toast } from 'sonner';
import type { ChatDetail, ChatMessage, ChatMessages, ChatPerson, ChatRecord } from '@vitalhis/shared';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { api, ApiRequestError } from '@/lib/api';
import { chatDetailQuery, chatKeys, dayLabel, eventText, firstName, loadMore, markRead, messagesQuery, onTyping, putMessages, refreshMessage, scheduleMessage, usePending, useSendMessage } from '@/lib/chat';
import { useSession } from '@/lib/session';
import { useTabTitle } from '@/lib/tab-title';
import { cn, copyText } from '@/lib/utils';
import { ChatAvatar } from './chat-avatar';
import { ChatInfoSheet } from './chat-info';
import { Composer } from './composer';
import { ForwardDialog } from './forward-dialog';
import { MessageItem, PendingItem, TypingBubble, type MessageActions } from './message-item';
import { ScheduledLine, ScheduledSheet } from './scheduled';

const NEAR_BOTTOM_PX = 80;
const NEAR_TOP_PX = 240;
const TYPING_SHOWN_MS = 5_000;
/** A run of messages by one person shows their name once. */
const RUN_MS = 5 * 60_000;
/** Newer than this, a message slides in; catching up on older ones doesn't. */
const JUST_NOW_MS = 15_000;

/** One chat. `at` = a message to go to (from search, a reply or a record); null = the newest. */
export function Conversation({ chatId, at, onJump, onBack, onSearch, onLeft, onOpenRecord, onAsk }: { chatId: string; at: number | null; onJump: (seq: number | null) => void; onBack: () => void; onSearch: () => void; onLeft: () => void; onOpenRecord: (r: ChatRecord) => void; /** Ask the AI about a message; left out when they can't. */ onAsk?: (m: ChatMessage) => void }) {
  const detail = useQuery(chatDetailQuery(chatId));
  // A group's name can hold anything someone typed, so it stays out of the browser's history.
  useTabTitle(detail.data?.kind === 'direct' ? detail.data.name : detail.data ? 'Group chat' : 'Team chat');
  // Taken out of the group while it's open: what was on screen goes too.
  const gone = detail.error instanceof ApiRequestError && detail.error.status === 404;
  const queryClient = useQueryClient();
  useEffect(() => {
    if (gone) queryClient.removeQueries({ queryKey: chatKeys.messages(chatId) });
  }, [gone, queryClient, chatId]);
  if (gone || (detail.isError && !detail.data)) {
    return (
      <div className="flex flex-1 flex-col justify-center p-4">
        <ErrorState message={detail.error!.message} onRetry={gone ? undefined : () => void detail.refetch()} />
        <Button variant="link" className="mt-2 self-center" onClick={onBack}>
          Back to chats
        </Button>
      </div>
    );
  }
  if (!detail.data) return <ConversationSkeleton />;
  return <Loaded key={chatId} chat={detail.data} at={at} onJump={onJump} onBack={onBack} onSearch={onSearch} onLeft={onLeft} onOpenRecord={onOpenRecord} onAsk={onAsk} />;
}

function ConversationSkeleton() {
  return (
    <div className="flex flex-1 flex-col" aria-label="Loading">
      <div className="flex items-center gap-3 border-b p-3">
        <Skeleton className="size-10 rounded-full" />
        <Skeleton className="h-5 w-40" />
      </div>
      <MessagesSkeleton />
    </div>
  );
}
const MessagesSkeleton = () => (
  <div className="flex flex-1 flex-col justify-end gap-3 p-4">
    {['w-52', 'w-64 self-end', 'w-40', 'w-56 self-end', 'w-72'].map((c) => (
      <Skeleton key={c} className={cn('h-11 rounded-2xl', c)} />
    ))}
  </div>
);

function Loaded({ chat, at, onJump, onBack, onSearch, onLeft, onOpenRecord, onAsk }: Omit<Parameters<typeof Conversation>[0], 'chatId'> & { chat: ChatDetail }) {
  const me = useSession().data?.user.id;
  const queryClient = useQueryClient();
  const options = messagesQuery(queryClient, chat.id, at);
  const query = useQuery(options);
  const pending = usePending(chat.id);
  const { send, drop } = useSendMessage(chat.id);
  const [info, setInfo] = useState(false);
  const [scheduled, setScheduled] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [deleting, setDeleting] = useState<ChatMessage | null>(null);
  const [forwarding, setForwarding] = useState<ChatMessage | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [away, setAway] = useState(false);
  const typing = useTypingNames(chat, me);
  // Where they had read up to when they opened it: the "New" line stays put while they read.
  const [newFrom] = useState(chat.lastReadSeq);
  /** The newest message when they opened it: what arrives while they watch isn't marked as new. */
  const newTo = useRef<number | null>(null);

  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const loading = useRef(false);
  /** Distance from the bottom to keep while older messages are added above. */
  const keep = useRef<number | null>(null);

  const messages = query.data?.messages ?? [];
  const lastSeq = messages.at(-1)?.seq ?? 0;
  const hasNewer = query.data?.hasNewer ?? false;
  const loaded = !!query.data;
  if (loaded && newTo.current === null) newTo.current = lastSeq;

  // ─── Scrolling ───
  const toBottom = () => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  // On opening: the message jumped to, else the first unread one, else the end. Back from a jump: the end.
  const jumped = useRef(false);
  useLayoutEffect(() => {
    if (!loaded) return;
    const el = scroller.current;
    const target = at !== null ? el?.querySelector(`#chat-message-${at}`) : jumped.current ? null : el?.querySelector('[data-new-line]');
    if (at !== null) jumped.current = true;
    if (target) {
      target.scrollIntoView({ block: 'center' });
      atBottom.current = !!el && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
      setAway(!atBottom.current);
    } else {
      toBottom();
      atBottom.current = true;
      setAway(false);
    }
    if (at === null) return;
    setHighlight(at);
    const t = window.setTimeout(() => setHighlight(null), 2_000);
    return () => window.clearTimeout(t);
  }, [loaded, at]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (keep.current !== null) {
      el.scrollTop = el.scrollHeight - keep.current;
      keep.current = null;
    } else if (atBottom.current && !hasNewer) toBottom();
  }, [messages.length, lastSeq, pending.length, hasNewer, typing]);

  // The message box growing (a reply, a card, more lines), a phone's keyboard, or a message changing: stay at the end.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const o = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    o.observe(el);
    if (content.current) o.observe(content.current);
    return () => o.disconnect();
  }, []);

  const more = useCallback(
    async (direction: 'older' | 'newer') => {
      const el = scroller.current;
      if (loading.current || !el) return;
      loading.current = true;
      try {
        await loadMore(queryClient, chat.id, at, direction, () => {
          if (direction === 'older') keep.current = el.scrollHeight - el.scrollTop;
        });
      } catch (e) {
        keep.current = null;
        toast.error((e as Error).message);
      } finally {
        loading.current = false;
      }
    },
    [queryClient, chat.id, at],
  );

  // ─── Read up to here ───
  const reported = useRef(chat.lastReadSeq);
  const read = useCallback(() => {
    if (!me || !chat.isMember || hasNewer || !atBottom.current || lastSeq <= reported.current || document.visibilityState !== 'visible' || !document.hasFocus()) return;
    const before = reported.current;
    reported.current = lastSeq;
    markRead(queryClient, chat.id, me, lastSeq).catch(() => {
      reported.current = before;
    });
  }, [me, chat.isMember, chat.id, hasNewer, lastSeq, queryClient]);
  useEffect(() => {
    read();
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [read]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el || !query.data) return;
    const below = el.scrollHeight - el.scrollTop - el.clientHeight;
    atBottom.current = below < NEAR_BOTTOM_PX;
    setAway(!atBottom.current || hasNewer);
    if (el.scrollTop < NEAR_TOP_PX && query.data.hasOlder) void more('older');
    if (below < NEAR_TOP_PX && hasNewer) void more('newer');
    read();
  };

  const jump = (seq: number) => {
    const el = scroller.current?.querySelector(`#chat-message-${seq}`);
    if (!el) return onJump(seq);
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setHighlight(seq);
    window.setTimeout(() => setHighlight(null), 2_000);
  };
  const latest = () => {
    if (at !== null) onJump(null);
    else toBottom();
  };

  // ─── Actions ───
  const fail = (e: Error) => toast.error(e.message);
  const react = useMutation({
    mutationFn: ({ m, emoji }: { m: ChatMessage; emoji: string | null }) => api(`/chats/messages/${m.id}/reaction`, { method: 'PUT', body: { emoji } }),
    onSuccess: (_, { m }) => refreshMessage(queryClient, chat.id, m.id),
    onError: fail,
  });
  const edit = useMutation({
    mutationFn: ({ m, body, mentions }: { m: ChatMessage; body: string; mentions: ChatPerson[] }) => api<ChatMessage>(`/chats/messages/${m.id}`, { method: 'PATCH', body: { body, mentions: mentions.map((p) => p.id) } }),
    onSuccess: (m) => {
      putMessages(queryClient, chat.id, [m]);
      setEditing(null);
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (m: ChatMessage) => api(`/chats/messages/${m.id}`, { method: 'DELETE' }),
    onSuccess: async (_, m) => {
      setDeleting(null);
      if (replyTo?.id === m.id) setReplyTo(null);
      await refreshMessage(queryClient, chat.id, m.id);
      void queryClient.invalidateQueries({ queryKey: chatKeys.list });
    },
    onError: fail,
  });
  const actions: MessageActions | undefined = chat.isMember
    ? {
        onReply: (m) => {
          setEditing(null);
          setReplyTo(m);
        },
        onReact: (m, emoji) => react.mutate({ m, emoji }),
        onForward: setForwarding,
        ...(onAsk ? { onAsk } : {}),
        onCopy: (m) => void copyText(m.body).then((ok) => (ok ? toast.success('Copied') : toast.error('This browser didn’t allow copying.'))),
        onEdit: (m) => {
          setReplyTo(null);
          setEditing(m);
        },
        onDelete: setDeleting,
      }
    : undefined;

  const firstNew = useMemo(() => (chat.isMember && newFrom > 0 ? messages.find((m) => m.seq > newFrom && m.seq <= (newTo.current ?? 0) && m.author.id !== me && !m.event)?.seq : undefined), [messages, newFrom, me, chat.isMember]);
  const subtitle = typing ?? (chat.kind === 'group' ? chat.members.map((m) => (m.id === me ? 'You' : firstName(m.name))).join(', ') : chat.members.some((m) => !m.active) ? 'Account turned off' : 'Direct message');

  return (
    <>
      <header className="flex shrink-0 items-center gap-1 border-b p-2 md:px-3">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onBack} aria-label="Back to chats">
          <ArrowLeft />
        </Button>
        <button type="button" onClick={() => setInfo(true)} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <ChatAvatar name={chat.name} group={chat.kind === 'group'} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <h2 className="truncate font-semibold">{chat.name}</h2>
              {chat.muted && <BellOff className="size-3.5 shrink-0 text-muted-foreground" role="img" aria-label="Muted" />}
            </span>
            <span className={cn('block truncate text-xs', typing ? 'text-primary' : 'text-muted-foreground')} aria-live="polite">
              {subtitle}
            </span>
          </span>
        </button>
        {chat.isMember && (
          <Button variant="ghost" size="icon" onClick={onSearch} aria-label="Search in this chat" title="Search in this chat">
            <Search />
          </Button>
        )}
        <Button variant="ghost" size="icon" onClick={() => setInfo(true)} aria-label="Chat details" title="Chat details">
          <Info />
        </Button>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={scroller} onScroll={onScroll} className="chat-canvas flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-2 py-3 [overflow-anchor:none] md:px-4" role="log" aria-label={`Messages with ${chat.name}`} tabIndex={0}>
          <div ref={content} className="flex min-h-full flex-col justify-end">
            {query.isError && !query.data ? (
              <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
            ) : !query.data ? (
              <MessagesSkeleton />
            ) : (
              <>
                {query.data.hasOlder && <Loader2 className="mx-auto my-2 size-5 animate-spin text-muted-foreground" aria-label="Loading older messages" />}
                {!messages.length && !pending.length && (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                    <MessagesSquare className="size-8" aria-hidden="true" />
                    <p>Say hello, or press Share to send an appointment, client or staff member.</p>
                  </div>
                )}
                <MessageRows {...{ messages, chat, me, firstNew, highlight, actions, onOpenRecord }} openedAt={newTo.current ?? Infinity} onJump={jump} />
                {!hasNewer && pending.map((p) => <PendingItem key={p.clientKey} p={p} me={me} onRetry={() => void send(p)} onDiscard={() => drop(p.clientKey)} />)}
                {!hasNewer && typing && <TypingBubble />}
                {!hasNewer && chat.isMember && <ScheduledLine chatId={chat.id} onOpen={() => setScheduled(true)} />}
              </>
            )}
          </div>
        </div>
        {away && loaded && (
          <Button variant="outline" size="sm" className="absolute right-4 bottom-3 rounded-full shadow-md animate-in fade-in-0 slide-in-from-bottom-2 duration-(--dur-base) ease-(--ease-standard)" onClick={latest}>
            <ArrowDown aria-hidden="true" />
            {lastSeq > reported.current ? 'New messages' : 'Latest'}
          </Button>
        )}
      </div>

      {chat.isMember && me ? (
        <Composer
          chat={chat}
          me={me}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          editing={editing}
          onCancelEdit={() => setEditing(null)}
          onSend={(m) => {
            atBottom.current = true;
            if (at !== null) onJump(null);
            void send(m);
          }}
          onSchedule={(m, sendAt) => scheduleMessage(queryClient, chat.id, m, sendAt)}
          onEdit={(m, body, mentions) => edit.mutate({ m, body, mentions })}
        />
      ) : (
        <p className="shrink-0 border-t bg-muted p-3 text-center text-sm text-muted-foreground">You’re not in this chat, so you can only read it.</p>
      )}

      <ChatInfoSheet chat={chat} open={info} onClose={() => setInfo(false)} onLeft={onLeft} />
      {chat.isMember && me && <ScheduledSheet chatId={chat.id} me={me} open={scheduled} onClose={() => setScheduled(false)} />}
      <ForwardDialog message={forwarding} onClose={() => setForwarding(null)} />
      <Dialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this message for everyone?</DialogTitle>
            <DialogDescription>The chat will show that a message was deleted.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={remove.isPending} onClick={() => deleting && remove.mutate(deleting)}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function MessageRows({
  messages,
  chat,
  me,
  firstNew,
  highlight,
  actions,
  openedAt,
  onOpenRecord,
  onJump,
}: {
  messages: ChatMessages['messages'];
  chat: ChatDetail;
  me: string | undefined;
  firstNew: number | undefined;
  highlight: number | null;
  actions?: MessageActions;
  /** The newest message when the chat was opened. */
  openedAt: number;
  onOpenRecord: (r: ChatRecord) => void;
  onJump: (seq: number) => void;
}) {
  return messages.map((m, i) => {
    const prev = messages[i - 1];
    const day = dayLabel(m.createdAt);
    const newDay = !prev || dayLabel(prev.createdAt) !== day;
    const others = chat.members.filter((p) => p.id !== m.author.id && p.visibleFromSeq < m.seq);
    return (
      <Fragment key={m.id}>
        {newDay && (
          <p className="my-3 text-center text-xs font-medium text-muted-foreground">
            <span className="rounded-full bg-background px-3 py-1 shadow-xs">{day}</span>
          </p>
        )}
        {m.seq === firstNew && (
          <div data-new-line className="my-3 flex items-center gap-3 text-xs font-medium text-primary">
            <span className="h-px flex-1 bg-primary/40" />
            New messages
            <span className="h-px flex-1 bg-primary/40" />
          </div>
        )}
        {m.event ? (
          <p id={`chat-message-${m.seq}`} className="my-2 px-4 text-center text-xs text-muted-foreground">
            {eventText(m.event, m.author, me)}
          </p>
        ) : (
          <MessageItem
            m={m}
            me={me}
            showAuthor={newDay || m.seq === firstNew || !!prev?.event || prev?.author.id !== m.author.id || Date.parse(m.createdAt) - Date.parse(prev.createdAt) > RUN_MS}
            // Someone reading a chat they aren't in needs to see who wrote what.
            group={chat.kind === 'group' || !chat.isMember}
            readBy={others.filter((p) => p.lastReadSeq >= m.seq)}
            others={others.length}
            highlighted={highlight === m.seq}
            arrived={m.seq > openedAt && m.author.id !== me && Math.abs(Date.now() - Date.parse(m.createdAt)) < JUST_NOW_MS}
            actions={actions}
            onOpenRecord={onOpenRecord}
            onJump={onJump}
          />
        )}
      </Fragment>
    );
  });
}

/** "Sam is typing…", gone a few seconds after they stop. */
function useTypingNames(chat: ChatDetail, me: string | undefined): string | null {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    const timers = new Map<string, number>();
    const stop = onTyping(chat.id, (userId) => {
      window.clearTimeout(timers.get(userId));
      setIds((l) => (l.includes(userId) ? l : [...l, userId]));
      timers.set(userId, window.setTimeout(() => setIds((l) => l.filter((x) => x !== userId)), TYPING_SHOWN_MS));
    });
    return () => {
      stop();
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [chat.id]);
  const who = chat.members.filter((m) => ids.includes(m.id) && m.id !== me).map((m) => firstName(m.name));
  if (!who.length) return null;
  return who.length === 1 ? `${who[0]} is typing…` : `${who.slice(0, 2).join(' and ')}${who.length > 2 ? ' and others' : ''} are typing…`;
}
