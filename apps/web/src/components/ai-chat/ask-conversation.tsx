import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowUp, ExternalLink, RotateCcw, X } from 'lucide-react';
import { AI_CHAT_MAX_QUESTION, can, type Permission } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useAsk, type AskAbout, type AskMessage } from '@/lib/ai-chat';
import { formatRelative } from '@/lib/format';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

/** Starting points, for what this person can look up. */
function examples(granted: readonly Permission[]): string[] {
  const all = can(granted, 'appointments.read');
  return [
    ...(all ? ['What sessions do we have tomorrow?', 'Who is off next week?'] : can(granted, 'appointments.read_own') ? ['What are my sessions this week?'] : []),
    ...(can(granted, 'schedule.plan') ? ['Who can take an in-home ABA session this Friday, 4:30 to 6:30 PM?'] : []),
    ...(can(granted, 'time_off.request') && !all ? ['How do I ask for time off?'] : ['How do I find cover for a sick therapist?']),
  ];
}

/** The same for a Team chat message being asked about. */
function aboutExamples(granted: readonly Permission[]): string[] {
  const sees = can(granted, 'appointments.read') || can(granted, 'appointments.read_own');
  return [...(sees ? ['Does this fit the schedule?', 'Which sessions does this affect?'] : []), ...(can(granted, 'schedule.plan') ? ['Who could take this?'] : []), 'How do I do this in VitalHIS?'];
}

const ARRIVE = 'animate-in fade-in-0 slide-in-from-bottom-2 duration-(--dur-base) ease-(--ease-standard)';
const wrote = 'max-w-[85%] rounded-2xl rounded-br-md px-3 py-2 text-sm chat-bubble-mine';

/** The conversation with the AI and its question box, for the sidebar panel and Team chat. */
export function AskConversation({ onNavigate, autoFocus }: { /** A link in an answer was followed. */ onNavigate?: () => void; autoFocus?: boolean }) {
  const { data: session } = useSession();
  const ask = useAsk();
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const { messages, about, pending, error, blocked, remaining } = ask;
  // What was already said doesn't slide in again when this is opened.
  const [before] = useState(messages.length);
  const started = useRef(false);
  useEffect(() => {
    // Start over: the button that was pressed is gone.
    if (started.current && !messages.length) box.current?.focus();
    started.current = messages.length > 0;
  }, [messages.length]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages, pending, error, about]);
  useEffect(() => {
    if (about) box.current?.focus();
  }, [about]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ask.send(text)) setText('');
  };
  const granted = session?.user.permissions ?? [];
  const ideas = about ? aboutExamples(granted) : messages.length === 0 ? examples(granted) : [];

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain p-4" role="log" aria-label="Conversation with VitalHIS AI">
        <div className="mt-auto w-full min-w-0 space-y-4">
          {messages.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="flex flex-col items-end gap-1">
                {m.about && <About about={m.about} />}
                <p className={cn(wrote, '[overflow-wrap:anywhere] whitespace-pre-wrap', i >= before && ARRIVE)}>
                  <span className="sr-only">You asked: </span>
                  {m.text}
                </p>
              </div>
            ) : (
              <Answer key={i} message={m} onNavigate={onNavigate} arrives={i >= before} />
            ),
          )}
          {pending && (
            <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground animate-in fade-in-0 duration-(--dur-base)">
              <span className="chat-bubble-other flex h-9 items-center gap-1 rounded-2xl rounded-bl-md px-3" aria-hidden="true">
                <span className="chat-dot" />
                <span className="chat-dot" />
                <span className="chat-dot" />
              </span>
              Looking it up…
            </div>
          )}
          {error && (
            <div role="alert" className="space-y-2 text-sm">
              <p className="text-destructive">{error}</p>
              {remaining > 0 && (
                <Button variant="outline" size="sm" onClick={ask.retry}>
                  <RotateCcw /> Try again
                </Button>
              )}
            </div>
          )}
          {ideas.length > 0 && !pending && (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">{about ? 'Ask about this message:' : 'Try one of these, or ask your own:'}</p>
              <div className="flex flex-wrap gap-2">
                {ideas.map((q) => (
                  <Button key={q} variant="outline" className="h-auto max-w-full shrink justify-start rounded-2xl py-2 text-left font-normal whitespace-normal" disabled={blocked} onClick={() => ask.send(q)}>
                    {q}
                  </Button>
                ))}
              </div>
            </div>
          )}
          <div ref={end} />
        </div>
      </div>

      <form onSubmit={submit} className="shrink-0 space-y-2 border-t bg-background p-3">
        {about && (
          <div className="space-y-1 animate-in fade-in-0 slide-in-from-bottom-1 duration-(--dur-base) ease-(--ease-standard)">
            <div className="flex items-start gap-1">
              <About about={about} className="flex-1" />
              <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" onClick={() => ask.setAbout(null)} aria-label="Don’t ask about this message">
                <X />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">This message goes to the AI service with your question.</p>
          </div>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            ref={box}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
            }}
            maxLength={AI_CHAT_MAX_QUESTION}
            rows={1}
            className="field-sizing-content max-h-40 min-h-10 resize-none py-2"
            placeholder={about ? 'Your question about it' : 'Ask about sessions, hours, cover…'}
            aria-label="Your question"
            autoFocus={autoFocus}
          />
          <Button type="submit" size="icon" className="size-10 shrink-0 rounded-full transition-transform duration-(--dur-fast) active:scale-95" aria-label="Ask" disabled={blocked || !text.trim()}>
            <ArrowUp />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {ask.known && remaining === 0 ? 'You’ve asked all your questions for today. The count starts again tomorrow.' : 'AI can be wrong: check the page before you act on it. Leave out health details.'}
          {remaining > 0 && remaining <= 10 && ` ${remaining} ${remaining === 1 ? 'question' : 'questions'} left today.`}
        </p>
      </form>
    </>
  );
}

function About({ about, className = 'max-w-[85%]' }: { about: AskAbout; className?: string }) {
  return (
    <div className={`min-w-0 rounded-lg bg-muted px-3 py-2 text-xs ${className}`}>
      <p className="truncate font-medium">{about.from} wrote</p>
      <p className="line-clamp-3 [overflow-wrap:anywhere] whitespace-pre-wrap text-muted-foreground">{about.text}</p>
    </div>
  );
}

function Answer({ message, arrives, onNavigate }: { arrives: boolean; message: Extract<AskMessage, { role: 'assistant' }>; onNavigate?: () => void }) {
  return (
    <div className={cn('max-w-[92%] space-y-1.5', arrives && ARRIVE)}>
      {/* Plain text on purpose: nothing in an answer can become a link, image or markup. */}
      <p className="chat-bubble-other w-fit max-w-full rounded-2xl rounded-bl-md px-3 py-2 text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">{message.text}</p>
      {message.sources.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground">
          {message.sources.map((s) => (
            <Link
              key={`${s.to}${s.guide ?? ''}${s.situation ?? ''}${s.staffId ?? ''}`}
              to={s.to}
              params={s.staffId ? { staffId: s.staffId } : {}}
              search={s.guide ? { guide: s.guide } : s.situation ? { situation: s.situation } : {}}
              onClick={onNavigate}
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              <ExternalLink className="size-3" aria-hidden="true" /> {s.label}
            </Link>
          ))}
          {message.syncedAt && <span>Clockify synced {formatRelative(message.syncedAt)}</span>}
        </div>
      ) : (
        <p className="px-1 text-xs text-muted-foreground">No clinic records were looked up for this answer.</p>
      )}
    </div>
  );
}
