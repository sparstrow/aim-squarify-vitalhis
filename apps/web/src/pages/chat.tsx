import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, AtSign, BellOff, MessagesSquare, Pin, Search, SquarePen, X } from 'lucide-react';
import type { ChatMessage, ChatRecord, ChatSearchResults } from '@vitalhis/shared';
import { AppointmentDetailsPane, AppointmentEditSheet } from '@/components/appointment-panel';
import { AiAvatar, AiChatView } from '@/components/chat/ai-chat-view';
import { AlertsButton } from '@/components/chat/alerts-button';
import { ChatAvatar } from '@/components/chat/chat-avatar';
import { Conversation } from '@/components/chat/conversation';
import { CHAT_HELP } from '@/components/chat/help';
import { NewChatDialog } from '@/components/chat/new-chat-dialog';
import { HelpTarget } from '@/components/help/help-target';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAsk, useCanAsk } from '@/lib/ai-chat';
import { api } from '@/lib/api';
import { chatAllQuery, chatListQuery, lastLine, messageInWords, shortWhen } from '@/lib/chat';
import { useOpenClientProfile } from '@/lib/client-profile';
import { useCan, useSession } from '@/lib/session';
import { useTabTitle } from '@/lib/tab-title';
import { useFlip } from '@/lib/use-flip';
import { cn } from '@/lib/utils';

const route = getRouteApi('/app/chat');

/** Team chat: the list on the left and the open chat beside it; on a phone, one at a time. */
export function ChatPage() {
  const allowed = useCan('chat.use');
  if (!allowed) return <NoAccess />;
  return <Chat />;
}

function Chat() {
  const { chat, at, ai } = route.useSearch();
  const canAsk = useCanAsk();
  const { setAbout } = useAsk();
  const asking = !!ai && canAsk && !chat;
  const showing = !!chat || asking;
  const navigate = useNavigate();
  const openClient = useOpenClientProfile();
  const [starting, setStarting] = useState(false);
  /** Searching inside one chat, from its header. */
  const [within, setWithin] = useState<string | null>(null);
  const [session, setSession] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  // Going to another chat or message (from the open appointment's Conversations, say) shows it, not the details over it.
  useEffect(() => setSession(null), [chat, at]);
  useEffect(() => setWithin(null), [chat]);

  const open = (id: string | undefined, seq?: number | null) => {
    void navigate({ to: '/chat', search: { ...(id ? { chat: id } : {}), ...(seq ? { at: seq } : {}) } });
  };
  const openAi = () => void navigate({ to: '/chat', search: { ai: true } });
  const askAbout = (m: ChatMessage) => {
    setAbout({ from: m.author.name, text: messageInWords(m) });
    openAi();
  };
  const openRecord = (r: ChatRecord) => {
    if (r.type === 'appointment') setSession(r.id);
    else if (r.type === 'client') openClient(r.id);
    else void navigate({ to: '/staff/$staffId', params: { staffId: r.id } });
  };

  return (
    // contain:size: the page takes the space on screen, and only the list and the messages scroll.
    <div className="-m-3 flex min-h-0 flex-1 overflow-hidden [contain:size] md:-mx-5 md:-my-5">
      <aside className={cn('flex min-h-0 w-full flex-col border-r max-md:animate-in max-md:fade-in-0 max-md:slide-in-from-left-6 max-md:duration-(--dur-slow) max-md:ease-(--ease-standard) md:w-80 md:shrink-0', showing && within === null && 'max-md:hidden', session && 'lg:max-xl:hidden')} aria-label="Chats">
        {within !== null && chat ? (
          <SearchInChat key={within} chatId={within} onClose={() => setWithin(null)} onOpen={(seq) => { setWithin(null); open(within, seq); }} />
        ) : (
          <ChatList selected={chat} aiOpen={asking} onOpen={open} onOpenAi={canAsk ? openAi : undefined} onNew={() => setStarting(true)} />
        )}
      </aside>
      <section className={cn('flex min-h-0 min-w-0 flex-1 flex-col max-md:animate-in max-md:fade-in-0 max-md:slide-in-from-right-10 max-md:duration-(--dur-slow) max-md:ease-(--ease-standard)', (!showing || within !== null) && 'max-md:hidden')} aria-label="Conversation">
        {chat ? (
          <Conversation chatId={chat} at={at ?? null} onJump={(seq) => open(chat, seq)} onBack={() => open(undefined)} onSearch={() => setWithin(chat)} onLeft={() => open(undefined)} onOpenRecord={openRecord} onAsk={canAsk ? askAbout : undefined} />
        ) : asking ? (
          <AiChatView onBack={() => open(undefined)} onOpenAppointment={setSession} />
        ) : (
          <NothingOpen onNew={() => setStarting(true)} />
        )}
      </section>
      {session && (
        <div className="lg:flex lg:min-h-0 lg:border-l lg:p-3">
          <AppointmentDetailsPane key={session} id={session} onClose={() => setSession(null)} onEdit={() => setEditing(session)} onOpen={setSession} />
        </div>
      )}
      {/* A therapist change replaces the session: its old details are gone, so the pane closes. */}
      <AppointmentEditSheet id={editing} open={!!editing} onClose={() => setEditing(null)} onReplaced={(oldId) => oldId === session && setSession(null)} />
      <NewChatDialog
        open={starting}
        onClose={() => setStarting(false)}
        onOpened={(id) => {
          setStarting(false);
          open(id);
        }}
      />
    </div>
  );
}

