import { useEffect, useState, type FormEvent } from 'react';
import { useRouter, useSearch } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Info, Loader2 } from 'lucide-react';
import type { SessionResponse } from '@vitalhis/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LogoMark } from '@/components/logo';
import { api, ApiRequestError } from '@/lib/api';
import { announceSessionChange, comeBack, useSessionChange } from '@/lib/return-to';
import { forgetEverything, sessionQuery, useSession } from '@/lib/session';
import { useTabTitle } from '@/lib/tab-title';

const REASONS = {
  idle: 'You were signed out after a period of inactivity, to keep client information safe. Sign in to go back to the page you were on.',
  expired: 'Your session ended, so you were signed out to keep client information safe. Sign in to go back to the page you were on.',
  'signed-out': 'You’ve been signed out.',
} as const;

export function LoginPage() {
  useTabTitle('Sign in');
  const search = useSearch({ from: '/login' });
  const router = useRouter();
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const login = useMutation({
    mutationFn: () => api<SessionResponse>('/auth/login', { method: 'POST', body: { email, password } }),
    onSuccess: (session) => {
      forgetEverything(queryClient);
      setPassword('');
      queryClient.setQueryData(sessionQuery.queryKey, session);
      announceSessionChange();
    },
    onError: () => setPassword(''),
  });

  // Signed in here, or in another tab: back to the page this tab was on.
  useSessionChange(() => {}, { onFocus: true });
  const userId = session?.user.id;
  useEffect(() => {
    if (userId) comeBack(router, userId, search.redirect);
  }, [router, userId, search.redirect]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate();
  };

  const error = login.error instanceof ApiRequestError ? login.error.message : login.error ? 'Something went wrong. Please try again.' : null;

  if (userId) return null;

  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <div className="w-full min-w-0 max-w-sm space-y-6 animate-in fade-in-0 slide-in-from-bottom-2 duration-(--dur-slow) ease-(--ease-decelerate)">
        <div className="flex flex-col items-center gap-2 text-center">
          <LogoMark className="size-10" />
          <span className="text-lg font-semibold tracking-tight">VitalHIS</span>
        </div>
        <Card>
          <CardHeader className="max-md:px-4">
            <CardTitle className="text-xl">Sign in</CardTitle>
            <CardDescription>Use your clinic account.</CardDescription>
          </CardHeader>
          <CardContent className="max-md:px-4">
            <form onSubmit={onSubmit} className="space-y-4" noValidate>
              {search.reason && !error && (
                <Alert>
                  <Info aria-hidden="true" />
                  <AlertDescription>{REASONS[search.reason]}</AlertDescription>
                </Alert>
              )}
              {error && (
                <Alert variant="destructive" role="alert">
                  <AlertCircle aria-hidden="true" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="username"
                  autoFocus
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-invalid={!!error}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={!!error}
                />
              </div>
              <Button type="submit" className="w-full" disabled={login.isPending || !email || !password}>
                {login.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                {login.isPending ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>
          </CardContent>
        </Card>
        <p className="text-center text-xs text-muted-foreground">Forgot your password? Ask a clinic owner or admin to reset it.</p>
      </div>
    </main>
  );
}
