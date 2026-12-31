import { useEffect, useRef } from 'react';
import { queryOptions, skipToken, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import {
  AI_CHAT_MAX_ABOUT,
  CHAT_PAUSED_EVENT,
  CHAT_RECORD_LABELS,
  type ChatAll,
  type ChatDetail,
  type ChatEvent,
  type ChatList,
  type ChatLiveEvent,
  type ChatMessage,
  type ChatMessages,
  type ChatPeople,
  type ChatPerson,
  type ChatRecord,
  type ChatSchedule,
  type ChatScheduled,
  type ChatScheduledList,
  type ChatSend,
  type ChatSummary,
  type ChatUnread,
} from '@vitalhis/shared';
import { api } from './api';
import { useCan, useSession } from './session';

/** Team chat data. Everything lives in the query cache, so signing out clears it with the rest. */

const API_BASE = import.meta.env.VITE_API_URL ?? '';

export const chatKeys = {
  all: ['chats'] as const,
  list: ['chats', 'list'] as const,
  unread: ['chats', 'unread'] as const,
  people: ['chats', 'people'] as const,
  everyone: ['chats', 'everyone'] as const,
  detail: (id: string) => ['chats', 'detail', id] as const,
  messages: (id: string) => ['chats', 'messages', id] as const,
  about: ['chats', 'about'] as const,
  pending: (id: string) => ['chats', 'pending', id] as const,
  scheduled: (id: string) => ['chats', 'scheduled', id] as const,
  draft: (id: string) => ['chats', 'draft', id] as const,
};

export const chatListQuery = queryOptions({ queryKey: chatKeys.list, queryFn: () => api<ChatList>('/chats') });
export const chatPeopleQuery = queryOptions({ queryKey: chatKeys.people, queryFn: () => api<ChatPeople>('/chats/people'), staleTime: 5 * 60_000 });
export const chatAllQuery = queryOptions({ queryKey: chatKeys.everyone, queryFn: () => api<ChatAll>('/chats/all') });
export const chatDetailQuery = (id: string) => queryOptions({ queryKey: chatKeys.detail(id), queryFn: () => api<ChatDetail>(`/chats/${id}`) });
/** The person's own messages waiting to be sent in a chat. */
export const chatScheduledQuery = (id: string) => queryOptions({ queryKey: chatKeys.scheduled(id), queryFn: () => api<ChatScheduledList>(`/chats/${id}/scheduled`) });
const unreadQuery = queryOptions({ queryKey: chatKeys.unread, queryFn: () => api<ChatUnread>('/chats/unread'), refetchInterval: 60_000 });

const fetchMessages = (chatId: string, body: Record<string, unknown>) => api<ChatMessages>(`/chats/${chatId}/messages/query`, { method: 'POST', body });

/**
 * A chat's messages: the newest page, or the ones around `at` after a jump. Asking again (on focus, say)
 * refreshes the newest page and keeps the older ones already on screen.
 */
export const messagesQuery = (queryClient: QueryClient, chatId: string, at: number | null) =>
  queryOptions({
    queryKey: [...chatKeys.messages(chatId), at ?? 'latest'] as const,
    queryFn: async ({ queryKey }): Promise<ChatMessages> => {
      if (at !== null) return fetchMessages(chatId, { around: at });
      const page = await fetchMessages(chatId, {});
      const old = queryClient.getQueryData<ChatMessages>(queryKey);
      const first = page.messages[0]?.seq;
      if (!old || first === undefined || !old.messages.some((m) => m.seq >= first)) return page;
      const kept = old.messages.filter((m) => m.seq < first);
      return { messages: [...kept, ...page.messages], hasOlder: kept.length ? old.hasOlder : page.hasOlder, hasNewer: false };
    },
    // A jump keeps its place; the newest messages may be asked for again.
    ...(at !== null ? { staleTime: Infinity } : {}),
  });

/** Add the page before the first message, or after the last one. */
export async function loadMore(queryClient: QueryClient, chatId: string, at: number | null, direction: 'older' | 'newer', beforeShown: () => void) {
  const key = messagesQuery(queryClient, chatId, at).queryKey;
  const now = queryClient.getQueryData<ChatMessages>(key);
  const edge = direction === 'older' ? now?.messages[0] : now?.messages.at(-1);
  if (!now || !edge) return;
  const page = await fetchMessages(chatId, direction === 'older' ? { before: edge.seq } : { after: edge.seq });
  if (page.messages.length) beforeShown();
  queryClient.setQueryData<ChatMessages>(key, (cur) =>
    !cur
      ? cur
      : direction === 'older'
        ? { ...cur, messages: merge(cur.messages, page.messages), hasOlder: page.hasOlder }
        : { ...cur, messages: merge(cur.messages, page.messages), hasNewer: page.hasNewer },
  );
}

function merge(a: ChatMessage[], b: ChatMessage[]): ChatMessage[] {
  const byId = new Map(a.map((m) => [m.id, m]));
  for (const m of b) byId.set(m.id, m);
  return [...byId.values()].sort((x, y) => x.seq - y.seq);
}

/**
 * Put new or changed messages everywhere this chat is loaded, wherever they fall in what's shown: two sent at
 * once can arrive in either order. Not those outside it, which would leave a gap.
 */
export function putMessages(queryClient: QueryClient, chatId: string, messages: ChatMessage[]) {
  queryClient.setQueriesData<ChatMessages>({ queryKey: chatKeys.messages(chatId) }, (cur) => {
    if (!cur) return cur;
    const from = cur.hasOlder ? (cur.messages[0]?.seq ?? 0) : 0;
    const to = cur.hasNewer ? (cur.messages.at(-1)?.seq ?? 0) : Infinity;
    const fits = messages.filter((m) => m.seq >= from && m.seq <= to);
    return fits.length ? { ...cur, messages: merge(cur.messages, fits) } : cur;
  });
}

export async function refreshMessage(queryClient: QueryClient, chatId: string, messageId: string) {
  if (!queryClient.getQueriesData({ queryKey: chatKeys.messages(chatId) }).length) return;
  const { messages } = await fetchMessages(chatId, { ids: [messageId] });
  putMessages(queryClient, chatId, messages);
}

/** Someone read up to `seq`. */
function putRead(queryClient: QueryClient, chatId: string, userId: string, seq: number, me: boolean) {
  queryClient.setQueryData<ChatDetail>(chatKeys.detail(chatId), (d) =>
    d && { ...d, lastReadSeq: me ? Math.max(d.lastReadSeq, seq) : d.lastReadSeq, members: d.members.map((m) => (m.id === userId ? { ...m, lastReadSeq: Math.max(m.lastReadSeq, seq) } : m)) },
  );
}

export async function markRead(queryClient: QueryClient, chatId: string, userId: string, seq: number) {
  await api(`/chats/${chatId}/read`, { method: 'POST', body: { seq } });
  putRead(queryClient, chatId, userId, seq, true);
  queryClient.setQueryData<ChatList>(chatKeys.list, (l) => l && { chats: l.chats.map((c) => (c.id === chatId ? { ...c, unread: 0, mentioned: false } : c)) });
  void queryClient.invalidateQueries({ queryKey: chatKeys.unread });
}

// ─── Sending ───

/** A message on its way, or one that didn't go. */
export interface PendingMessage {
  clientKey: string;
  body: string;
  records: ChatRecord[];
  mentions: ChatPerson[];
  replyTo: ChatMessage | null;
  createdAt: string;
  failed: string | null;
}

const NONE: PendingMessage[] = [];
export function usePending(chatId: string): PendingMessage[] {
  return useQuery<PendingMessage[]>({ queryKey: chatKeys.pending(chatId), queryFn: skipToken, gcTime: Infinity }).data ?? NONE;
}

/** What was written, as the server takes it. */
const written = (m: Omit<PendingMessage, 'failed'>) => ({
  body: m.body,
  records: m.records.map((r) => ({ type: r.type, id: r.id })),
  mentions: m.mentions.map((p) => p.id),
  replyToId: m.replyTo?.id ?? null,
  clientKey: m.clientKey,
});

export async function scheduleMessage(queryClient: QueryClient, chatId: string, m: Omit<PendingMessage, 'failed'>, sendAt: string) {
  const body: ChatSchedule = { ...written(m), sendAt };
  await api<ChatScheduled>(`/chats/${chatId}/scheduled`, { method: 'POST', body });
  void queryClient.invalidateQueries({ queryKey: chatKeys.scheduled(chatId) });
}

export function useSendMessage(chatId: string) {
  const queryClient = useQueryClient();
  const set = (fn: (list: PendingMessage[]) => PendingMessage[]) => queryClient.setQueryData<PendingMessage[]>(chatKeys.pending(chatId), (l) => fn(l ?? []));
  const drop = (clientKey: string) => set((l) => l.filter((p) => p.clientKey !== clientKey));
  const send = async (m: Omit<PendingMessage, 'failed'>) => {
    set((l) => [...l.filter((p) => p.clientKey !== m.clientKey), { ...m, failed: null }]);
    try {
      const body: ChatSend = written(m);
      const sent = await api<ChatMessage>(`/chats/${chatId}/messages`, { method: 'POST', body });
      putMessages(queryClient, chatId, [sent]);
      drop(m.clientKey);
      void queryClient.invalidateQueries({ queryKey: chatKeys.list });
      if (m.records.length) void queryClient.invalidateQueries({ queryKey: chatKeys.about });
    } catch (e) {
      set((l) => l.map((p) => (p.clientKey === m.clientKey ? { ...p, failed: (e as Error).message } : p)));
    }
  };
  return { send, drop };
}

// ─── Live updates ───

const TYPING_EVENT = 'vitalhis:chat-typing';
const RECONNECT_MS = 10_000;

/** The badge, and the one live connection. Used once, by the app shell. */
export function useChatLive() {
  const allowed = useCan('chat.use');
  const me = useSession().data?.user.id;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const known = useRef<number | null>(null);

  useEffect(() => {
    if (!allowed || !me) return;
    const refreshUnread = async (alert: boolean) => {
      const { chats } = await queryClient.fetchQuery({ ...unreadQuery, staleTime: 0 });
      const more = known.current !== null && chats > known.current;
      known.current = chats;
      // On the chat page the list itself shows it.
      if (alert && more && !window.location.pathname.startsWith('/chat')) {
        toast('New message in Team chat', { action: { label: 'Open', onClick: () => void navigate({ to: '/chat' }) } });
      }
    };
    const catchUp = () => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.list });
      void queryClient.invalidateQueries({ queryKey: [...chatKeys.all, 'messages'] });
      void queryClient.invalidateQueries({ queryKey: [...chatKeys.all, 'detail'] });
      void queryClient.invalidateQueries({ queryKey: [...chatKeys.all, 'scheduled'] });
      void refreshUnread(true).catch(() => {});
    };
    void refreshUnread(false).catch(() => {});

    let source: EventSource;
    let retry: number | undefined;
    let opened = false;
    /** The server closed this tab's connection for a newer tab's: it waits until someone looks at this one. */
    let paused = false;
    const resume = () => {
      if (!paused || document.hidden) return;
      paused = false;
      window.clearTimeout(retry);
      connect();
    };
    const connect = () => {
      source = new EventSource(`${API_BASE}/api/chats/events`, { withCredentials: true });
      source.onmessage = onMessage;
      source.addEventListener(CHAT_PAUSED_EVENT, () => {
        source.close();
        paused = true;
        // Still on screen, in a second window say: come back by itself, not at once.
        retry = window.setTimeout(resume, RECONNECT_MS);
      });
      // The browser reconnects by itself after a drop, but gives up on an error answer (the server restarting).
      source.onerror = () => {
        if (source.readyState === EventSource.CLOSED) retry = window.setTimeout(connect, RECONNECT_MS);
      };
    };
    const onMessage = (e: MessageEvent<string>) => {
      const event = JSON.parse(e.data) as ChatLiveEvent | { type: 'ready' } | { type: 'resync' };
      if (event.type === 'ready') {
        // After a dropped connection, whatever was said meanwhile was missed.
        if (opened) catchUp();
        opened = true;
      } else if (event.type === 'resync') {
        catchUp();
      } else if (event.type === 'message') {
        void refreshMessage(queryClient, event.chatId, event.messageId).catch(() => {});
        void queryClient.invalidateQueries({ queryKey: chatKeys.list });
        void queryClient.invalidateQueries({ queryKey: chatKeys.about });
        void refreshUnread(event.isNew && event.authorId !== me).catch(() => {});
      } else if (event.type === 'read') {
        putRead(queryClient, event.chatId, event.userId, event.seq, event.userId === me);
        // Read on another device.
        if (event.userId === me) {
          void queryClient.invalidateQueries({ queryKey: chatKeys.list });
          void refreshUnread(false).catch(() => {});
        }
      } else if (event.type === 'scheduled') {
        void queryClient.invalidateQueries({ queryKey: chatKeys.scheduled(event.chatId) });
      } else if (event.type === 'typing') {
        if (event.userId !== me) window.dispatchEvent(new CustomEvent(TYPING_EVENT, { detail: event }));
      } else {
        void queryClient.invalidateQueries({ queryKey: chatKeys.list });
        void queryClient.invalidateQueries({ queryKey: chatKeys.detail(event.chatId) });
      }
    };

    connect();
    document.addEventListener('visibilitychange', resume);

    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.clearTimeout(retry);
      source.close();
    };
  }, [allowed, me, queryClient, navigate]);
}

