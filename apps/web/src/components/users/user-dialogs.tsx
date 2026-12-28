import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { KeyRound, Loader2, Mail, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { PERMISSION_INFO, type Role, type UserAccount, type UserCreate, type UserLinkResult, type UserUpdate } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { HelpTarget } from '@/components/help/help-target';
import { lockedRoleReason, looksLikeEmail, ownRoleReason, RoleSelect, ShareLink, ROLE_NOT_YOURS, useAssignableRoles, useManageableRoles, useRoles } from '@/components/users/account-bits';
import { USERS_HELP } from '@/components/users/help';
import { api } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { useChangeOwnName, useSession } from '@/lib/session';

export const usersKey = ['users'] as const;

/** An account changed: refresh the Users page, the Staff page's account picker and the Roles page's counts. */
function useRefresh() {
  const queryClient = useQueryClient();
  return () => Promise.all([usersKey, ['staff'], ['roles']].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

/** What the picked role can do right now, from Roles & access. */
function RoleSummary({ role }: { role: Role }) {
  const roles = useRoles();
  const permissions = roles.data?.roles.find((r) => r.role === role)?.permissions;
  const text = () => {
    if (role === 'owner') return 'Can see and change everything.';
    if (permissions) return permissions.length ? `Can: ${permissions.map((p) => PERMISSION_INFO[p].label).join(' · ')}` : 'Can’t do anything yet.';
    return roles.isError ? 'Couldn’t load what this role can do.' : 'Loading what this role can do…';
  };
  return (
    <div className="space-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
      <p>{text()}</p>
      <Link to="/settings/roles" className="text-primary underline-offset-4 hover:underline">
        Change what each role can do
      </Link>
    </div>
  );
}

function LinkView({ result, onClose }: { result: UserLinkResult; onClose: () => void }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{result.reset ? 'Share the password reset link' : 'Share the set-up link'}</DialogTitle>
        <DialogDescription>
          The link for {result.user.name} couldn’t be emailed. Copy it and send it to them yourself.{' '}
          {result.reset ? 'They choose a new password with it. Their current one works until then.' : 'They choose their own password with it.'}
        </DialogDescription>
      </DialogHeader>
      {result.link && <ShareLink link={result.link} reset={result.reset} />}
      <DialogFooter>
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </>
  );
}

export function AddUserDialog({ onClose }: { onClose: () => void }) {
  const refresh = useRefresh();
  const roles = useAssignableRoles();
  const rolesLoaded = useRoles().isSuccess;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('staff');

  const create = useMutation({
    mutationFn: () => api<UserLinkResult>('/users', { method: 'POST', body: { name: name.trim(), email: email.trim(), role } satisfies UserCreate }),
    onSuccess: (res) => {
      void refresh();
      if (!res.emailSent) return;
      toast.success(`${res.user.name} added. A set-up link was sent to ${res.user.email}.`);
      onClose();
    },
  });
  const notYours = rolesLoaded && !roles.includes(role);
  const valid = name.trim().length > 0 && looksLikeEmail(email) && !notYours;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (valid && !create.isPending) create.mutate();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {create.data && !create.data.emailSent ? (
          <LinkView result={create.data} onClose={onClose} />
        ) : (
          <form onSubmit={onSubmit} className="min-w-0 space-y-4" noValidate>
            <DialogHeader>
              <DialogTitle>Add a user</DialogTitle>
              <DialogDescription>They sign in with this email, and get a link to choose their own password.</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="user-name">Name</Label>
              <Input id="user-name" autoComplete="off" autoFocus maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="user-email">Email</Label>
              <Input
                id="user-email"
                type="email"
                autoComplete="off"
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={email.length > 0 && !looksLikeEmail(email)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="user-role">
                <HelpTarget help={USERS_HELP.role}>Role</HelpTarget>
              </Label>
              <RoleSelect id="user-role" value={role} onChange={setRole} roles={roles} />
              <RoleSummary role={role} />
              {notYours && <p className="text-xs text-muted-foreground">{ROLE_NOT_YOURS}</p>}
              {role === 'staff' && !notYours && <p className="text-xs text-muted-foreground">After adding them, connect them on the Staff page so they see their own sessions.</p>}
            </div>
            {create.isError && (
              <p role="alert" className="text-sm text-destructive">
                {create.error.message}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={!valid || create.isPending}>
                {create.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
                Add user
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

const CONFIRM = {
  off: {
    title: (n: string) => `Turn off ${n}’s account?`,
    body: 'They’re signed out right away and can’t sign in until the account is turned back on. Nothing is deleted.',
    keep: 'Keep it on',
    go: 'Turn off',
  },
  remove: {
    title: (n: string) => `Remove ${n}?`,
    body: 'Their set-up link stops working. They haven’t used the account yet, so you can add them again later.',
    keep: 'Keep them',
    go: 'Remove',
  },
};

function statusText(user: UserAccount): string {
  if (user.status === 'off') return 'This account is turned off.';
  if (user.status === 'active') {
    const seen = user.lastLoginAt ? `Last signed in ${formatRelative(user.lastLoginAt)}.` : 'Hasn’t signed in yet.';
    return user.linkExpiresAt ? `${seen} A password reset link is open until ${formatDate(user.linkExpiresAt)}.` : seen;
  }
  return user.linkExpiresAt
    ? `Hasn’t chosen a password yet. Their link works until ${formatDate(user.linkExpiresAt)}.`
    : 'Hasn’t chosen a password, and their link has expired. Send a new one.';
}

/** Change a user's name or role, send a new set-up or password reset link, turn the account off / on, or remove an unused one. */
export function UserDialog({ user, onClose }: { user: UserAccount; onClose: () => void }) {
  const refresh = useRefresh();
  const me = useSession().data?.user;
  const roles = useAssignableRoles();
  const manageable = useManageableRoles();
  const [name, setName] = useState(user.name);
  const [role, setRole] = useState<Role>(user.role);
  const [confirm, setConfirm] = useState<keyof typeof CONFIRM | null>(null);

  const self = user.id === me?.id;
  const rolesLoaded = useRoles().isSuccess;
  const locked = self || !manageable.includes(user.role);

  const done = (message: string) => {
    void refresh();
    toast.success(message);
    onClose();
  };
  const update = useMutation({
    mutationFn: (body: UserUpdate) => api<UserAccount>(`/users/${user.id}`, { method: 'PATCH', body }),
    onSuccess: (_, body) => {
      if (body.isActive === undefined) done('Saved. It applies from their next click.');
      else done(body.isActive ? 'Account turned on' : 'Account turned off. They were signed out.');
    },
  });
  const ownName = useChangeOwnName(() => done('Your name was changed'));
  const newLink = useMutation({
    mutationFn: () => api<UserLinkResult>(`/users/${user.id}/link`, { method: 'POST' }),
    onSuccess: (res) => {
      if (res.emailSent) done(res.reset ? `A password reset link was sent to ${res.user.email}` : `A new set-up link was sent to ${res.user.email}`);
      else void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => api<void>(`/users/${user.id}`, { method: 'DELETE' }),
    onSuccess: () => done(`${user.name} removed`),
  });
  const pending = update.isPending || ownName.isPending || newLink.isPending || remove.isPending;
  const error = update.error ?? ownName.error ?? newLink.error ?? remove.error;
  const errorLine = error && (
    <p role="alert" className="text-sm text-destructive">
      {error.message}
    </p>
  );

  const change: UserUpdate = {
    ...(name.trim() !== user.name ? { name: name.trim() } : {}),
    ...(role !== user.role ? { role } : {}),
  };
  const canSave = name.trim().length > 0 && Object.keys(change).length > 0 && !pending;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    if (self) ownName.mutate(name.trim());
    else update.mutate(change);
  };

  const body = () => {
    if (newLink.data && !newLink.data.emailSent) return <LinkView result={newLink.data} onClose={onClose} />;
    if (confirm) {
      const c = CONFIRM[confirm];
      return (
        <>
          <DialogHeader>
            <DialogTitle>{c.title(user.name)}</DialogTitle>
            <DialogDescription>{c.body}</DialogDescription>
          </DialogHeader>
          {errorLine}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              {c.keep}
            </Button>
            <Button variant="destructive" disabled={pending} onClick={() => (confirm === 'off' ? update.mutate({ isActive: false }) : remove.mutate())}>
              {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {c.go}
            </Button>
          </DialogFooter>
        </>
      );
    }
    return (
      <form onSubmit={onSubmit} className="min-w-0 space-y-4" noValidate>
        <DialogHeader>
          <DialogTitle>{user.name}</DialogTitle>
          <DialogDescription className="break-words">{user.email}</DialogDescription>
        </DialogHeader>
        {(self || (locked && rolesLoaded)) && (
          <p className="text-sm text-muted-foreground">{self ? ownRoleReason(user.role) : lockedRoleReason(user.role)}</p>
        )}
        <div className="space-y-2">
          <Label htmlFor="user-name">Name</Label>
          <Input id="user-name" autoComplete="off" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} disabled={locked && !self} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="user-role">
            <HelpTarget help={USERS_HELP.role}>Role</HelpTarget>
          </Label>
          <RoleSelect id="user-role" value={role} onChange={setRole} roles={roles} disabled={locked} />
          <RoleSummary role={role} />
        </div>
        {!locked && (
          <div className="space-y-2 border-t pt-4">
            <p className="text-sm">{statusText(user)}</p>
            <div className="flex flex-wrap gap-2">
              {user.status === 'waiting' && (
                <>
                  <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => newLink.mutate()}>
                    {newLink.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Mail aria-hidden="true" />}
                    New set-up link
                  </Button>
                  <Button type="button" variant="ghost" size="sm" className="text-destructive" disabled={pending} onClick={() => setConfirm('remove')}>
                    Remove
                  </Button>
                </>
              )}
              {user.status === 'active' && (
                <>
                  <span className="inline-flex items-center gap-1">
                    <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => newLink.mutate()}>
                      {newLink.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <KeyRound aria-hidden="true" />}
                      Password reset link
                    </Button>
                    <HelpTarget help={USERS_HELP.reset}>{null}</HelpTarget>
                  </span>
                  <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setConfirm('off')}>
                    Turn off account
                  </Button>
                </>
              )}
              {user.status === 'off' && (
                <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => update.mutate({ isActive: true })}>
                  Turn account back on
                </Button>
              )}
            </div>
          </div>
        )}
        {errorLine}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {locked && !self ? 'Close' : 'Cancel'}
          </Button>
          {(!locked || self) && (
            <Button type="submit" disabled={!canSave}>
              {(update.isPending || ownName.isPending) && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save
            </Button>
          )}
        </DialogFooter>
      </form>
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">{body()}</DialogContent>
    </Dialog>
  );
}
