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
  /** What must be done first. `guide` is another guide's id (shown as a link); leave it out when there is no guide for it. */
  prereqs?: GuidePrereq[];
  /** What to do, in order, each with the screen it happens on when there is one. */
  steps: GuideStep[];
  /** What the app shows in each situation. */
  situations: { when: string; shows: string }[];
}

export interface GuidePrereq {
  /** Short plain sentence: what to do first and why it matters here. */
  text: string;
  guide?: string;
}

export interface GuideStep {
  text: string;
  /** A file in public/knowledge/, shown beside the step. */
  shot?: GuideShot;
}

export interface GuideShot {
  src: string;
  /** Says what the picture shows (also its alt text). */
  caption: string;
}

export const GUIDE_AREAS = ['Getting started', 'Calendar and sessions', 'Clients', 'Staff', 'Scheduling', 'Clinic setup', 'Admin'] as const;
export type GuideArea = (typeof GUIDE_AREAS)[number];
