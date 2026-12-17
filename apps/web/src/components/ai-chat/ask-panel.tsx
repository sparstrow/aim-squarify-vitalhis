import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, ExternalLink, MessageCircleQuestion, RotateCcw } from 'lucide-react';
import { AI_CHAT_MAX_MESSAGES, AI_CHAT_MAX_QUESTION, can, type AiChatAnswer, type AiChatAsk, type AiChatStatus, type Permission } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { HelpTarget } from '@/components/help/help-target';
import { AI_CHAT_HELP } from '@/components/ai-chat/help';
import { aiChatKey, useAiChatStatus } from '@/lib/ai-chat';
import { api } from '@/lib/api';
import { formatRelative } from '@/lib/format';
import { useSession } from '@/lib/session';

type Message = { role: 'user'; text: string } | ({ role: 'assistant'; text: string } & Pick<AiChatAnswer, 'sources' | 'syncedAt'>);

/** Starting points, for what this person can look up. */
function examples(granted: readonly Permission[]): string[] {
  const all = can(granted, 'appointments.read');
  return [
    ...(all ? ['What sessions do we have tomorrow?', 'Who is off next week?'] : can(granted, 'appointments.read_own') ? ['What are my sessions this week?'] : []),
    ...(can(granted, 'schedule.plan') ? ['Who can take an in-home ABA session this Friday, 4:30 to 6:30 PM?'] : []),
    ...(can(granted, 'time_off.request') && !all ? ['How do I ask for time off?'] : ['How do I find cover for a sick therapist?']),
  ];
}

/**
 * Ask VitalHIS. Opened from the sidebar; the conversation is kept here in memory while the person is
 * signed in and is never written to the browser's storage.
 */
export function AskPanel({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const status = useAiChatStatus();
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);

  const ask = useMutation({
    mutationFn: (history: Message[]) =>
      api<AiChatAnswer>('/ai-chat', {
        method: 'POST',
        // Questions and answers alternate, so an odd count from the end starts on a question.
        body: { messages: history.slice(-AI_CHAT_MAX_MESSAGES).map(({ role, text }) => ({ role, text })) } satisfies AiChatAsk,
      }),
    onSuccess: (a) => {
      setMessages((m) => [...m, { role: 'assistant', text: a.answer, sources: a.sources, syncedAt: a.syncedAt }]);
      queryClient.setQueryData<AiChatStatus>(aiChatKey, (s) => s && { ...s, remaining: a.remaining });
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: aiChatKey }),
  });

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages, ask.isPending, ask.isError, open]);

  const remaining = status.data?.remaining ?? 0;
  const blocked = ask.isPending || remaining === 0;
  const send = (question: string) => {
    const q = question.trim();
    if (!q || blocked) return;
    // A question that failed is replaced, so two never go out in a row.
    const history: Message[] = [...(messages.at(-1)?.role === 'user' ? messages.slice(0, -1) : messages), { role: 'user', text: q }];
    setMessages(history);
    setText('');
    ask.mutate(history);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send(text);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="gap-0 sm:max-w-md">
        <SheetHeader className="border-b pr-12">
          <SheetTitle>
            <HelpTarget help={AI_CHAT_HELP.panel}>Ask VitalHIS</HelpTarget>
          </SheetTitle>
          <SheetDescription>Answers from what you can already see. It can’t change anything.</SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4" role="log" aria-label="Conversation">
          {messages.length === 0 && session && (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">Try one of these, or ask your own:</p>
              {examples(session.user.permissions).map((q) => (
                <Button key={q} variant="outline" className="h-auto w-full justify-start py-2 text-left font-normal whitespace-normal" disabled={blocked} onClick={() => send(q)}>
                  {q}
                </Button>
              ))}
            </div>
          )}
          {messages.map((m, i) =>
            m.role === 'user' ? (
              <p key={i} className="ml-auto w-fit max-w-[85%] rounded-lg bg-primary/10 px-3 py-2 text-sm break-words whitespace-pre-wrap">
                <span className="sr-only">You asked: </span>
                {m.text}
              </p>
            ) : (
              <Answer key={i} message={m} onNavigate={() => onOpenChange(false)} />
            ),
          )}
          {ask.isPending && (
            <div role="status" className="space-y-2">
              <p className="text-sm text-muted-foreground">Looking it up…</p>
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="h-4 w-3/5" />
            </div>
          )}
          {ask.isError && (
            <div role="alert" className="space-y-2 text-sm">
              <p className="text-destructive">{ask.error.message}</p>
              {remaining > 0 && (
                <Button variant="outline" size="sm" onClick={() => ask.mutate(messages)}>
                  <RotateCcw /> Try again
                </Button>
              )}
            </div>
          )}
          <div ref={end} />
        </div>

        <form onSubmit={submit} className="space-y-2 border-t p-4">
          <div className="flex items-end gap-2">
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
              }}
              maxLength={AI_CHAT_MAX_QUESTION}
              rows={2}
              className="max-h-40 min-h-10 resize-none"
              placeholder="Ask about sessions, staff hours, cover…"
              aria-label="Your question"
            />
            <Button type="submit" size="icon" aria-label="Ask" disabled={blocked || !text.trim()}>
              <ArrowUp />
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {status.data && remaining === 0
              ? 'You’ve asked all your questions for today. The count starts again tomorrow.'
              : 'AI can be wrong: check the page before you act on it. Leave out health details.'}
            {remaining > 0 && remaining <= 10 && ` ${remaining} ${remaining === 1 ? 'question' : 'questions'} left today.`}
          </p>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function Answer({ message, onNavigate }: { message: Extract<Message, { role: 'assistant' }>; onNavigate: () => void }) {
  return (
    <div className="space-y-2">
      {/* Plain text on purpose: nothing in an answer can become a link, image or markup. */}
      <p className="text-sm break-words whitespace-pre-wrap">{message.text}</p>
      {message.sources.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {message.sources.map((s) => (
            <Link
              key={`${s.to}${s.guide ?? ''}${s.staffId ?? ''}`}
              to={s.to}
              params={s.staffId ? { staffId: s.staffId } : {}}
              search={s.guide ? { guide: s.guide } : {}}
              onClick={onNavigate}
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              <ExternalLink className="size-3" aria-hidden="true" /> {s.label}
            </Link>
          ))}
          {message.syncedAt && <span>Clockify synced {formatRelative(message.syncedAt)}</span>}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No clinic records were looked up for this answer.</p>
      )}
    </div>
  );
}

/** Icon for the buttons that open the panel. */
export const AskIcon = MessageCircleQuestion;
