import { useCallback, useEffect, useState } from 'react';
import { useRouter, type ErrorComponentProps } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Loader2, WifiOff } from 'lucide-react';
import { EmptyState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { ApiRequestError } from '@/lib/api';
import { leaveForSignIn } from '@/lib/return-to';
import { sessionQuery } from '@/lib/session';
import { useTabTitle } from '@/lib/tab-title';

const RETRY_MS = 10_000;
/** Pages that work without signing in: never sent to sign-in from here. */
const PUBLIC_PATHS = ['/login', '/accept-invite'];

type Status = 'checking' | 'unreachable' | 'broken';

const TITLES: Record<Status, string> = {
  checking: 'One moment…',
  unreachable: 'Can’t reach the server',
  broken: 'This page ran into a problem',
};

/**
 * Shown when a page can't open. It asks the server whether the sign-in still counts: if it ended, goes to
 * the sign-in page by itself; if the server can't be reached, keeps trying and opens the page once it can.
 * The error itself is never shown.
 */
export function ErrorPage({ error }: ErrorComponentProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>('checking');
  useTabTitle(TITLES[status]);

  const check = useCallback(async () => {
    if (PUBLIC_PATHS.includes(router.latestLocation.pathname)) return setStatus('broken');
    try {
      const session = await queryClient.fetchQuery({ ...sessionQuery, staleTime: 0 });
      if (!session) await leaveForSignIn(router, queryClient, 'expired');
      // The page couldn't open because the server didn't answer, and now it does.
      else if (error instanceof ApiRequestError) await router.invalidate();
      else setStatus('broken');
    } catch {
      setStatus('unreachable');
    }
  }, [router, queryClient, error]);

  useEffect(() => void check(), [check]);

  useEffect(() => {
    if (status !== 'unreachable') return;
    const again = () => void check();
    const id = window.setInterval(again, RETRY_MS);
    window.addEventListener('online', again);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('online', again);
    };
  }, [status, check]);

  return (
    <div className="mx-auto w-full max-w-2xl p-6" role={status === 'checking' ? 'status' : 'alert'}>
      {status === 'checking' && (
        <EmptyState icon={<Loader2 className="animate-spin" />} title={TITLES.checking}>
          Checking that you’re still signed in.
        </EmptyState>
      )}
      {status === 'unreachable' && (
        <EmptyState icon={<WifiOff />} title={TITLES.unreachable} action={<Button variant="outline" size="sm" onClick={() => void check()}>Try now</Button>}>
          Check your internet connection. We’ll keep trying, and this page will open by itself once we’re connected.
        </EmptyState>
      )}
      {status === 'broken' && (
        <EmptyState
          icon={<AlertCircle />}
          title={TITLES.broken}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" onClick={() => void router.invalidate()}>Try again</Button>
              {/* A full load, so nothing of the broken page is left behind. */}
              <Button asChild variant="outline" size="sm"><a href="/">Go home</a></Button>
            </div>
          }
        >
          Try again. If it keeps happening, tell the person who looks after VitalHIS which page you were on.
        </EmptyState>
      )}
    </div>
  );
}
