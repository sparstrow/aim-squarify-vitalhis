import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowUp, ExternalLink, Paperclip, RotateCcw, X } from 'lucide-react';
import { AI_CHAT_MAX_QUESTION, can, CHAT_RECORDS_MAX, hideAmountsIn, type ChatRecord, type Permission } from '@vitalhis/shared';
import { RecordCard } from '@/components/chat/record-card';
import { RecordPicker, useShareTypes } from '@/components/chat/record-picker';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useAmountsHidden } from '@/lib/amounts';
import { useAsk, type AskAbout, type AskMessage } from '@/lib/ai-chat';
import { useOpenClientProfile } from '@/lib/client-profile';
import { formatRelative } from '@/lib/format';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

/** Starting points, for what this person can look up. */
function examples(granted: readonly Permission[]): string[] {
  const all = can(granted, 'appointments.read');
  return [
    ...(all ? ['What sessions do we have tomorrow?', 'Who is off next week?'] : can(granted, 'appointments.read_own') ? ['What are my sessions this week?'] : []),
    ...(can(granted, 'clients.read') ? ['Which clients have missing information?'] : []),
    ...(can(granted, 'schedule.plan') ? ['Who can take an in-home ABA session this Friday, 4:30 to 6:30 PM?'] : []),
    ...(can(granted, 'time_off.request') && !all ? ['How do I ask for time off?'] : ['How do I find cover for a sick therapist?']),
  ];
}

/** The same for a Team chat message being asked about. */
function aboutExamples(granted: readonly Permission[]): string[] {
  const sees = can(granted, 'appointments.read') || can(granted, 'appointments.read_own');
  return [...(sees ? ['Does this fit the schedule?', 'Which sessions does this affect?'] : []), ...(can(granted, 'schedule.plan') ? ['Who could take this?'] : []), 'How do I do this in VitalHIS?'];
}

/** The same for one shared record. Only what the AI can look up for this person. */
function recordExamples(granted: readonly Permission[], r: ChatRecord): string[] {
  const all = can(granted, 'appointments.read');
  const plans = can(granted, 'schedule.plan');
  if (r.type === 'appointment') return [...(plans ? ['Who else could take this session?'] : []), ...(all ? ['What else does this client have booked this week?', 'What else does this therapist have that day?'] : ['When do I see this client next?', 'What else do I have that day?'])];
  if (r.type === 'client') return ['Is any information missing for this client?', ...(all ? ['What sessions do they have this week?'] : []), ...(plans ? ['Is their weekly goal met this week?'] : [])];
  return ['Is any information missing for them?', 'What are their working hours?', ...(all ? ['What sessions do they have this week?', 'Do they have time off coming up?'] : [])];
}

const ARRIVE = 'animate-in fade-in-0 slide-in-from-bottom-2 duration-(--dur-base) ease-(--ease-standard)';
const wrote = 'max-w-[85%] rounded-2xl rounded-br-md px-3 py-2 text-sm chat-bubble-mine';

