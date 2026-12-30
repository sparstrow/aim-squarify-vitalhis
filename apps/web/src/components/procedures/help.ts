import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Scheduling procedures. */
export const PROCEDURES_HELP = {
  page: {
    title: 'Scheduling procedures',
    body: 'What the clinic does in each scheduling situation, so everyone updates the same things in the same order.',
    note: 'It’s updated whenever the app changes, so use this page rather than a printed or saved copy.',
  },
  tree: {
    title: 'What happened?',
    body: 'Every situation, grouped by who it starts with. Click one to see what to update.',
  },
  rules: { title: 'Rules for every situation', body: 'They apply whatever happened, and explain why the steps come in the order they do.' },
  warnings: {
    title: 'Warnings on a session',
    body: 'The warnings a session or recurring session can show, what each one means, and the situation that fixes it. Click the session to read all its warnings. Fix the cause and the warning goes away by itself.',
  },
  weekly: { title: 'Weekly check', body: 'A suggested routine that finds what was missed during the week. Do it before the app makes the coming weeks’ sessions from the recurring sessions, if that job is switched on. The app doesn’t track whether it was done.' },
  who: { title: 'Who can do this', body: 'The roles that can make these changes by default. Owners and admins can change what each role can do on Roles & access.' },
  steps: {
    title: 'What to update',
    body: 'Do the first box, then answer the question and follow that branch. Each box has the steps for the therapist’s profile, the client’s profile and the schedule. “No change” means leave that one as it is.',
    note: '“The app” says what happens by itself, so you don’t need to do it.',
  },
} satisfies HelpMap;
