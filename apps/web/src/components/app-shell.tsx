import { useEffect, useState } from 'react';
import { Outlet, useRouter } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { DEFAULT_IDLE_SIGN_OUT } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { AppContextMenu } from '@/components/app-context-menu';
import { AppRail, NAV, PhoneBar } from '@/components/app-menu';
import { AskIcon, AskPanel } from '@/components/ai-chat/ask-panel';
import { NotificationBell } from '@/components/notification-bell';
import { CommandPalette } from '@/components/command-palette';
import { TopBar } from '@/components/top-bar';
import { Logo } from '@/components/logo';
import { ShortcutsDialog } from '@/components/shortcuts-dialog';
import { useCanAsk } from '@/lib/ai-chat';
import { api } from '@/lib/api';
import { useChatLive } from '@/lib/chat';
import { stopAlertsHere } from '@/lib/chat-alerts';
import { usePhoneAlertTaps } from '@/lib/my-notifications';
import { AlertsPrompt } from '@/components/chat/alerts-prompt';
import { useIdleLogout } from '@/lib/idle';
import { toggleAmountsHidden } from '@/lib/amounts';
import { announceSessionChange, leaveForSignIn, useRememberTabUser, useSessionChange, type SignOutReason } from '@/lib/return-to';
import { useCan, useSession } from '@/lib/session';
import { hasOpenOverlay, isTypingTarget } from '@/lib/shortcuts';
import { useTheme } from '@/lib/theme';

function useSignOut() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return async (reason: SignOutReason) => {
    if (reason === 'signed-out') await stopAlertsHere().catch(() => {});
    // Expired: already over, and another tab may have signed in again since.
    if (reason !== 'expired') await api('/auth/logout', { method: 'POST' }).catch(() => {});
    await leaveForSignIn(router, queryClient, reason);
    if (reason === 'signed-out') announceSessionChange();
  };
}

/**
 * Every signed-in page. Computers: the menu down the left side and a top bar. Phones: a short top
 * bar, and the menu at the bottom (components/app-menu.tsx).
 */
export function AppShell() {
  const { data } = useSession();
  const { resolved, setTheme } = useTheme();
  const seesMoney = useCan('billing.read');
  const signOut = useSignOut();
  const [asking, setAsking] = useState(false);
  const canAsk = useCanAsk();
  const ask = canAsk ? () => setAsking(true) : undefined;

  useChatLive();
  usePhoneAlertTaps();
  useIdleLogout(data ? data.idleTimeoutSeconds : DEFAULT_IDLE_SIGN_OUT * 60, (reason) => void signOut(reason));
  useRememberTabUser(data?.user.id);
  // Signed out in another tab: this one too. Someone else signed in there: nothing of the last person stays here.
  useSessionChange((session, was) => {
    if (!session) void signOut('expired');
    else if (was && was.user.id !== session.user.id) window.location.assign('/');
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.shiftKey && e.key.toLowerCase() === 'd') {
        if (isTypingTarget(e.target) || hasOpenOverlay()) return;
        e.preventDefault();
        setTheme(resolved === 'dark' ? 'light' : 'dark');
      }
      // Works with a dialog or panel open too: that is when an amount may need hiding fast.
      if (seesMoney && !e.ctrlKey && !e.metaKey && !e.altKey && e.shiftKey && e.key.toLowerCase() === 'h') {
        if (isTypingTarget(e.target)) return;
        e.preventDefault();
        toggleAmountsHidden();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [resolved, setTheme, seesMoney]);

  return (
    <AppContextMenu className="relative flex h-svh overflow-hidden">
      <AppRail onAsk={ask} />
      <div className="flex h-svh min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4 md:hidden">
          <Logo />
          <span className="ml-auto flex items-center">
            {ask && (
              <Button variant="ghost" size="icon" onClick={ask} aria-label="Ask VitalHIS">
                <AskIcon />
              </Button>
            )}
            <NotificationBell />
          </span>
        </header>
        <TopBar nav={NAV} onSignOut={() => void signOut('signed-out')} />
        {/* main scrolls, not the window, so a page can pin its header and scroll only its table. */}
        <main className="relative min-h-0 flex-1 overflow-y-auto">
          <div className="flex min-h-full w-full flex-col gap-5 p-3 md:px-5 md:py-5">
            <Outlet />
          </div>
        </main>
        <PhoneBar onAsk={ask} onSignOut={() => void signOut('signed-out')} />
      </div>
      <CommandPalette nav={NAV} onSignOut={() => void signOut('signed-out')} />
      <ShortcutsDialog />
      <AlertsPrompt />
      {canAsk && <AskPanel open={asking} onOpenChange={setAsking} />}
    </AppContextMenu>
  );
}