/** The conversation with the AI and its question box, for the sidebar panel and Team chat. */
export function AskConversation({
  onNavigate,
  onOpenAppointment,
}: {
  /** A link in an answer, or a shared client or staff member, was opened. */
  onNavigate?: () => void;
  /** Where a shared appointment can open beside the conversation. */
  onOpenAppointment?: (id: string) => void;
}) {
  const { data: session } = useSession();
  const ask = useAsk();
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const canShare = useShareTypes().length > 0;
  const [picking, setPicking] = useState(false);
  const navigate = useNavigate();
  const openClient = useOpenClientProfile();
  const { messages, about, records, pending, error, blocked, remaining } = ask;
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
  }, [messages, pending, error, about, records]);
  useEffect(() => {
    if (about) box.current?.focus();
  }, [about]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ask.send(text)) setText('');
  };
  const granted = session?.user.permissions ?? [];
  const ideas = about ? aboutExamples(granted) : records.length ? (records.length === 1 ? recordExamples(granted, records[0]!) : []) : messages.length === 0 ? examples(granted) : [];

  const openRecord = (r: ChatRecord) => {
    if (r.type === 'appointment') onOpenAppointment?.(r.id);
    else {
      if (r.type === 'client') openClient(r.id);
      else void navigate({ to: '/staff/$staffId', params: { staffId: r.id } });
      onNavigate?.();
    }
  };

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain p-4" role="log" aria-label="Conversation with VitalHIS AI">
        <div className="mt-auto w-full min-w-0 space-y-4">
          {messages.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="flex flex-col items-end gap-1">
                {m.about && <About about={m.about} />}
                {m.records?.map((r) => (
                  <RecordCard
                    key={`${r.type}:${r.id}`}
                    record={r}
                    onOpen={r.type !== 'appointment' || onOpenAppointment ? openRecord : undefined}
                    className={cn('w-80 max-w-[85%]', i >= before && ARRIVE)}
                  />
                ))}
                {m.text && (
                  <p className={cn(wrote, '[overflow-wrap:anywhere] whitespace-pre-wrap', i >= before && ARRIVE)}>
                    <span className="sr-only">You asked: </span>
                    {m.text}
                  </p>
                )}
              </div>
            ) : (
              <Answer key={i} message={m} onNavigate={onNavigate} arrives={i >= before} shared={messages.slice(0, i).some((x) => x.role === 'user' && x.records)} />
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
              <p className="text-sm text-muted-foreground">{about ? 'Ask about this message:' : records.length ? 'Ask about what you’re sharing:' : 'Try one of these, or ask your own:'}</p>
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
        {records.length > 0 && (
          <div className="space-y-1">
            <div className="max-h-48 space-y-2 overflow-y-auto">
              {records.map((r) => (
                <RecordCard
                  key={`${r.type}:${r.id}`}
                  record={r}
                  className="max-w-md animate-in fade-in-0 slide-in-from-bottom-2 duration-(--dur-base) ease-(--ease-standard)"
                  onRemove={() => ask.setRecords((list) => list.filter((x) => x !== r))}
                />
              ))}
            </div>
            <p className="text-xs text-muted-foreground">What you share goes to the AI service with your question.</p>
          </div>
        )}
        <div className="@container flex items-end gap-2">
          {canShare && (
            <Button
              type="button"
              variant="outline"
              className="h-10 shrink-0 @max-lg:w-10 @max-lg:px-0"
              onClick={() => setPicking(true)}
              disabled={records.length >= CHAT_RECORDS_MAX}
              aria-label="Share an appointment, client or staff member"
              title="Share an appointment, client or staff member"
            >
              <Paperclip aria-hidden="true" />
              <span className="@max-lg:hidden">Share</span>
            </Button>
          )}
          <Textarea
            ref={box}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
            }}
            maxLength={AI_CHAT_MAX_QUESTION}
            rows={1}
            className="field-sizing-content max-h-40 min-h-10 min-w-0 flex-1 resize-none py-2"
            placeholder={about || records.length ? 'Your question about it' : 'Ask about clients, staff, sessions…'}
            aria-label="Your question"
          />
          <Button type="submit" size="icon" className="size-10 shrink-0 rounded-full transition-transform duration-(--dur-fast) active:scale-95" aria-label="Ask" disabled={blocked || (!text.trim() && !records.length)}>
            <ArrowUp />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {ask.known && remaining === 0 ? 'You’ve asked all your questions for today. The count starts again tomorrow.' : 'AI can be wrong: check the page before you act on it. Leave out health details.'}
          {remaining > 0 && remaining <= 10 && ` ${remaining} ${remaining === 1 ? 'question' : 'questions'} left today.`}
        </p>
      </form>
      <RecordPicker
        open={picking}
        onClose={() => setPicking(false)}
        onPick={(r) => {
          ask.setRecords((list) => (list.some((x) => x.type === r.type && x.id === r.id) ? list : [...list, r]));
          setPicking(false);
          requestAnimationFrame(() => box.current?.focus());
        }}
      />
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

const sourceLink = 'inline-flex items-center gap-1 text-left font-medium text-primary hover:underline';

function Answer({ message, arrives, shared, onNavigate }: { arrives: boolean; /** Something was shared before it, which it may come from. */ shared: boolean; message: Extract<AskMessage, { role: 'assistant' }>; onNavigate?: () => void }) {
  const openClient = useOpenClientProfile();
  const amountsHidden = useAmountsHidden();
  return (
    <div className={cn('max-w-[92%] space-y-1.5', arrives && ARRIVE)}>
      {/* Plain text on purpose: nothing in an answer can become a link, image or markup. */}
      <p className="chat-bubble-other w-fit max-w-full rounded-2xl rounded-bl-md px-3 py-2 text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">{amountsHidden ? hideAmountsIn(message.text) : message.text}</p>
      {message.sources.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground">
          {message.sources.map((s) =>
            // A client's id never goes in a URL, so their profile opens like it does everywhere else.
            s.to === '/clients/profile' ? (
              <button
                key={`${s.to}${s.clientId}`}
                type="button"
                onClick={() => {
                  if (!s.clientId) return;
                  openClient(s.clientId);
                  onNavigate?.();
                }}
                className={sourceLink}
              >
                <ExternalLink className="size-3 shrink-0" aria-hidden="true" /> {s.label}
              </button>
            ) : (
              <Link
                key={`${s.to}${s.guide ?? ''}${s.situation ?? ''}${s.staffId ?? ''}${s.programId ?? ''}`}
                to={s.to}
                params={s.staffId ? { staffId: s.staffId } : s.programId ? { programId: s.programId } : {}}
                search={s.guide ? { guide: s.guide } : s.situation ? { situation: s.situation } : {}}
                onClick={onNavigate}
                className={sourceLink}
              >
                <ExternalLink className="size-3 shrink-0" aria-hidden="true" /> {s.label}
              </Link>
            ),
          )}
          {message.syncedAt && <span>Clockify synced {formatRelative(message.syncedAt)}</span>}
        </div>
      ) : (
        <p className="px-1 text-xs text-muted-foreground">{shared ? 'Only what you shared was used: nothing else was looked up.' : 'No clinic records were looked up for this answer.'}</p>
      )}
    </div>
  );
}