function NothingOpen({ onNew }: { onNew: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <MessagesSquare className="size-10 text-muted-foreground" aria-hidden="true" />
      <p className="max-w-sm text-sm text-muted-foreground">Pick a chat, or start one. Share the exact appointment, client or staff member you mean, so nobody has to guess.</p>
      <Button onClick={onNew}>
        <SquarePen aria-hidden="true" />
        New chat
      </Button>
    </div>
  );
}

function ChatList({ selected, aiOpen, onOpen, onOpenAi, onNew }: { selected: string | undefined; aiOpen: boolean; /** Left out when the person can't use the AI. */ onOpenAi?: () => void; onOpen: (id: string, seq?: number) => void; onNew: () => void }) {
  useTabTitle(selected || aiOpen ? undefined : 'Team chat');
  const rows = useRef<HTMLUListElement>(null);
  const me = useSession().data?.user.id;
  const readsAll = useCan('chat.read_all');
  const [tab, setTab] = useState<'mine' | 'all'>('mine');
  const [search, setSearch] = useState('');
  const words = useDeferredValue(search.trim());
  const list = useQuery(chatListQuery);
  const q = search.trim().toLowerCase();
  const chats = (list.data?.chats ?? []).filter((c) => c.name.toLowerCase().includes(q));
  useFlip(rows, q ? '' : chats.map((c) => c.id).join());

  return (
    <>
      <div className="shrink-0 space-y-3 border-b p-3">
        <div className="flex items-center gap-1">
          <h1 className="mr-auto text-xl font-semibold tracking-tight">
            <HelpTarget help={CHAT_HELP.page}>Team chat</HelpTarget>
          </h1>
          <AlertsButton />
          <Button size="sm" onClick={onNew}>
            <SquarePen aria-hidden="true" />
            New chat
          </Button>
        </div>
        {readsAll && (
          <div className="flex items-center gap-1">
            <div className="grid flex-1 grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Which chats">
              {(['mine', 'all'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tab === t}
                  onClick={() => setTab(t)}
                  className={cn('rounded-md px-2 py-1 text-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', tab === t && 'bg-background font-medium text-foreground shadow-xs')}
                >
                  {t === 'mine' ? 'My chats' : 'All chats'}
                </button>
              ))}
            </div>
            <HelpTarget help={CHAT_HELP.allChats}>
              <span className="sr-only">All chats</span>
            </HelpTarget>
          </div>
        )}
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tab === 'mine' ? 'Search chats and messages' : 'Search by name'} aria-label="Search" className="pl-8" autoComplete="off" />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {tab === 'all' && readsAll ? (
          <EveryChat search={q} selected={selected} onOpen={onOpen} />
        ) : (
          <>
            {onOpenAi && 'vitalhis ai'.includes(q) && (
              <div className="mb-1 border-b pb-1">
                <Row selected={aiOpen} onClick={onOpenAi}>
                  <AiAvatar />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">VitalHIS AI</span>
                    <span className="block truncate text-sm text-muted-foreground">Ask about clients, staff or sessions</span>
                  </span>
                  <Pin className="size-3.5 shrink-0 text-muted-foreground" role="img" aria-label="Pinned" />
                </Row>
              </div>
            )}
            {list.isError && !list.data ? (
              <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />
            ) : list.isPending ? (
              <ListSkeleton />
            ) : !list.data.chats.length && !q ? (
              <EmptyState icon={<MessagesSquare />} title="No chats yet" action={<Button size="sm" onClick={onNew}>New chat</Button>}>
                Message someone or start a group.
              </EmptyState>
            ) : (
              <>
                <ul ref={rows} className="space-y-0.5">
                  {chats.map((c) => (
                    <li key={c.id} data-flip={c.id}>
                      <Row selected={c.id === selected} onClick={() => onOpen(c.id)}>
                        <ChatAvatar name={c.name} group={c.kind === 'group'} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className={cn('truncate text-sm', c.unread ? 'font-semibold' : 'font-medium')}>{c.name}</span>
                            {c.lastMessageAt && <span className={cn('shrink-0 text-xs', c.unread && !c.muted ? 'font-medium text-primary' : 'text-muted-foreground')}>{shortWhen(c.lastMessageAt)}</span>}
                          </span>
                          <span className="flex items-center gap-1.5">
                            <span className={cn('min-w-0 flex-1 truncate text-sm', c.unread ? 'text-foreground' : 'text-muted-foreground')}>{lastLine(c, me)}</span>
                            {c.muted && <BellOff className="size-3.5 shrink-0 text-muted-foreground" role="img" aria-label="Muted" />}
                            {c.mentioned && <AtSign className="size-4 shrink-0 text-primary" role="img" aria-label="Mentions you" />}
                            {c.unread > 0 && (
                              <span className={cn('min-w-5 shrink-0 rounded-full px-1.5 text-center text-[11px] leading-5 font-semibold tabular-nums', 'animate-in zoom-in-50 fade-in-0 duration-(--dur-base)', c.muted ? 'bg-muted-foreground/20' : 'bg-primary text-primary-foreground')} aria-label={`${c.unread} unread`}>
                                {c.unread > 99 ? '99+' : c.unread}
                              </span>
                            )}
                          </span>
                        </span>
                      </Row>
                    </li>
                  ))}
                </ul>
                {words.length >= 2 ? <FoundMessages search={words} onOpen={onOpen} /> : q && !chats.length && <p className="py-8 text-center text-sm text-muted-foreground">No chat with that name.</p>}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

function Row({ selected, onClick, children }: { selected?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={selected ? 'true' : undefined}
      className={cn('flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', selected && 'bg-primary/10 hover:bg-primary/10')}
    >
      {children}
    </button>
  );
}

const ListSkeleton = () => (
  <div className="space-y-3 p-2" aria-label="Loading">
    {Array.from({ length: 6 }, (_, i) => (
      <div key={i} className="flex items-center gap-3">
        <Skeleton className="size-10 rounded-full" />
        <div className="flex-1 space-y-1.5">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-full" />
        </div>
      </div>
    ))}
  </div>
);

/** For an owner: every chat in the clinic, to read. */
function EveryChat({ search, selected, onOpen }: { search: string; selected: string | undefined; onOpen: (id: string) => void }) {
  const query = useQuery(chatAllQuery);
  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  if (query.isPending) return <ListSkeleton />;
  const chats = query.data.chats.filter((c) => c.name.toLowerCase().includes(search));
  if (!chats.length) return <p className="py-8 text-center text-sm text-muted-foreground">{search ? 'No chat with that name.' : 'No chats yet.'}</p>;
  return (
    <ul className="space-y-0.5">
      {chats.map((c) => (
        <li key={c.id}>
          <Row selected={c.id === selected} onClick={() => onOpen(c.id)}>
            <ChatAvatar name={c.name} group={c.kind === 'group'} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-medium">{c.name}</span>
                {c.lastMessageAt && <span className="shrink-0 text-xs text-muted-foreground">{shortWhen(c.lastMessageAt)}</span>}
              </span>
              <span className="block truncate text-sm text-muted-foreground">
                {c.members} {c.members === 1 ? 'person' : 'people'} · {c.messages} {c.messages === 1 ? 'message' : 'messages'}
              </span>
            </span>
          </Row>
        </li>
      ))}
    </ul>
  );
}

function SearchInChat({ chatId, onClose, onOpen }: { chatId: string; onClose: () => void; onOpen: (seq: number) => void }) {
  const [search, setSearch] = useState('');
  const words = useDeferredValue(search.trim());
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b p-3">
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close search">
          <ArrowLeft className="md:hidden" />
          <X className="max-md:hidden" />
        </Button>
        <Input ref={box} type="search" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onClose()} placeholder="Search in this chat" aria-label="Search in this chat" autoComplete="off" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {words.length >= 2 ? <FoundMessages search={words} chatId={chatId} onOpen={(_, seq) => onOpen(seq)} /> : <p className="py-8 text-center text-sm text-muted-foreground">Type at least two letters.</p>}
      </div>
    </>
  );
}

function FoundMessages({ search, chatId, onOpen }: { search: string; chatId?: string; onOpen: (chatId: string, seq: number) => void }) {
  const query = useQuery({
    queryKey: ['chats', 'search', chatId ?? null, search],
    queryFn: () => api<ChatSearchResults>('/chats/search', { method: 'POST', body: { search, ...(chatId ? { chatId } : {}) } }),
    placeholderData: keepPreviousData,
  });
  const results = query.data?.results ?? [];
  return (
    <section className="mt-2" aria-label="Messages found">
      {!chatId && <h2 className="px-2 py-1 text-xs font-medium text-muted-foreground">Messages</h2>}
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : query.isPending ? (
        <ListSkeleton />
      ) : results.length ? (
        <ul>
          {results.map((r) => (
            <li key={r.messageId}>
              <Row onClick={() => onOpen(r.chatId, r.seq)}>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium">{chatId ? r.author.name : r.chatName}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{shortWhen(r.createdAt)}</span>
                  </span>
                  <span className="line-clamp-2 text-muted-foreground">
                    {!chatId && `${r.author.name}: `}
                    <Found text={r.body} words={search} />
                  </span>
                </span>
              </Row>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-muted-foreground">No messages match.</p>
      )}
    </section>
  );
}

/** A piece of the message around the words, with them marked. */
function Found({ text, words }: { text: string; words: string }) {
  const i = text.toLowerCase().indexOf(words.toLowerCase());
  if (i < 0) return text;
  const from = Math.max(0, i - 30);
  return (
    <>
      {from > 0 && '…'}
      {text.slice(from, i)}
      <mark className="rounded-sm bg-primary/20 text-foreground">{text.slice(i, i + words.length)}</mark>
      {text.slice(i + words.length)}
    </>
  );
}
