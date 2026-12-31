import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Copy, MoreHorizontal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { CHAT_SCHEDULE_MAX_DAYS, type ChatScheduled } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { ErrorState } from '@/components/states';
import { TimeField } from '@/components/time-field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { chatKeys, chatScheduledQuery } from '@/lib/chat';
import { addDays, toInputDate } from '@/lib/date-ranges';
import { formatWhen } from '@/lib/format';
import { cn, copyText } from '@/lib/utils';
import { CHAT_HELP } from './help';
import { bubble, MessageText, Quote } from './message-item';
import { RecordCard } from './record-card';

/** Offered first: the next morning. */
const FIRST_TIME = '09:00';

/** When to send what's in the message box. `onSchedule` rejects when it wasn't saved, and the dialog stays. */
export function ScheduleDialog({ open, onClose, onSchedule }: { open: boolean; onClose: () => void; onSchedule: (sendAt: string) => Promise<void> }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <HelpTarget help={CHAT_HELP.schedule}>
            <DialogTitle>Schedule message</DialogTitle>
          </HelpTarget>
          <DialogDescription className="sr-only">Pick when to send it.</DialogDescription>
        </DialogHeader>
        <ScheduleForm onClose={onClose} onSchedule={onSchedule} />
      </DialogContent>
    </Dialog>
  );
}

function ScheduleForm({ onClose, onSchedule }: { onClose: () => void; onSchedule: (sendAt: string) => Promise<void> }) {
  const ids = useId();
  const [date, setDate] = useState(() => toInputDate(addDays(new Date(), 1)));
  const [time, setTime] = useState(FIRST_TIME);
  const save = useMutation({ mutationFn: onSchedule, onSuccess: onClose });
  const at = date && time ? new Date(`${date}T${time}`) : null;
  const passed = !!at && at.getTime() <= Date.now();
  const error = passed ? 'Pick a time that hasn’t passed yet.' : save.error?.message;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (at && !passed && !save.isPending) save.mutate(at.toISOString());
  };
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${ids}-date`}>Date</Label>
          <Input id={`${ids}-date`} type="date" className="dark:scheme-dark" value={date} min={toInputDate(new Date())} max={toInputDate(addDays(new Date(), CHAT_SCHEDULE_MAX_DAYS))} onChange={(e) => setDate(e.target.value)} aria-invalid={passed || undefined} aria-describedby={error ? `${ids}-error` : undefined} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${ids}-time`}>Time</Label>
          <TimeField id={`${ids}-time`} value={time} onChange={setTime} stepMinutes={1} aria-invalid={passed} aria-describedby={error ? `${ids}-error` : undefined} />
        </div>
      </div>
      {error && (
        <p id={`${ids}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!at || passed || save.isPending}>
          Schedule
        </Button>
      </DialogFooter>
    </form>
  );
}

/** At the end of the conversation, when the person has something waiting in it. */
export function ScheduledLine({ chatId, onOpen }: { chatId: string; onOpen: () => void }) {
  const count = useQuery(chatScheduledQuery(chatId)).data?.scheduled.length ?? 0;
  if (!count) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mx-auto my-3 flex items-center gap-1.5 rounded-full bg-background px-3 py-1.5 text-xs text-muted-foreground shadow-xs transition-colors duration-(--dur-fast) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Clock className="size-3.5" aria-hidden="true" />
      You scheduled {count === 1 ? 'a message' : `${count} messages`}. Click to view
    </button>
  );
}

/** What the person has waiting in this chat, next one first. */
export function ScheduledSheet({ chatId, me, open, onClose }: { chatId: string; me: string; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const query = useQuery({ ...chatScheduledQuery(chatId), enabled: open });
  const [deleting, setDeleting] = useState<ChatScheduled | null>(null);
  const remove = useMutation({
    mutationFn: (s: ChatScheduled) => api(`/chats/scheduled/${s.id}`, { method: 'DELETE' }),
    onError: (e) => toast.error(e.message),
    onSettled: () => {
      setDeleting(null);
      return queryClient.invalidateQueries({ queryKey: chatKeys.scheduled(chatId) });
    },
  });
  const list = query.data?.scheduled;
  return (
    <>
      <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
        <SheetContent className="gap-0">
          <SheetHeader className="border-b pr-12">
            <HelpTarget help={CHAT_HELP.scheduled}>
              <SheetTitle>Scheduled messages</SheetTitle>
            </HelpTarget>
            <SheetDescription className="sr-only">Messages you wrote that haven’t been sent yet.</SheetDescription>
          </SheetHeader>
          <div className="chat-canvas flex-1 overflow-y-auto p-3">
            {query.isError && !list ? (
              <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
            ) : !list ? (
              <Skeleton className="mt-8 ml-auto h-11 w-48 rounded-2xl" aria-label="Loading" />
            ) : !list.length ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Nothing is waiting to be sent in this chat.</p>
            ) : (
              <ul className="space-y-4">
                {list.map((s) => (
                  <li key={s.id}>
                    <p className="mb-2 text-center text-xs font-medium text-muted-foreground">
                      <span className="rounded-full bg-background px-3 py-1 shadow-xs">{formatWhen(s.sendAt)}</span>
                    </p>
                    <div className="flex flex-row-reverse items-center gap-1">
                      <div className={cn(bubble(true), 'max-w-[85%]')}>
                        {s.replyTo && <Quote author={s.replyTo.author.id === me ? 'You' : s.replyTo.author.name} body={s.replyTo.body} records={s.replyTo.records} deleted={s.replyTo.deleted} />}
                        {s.records.map((r) => (
                          <RecordCard key={`${r.type}:${r.id}`} record={r} />
                        ))}
                        {s.body && <MessageText body={s.body} mentions={s.mentions} me={me} />}
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" aria-label="Copy or delete" title="Copy or delete">
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {s.body && (
                            <>
                              <DropdownMenuItem onSelect={() => void copyText(s.body).then((ok) => (ok ? toast.success('Copied') : toast.error('This browser didn’t allow copying.')))}>
                                <Copy aria-hidden="true" /> Copy text
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                            </>
                          )}
                          <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(s)}>
                            <Trash2 aria-hidden="true" /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </SheetContent>
      </Sheet>
      <Dialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this scheduled message?</DialogTitle>
            <DialogDescription>It won’t be sent.</DialogDescription>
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
