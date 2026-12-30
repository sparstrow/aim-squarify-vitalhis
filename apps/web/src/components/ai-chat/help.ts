import type { HelpMap } from '@/components/help/types';

/** ⓘ help for Ask VitalHIS. */
export const AI_CHAT_HELP = {
  panel: {
    title: 'Ask VitalHIS',
    body: 'Ask about anything you can open in VitalHIS: clients and what’s missing on their profile, staff, sessions, recurring sessions, time off, locations, or how to do something. It reads the pages your role can see and answers from them. Press the paperclip to share the exact appointment, client or staff member you mean.',
    note: 'It can’t book, change or cancel anything. Closing the panel keeps the conversation; signing out or reloading the page clears it.',
  },
  inChat: {
    title: 'VitalHIS AI',
    body: 'Ask about anything you can open in VitalHIS: clients and what’s missing on their profile, staff, sessions, time off, or how to do something. It reads the pages your role can see and answers from them. Press Share to add the exact appointment, client or staff member you mean. To ask about a message, open its menu and choose Ask VitalHIS AI.',
    note: 'Only you see this chat, and it’s cleared when you sign out or reload the page. It can’t book, change or cancel anything, or read your other chats.',
  },
  setting: {
    title: 'Ask VitalHIS',
    body: 'An AI chat that answers staff questions from the app. For each person it can read what their role can open, including client profiles, parents’ contact details and notes, and nothing else: no dollar values without access to them, and therapists only get their own sessions. It can’t change anything. What it reads to answer goes to the AI provider, so turn it on only once the clinic has a signed health-privacy agreement with them.',
    note: 'Who can use it is set on Roles & access. The audit log shows who asked and what was looked up, never the words.',
  },
} satisfies HelpMap;
