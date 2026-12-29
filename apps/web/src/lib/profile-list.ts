import { useRouterState } from '@tanstack/react-router';
import type { ClientsOrderQuery } from '@vitalhis/shared';
import { randomId } from './utils';

/**
 * The list a profile was opened from, so Previous / Next go through it in the same order. Filters can
 * hold client names, so the list stays in memory: the history entry carries only a random key. After a
 * reload the key matches nothing and the profile falls back to everyone active, by name.
 */
declare module '@tanstack/react-router' {
  interface HistoryState {
    listKey?: string;
    /** The day the last profile's Schedule tab was on (YYYY-MM-DD), carried over by Previous / Next. */
    scheduleDay?: string;
    /** The Schedule was opened by a view's key (D, W, M, A) from another calendar: keep that view. */
    scheduleViewAsked?: boolean;
  }
}

export type ProfileList = { kind: 'clients'; query: ClientsOrderQuery } | { kind: 'staff'; ids: string[] };

let latest: { key: string; list: ProfileList } | null = null;

export function rememberProfileList(list: ProfileList): string {
  const key = randomId();
  latest = { key, list };
  return key;
}

/** This history entry's list key, and its list while it's still known. */
export function useProfileList(): { listKey: string | undefined; list: ProfileList | null } {
  const listKey = useRouterState({ select: (s) => s.location.state.listKey });
  return { listKey, list: listKey && latest?.key === listKey ? latest.list : null };
}

/*
 * The list for a profile opened in a new tab. Like the client id (lib/client-profile.ts), it stays in
 * this tab's memory under the one-time token in the new tab's address, and the new tab asks for it.
 */
const LIST_HANDOFF_KEY = '__vitalhisProfileListHandoff';
export const HANDOFF_TTL_MS = 60_000;
const offered = new Map<string, ProfileList>();
type ListHandoffWindow = Window & { [LIST_HANDOFF_KEY]?: (token: string) => string | undefined };

export function offerProfileList(token: string, list: ProfileList) {
  // As text, so the new tab holds its own copy after this tab closes.
  (window as ListHandoffWindow)[LIST_HANDOFF_KEY] = (t) => {
    const found = offered.get(t);
    offered.delete(t);
    return found && JSON.stringify(found);
  };
  offered.set(token, list);
  setTimeout(() => offered.delete(token), HANDOFF_TTL_MS);
}

/** In the new tab: remembers the list behind a token and returns its key, or undefined when there is none. */
const takenLists = new Map<string, string | undefined>();
export function takeProfileList(token: string): string | undefined {
  // Handed out once, and effects may run twice.
  if (takenLists.has(token)) return takenLists.get(token);
  let key: string | undefined;
  try {
    const opener = window.opener as ListHandoffWindow | null;
    const text = opener && opener.location.origin === window.location.origin ? opener[LIST_HANDOFF_KEY]?.(token) : undefined;
    if (text) key = rememberProfileList(JSON.parse(text) as ProfileList);
  } catch {
    key = undefined;
  }
  takenLists.set(token, key);
  return key;
}

let shownDay: string | null = null;

/** The Schedule tab says which day it's on while it's open (null when it closes). */
export function setShownScheduleDay(day: string | null) {
  shownDay = day;
}

/** History state for Previous / Next: the same week on the next person's Schedule tab. */
export const scheduleDayState = () => (shownDay ? { scheduleDay: shownDay } : {});

/** History state that keeps the list when only the tab or the person changes. */
export const listState = (listKey: string | undefined) => (listKey ? { listKey } : {});
