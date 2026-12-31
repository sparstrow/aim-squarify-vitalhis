import type { HelpMap } from '@/components/help/types';

/** ⓘ help for Team chat. Plain text only; never PHI. */
export const CHAT_HELP = {
  page: {
    title: 'Team chat',
    body: 'Talk with one person or a group, and share the exact appointment, client or staff member you mean instead of describing it.',
    note: 'Messages are kept by the clinic as part of its records.',
  },
  allChats: {
    title: 'All chats',
    body: 'Every chat in the clinic, to look something up. You can read them here but not write in them.',
    note: 'Each time you open one, it’s recorded in the audit log.',
  },
  conversations: {
    title: 'Conversations',
    body: 'The chats you’re in where this was shared. Click one to open it at that message and read what was said.',
    note: 'Share in chat sends it to a person or a group as a card they can open.',
  },
  shareTo: {
    title: 'Send to',
    body: 'Pick one of your chats, or anyone in the clinic to message them directly.',
  },
  forward: {
    title: 'Forward',
    body: 'Sends a copy of the message to other chats, marked Forwarded. It doesn’t say who wrote it or where it came from.',
    note: 'A card is sent along only if you can open it, and each person sees only what their own role allows.',
  },
  schedule: {
    title: 'Schedule message',
    body: 'Writes the message now and sends it by itself at the time you pick, even if you’re signed out. Until then only you see it.',
    note: 'Open it from the line at the end of the chat to copy or delete it.',
  },
  scheduled: {
    title: 'Scheduled messages',
    body: 'Messages you wrote in this chat that haven’t been sent yet, with the day and time each one goes. Nobody else sees them.',
    note: 'To change one, copy its text, delete it and schedule it again.',
  },
  recordType: {
    title: 'What to share',
    body: 'An appointment, a client or a staff member. It’s sent as a card that always shows how it is now, even if it’s moved later.',
    note: 'Only what your role can open is listed.',
  },
  recordDate: {
    title: 'Date',
    body: 'The day of the appointment. The list shows that day’s appointments.',
  },
  cantOpen: {
    title: 'Who can’t open it',
    body: 'Sharing doesn’t give anyone new access. People whose role can’t open this see a card with no name or details. Your own words are shown to everyone in the chat.',
  },
  groupName: {
    title: 'Group name',
    body: 'What everyone in the group sees. Name it after a team or topic, not after a client.',
  },
  members: {
    title: 'People',
    body: 'Everyone in this chat. In a group, admins can add and remove people, rename it and make others admins.',
    note: 'Someone added later sees messages from then on, not earlier ones.',
  },
  mute: {
    title: 'Mute',
    body: 'Stops alerts and the badge for this chat. You still hear about messages that mention you.',
  },
} satisfies HelpMap;
