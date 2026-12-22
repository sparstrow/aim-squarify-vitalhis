import { MessageCircleQuestion } from 'lucide-react';
import { AI_CHAT_HELP } from '@/components/ai-chat/help';
import { AskConversation } from '@/components/ai-chat/ask-conversation';
import { HelpTarget } from '@/components/help/help-target';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';

/** Ask VitalHIS, opened from the sidebar on any page. Team chat shows the same conversation. */
export function AskPanel({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="gap-0 sm:max-w-md">
        <SheetHeader className="border-b pr-12">
          <SheetTitle>
            <HelpTarget help={AI_CHAT_HELP.panel}>Ask VitalHIS</HelpTarget>
          </SheetTitle>
          <SheetDescription>Answers from what you can already see. It can’t change anything.</SheetDescription>
        </SheetHeader>
        <AskConversation onNavigate={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  );
}

/** Icon for the buttons that open the panel. */
export const AskIcon = MessageCircleQuestion;
