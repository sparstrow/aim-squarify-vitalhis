import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Forward } from 'lucide-react';
import { toast } from 'sonner';
import type { ChatMessage, ChatSend } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { chatKeys } from '@/lib/chat';
import { randomId } from '@/lib/utils';
import { CantOpenNote } from './composer';
import { focusSearch } from './focus-search';
import { CHAT_HELP } from './help';
import { Quote } from './message-item';
import { sameTarget, TargetPicker, targetChatId, targetKey, type Target } from './targets';

/** Pass a message on to other chats or people. */
export function ForwardDialog({ message, onClose }: { message: ChatMessage | null; onClose: () => void }) {
  return (
    <Dialog open={!!message} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-md" onOpenAutoFocus={focusSearch}>
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={CHAT_HELP.forward}>Forward message</HelpTarget>
          </DialogTitle>
          <DialogDescription>Pick one or more chats or people.</DialogDescription>
        </DialogHeader>
        {message && <Body key={message.id} message={message} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function Body({ message, onClose }: { message: ChatMessage; onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [to, setTo] = useState<Target[]>([]);
  // The same message to someone if Forward is pressed again after an error.
  const keys = useRef(new Map<string, string>());
  const cards = message.records.filter((r) => r.view.access === 'full' && !r.view.session?.deleted);
  const leftOut = message.records.length - cards.length;
  const nothing = !message.body && !cards.length;

  const forward = useMutation({
    mutationFn: async (targets: Target[]) => {
      const failed: { target: Target; error: Error }[] = [];
      let chatId = '';
      for (const target of targets) {
        const key = targetKey(target);
        if (!keys.current.has(key)) keys.current.set(key, randomId());
        try {
          chatId = await targetChatId(target);
          await api<ChatMessage>(`/chats/${chatId}/messages`, { method: 'POST', body: { forwardOfId: message.id, clientKey: keys.current.get(key)! } satisfies ChatSend });
        } catch (error) {
          failed.push({ target, error: error as Error });
        }
      }
      return { failed, chatId };
    },
    onSuccess: ({ failed, chatId }, targets) => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.list });
      void queryClient.invalidateQueries({ queryKey: chatKeys.about });
      if (failed.length) {
        // What went through isn't sent again: only the ones that failed stay picked.
        setTo(failed.map((f) => f.target));
        toast.error(`Not sent to ${failed.map((f) => f.target.name).join(', ')}. ${failed[0]!.error.message}`);
        return;
      }
      toast.success(targets.length === 1 ? `Forwarded to ${targets[0]!.name}` : `Forwarded to ${targets.length} chats`, {
        ...(targets.length === 1 ? { action: { label: 'Open chat', onClick: () => void navigate({ to: '/chat', search: { chat: chatId } }) } } : {}),
      });
      onClose();
    },
  });

  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (to.length && !nothing) forward.mutate(to);
      }}
    >
      <Quote author={message.author.name} body={message.body} records={cards} className="shrink-0 bg-muted" />
      {leftOut > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{nothing ? 'You can’t open what was shared in this message, so you can’t forward it.' : 'A card you can’t open isn’t sent along.'}</p>}
      <Label htmlFor="chat-forward-to">
        <HelpTarget help={CHAT_HELP.shareTo}>Forward to</HelpTarget>
      </Label>
      <TargetPicker id="chat-forward-to" multiple selected={to} onToggle={(t) => setTo((l) => (l.some((x) => sameTarget(x, t)) ? l.filter((x) => !sameTarget(x, t)) : [...l, t]))} />
      {to.length > 0 && (
        <div className="max-h-28 shrink-0 space-y-1 overflow-x-hidden overflow-y-auto">
          <p className="text-xs [overflow-wrap:anywhere] text-muted-foreground">To: {to.map((t) => t.name).join(', ')}</p>
          {cards.length > 0 && to.map((t) => <CantOpenNote key={targetKey(t)} records={cards} {...(t.kind === 'chat' ? { chatId: t.id } : { userId: t.id })} />)}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!to.length || nothing || forward.isPending}>
          <Forward aria-hidden="true" />
          {forward.isPending ? 'Forwarding…' : to.length > 1 ? `Forward to ${to.length}` : 'Forward'}
        </Button>
      </DialogFooter>
    </form>
  );
}
