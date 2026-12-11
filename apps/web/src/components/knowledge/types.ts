/** One Knowledge center guide. Plain text only: no real client or staff names (screenshots come from the demo clinic). */
export interface Guide {
  /** In the URL (?guide=…): short, lowercase, no names. */
  id: string;
  area: GuideArea;
  title: string;
  /** One or two sentences: what this part of the app is for. */
  summary: string;
  /** Roles that use it by default. */
  who: string;
  /** What to do, in order. */
  steps: string[];
  /** What the app shows in each situation. */
  situations: { when: string; shows: string }[];
  /** Files in public/knowledge/. */
  shots: { src: string; caption: string }[];
}

export const GUIDE_AREAS = ['Getting started', 'Calendar and sessions', 'Clients', 'Staff', 'Scheduling', 'Clinic setup', 'Admin'] as const;
export type GuideArea = (typeof GUIDE_AREAS)[number];
