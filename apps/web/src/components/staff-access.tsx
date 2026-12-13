import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AtSign, Check, Copy, Loader2, Mail, Pencil, ShieldCheck, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import {
  canAssignRole,
  INVITE_TTL_DAYS,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  ROLES,
  type AccountUpdate,
  type InviteCreateResult,
  type Role,
  type StaffAccess,
  type StaffEmailSave,
  type StaffMember,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/states';
import { api } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { useCan, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { HelpTarget } from '@/components/help/help-target';
import { STAFF_HELP } from '@/components/staff-profile/help';

/**
 * Access section of a staff profile: who can sign in as this staff member and with which role.
 * Owner and admin only (users.manage); nobody else sees roles, their own included.
 */

const accessKey = (staffId: string) => ['staff', 'access', staffId] as const;

/** Roles the signed-in owner/admin may give, most access first. */
function useAssignableRoles(): Role[] {
  const me = useSession().data?.user;
  return me ? ROLES.filter((r) => canAssignRole(me, r)) : [];
}

function RoleSelect({ id, value, onChange, roles, disabled }: { id?: string; value: Role; onChange: (r: Role) => void; roles: Role[]; disabled?: boolean }) {
  // Show the current role even if this user may not give it (an admin looking at an owner).
  const options = roles.includes(value) ? roles : [value, ...roles];
  return (
    <Select value={value} onValueChange={(v) => onChange(v as Role)} disabled={disabled}>
      <SelectTrigger id={id} size="sm" className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((r) => (
          <SelectItem key={r} value={r} disabled={!roles.includes(r)}>
            {ROLE_LABELS[r]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ─── Invite ───

function InviteDialog({
  member,
  open,
  onOpenChange,
  initial,
}: {
  member: StaffMember;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: { email: string; role: Role } | null;
}) {
  const queryClient = useQueryClient();
  const roles = useAssignableRoles();
  const [email, setEmail] = useState(initial?.email ?? '');
  const [role, setRole] = useState<Role>(initial?.role ?? 'staff');
  // Only when email isn't set up (or failed): the link to share by hand. Kept in memory only.
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const send = useMutation({
    mutationFn: () => api<InviteCreateResult>(`/staff/${member.id}/invite`, { method: 'POST', body: { email, role } }),
    onSuccess: (res) => {
      queryClient.setQueryData(accessKey(member.id), res.access);
      if (res.emailSent) {
        toast.success(`Invite sent to ${res.access.invite?.email ?? email}`);
        onOpenChange(false);
      } else {
        setLink(res.link);
      }
    },
  });

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.success('Invite link copied');
    } catch {
      toast.error('Couldn’t copy. Select the link and copy it.');
    }
  };

  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (validEmail && !send.isPending) send.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{link ? 'Share the invite link' : `Invite ${member.name}`}</DialogTitle>
          <DialogDescription>
            {link
              ? 'Email isn’t set up on the server, so nothing was sent. Copy this link and send it to them yourself.'
              : 'They get an email with a link to set their password. Their account is linked to this staff member.'}
          </DialogDescription>
        </DialogHeader>

        {link ? (
          <div className="space-y-2">
            <div className="flex gap-2">
              <Input readOnly value={link} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
              <Button type="button" variant="outline" onClick={() => void copy()} aria-label="Copy invite link">
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Anyone with this link can create the account, so send it only to them. It works once and expires in {INVITE_TTL_DAYS} days.
            </p>
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="invite-email">Email</Label>
              <Input
                id="invite-email"
                type="email"
                autoComplete="off"
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={send.isError || (email.length > 0 && !validEmail)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-role">
                <HelpTarget help={STAFF_HELP.inviteRole}>Access</HelpTarget>
              </Label>
              <RoleSelect id="invite-role" value={role} onChange={setRole} roles={roles} />
              <p className="text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</p>
            </div>
            {send.isError && (
              <p role="alert" className="text-sm text-destructive">
                {send.error.message}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!validEmail || send.isPending}>
                {send.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Mail aria-hidden="true" />}
                Send invite
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─── Saved email (invite later) ───

const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/** Their email, kept on the staff member so they can be invited later. Saving sends nothing. */
function SavedEmail({ staffId, saved, onSaved }: { staffId: string; saved: string | null; onSaved: (next: StaffAccess) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(saved ?? '');
  const save = useMutation({
    mutationFn: (body: StaffEmailSave) => api<StaffAccess>(`/staff/${staffId}/email`, { method: 'PUT', body }),
    onSuccess: (next) => {
      onSaved(next);
      setEditing(false);
      toast.success(next.savedEmail ? 'Email saved. Nothing was sent.' : 'Email removed');
    },
  });
  const valid = value.trim() === '' || looksLikeEmail(value);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (valid && !save.isPending) save.mutate({ email: value.trim() });
  };

  if (!editing)
    return (
      <div className="flex items-center gap-2 text-sm">
        <AtSign className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <HelpTarget help={STAFF_HELP.savedEmail}>{null}</HelpTarget>
        {saved ? <span className="min-w-0 truncate">{saved}</span> : <span className="text-muted-foreground">No email saved</span>}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto h-7"
          onClick={() => {
            setValue(saved ?? '');
            save.reset();
            setEditing(true);
          }}
        >
          <Pencil aria-hidden="true" />
          {saved ? 'Change' : 'Add email'}
        </Button>
      </div>
    );

  return (
    <form onSubmit={onSubmit} className="space-y-2" noValidate>
      <Label htmlFor={`saved-email-${staffId}`} className="text-xs">
        Email
      </Label>
      <Input
        id={`saved-email-${staffId}`}
        type="email"
        autoComplete="off"
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-invalid={save.isError || !valid}
        placeholder="name@example.com"
      />
      {save.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {save.error.message}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{valid ? 'Saved for later: no invite is sent. Leave it empty to remove it.' : 'Enter a full email address.'}</p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!valid || save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          Save email
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// ─── The section ───

export function AccessSection({ member }: { member: StaffMember }) {
  const canManage = useCan('users.manage');
  const me = useSession().data?.user;
  const roles = useAssignableRoles();
  const queryClient = useQueryClient();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);

  const access = useQuery({
    queryKey: accessKey(member.id),
    queryFn: () => api<StaffAccess>(`/staff/${member.id}/access`),
    enabled: canManage,
  });
  const onSaved = (next: StaffAccess) => {
    queryClient.setQueryData(accessKey(member.id), next);
    void queryClient.invalidateQueries({ queryKey: ['staff'], exact: true });
  };

  const update = useMutation({
    mutationFn: (body: AccountUpdate) => api<StaffAccess>(`/staff/${member.id}/account`, { method: 'PATCH', body }),
    onSuccess: (next, body) => {
      onSaved(next);
      setConfirmOff(false);
      if (body.role) toast.success(`Access changed to ${ROLE_LABELS[body.role]}`);
      else toast.success(body.isActive ? 'Account turned on' : 'Account turned off. They were signed out.');
    },
    onError: (err) => toast.error(err.message),
  });
  const cancel = useMutation({
    mutationFn: () => api<StaffAccess>(`/staff/${member.id}/invite`, { method: 'DELETE' }),
    onSuccess: (next) => {
      onSaved(next);
      toast.success('Invite cancelled. Its link no longer works.');
    },
    onError: (err) => toast.error(err.message),
  });

  if (!canManage) return null;

  const heading = (
    <div className="flex items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
        <HelpTarget help={STAFF_HELP.access}>Access</HelpTarget>
      </h3>
      <Button variant="link" size="sm" className="h-auto p-0 text-xs" asChild>
        <Link to="/roles">What each role can do</Link>
      </Button>
    </div>
  );

  const content = () => {
    if (access.isError) return <ErrorState message={access.error.message} onRetry={() => void access.refetch()} />;
    if (!access.data)
      return (
        <div className="space-y-2" aria-busy="true" aria-label="Loading access">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-8 w-full" />
        </div>
      );
    const { account, invite } = access.data;

    if (account) {
      const self = account.id === me?.id;
      const locked = self || !roles.includes(account.role);
      return (
        <div className="space-y-3">
          <div className="flex items-start gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
              <UserRound className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{account.name}</p>
              <p className="truncate text-xs text-muted-foreground">{account.email}</p>
              <p className="text-xs text-muted-foreground">
                {account.lastLoginAt ? `Last signed in ${formatRelative(account.lastLoginAt)}` : 'Hasn’t signed in yet'}
              </p>
            </div>
            <HelpTarget help={STAFF_HELP.accessStatus} label="account status">
              <Badge variant={account.isActive ? 'secondary' : 'outline'}>{account.isActive ? 'Active' : 'Turned off'}</Badge>
            </HelpTarget>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`access-role-${member.id}`} className="text-xs">
              <HelpTarget help={STAFF_HELP.accessRole}>Role</HelpTarget>
            </Label>
            <RoleSelect
              id={`access-role-${member.id}`}
              value={account.role}
              roles={roles}
              disabled={locked || update.isPending}
              onChange={(role) => role !== account.role && update.mutate({ role })}
            />
            <p className="text-xs text-muted-foreground">
              {self ? 'This is your account: another owner or admin has to change it.' : locked ? 'Only an owner can change an Owner account.' : ROLE_DESCRIPTIONS[account.role]}
            </p>
          </div>
          {!locked &&
            (account.isActive ? (
              <Button variant="outline" size="sm" onClick={() => setConfirmOff(true)} disabled={update.isPending}>
                Turn off account
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => update.mutate({ isActive: true })} disabled={update.isPending}>
                {update.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                Turn account back on
              </Button>
            ))}
          <Dialog open={confirmOff} onOpenChange={setConfirmOff}>
            <DialogContent className="sm:max-w-sm">
              <DialogHeader>
                <DialogTitle>Turn off {account.name}’s account?</DialogTitle>
                <DialogDescription>They’re signed out right away and can’t sign in until the account is turned back on. Nothing is deleted.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setConfirmOff(false)}>
                  Keep it on
                </Button>
                <Button variant="destructive" onClick={() => update.mutate({ isActive: false })} disabled={update.isPending}>
                  {update.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                  Turn off
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      );
    }

    if (invite) {
      return (
        <div className="space-y-2">
          <p className="text-sm">
            Invited <span className="font-medium">{invite.email}</span> as {ROLE_LABELS[invite.role]}.
          </p>
          <p className={cn('text-xs', invite.expired ? 'text-destructive' : 'text-muted-foreground')}>
            {invite.expired ? `The invite expired on ${formatDate(invite.expiresAt)}. Send a new one.` : `Sent ${formatRelative(invite.createdAt)} · expires ${formatDate(invite.expiresAt)}`}
          </p>
          <SavedEmail staffId={member.id} saved={access.data.savedEmail} onSaved={onSaved} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={invite.expired ? 'default' : 'outline'} onClick={() => setInviteOpen(true)}>
              <Mail aria-hidden="true" />
              Send a new invite
            </Button>
            <Button size="sm" variant="ghost" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
              {cancel.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Cancel invite
            </Button>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">No app account yet.</p>
        <SavedEmail staffId={member.id} saved={access.data.savedEmail} onSaved={onSaved} />
        <Button size="sm" onClick={() => setInviteOpen(true)}>
          <Mail aria-hidden="true" />
          {access.data.savedEmail ? 'Invite now' : 'Invite to VitalHIS'}
        </Button>
      </div>
    );
  };

  const invite = access.data?.invite;
  const savedEmail = access.data?.savedEmail ?? null;
  return (
    <section className="space-y-3 rounded-lg border p-3" aria-label="Access">
      {heading}
      {content()}
      {inviteOpen && (
        <InviteDialog
          member={member}
          open={inviteOpen}
          onOpenChange={setInviteOpen}
          initial={invite ? { email: invite.email, role: invite.role } : savedEmail ? { email: savedEmail, role: 'staff' } : null}
        />
      )}
    </section>
  );
}
