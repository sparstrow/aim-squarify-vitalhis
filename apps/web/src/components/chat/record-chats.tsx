import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { MessageCircle, Send } from 'lucide-react';
import { toast } from 'sonner';
import { CHAT_BODY_MAX, CHAT_RECORD_PERMISSION, type ChatAbout, type ChatMessage, type ChatRecord, type ChatRecordType, type ChatSend } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { chatKeys, shortWhen } from '@/lib/chat';
import { useCan, useCanAny } from '@/lib/session';
import { cn, randomId } from '@/lib/utils';
import { CantOpenNote } from './composer';
import { focusSearch } from './focus-search';
import { CHAT_HELP } from './help';
import { TargetPicker, targetChatId, type Target } from './targets';

/** The chats where a record was shared, for whoever may see them; `allowed` false = show nothing. */
export function useRecordChats(type: ChatRecordType, id: string) {
  const canChat = useCan('chat.use');
  const canOpen = useCanAny(CHAT_RECORD_PERMISSION[type]);
  const allowed = canChat && canOpen;
  const query = useQuery({ queryKey: [...chatKeys.about, type, id], queryFn: () => api<ChatAbout>(`/chats/about/${type}/${id}`), enabled: allowed });
  return { allowed, query };
}

/**
 * On an appointment, client or staff member: the chats where it was shared, and Share in chat.
 * `label` says what is being shared, e.g. the name. `full`: on a tab of its own, so the list isn't cut short.
 */
export function RecordChats({ type, id, label, full }: { type: ChatRecordType; id: string; label: string; full?: boolean }) {
  const { allowed, query } = useRecordChats(type, id);
  const navigate = useNavigate();
  const [sharing, setSharing] = useState(false);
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
        <ul className={cn('divide-y rounded-lg border', !full && 'max-h-72 overflow-y-auto')}>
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

function ShareDialog({ type, id, label, open, onClose }: { type: ChatRecordType; id: string; label: string; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-md" onOpenAutoFocus={focusSearch}>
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
  const [to, setTo] = useState<Target | null>(null);
  const [text, setText] = useState('');
  // The same message if Send is pressed again after an error.
  const [clientKey] = useState(() => randomId());

  const send = useMutation({
    mutationFn: async (t: Target) => {
      const chatId = await targetChatId(t);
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
      <TargetPicker id="chat-share-to" selected={to ? [to] : []} onToggle={setTo} onSearch={() => setTo(null)} />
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
