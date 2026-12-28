import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Loader2, MailX } from 'lucide-react';
import { PASSWORD_MIN_LENGTH, type InvitePreview, type SessionResponse } from '@vitalhis/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { LogoMark } from '@/components/logo';
import { api, ApiRequestError } from '@/lib/api';
import { forgetEverything, sessionQuery } from '@/lib/session';
import { announceSessionChange } from '@/lib/return-to';
import { useTabTitle } from '@/lib/tab-title';

/**
 * Read the invite token from the link (`/accept-invite#token=…`) once, then take it out of the address
 * bar. The fragment never reaches a server log or a Referer header; the API gets it in a POST body.
 */
function takeToken(): string | null {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  return token;
}

const fmtDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** Public page for a one-time link: set up the account you were invited to, or choose a new password. Signs you in when done. */
export function AcceptInvitePage() {
  const [token, setToken] = useState(takeToken);
  // Another link opened in this tab while the page is open.
  useEffect(() => {
    const onHash = () => {
      const next = takeToken();
      if (next) {
        setToken(next);
        setName(null);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  const preview = useQuery({
    // The token is part of the key so a different link never shows another invite; dropped from the
    // cache as soon as the page closes.
    queryKey: ['invite-preview', token],
    queryFn: () => api<InvitePreview>('/invites/inspect', { method: 'POST', body: { token } }),
    enabled: !!token,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  // A password reset link: the account exists, so only the password is asked for.
  const reset = preview.data?.reset === true;
  const title = !preview.data ? 'Your account link' : reset ? 'Choose a new password' : 'Set up your account';
  useTabTitle(title);

  const accept = useMutation({
    mutationFn: () => api<SessionResponse>('/invites/accept', { method: 'POST', body: { token, name: (name ?? preview.data?.name ?? '').trim(), password } }),
    onSuccess: async (session) => {
      setPassword('');
      setConfirm('');
      forgetEverything(queryClient);
      queryClient.setQueryData(sessionQuery.queryKey, session);
      announceSessionChange();
      await navigate({ to: '/' });
    },
  });

  const shownName = name ?? preview.data?.name ?? '';
  const mismatch = confirm.length > 0 && confirm !== password;
  const tooShort = password.length > 0 && password.length < PASSWORD_MIN_LENGTH;
  const canSubmit = shownName.trim().length > 0 && password.length >= PASSWORD_MIN_LENGTH && confirm === password && !accept.isPending;
  const acceptError = accept.error instanceof ApiRequestError ? accept.error.message : accept.error ? 'Something went wrong. Please try again.' : null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (canSubmit) accept.mutate();
  };

  const invalid = !token || (preview.error instanceof ApiRequestError && preview.error.status === 404) || accept.error instanceof ApiRequestError && accept.error.code === 'invite_invalid';

  const body = () => {
    if (invalid) {
      return (
        <CardContent className="flex flex-col items-center gap-3 py-6 text-center max-md:px-4">
          <MailX className="size-8 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium">This link can’t be used</p>
          <p className="text-sm text-muted-foreground">It has expired, was already used, or was replaced by a newer one. Ask the clinic for a new one.</p>
          <Button variant="outline" size="sm" onClick={() => void navigate({ to: '/login' })}>
            Go to sign in
          </Button>
        </CardContent>
      );
    }
    if (preview.isError) {
      return (
        <CardContent className="space-y-3 max-md:px-4">
          <Alert variant="destructive" role="alert">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{preview.error.message}</AlertDescription>
          </Alert>
          <Button variant="outline" className="w-full" onClick={() => void preview.refetch()}>
            Try again
          </Button>
        </CardContent>
      );
    }
    if (!preview.data) {
      return (
        <CardContent className="space-y-4 max-md:px-4" aria-busy="true" aria-label="Loading your link">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </CardContent>
      );
    }
    return (
      <CardContent className="max-md:px-4">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {acceptError && (
            <Alert variant="destructive" role="alert">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{acceptError}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <Label htmlFor="invite-email">Email</Label>
            <Input id="invite-email" type="email" autoComplete="username" value={preview.data.email} readOnly className="bg-muted/50" />
          </div>
          {!reset && (
            <div className="space-y-2">
              <Label htmlFor="invite-name">Your name</Label>
              <Input id="invite-name" autoComplete="name" required maxLength={200} value={shownName} onChange={(e) => setName(e.target.value)} />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="invite-password">{reset ? 'New password' : 'Password'}</Label>
            <Input
              id="invite-password"
              type="password"
              autoComplete="new-password"
              autoFocus
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={tooShort}
              aria-describedby="invite-password-hint"
            />
            <p id="invite-password-hint" className={tooShort ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
              At least {PASSWORD_MIN_LENGTH} characters.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="invite-confirm">{reset ? 'Confirm new password' : 'Confirm password'}</Label>
            <Input
              id="invite-confirm"
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              aria-invalid={mismatch}
              aria-describedby={mismatch ? 'invite-confirm-error' : undefined}
            />
            {mismatch && (
              <p id="invite-confirm-error" className="text-xs text-destructive">
                The passwords don’t match.
              </p>
            )}
          </div>
          <Button type="submit" className="w-full" disabled={!canSubmit}>
            {accept.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {accept.isPending ? (reset ? 'Saving…' : 'Setting up…') : reset ? 'Save new password' : 'Create account'}
          </Button>
          <p className="text-center text-xs text-muted-foreground">This link expires on {fmtDate.format(new Date(preview.data.expiresAt))}.</p>
        </form>
      </CardContent>
    );
  };

  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <div className="w-full min-w-0 max-w-sm space-y-6 animate-in fade-in-0 slide-in-from-bottom-2 duration-(--dur-slow) ease-(--ease-decelerate)">
        <div className="flex flex-col items-center gap-2 text-center">
          <LogoMark className="size-10" />
          <span className="text-lg font-semibold tracking-tight">VitalHIS</span>
        </div>
        <Card>
          <CardHeader className="max-md:px-4">
            <CardTitle className="text-xl">{title}</CardTitle>
            {preview.data && (
              <CardDescription>
                {reset ? 'You’ll be signed in, and signed out everywhere else.' : 'You’ve been invited to the clinic’s VitalHIS. Choose a password to finish.'}
              </CardDescription>
            )}
          </CardHeader>
          {body()}
        </Card>
      </div>
    </main>
  );
}