export function useUnreadChats(): number {
  const allowed = useCan('chat.use');
  return useQuery({ ...unreadQuery, enabled: allowed }).data?.chats ?? 0;
}

/** Calls back when someone else is typing in this chat. */
export function onTyping(chatId: string, fn: (userId: string) => void): () => void {
  const on = (e: Event) => {
    const d = (e as CustomEvent<{ chatId: string; userId: string }>).detail;
    if (d.chatId === chatId) fn(d.userId);
  };
  window.addEventListener(TYPING_EVENT, on);
  return () => window.removeEventListener(TYPING_EVENT, on);
}

// ─── Words ───

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const names = (people: ChatPerson[], me?: string) => people.map((p) => (p.id === me ? 'you' : p.name)).join(', ') || 'someone';

/** "Sam added Priya" */
export function eventText(event: ChatEvent, author: ChatPerson, me: string | undefined): string {
  const who = author.id === me ? 'You' : author.name;
  switch (event.type) {
    case 'created':
      return `${who} created the group`;
    case 'renamed':
      return `${who} renamed the group`;
    case 'added':
      return `${who} added ${names(event.people, me)}`;
    case 'removed':
      return `${who} removed ${names(event.people, me)}`;
    case 'left':
      return `${who} left the group`;
  }
}

/** The line under a chat's name in the list. */
export function lastLine(c: ChatSummary, me: string | undefined): string {
  const l = c.last;
  if (!l) return 'No messages yet';
  if (l.event) return eventText(l.event, l.author, me);
  const text = l.deleted ? 'Message deleted' : l.body || sharedText(l.recordTypes);
  if (l.author.id === me) return `You: ${text}`;
  return c.kind === 'group' ? `${firstName(l.author.name)}: ${text}` : text;
}

