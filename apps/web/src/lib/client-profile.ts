import { useCallback } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import type { ClientsOrderQuery } from '@vitalhis/shared';
import { HANDOFF_TTL_MS, offerProfileList, rememberProfileList } from '@/lib/profile-list';
import { randomId } from './utils';

/**
 * Client profile (/clients/profile). A client id is PHI-linked, so it never goes in the URL: it rides
 * in the browser history entry's state instead. Reload, Back and Forward keep it; a copied link or a
 * new tab doesn't, and the page then asks to pick a client from the Clients page.
 */
declare module '@tanstack/react-router' {
  interface HistoryState {
    clientId?: string;
  }
}

export const CLIENT_PROFILE_TABS = ['overview', 'details', 'schedule', 'agreed', 'recurring', 'availability', 'timeoff', 'preferences', 'proposal', 'services', 'billing'] as const;
export type ClientProfileTab = (typeof CLIENT_PROFILE_TABS)[number];

/** `list` is the list they were picked from: Previous / Next on the profile follow it. */
export function useOpenClientProfile() {
  const navigate = useNavigate();
  return useCallback(
    (clientId: string, tab?: ClientProfileTab, list?: ClientsOrderQuery) =>
      void navigate({
        to: '/clients/profile',
        search: tab && tab !== 'overview' ? { tab } : {},
        state: { clientId, ...(list ? { listKey: rememberProfileList({ kind: 'clients', query: list }) } : {}) },
      }),
    [navigate],
  );
}

/** The client the profile shows, from history state. */
export function useProfileClientId(): string | undefined {
  return useRouterState({ select: (s) => s.location.state.clientId });
}

/*
 * Opening a profile in a new tab. History state doesn't follow a new tab and the id can't go in the
 * URL, so this tab keeps the id in memory under a random one-time token (kept 60 s) and opens
 * /clients/profile?open=<token>. The new tab asks its opener (same origin) for the id behind the
 * token and moves it into its own history state. The token means nothing anywhere else.
 */
const HANDOFF_KEY = '__vitalhisClientHandoff';
const pending = new Map<string, string>();
type HandoffWindow = Window & { [HANDOFF_KEY]?: (token: string) => string | undefined };

/** `list` is the list they were picked from, for Previous / Next in the new tab. */
export function openClientProfileInNewTab(clientId: string, tab?: ClientProfileTab, list?: ClientsOrderQuery) {
  (window as HandoffWindow)[HANDOFF_KEY] = (token) => {
    const id = pending.get(token);
    pending.delete(token);
    return id;
  };
  const token = randomId();
  pending.set(token, clientId);
  if (list) offerProfileList(token, { kind: 'clients', query: list });
  setTimeout(() => pending.delete(token), HANDOFF_TTL_MS);
  // Not noopener: the new tab needs its opener to fetch the id. Same origin only.
  window.open(`/clients/profile?open=${token}${tab && tab !== 'overview' ? `&tab=${tab}` : ''}`, '_blank');
}

/** In the new tab: the client behind a handoff token, or undefined (expired, used, opener closed). */
const taken = new Map<string, string | undefined>();
export function takeClientHandoff(token: string): string | undefined {
  // Remember the answer: the opener hands each token out once, and effects may run twice.
  if (taken.has(token)) return taken.get(token);
  let id: string | undefined;
  try {
    const opener = window.opener as HandoffWindow | null;
    if (opener && opener.location.origin === window.location.origin) id = opener[HANDOFF_KEY]?.(token);
  } catch {
    id = undefined;
  }
  taken.set(token, id);
  return id;
}
