import { useRouterState } from '@tanstack/react-router';
import type { ClientsOrderQuery } from '@vitalhis/shared';

/**
 * The list a profile was opened from, so Previous / Next go through it in the same order. Filters can
 * hold client names, so the list stays in memory: the history entry carries only a random key. After a
 * reload the key matches nothing and the profile falls back to everyone active, by name.
 */
declare module '@tanstack/react-router' {
  interface HistoryState {
    listKey?: string;
  }
}

export type ProfileList = { kind: 'clients'; query: ClientsOrderQuery } | { kind: 'staff'; ids: string[] };

let latest: { key: string; list: ProfileList } | null = null;

export function rememberProfileList(list: ProfileList): string {
  const key = crypto.randomUUID();
  latest = { key, list };
  return key;
}

/** This history entry's list key, and its list while it's still known. */
export function useProfileList(): { listKey: string | undefined; list: ProfileList | null } {
  const listKey = useRouterState({ select: (s) => s.location.state.listKey });
  return { listKey, list: listKey && latest?.key === listKey ? latest.list : null };
}

/** History state that keeps the list when only the tab or the person changes. */
export const listState = (listKey: string | undefined) => (listKey ? { listKey } : {});
