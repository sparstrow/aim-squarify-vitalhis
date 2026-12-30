import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Plus, Search, ShieldCheck, KeyRound } from 'lucide-react';
import { ROLE_LABELS, type Role, type UserAccount, type UsersResponse, type UserStatus } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RowCards, StatusTabs } from '@/components/data-table';
import { HelpTarget } from '@/components/help/help-target';
import { OpenStaffProfile } from '@/components/open-profile-button';
import type { HelpEntry } from '@/components/help/types';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { USERS_HELP } from '@/components/users/help';
import { AddUserDialog, UserDialog, usersKey } from '@/components/users/user-dialogs';
import { api } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { useCan, useCanAll, useSession } from '@/lib/session';
import { usePhone } from '@/lib/use-media';

/**
 * Users: everyone who can sign in and their role, plus open invites sent from staff profiles. Owners
 * and admins (users.manage) add people here and connect them to staff on the Staff page.
 */

type Tab = 'all' | UserStatus;

/** One line: an account, or an invite from a staff profile (no account until it's accepted). */
interface Line {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: UserStatus;
  staff: { id: string; name: string }[];
  note: string;
  expired: boolean;
  user: UserAccount | null;
}

function userNote(u: UserAccount): string {
  if (u.status === 'waiting') return u.linkExpiresAt ? `Link works until ${formatDate(u.linkExpiresAt)}` : 'Link expired';
  return u.lastLoginAt ? formatRelative(u.lastLoginAt) : 'Never';
}

function toLines(data: UsersResponse): Line[] {
  const accounts = data.users.map((u): Line => ({ ...u, note: userNote(u), expired: u.status === 'waiting' && !u.linkExpiresAt, user: u }));
  const invites = data.invites.map((i): Line => {
    const expired = new Date(i.expiresAt) <= new Date();
    return {
      id: i.id,
      name: i.staff.name,
      email: i.email,
      role: i.role,
      status: 'waiting',
      staff: [i.staff],
      note: expired ? 'Invite expired' : `Invite works until ${formatDate(i.expiresAt)}`,
      expired,
      user: null,
    };
  });
  return [...accounts, ...invites].sort((a, b) => a.name.localeCompare(b.name));
}

const COLUMNS: { key: string; label: string; help?: HelpEntry }[] = [
  { key: 'name', label: 'Name' },
  { key: 'role', label: 'Role', help: USERS_HELP.role },
  { key: 'staff', label: 'Staff profile', help: USERS_HELP.staff },
  { key: 'status', label: 'Status', help: USERS_HELP.status },
  { key: 'seen', label: 'Last signed in' },
];
const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'off', label: 'Turned off' },
];

export function UsersPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const me = useSession().data?.user;
  const phone = usePhone();
  const query = useQuery({ queryKey: usersKey, queryFn: () => api<UsersResponse>('/users'), enabled: allowed });
  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const lines = useMemo(() => (query.data ? toLines(query.data) : []), [query.data]);

  if (!allowed) return <NoAccess />;

  const q = search.trim().toLowerCase();
  const found = lines.filter((l) => !q || [l.name, l.email, ROLE_LABELS[l.role], ...l.staff.map((s) => s.name)].some((v) => v.toLowerCase().includes(q)));
  const inTab = (t: Tab) => found.filter((l) => t === 'all' || l.status === t);
  const shown = inTab(tab);
  const open = query.data?.users.find((u) => u.id === openId);

  const cell = (key: string, l: Line) => {
    switch (key) {
      case 'name':
        return (
          <div className="min-w-0">
            {l.user ? (
              <button
                type="button"
                className="block max-w-full truncate rounded-sm text-left font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setOpenId(l.id)}
              >
                {l.name}
                {l.id === me?.id && ' (you)'}
              </button>
            ) : (
              <span className="block truncate font-medium">{l.name}</span>
            )}
            <span className="block truncate text-xs font-normal text-muted-foreground">{l.email}</span>
          </div>
        );
      case 'role':
        return ROLE_LABELS[l.role];
      case 'staff':
        if (l.staff.length)
          return l.staff.map((s) => (
            <span key={s.id} className="flex min-w-0 items-center gap-1">
            <Link
              to="/staff/$staffId"
              params={{ staffId: s.id }}
              search={{ tab: 'access' }}
              className="min-w-0 truncate text-primary underline-offset-4 hover:underline"
            >
              {s.name}
            </Link>
            <OpenStaffProfile staffId={s.id} name={s.name} tab="access" />
            </span>
          ));
        return l.role === 'staff' ? (
          <Link to="/staff" className="text-amber-700 underline underline-offset-4 dark:text-amber-400">
            Connect on Staff
          </Link>
        ) : (
          <span className="text-muted-foreground">Not connected</span>
        );
      case 'status':
        return (
          <Badge variant={l.status === 'active' ? 'secondary' : 'outline'}>
            {l.status === 'active' ? 'Active' : l.status === 'off' ? 'Turned off' : l.user ? 'Waiting' : 'Invited'}
          </Badge>
        );
      default:
        return <span className={l.expired ? 'text-destructive' : 'text-muted-foreground'}>{l.note}</span>;
    }
  };

  return (
    <>
      <PageHeader
        compact
        help={USERS_HELP.users}
        title="Users"
        description="Everyone who can sign in, and their role. Connect therapists to their profile on the Staff page."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/settings/roles">
                <ShieldCheck aria-hidden="true" />
                Roles & access
              </Link>
            </Button>
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" />
              Add user
            </Button>
          </div>
        }
      />
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <StatusTabs items={TABS.map((t) => ({ ...t, count: inTab(t.id).length }))} value={tab} onChange={setTab} />
            <div className="relative w-full md:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                type="search"
                aria-label="Search users"
                placeholder="Search name, email or role"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 pl-8"
              />
            </div>
          </div>
          {!query.isPending && shown.length === 0 ? (
            <EmptyState
              icon={<KeyRound />}
              title="No users here"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setTab('all');
                    setSearch('');
                  }}
                >
                  Show everyone
                </Button>
              }
            >
              Nobody matches this tab and search.
            </EmptyState>
          ) : (
            <Card className="gap-0 overflow-hidden py-0">
              {phone ? (
                <RowCards
                  label="Users"
                  rows={shown}
                  loading={query.isPending}
                  columns={COLUMNS}
                  titleKey="name"
                  badgeKey="status"
                  wideKeys={['seen']}
                  renderCell={cell}
                  rowId={(l) => l.id}
                  rowLabel={(l) => l.name}
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      {COLUMNS.map((c) => (
                        <TableHead key={c.key}>{c.help ? <HelpTarget help={c.help}>{c.label}</HelpTarget> : c.label}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody aria-busy={query.isPending}>
                    {query.isPending
                      ? Array.from({ length: 6 }, (_, i) => (
                          <TableRow key={i}>
                            {COLUMNS.map((c) => (
                              <TableCell key={c.key}>
                                <Skeleton className="h-4 w-full max-w-32" />
                              </TableCell>
                            ))}
                          </TableRow>
                        ))
                      : shown.map((l) => (
                          <TableRow key={l.id}>
                            {COLUMNS.map((c) => (
                              <TableCell key={c.key} className="max-w-64">
                                {cell(c.key, l)}
                              </TableCell>
                            ))}
                          </TableRow>
                        ))}
                  </TableBody>
                </Table>
              )}
            </Card>
          )}
        </>
      )}
      {adding && <AddUserDialog onClose={() => setAdding(false)} />}
      {open && <UserDialog key={open.id} user={open} onClose={() => setOpenId(null)} />}
    </>
  );
}
