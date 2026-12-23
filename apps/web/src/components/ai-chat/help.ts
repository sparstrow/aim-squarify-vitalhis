import type { HelpMap } from '@/components/help/types';

/** ⓘ help for Ask VitalHIS. */
export const AI_CHAT_HELP = {
  panel: {
    title: 'Ask VitalHIS',
    body: 'Ask about sessions, a therapist’s working hours or profile, who is free, sick-day cover, who is away, or how to do something in the app. It looks in VitalHIS and answers from what you can already see. Press the paperclip to share the exact appointment, client or staff member you mean.',
    note: 'It can’t book, change or cancel anything. Closing the panel keeps the conversation; signing out or reloading the page clears it.',
  },
  inChat: {
    title: 'VitalHIS AI',
    body: 'Ask about sessions, hours, cover, who is away or how to do something. It looks in VitalHIS and answers from what you can already see. Press Share to add the exact appointment, client or staff member you mean. To ask about a message, open its menu and choose Ask VitalHIS AI.',
    note: 'Only you see this chat, and it’s cleared when you sign out or reload the page. It can’t book, change or cancel anything.',
  },
  setting: {
    title: 'Ask VitalHIS',
    body: 'An AI chat that answers staff questions from the app. Each person only gets answers from what their role can already see: no dollar values without access to them, and therapists only get their own sessions.',
    note: 'Who can use it is set on Roles & access. The audit log shows who asked and what was looked up, never the words.',
  },
} satisfies HelpMap;
