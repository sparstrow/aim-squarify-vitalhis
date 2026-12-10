import { useCallback } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';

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

export const CLIENT_PROFILE_TABS = ['overview', 'schedule', 'goals', 'services', 'billing'] as const;
export type ClientProfileTab = (typeof CLIENT_PROFILE_TABS)[number];

export function useOpenClientProfile() {
  const navigate = useNavigate();
  return useCallback(
    (clientId: string, tab?: ClientProfileTab) => void navigate({ to: '/clients/profile', search: tab && tab !== 'overview' ? { tab } : {}, state: { clientId } }),
    [navigate],
  );
}

/** The client the profile shows, from history state. */
export function useProfileClientId(): string | undefined {
  return useRouterState({ select: (s) => s.location.state.clientId });
}
