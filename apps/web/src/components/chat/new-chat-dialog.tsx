import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import { toast } from 'sonner';
import { CHAT_NAME_MAX, type ChatDetail, type ChatPerson } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { chatKeys } from '@/lib/chat';
import { useCan } from '@/lib/session';
import { CHAT_HELP } from './help';
import { PeoplePicker } from './people-picker';

/** Message someone, or start a group. */
export function NewChatDialog({ open, onClose, onOpened }: { open: boolean; onClose: () => void; onOpened: (chatId: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-md">{open && <Body onOpened={onOpened} />}</DialogContent>
    </Dialog>
  );
}

function Body({ onOpened }: { onOpened: (chatId: string) => void }) {
  const queryClient = useQueryClient();
  const canGroup = useCan('chat.create_groups');
  const [group, setGroup] = useState(false);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<ChatPerson[]>([]);
  const done = {
    onSuccess: (chat: ChatDetail) => {
      queryClient.setQueryData(chatKeys.detail(chat.id), chat);
      void queryClient.invalidateQueries({ queryKey: chatKeys.list });
      onOpened(chat.id);
    },
    onError: (e: Error) => toast.error(e.message),
  };
  const direct = useMutation({ mutationFn: (p: ChatPerson) => api<ChatDetail>('/chats/direct', { method: 'POST', body: { userId: p.id } }), ...done });
  const create = useMutation({ mutationFn: () => api<ChatDetail>('/chats', { method: 'POST', body: { name: name.trim(), userIds: picked.map((p) => p.id) } }), ...done });

  if (!group) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>New chat</DialogTitle>
          <DialogDescription>Pick someone to message{canGroup ? ', or start a group' : ''}.</DialogDescription>
        </DialogHeader>
        {canGroup && (
          <Button variant="outline" className="justify-start" onClick={() => setGroup(true)}>
            <Users aria-hidden="true" />
            New group
          </Button>
        )}
        <PeoplePicker onPick={(p) => !direct.isPending && direct.mutate(p)} autoFocus />
      </>
    );
  }
  const toggle = (p: ChatPerson) => setPicked((l) => (l.some((x) => x.id === p.id) ? l.filter((x) => x.id !== p.id) : [...l, p]));
  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <DialogHeader>
        <DialogTitle>New group</DialogTitle>
        <DialogDescription>{picked.length ? `${picked.length} picked: ${picked.map((p) => p.name).join(', ')}` : 'Name it, then pick who’s in it.'}</DialogDescription>
      </DialogHeader>
      <div className="space-y-1.5">
        <Label htmlFor="chat-group-name">
          <HelpTarget help={CHAT_HELP.groupName}>Group name</HelpTarget>
        </Label>
        <Input id="chat-group-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={CHAT_NAME_MAX} placeholder="Scheduling team" autoFocus autoComplete="off" />
      </div>
      <PeoplePicker onPick={toggle} picked={picked} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => setGroup(false)}>
          Back
        </Button>
        <Button type="submit" disabled={!name.trim() || !picked.length || create.isPending}>
          Create group
        </Button>
      </DialogFooter>
    </form>
  );
}
