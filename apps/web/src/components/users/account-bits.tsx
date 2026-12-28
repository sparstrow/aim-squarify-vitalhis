import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { canAssignRole, canManageAccount, INVITE_TTL_DAYS, PASSWORD_RESET_TTL_HOURS, ROLE_LABELS, type Role, type RolesResponse } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

/** Pieces shared by the Users page and the Access section of a staff profile. */

export const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/** What every role can do right now, from Roles & access. Needs users.manage. */
export const useRoles = (enabled = true) => useQuery({ queryKey: ['roles'], queryFn: () => api<RolesResponse>('/roles'), enabled });

/** Roles the signed-in person may give, most access first. Empty while loading. */
export function useAssignableRoles(enabled = true): Role[] {
  const me = useSession().data?.user;
  const roles = useRoles(enabled).data?.roles;
  return me && roles ? roles.filter((r) => canAssignRole(me, r.role, r.permissions)).map((r) => r.role) : [];
}

/** Roles whose accounts the signed-in person may change (turn off, link), even if they can't give them. Empty while loading. */
export function useManageableRoles(enabled = true): Role[] {
  const me = useSession().data?.user;
  const roles = useRoles(enabled).data?.roles;
  return me && roles ? roles.filter((r) => canManageAccount(me, r.role, r.permissions)).map((r) => r.role) : [];
}

export const ROLE_NOT_YOURS = 'This role can see or do things you can’t, so someone who has that access has to give it.';

/** Why someone else's account can't be changed, given its role isn't one this person may change. */
export const lockedRoleReason = (role: Role) =>
  role === 'owner' ? 'Only an owner can change an Owner account.' : 'This role sees dollar values, so only someone who sees them too can change this account.';

/** Why you can't change the role on your own account. */
export const ownRoleReason = (role: Role) =>
  role === 'owner' ? 'This is your account. You can change your name; another owner has to change your role.' : 'This is your account. You can change your name; someone else who manages accounts has to change your role.';

/** The same, where the name can't be changed either (the staff pane). */
export const ownAccessReason = (role: Role) => `This is your account. ${role === 'owner' ? 'Another owner' : 'Someone else who manages accounts'} has to change your role.`;

export function RoleSelect({ id, value, onChange, roles, disabled }: { id?: string; value: Role; onChange: (r: Role) => void; roles: Role[]; disabled?: boolean }) {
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

/** The one-time link to send by hand when it wasn't emailed. Kept in memory only. */
export function ShareLink({ link, reset = false }: { link: string; reset?: boolean }) {
  const what = reset ? 'Reset link' : 'Invite link';
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.success(`${what} copied`);
    } catch {
      toast.error('Couldn’t copy. Select the link and copy it.');
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input readOnly value={link} aria-label={what} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
        <Button type="button" variant="outline" onClick={() => void copy()} aria-label={`Copy ${what.toLowerCase()}`}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Anyone with this link can {reset ? 'sign in to the account with a password they choose' : 'set up the account'}, so send it only to them. It works once and
        expires in {reset ? `${PASSWORD_RESET_TTL_HOURS} hours` : `${INVITE_TTL_DAYS} days`}.
      </p>
    </div>
  );
}
