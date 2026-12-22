import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { MessageCircle, Search, Send } from 'lucide-react';
import { toast } from 'sonner';
import { CHAT_BODY_MAX, CHAT_RECORD_PERMISSION, type ChatAbout, type ChatDetail, type ChatMessage, type ChatRecord, type ChatRecordType, type ChatSend } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { chatKeys, chatListQuery, chatPeopleQuery, shortWhen } from '@/lib/chat';
import { useCan, useCanAny } from '@/lib/session';
import { cn, randomId } from '@/lib/utils';
import { ChatAvatar } from './chat-avatar';
import { CantOpenNote } from './composer';
import { CHAT_HELP } from './help';

/**
 * On an appointment, client or staff member: the chats where it was shared, and Share in chat.
 * `label` says what is being shared, e.g. the name.
 */
export function RecordChats({ type, id, label }: { type: ChatRecordType; id: string; label: string }) {
  const canChat = useCan('chat.use');
  const canOpen = useCanAny(CHAT_RECORD_PERMISSION[type]);
  const allowed = canChat && canOpen;
  const navigate = useNavigate();
  const [sharing, setSharing] = useState(false);
  const query = useQuery({ queryKey: [...chatKeys.about, type, id], queryFn: () => api<ChatAbout>(`/chats/about/${type}/${id}`), enabled: allowed });
  if (!allowed) return null;
  const shares = query.data?.shares ?? [];
  return (
    <section className="space-y-2" aria-label="Conversations">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <MessageCircle className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={CHAT_HELP.conversations}>Conversations</HelpTarget>
        </h3>
        <Button variant="outline" size="sm" onClick={() => setSharing(true)}>
          <Send aria-hidden="true" />
          Share in chat
        </Button>
      </div>
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : query.isPending ? (
        <Skeleton className="h-12 w-full" />
      ) : shares.length ? (
        <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border">
          {shares.map((s) => (
            <li key={s.messageId}>
              <button
                type="button"
                onClick={() => void navigate({ to: '/chat', search: { chat: s.chatId, at: s.seq } })}
                className="block w-full px-3 py-2 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-medium">{s.chatName}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{shortWhen(s.createdAt)}</span>
                </span>
                <span className="line-clamp-2 text-muted-foreground">
                  {s.author.name}
                  {s.body ? `: ${s.body}` : ' shared it'}
                </span>
                {s.replies > 0 && <span className="text-xs text-primary">{s.replies === 1 ? '1 reply' : `${s.replies} replies`}</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Not shared in any of your chats yet.</p>
      )}
      <ShareDialog type={type} id={id} label={label} open={sharing} onClose={() => setSharing(false)} />
    </section>
  );
}

type Target = { kind: 'chat' | 'person'; id: string; name: string; group: boolean };

function ShareDialog({ type, id, label, open, onClose }: { type: ChatRecordType; id: string; label: string; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="pr-6">Share in chat</DialogTitle>
          <DialogDescription className="truncate">{label}</DialogDescription>
        </DialogHeader>
        {open && <ShareBody type={type} id={id} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function ShareBody({ type, id, onClose }: { type: ChatRecordType; id: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const chats = useQuery(chatListQuery);
  const people = useQuery(chatPeopleQuery);
  const [search, setSearch] = useState('');
  const [to, setTo] = useState<Target | null>(null);
  const [text, setText] = useState('');
  // The same message if Send is pressed again after an error.
  const [clientKey] = useState(() => randomId());

  const list = chats.data?.chats ?? [];
  const withChat = new Set(list.map((c) => c.personId));
  const q = search.trim().toLowerCase();
  const targets: Target[] = [
    ...list.map((c): Target => ({ kind: 'chat', id: c.id, name: c.name, group: c.kind === 'group' })),
    ...(people.data?.people ?? []).filter((p) => !withChat.has(p.id)).map((p): Target => ({ kind: 'person', id: p.id, name: p.name, group: false })),
  ].filter((t) => t.name.toLowerCase().includes(q));

  const send = useMutation({
    mutationFn: async (t: Target) => {
      const chatId = t.kind === 'chat' ? t.id : (await api<ChatDetail>('/chats/direct', { method: 'POST', body: { userId: t.id } })).id;
      const body: ChatSend = { body: text.trim(), records: [{ type, id }], clientKey };
      return api<ChatMessage>(`/chats/${chatId}/messages`, { method: 'POST', body });
    },
    onSuccess: (m, t) => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.all });
      toast.success(`Shared with ${t.name}`, { action: { label: 'Open chat', onClick: () => void navigate({ to: '/chat', search: { chat: m.chatId } }) } });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const failed = chats.error ?? people.error;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (to) send.mutate(to);
      }}
    >
      <Label htmlFor="chat-share-to">
        <HelpTarget help={CHAT_HELP.shareTo}>Send to</HelpTarget>
      </Label>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input id="chat-share-to" type="search" value={search} onChange={(e) => { setSearch(e.target.value); setTo(null); }} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} placeholder="Search chats and people" className="pl-8" autoComplete="off" />
      </div>
      <div className="min-h-40 flex-1 overflow-y-auto">
        {failed ? (
          <ErrorState message={failed.message} onRetry={() => void Promise.all([chats.refetch(), people.refetch()])} />
        ) : chats.isPending || people.isPending ? (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="mb-2 h-11 w-full" />)
        ) : targets.length ? (
          targets.map((t) => {
            const on = to?.kind === t.kind && to.id === t.id;
            return (
              <button
                key={`${t.kind}:${t.id}`}
                type="button"
                aria-pressed={on}
                onClick={() => setTo(t)}
                className={cn('flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', on && 'bg-primary/10 hover:bg-primary/15')}
              >
                <ChatAvatar name={t.name} group={t.group} className="size-9" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{t.name}</span>
              </button>
            );
          })
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">{q ? 'No chat or person matches.' : 'There’s no one to message yet.'}</p>
        )}
      </div>
      {to && <CantOpenNote records={[{ type, id, view: { access: 'none' } } satisfies ChatRecord]} {...(to.kind === 'chat' ? { chatId: to.id } : { userId: to.id })} />}
      <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={CHAT_BODY_MAX} rows={2} placeholder="Add a message (optional)" aria-label="Add a message (optional)" className="resize-none" />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!to || send.isPending} className="min-w-0">
          <Send aria-hidden="true" />
          <span className="max-w-52 truncate">{to ? `Send to ${to.name}` : 'Send'}</span>
        </Button>
      </DialogFooter>
    </form>
  );
}
