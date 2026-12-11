import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Knowledge center. */
export const KNOWLEDGE_HELP = {
  page: {
    title: 'Knowledge center',
    body: 'Step-by-step guides for each part of VitalHIS: what to do, and what the app shows you in each situation, with screenshots.',
    note: 'Screenshots come from a demo clinic with made-up people, so names and times won’t match yours. Each new feature adds a guide here.',
  },
  search: {
    title: 'Search guides',
    body: 'Finds guides by their title, summary, steps or the situations they describe. For example, type “publish” or “time off”.',
  },
  who: {
    title: 'Who can do this',
    body: 'The roles that see this part of the app by default. Owners and admins can change what each role can do on Roles & access.',
  },
  steps: {
    title: 'Steps',
    body: 'What to click, in order, to get the job done.',
  },
  situations: {
    title: 'What you’ll see',
    body: 'What the app shows in each situation: warnings, colours, badges and messages, and what they mean for you.',
  },
  screenshots: {
    title: 'Screenshots',
    body: 'Pictures of the screens this guide talks about. Click one to see it larger.',
    note: 'Taken in the demo clinic: every name is made up.',
  },
} satisfies HelpMap;
