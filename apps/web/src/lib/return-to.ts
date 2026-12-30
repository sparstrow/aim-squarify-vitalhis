import { useEffect, useRef } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { AnyRouter, HistoryState } from '@tanstack/react-router';
import type { SessionResponse } from '@vitalhis/shared';
import { safeRedirect, sessionQuery } from './session';

/**
 * Being signed out and back in, across every tab of the browser. A tab that goes to the sign-in page
 * keeps the page it was on; signing in on one tab brings the others back to theirs, loaded again.
 *
 * The page is kept in the history entry's state, never the URL or localStorage: a client profile's
 * client id lives there too (lib/client-profile.ts), and only this tab can read it.
 */
export interface ReturnTo {
  href: string;
  state: HistoryState;
}
declare module '@tanstack/react-router' {
  interface HistoryState {
    returnTo?: ReturnTo;
  }
}

const TAB_USER_KEY = 'vitalhis.tabUser';

/**
 * Who last used the app in this tab (an account id, for this tab only; a reload or a restored tab keeps
 * it), so the pages one person had open never open for the next person.
 */
export function useRememberTabUser(userId: string | undefined) {
  useEffect(() => {
    if (!userId) return;
    try {
      sessionStorage.setItem(TAB_USER_KEY, userId);
    } catch {
      // Storage unavailable: comeBack can't tell, and starts at the first page.
    }
  }, [userId]);
}

/** Whether this tab's page may open again for them: it was theirs, or nobody has used the tab yet. */
function isTabOf(userId: string): boolean {
  try {
    const last = sessionStorage.getItem(TAB_USER_KEY);
    return last === null || last === userId;
  } catch {
    return false;
  }
}

export type SignOutReason = 'idle' | 'expired' | 'signed-out';

/**
 * Forget everything loaded and show the sign-in page. A tab that was signed out by itself remembers
 * the page it is on; after Sign out, signing in starts at the first page (the calendar).
 */
export async function leaveForSignIn(router: AnyRouter, queryClient: QueryClient, reason: SignOutReason) {
  const { href, state, pathname } = router.latestLocation;
  // Several requests can find out at once that the sign-in ended: the first one already left. Clearing
  // again would cancel the session check the sign-in page is waiting for, and it couldn't open.
  if (pathname === '/login') return;
  queryClient.clear();
  await router.navigate({ to: '/login', search: { reason }, state: reason === 'signed-out' ? {} : { returnTo: { href, state } }, replace: true });
}

/** After signing in: back to the page this tab was on, or the app's first page (also when someone else was using it). */
export function comeBack(router: AnyRouter, userId: string, redirect: string | undefined) {
  const { returnTo } = router.latestLocation.state;
  if (!isTabOf(userId)) router.history.replace('/');
  else router.history.replace(safeRedirect(returnTo?.href ?? redirect), returnTo?.state);
}

const CHANGED_KEY = 'vitalhis.sessionChanged';

/** Tell the other tabs that someone signed in or out here. Only the time is stored. */
export function announceSessionChange() {
  try {
    localStorage.setItem(CHANGED_KEY, String(Date.now()));
  } catch {
    // Storage unavailable: the other tabs find out at their next request.
  }
}

/**
 * Asks the server again who is signed in when another tab announces a change, and with `onFocus` when
 * this tab is looked at (an announcement can pass a sleeping tab by). `was` is who it was before.
 */
export function useSessionChange(onChange: (session: SessionResponse | null, was: SessionResponse | null) => void, { onFocus = false } = {}) {
  const queryClient = useQueryClient();
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    const check = () => {
      const was = queryClient.getQueryData<SessionResponse | null>(sessionQuery.queryKey) ?? null;
      queryClient.fetchQuery({ ...sessionQuery, staleTime: 0 }).then((s) => onChangeRef.current(s, was), () => {});
    };
    const onStorage = (e: StorageEvent) => e.key === CHANGED_KEY && check();
    const onVisible = () => document.visibilityState === 'visible' && check();
    window.addEventListener('storage', onStorage);
    if (onFocus) document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [queryClient, onFocus]);
}
