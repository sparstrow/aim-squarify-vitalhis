import { ArrowLeft, SquarePen } from 'lucide-react';
import { AskConversation } from '@/components/ai-chat/ask-conversation';
import { AI_CHAT_HELP } from '@/components/ai-chat/help';
import { HelpTarget } from '@/components/help/help-target';
import { LogoMark } from '@/components/logo';
import { Button } from '@/components/ui/button';
import { useAsk } from '@/lib/ai-chat';
import { useTabTitle } from '@/lib/tab-title';
import { cn } from '@/lib/utils';

export function AiAvatar({ className }: { className?: string }) {
  return (
    <span className={cn('flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/15 ring-1 ring-primary/40', className)} aria-hidden="true">
      <LogoMark className="size-[70%]" />
    </span>
  );
}

/** VitalHIS AI as a chat of its own, pinned at the top of the list. Only the person sees it, and it isn't stored. */
export function AiChatView({ onBack, onOpenAppointment }: { onBack: () => void; onOpenAppointment: (id: string) => void }) {
  useTabTitle('VitalHIS AI');
  const { messages, clear } = useAsk();
  return (
    <>
      <header className="flex shrink-0 items-center gap-1 border-b p-2 md:px-3">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onBack} aria-label="Back to chats">
          <ArrowLeft />
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-3 p-1">
          <AiAvatar />
          <div className="min-w-0">
            <h2 className="truncate font-semibold">
              <HelpTarget help={AI_CHAT_HELP.inChat}>VitalHIS AI</HelpTarget>
            </h2>
            <p className="truncate text-xs text-muted-foreground">Answers from what you can already see</p>
          </div>
        </div>
        {messages.length > 0 && (
          <Button variant="ghost" size="sm" onClick={clear}>
            <SquarePen aria-hidden="true" />
            Start over
          </Button>
        )}
      </header>
      <div className="chat-canvas flex min-h-0 flex-1 flex-col">
        <AskConversation onOpenAppointment={onOpenAppointment} />
      </div>
    </>
  );
}
