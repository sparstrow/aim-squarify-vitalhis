/**
 * Help for one titled thing on a page: what it is and what it's for. Shown by the ⓘ next to its
 * title (HelpTarget). Plain text only: never client names, notes or other PHI.
 */
export interface HelpOption {
  /** Matches the control's value, so the current option can be marked. */
  value: string;
  label: string;
  desc: string;
}

export interface HelpEntry {
  /** Name of the thing described: the popover heading. */
  title: string;
  /** What it is and what it's for, in a sentence or two. */
  body?: string;
  /** What each choice means; the current one is marked. */
  options?: readonly HelpOption[];
  /** A short extra note set apart at the bottom (e.g. who can see or change it). */
  note?: string;
}

export type HelpMap = Readonly<Record<string, HelpEntry>>;