export const sharedText = (types: ChatRecord['type'][]) =>
  types.length === 1 ? `Shared ${types[0] === 'appointment' ? 'an' : 'a'} ${CHAT_RECORD_LABELS[types[0]!].toLowerCase()}` : `Shared ${types.length} records`;

/** A card in words, with only what this person sees of it. */
function cardInWords(r: ChatRecord): string {
  const kind = CHAT_RECORD_LABELS[r.type].toLowerCase();
  if (r.view.access === 'none') return `(Shared: ${kind} I can’t open)`;
  const { name, session: s } = r.view;
  if (!s) return `(Shared: ${kind} ${name})`;
  const when = `${longFmt.format(new Date(s.startAt))}, ${timeFmt.format(new Date(s.startAt))}${s.endAt ? ` to ${timeFmt.format(new Date(s.endAt))}` : ''}`;
  return `(Shared appointment: ${[name, when, s.serviceName, s.staffName && `with ${s.staffName}`, s.location, s.deleted ? 'deleted' : s.status?.label].filter(Boolean).join('; ')})`;
}

const ABOUT_REPLY_MAX = 1000;
/** Room for the name in front, within what the server takes. */
const ABOUT_MAX = AI_CHAT_MAX_ABOUT - 300;
/** A message in words, for asking the AI about it: its text, its cards, and what it replies to, which it may mean little without. */
export function messageInWords(m: ChatMessage): string {
  const q = m.replyTo && !m.replyTo.deleted ? m.replyTo : null;
  const answered = q && `(In reply to ${q.author.name}: ${[q.body.slice(0, ABOUT_REPLY_MAX), ...q.records.map(cardInWords)].filter(Boolean).join(' ')})`;
  return [m.body, ...m.records.map(cardInWords), answered].filter(Boolean).join('\n').slice(0, ABOUT_MAX);
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const longFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

const daysAgo = (d: Date) => {
  const now = new Date();
  return Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86_400_000);
};
/** Today: the time. This week: the day. Before: the date. */
export function shortWhen(iso: string): string {
  const d = new Date(iso);
  const days = daysAgo(d);
  return days <= 0 ? timeFmt.format(d) : days === 1 ? 'Yesterday' : days < 7 ? weekdayFmt.format(d) : dateFmt.format(d);
}
/** The heading between days in a conversation. */
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const days = daysAgo(d);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : longFmt.format(d);
}
