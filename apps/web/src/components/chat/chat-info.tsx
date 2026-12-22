import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { LogOut, MoreHorizontal, Pencil, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { CHAT_NAME_MAX, type ChatDetail, type ChatPerson } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { chatKeys } from '@/lib/chat';
import { useSession } from '@/lib/session';
import { ChatAvatar } from './chat-avatar';
import { CHAT_HELP } from './help';
import { PeoplePicker } from './people-picker';

type Member = ChatDetail['members'][number];

/** Who is in the chat, and what can be changed about it. */
export function ChatInfoSheet({ chat, open, onClose, onLeft }: { chat: ChatDetail; open: boolean; onClose: () => void; onLeft: () => void }) {
  const me = useSession().data?.user.id;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState<ChatPerson[] | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const group = chat.kind === 'group';
  const manages = group && chat.isAdmin;
  const put = (d: ChatDetail) => {
    queryClient.setQueryData(chatKeys.detail(chat.id), d);
    void queryClient.invalidateQueries({ queryKey: chatKeys.list });
  };
  const onError = (e: Error) => toast.error(e.message);

  const rename = useMutation({
    mutationFn: (name: string) => api<ChatDetail>(`/chats/${chat.id}`, { method: 'PATCH', body: { name } }),
    onSuccess: (d) => {
      put(d);
      setRenaming(null);
    },
    onError,
  });
  const add = useMutation({
    mutationFn: (people: ChatPerson[]) => api<ChatDetail>(`/chats/${chat.id}/members`, { method: 'POST', body: { userIds: people.map((p) => p.id) } }),
    onSuccess: (d) => {
      put(d);
      setAdding(null);
    },
    onError,
  });
  const admin = useMutation({
    mutationFn: ({ m, isAdmin }: { m: Member; isAdmin: boolean }) => api<ChatDetail>(`/chats/${chat.id}/members/${m.id}`, { method: 'PATCH', body: { isAdmin } }),
    onSuccess: put,
    onError,
  });
  const remove = useMutation({
    mutationFn: (m: Member) => api(`/chats/${chat.id}/members/${m.id}`, { method: 'DELETE' }),
    onSuccess: (_, m) => {
      setRemoving(null);
      void queryClient.invalidateQueries({ queryKey: chatKeys.list });
      if (m.id === me) {
        queryClient.removeQueries({ queryKey: chatKeys.messages(chat.id) });
        onClose();
        onLeft();
      } else void queryClient.invalidateQueries({ queryKey: chatKeys.detail(chat.id) });
    },
    onError,
  });
  const mute = useMutation({
    mutationFn: (muted: boolean) => api(`/chats/${chat.id}/mute`, { method: 'PUT', body: { muted } }),
    onSuccess: (_, muted) => {
      put({ ...chat, muted });
      void queryClient.invalidateQueries({ queryKey: chatKeys.unread });
    },
    onError,
  });
  const message = useMutation({
    mutationFn: (m: Member) => api<ChatDetail>('/chats/direct', { method: 'POST', body: { userId: m.id } }),
    onSuccess: (d) => {
      queryClient.setQueryData(chatKeys.detail(d.id), d);
      onClose();
      void navigate({ to: '/chat', search: { chat: d.id } });
    },
    onError,
  });

  return (
    <>
      <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
        <SheetContent className="gap-0 overflow-y-auto">
          <SheetHeader className="items-center gap-2 border-b pb-4 text-center">
            <ChatAvatar name={chat.name} group={group} className="size-16 text-xl" />
            <SheetTitle className="flex max-w-full items-center gap-1">
              <span className="truncate">{chat.name}</span>
              {manages && (
                <Button variant="ghost" size="icon" className="size-8 shrink-0" onClick={() => setRenaming(chat.name)} aria-label="Rename group">
                  <Pencil />
                </Button>
              )}
            </SheetTitle>
            <SheetDescription>{group ? `Group · ${chat.members.length} ${chat.members.length === 1 ? 'person' : 'people'}` : 'Direct message'}</SheetDescription>
          </SheetHeader>
          <div className="space-y-5 p-4">
            {chat.isMember && (
              <div className="flex items-center justify-between gap-3">
                <HelpTarget help={CHAT_HELP.mute}>
                  <Label htmlFor="chat-mute">Mute this chat</Label>
                </HelpTarget>
                <Switch id="chat-mute" checked={chat.muted} disabled={mute.isPending} onCheckedChange={(v) => mute.mutate(v)} />
              </div>
            )}
            <section className="space-y-2">
              <div className="flex min-h-8 items-center justify-between">
                <h3 className="text-sm font-semibold">
                  <HelpTarget help={CHAT_HELP.members}>People</HelpTarget>
                </h3>
                {manages && (
                  <Button variant="outline" size="sm" onClick={() => setAdding([])}>
                    <UserPlus aria-hidden="true" />
                    Add people
                  </Button>
                )}
              </div>
              <ul>
                {chat.members.map((m) => (
                  <li key={m.id} className="flex items-center gap-3 py-1.5">
                    <ChatAvatar name={m.name} className="size-9" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{m.id === me ? 'You' : m.name}</span>
                      {!m.active && <span className="block text-xs text-muted-foreground">Account turned off</span>}
                    </span>
                    {m.isAdmin && <Badge variant="secondary">Admin</Badge>}
                    {group && chat.isMember && m.id !== me && (m.active || manages) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-8" aria-label={`Options for ${m.name}`}>
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {m.active && <DropdownMenuItem onSelect={() => message.mutate(m)}>Message</DropdownMenuItem>}
                          {manages && <DropdownMenuItem onSelect={() => admin.mutate({ m, isAdmin: !m.isAdmin })}>{m.isAdmin ? 'Remove as admin' : 'Make admin'}</DropdownMenuItem>}
                          {manages && (
                            <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(m)}>
                              Remove from group
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </li>
                ))}
              </ul>
            </section>
            {group && chat.isMember && (
              <Button variant="outline" className="w-full text-destructive hover:text-destructive" onClick={() => setRemoving(chat.members.find((m) => m.id === me) ?? null)}>
                <LogOut aria-hidden="true" />
                Leave group
              </Button>
            )}
            <p className="text-xs text-muted-foreground">Messages are kept by the clinic as part of its records.</p>
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={renaming !== null} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent className="sm:max-w-md">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (renaming?.trim()) rename.mutate(renaming.trim());
            }}
          >
            <DialogHeader>
              <DialogTitle>Rename group</DialogTitle>
              <DialogDescription>Everyone in the group sees the new name.</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="chat-rename">
                <HelpTarget help={CHAT_HELP.groupName}>Group name</HelpTarget>
              </Label>
              <Input id="chat-rename" value={renaming ?? ''} maxLength={CHAT_NAME_MAX} onChange={(e) => setRenaming(e.target.value)} autoComplete="off" />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!renaming?.trim() || rename.isPending}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={adding !== null} onOpenChange={(o) => !o && setAdding(null)}>
        <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add people</DialogTitle>
            <DialogDescription>They’ll see messages from now on, not earlier ones.</DialogDescription>
          </DialogHeader>
          {adding && (
            <PeoplePicker picked={adding} exclude={chat.members.map((m) => m.id)} onPick={(p) => setAdding((l) => (l!.some((x) => x.id === p.id) ? l!.filter((x) => x.id !== p.id) : [...l!, p]))} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdding(null)}>
              Cancel
            </Button>
            <Button disabled={!adding?.length || add.isPending} onClick={() => adding && add.mutate(adding)}>
              Add{adding?.length ? ` ${adding.length}` : ''}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{removing?.id === me ? 'Leave this group?' : `Remove ${removing?.name} from the group?`}</DialogTitle>
            <DialogDescription>{removing?.id === me ? 'You won’t be able to see its messages any more. An admin can add you again.' : 'They won’t be able to see its messages any more.'}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={remove.isPending} onClick={() => removing && remove.mutate(removing)}>
              {removing?.id === me ? 'Leave' : 'Remove'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
