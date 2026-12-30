import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, Loader2, Lock, Minus, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import {
  ACCESS_AREAS,
  ACCESS_OPS,
  accessLevel,
  covers,
  grantBlocked,
  normalizePermissions,
  PERMISSION_GROUPS,
  PERMISSION_INFO,
  PERMISSION_REQUIRES,
  PERMISSIONS,
  permissionDependents,
  type AccessLevel,
  type AccessOp,
  type Permission,
  type Role,
  type RoleAccess,
  type RolesResponse,
  type RolesUpdate,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { JumpBar } from '@/components/settings/parts';
import { ErrorState, NoAccess, PageHeader } from '@/components/states';
import { ExportDialog, type ExportScopeOption } from '@/components/export/export-dialog';
import { HelpTarget } from '@/components/help/help-target';
import { ADMIN_HELP } from '@/components/locations/help';
import { api, apiBlob } from '@/lib/api';
import { sessionQuery, useCan, useCanAll, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

/**
 * Roles & access: what each role can do. Owners and admins (users.manage) tick permissions per role
 * and save; the API applies them on everyone's next request. The Owner role always has everything,
 * and you can't take "Manage accounts and access" away from your own role.
 */

const rolesKey = ['roles'] as const;
const JUMP = PERMISSION_GROUPS.map((g) => ({ id: `roles-${g.key}`, label: g.label }));
type Grants = Partial<Record<Role, Permission[]>>;

const sameSet = (a: readonly Permission[], b: readonly Permission[]) => a.length === b.length && a.every((p) => b.includes(p));
const nameOf = (p: Permission) => PERMISSION_INFO[p].label;
/** Removing this also needs to keep `users.manage` on your own role. */
const KEEP_FOR_SELF: readonly Permission[] = ['users.manage', 'settings.access', ...(PERMISSION_REQUIRES['users.manage'] ?? [])];

function withoutPermission(current: readonly Permission[], p: Permission): Permission[] {
  const drop = new Set<Permission>([p]);
  // Everything that needs it, and what needs those.
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of [...drop]) for (const dep of permissionDependents(d)) if (!drop.has(dep)) (drop.add(dep), (grew = true));
  }
  return current.filter((x) => !drop.has(x));
}

export function RolesPage() {
  const allowed = useCanAll(['users.manage', 'settings.access']);
  const canExport = useCan('data.export');
  const me = useSession().data?.user;
  const myRole = me?.role;
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: rolesKey, queryFn: () => api<RolesResponse>('/roles'), enabled: allowed });
  const [draft, setDraft] = useState<Grants>({});
  const [exportOpen, setExportOpen] = useState(false);

  const roles = query.data?.roles ?? [];
  const exportScopes = useMemo<ExportScopeOption[]>(
    () => [{ id: 'all', label: 'All saved permissions', count: query.data ? PERMISSIONS.length : 0 }],
    [query.data],
  );
  const exportColumns = useMemo(
    () => [
      { key: 'group', label: 'Group' },
      { key: 'permission', label: 'Permission' },
      { key: 'description', label: 'Description' },
      ...roles.map((r) => ({ key: r.role, label: r.label })),
    ],
    [roles],
  );
  const current = (r: RoleAccess): Permission[] => draft[r.role] ?? r.permissions;
  const changed = roles.filter((r) => draft[r.role] && !sameSet(draft[r.role]!, r.permissions));
  const dirty = changed.length > 0;

  // Unsaved edits: ask before the tab closes.
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  const save = useMutation({
    mutationFn: () => {
      const grants: Grants = Object.fromEntries(changed.map((r) => [r.role, draft[r.role]!]));
      return api<RolesResponse>('/roles', { method: 'PUT', body: { grants } satisfies RolesUpdate });
    },
    onSuccess: async (next) => {
      queryClient.setQueryData(rolesKey, next);
      setDraft({});
      // Your own role may have changed: refresh what this screen shows you.
      await queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
      toast.success('Saved. It applies to everyone from their next click.');
    },
    onError: (err) => toast.error(err.message),
  });

  /** Billing ticks this person can't change stay as saved, whatever else a click adds, removes or resets. */
  const allowedOnly = (r: RoleAccess, next: readonly Permission[]) =>
    PERMISSIONS.filter((p) => (me && grantBlocked(me, r.role, p) ? r.permissions : next).includes(p));

  const setRole = (r: RoleAccess, wanted: Permission[]) => {
    const next = allowedOnly(r, wanted);
    setDraft((d) => {
      const copy = { ...d };
      if (sameSet(next, r.permissions)) delete copy[r.role];
      else copy[r.role] = next;
      return copy;
    });
  };

  const toggle = (r: RoleAccess, p: Permission, on: boolean) => {
    const cur = current(r);
    setRole(r, on ? normalizePermissions([...cur, p]) : withoutPermission(cur, p));
  };

  const resetToDefault = (r: RoleAccess) => {
    const next = r.role === myRole ? normalizePermissions([...r.defaults, 'users.manage', 'settings.access']) : [...r.defaults];
    setRole(r, next);
  };

  const grantsByRole = Object.fromEntries(roles.map((r) => [r.role, current(r)])) as Record<Role, Permission[]>;

  if (!allowed) return <NoAccess />;

  const saving = dirty && (
    <div className="flex shrink-0 items-center gap-2">
      <span className="text-sm text-muted-foreground max-lg:sr-only" aria-live="polite">
        {changed.length === 1 ? `${changed[0]!.label} changed` : `${changed.length} roles changed`}
      </span>
      <Button variant="outline" size="sm" onClick={() => setDraft({})} disabled={save.isPending}>
        Discard
      </Button>
      <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>
        {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
        Save changes
      </Button>
    </div>
  );
  const actions = canExport ? (
    <span className="inline-flex items-center gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 gap-1.5 text-xs"
        disabled={query.isPending || query.isError || !query.data}
        onClick={() => setExportOpen(true)}
      >
        <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <span>Export</span>
      </Button>
      <HelpTarget help={ADMIN_HELP.rolesExport} label="Export">
        {null}
      </HelpTarget>
    </span>
  ) : undefined;

  return (
    <>
      <PageHeader
        compact
        help={ADMIN_HELP.roles}
        title="Roles & access"
        description="What each role can do. Give people a role on the Users page or their staff profile. Changes apply from everyone’s next click."
        actions={actions}
      />
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <Card aria-busy="true" aria-label="Loading roles">
          <CardContent className="space-y-3">
            {Array.from({ length: 10 }, (_, i) => (
              <Skeleton key={i} className="h-6 w-full" />
            ))}
          </CardContent>
        </Card>
      ) : (
        <>
          <JumpBar sections={JUMP} end={saving} />
          {/* From xl the page scrolls and the role names stay under the bar. Narrower, the table scrolls both ways in its own box, with the names on top. */}
          <Card className="-mt-2 gap-0 rounded-lg py-0 shadow-none max-xl:overflow-hidden">
            <Table className="text-sm" containerClassName="scroll-mt-12 max-xl:max-h-[calc(100svh-13rem)] max-xl:overflow-auto xl:overflow-visible">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="sticky top-0 z-10 min-w-64 rounded-tl-lg bg-card py-2 align-bottom shadow-[inset_0_-1px_0_var(--border)] max-md:left-0 max-md:z-20 max-md:w-36 max-md:min-w-36 max-md:max-w-36 xl:top-11"><HelpTarget help={ADMIN_HELP.permissionColumn}>Permission</HelpTarget></TableHead>
                  {roles.map((r) => {
                    const cur = current(r);
                    return (
                      <TableHead key={r.role} className="sticky top-0 z-10 w-21 min-w-21 bg-card px-1 py-2 text-center align-bottom whitespace-normal shadow-[inset_0_-1px_0_var(--border)] last:rounded-tr-lg xl:top-11">
                        <span className="flex items-center justify-center gap-1 font-medium text-foreground">
                          {r.locked && <Lock className="size-3 text-muted-foreground" aria-hidden="true" />}
                          {r.label}
                        </span>
                        <span className="block text-xs font-normal text-muted-foreground">
                          {r.accounts === 1 ? '1 account' : `${r.accounts} accounts`}
                        </span>
                        {!r.locked && !sameSet(cur, allowedOnly(r, r.defaults)) && (
                          <Button
                            variant="link"
                            size="sm"
                            className="h-auto p-0 text-xs font-normal"
                            onClick={() => resetToDefault(r)}
                            aria-label={`Reset ${r.label} to default`}
                          >
                            <RotateCcw className="size-3" aria-hidden="true" />
                            Default
                          </Button>
                        )}
                      </TableHead>
                    );
                  })}
                </TableRow>
              </TableHeader>
              <TableBody>
                {PERMISSION_GROUPS.flatMap((g) => {
                  const perms = PERMISSIONS.filter((p) => PERMISSION_INFO[p].group === g.key);
                  return [
                    <TableRow key={g.key} id={`roles-${g.key}`} tabIndex={-1} className="scroll-mt-30 bg-muted/40 outline-none hover:bg-muted/40">
                      <TableCell colSpan={roles.length + 1} className="py-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                        <span className="max-md:sticky max-md:left-2">{g.label}</span>
                      </TableCell>
                    </TableRow>,
                    ...perms.map((p) => (
                      <TableRow key={p}>
                        <TableCell className="py-1.5 whitespace-normal max-md:sticky max-md:left-0 max-md:z-10 max-md:w-36 max-md:min-w-36 max-md:max-w-36 max-md:bg-card max-md:px-2">
                          <span className="block font-medium">{nameOf(p)}</span>
                          <span className="block text-xs text-muted-foreground max-md:hidden">
                            {PERMISSION_INFO[p].hint}
                            {PERMISSION_REQUIRES[p] && ` Includes ${PERMISSION_REQUIRES[p]!.map(nameOf).join(', ').toLowerCase()}.`}
                          </span>
                        </TableCell>
                        {roles.map((r) => {
                          const cur = current(r);
                          const on = cur.includes(p);
                          const was = r.permissions.includes(p);
                          const selfLock = r.role === myRole && on && KEEP_FOR_SELF.includes(p);
                          const dependents = on ? permissionDependents(p).filter((d) => cur.includes(d)) : [];
                          const blocked = me ? grantBlocked(me, r.role, p) : null;
                          const reason = r.locked
                            ? `${r.label} always has full access.`
                            : blocked === 'never'
                              ? `${r.label} can’t be given this.`
                              : blocked === 'not_held'
                                ? 'You can’t change this because you don’t have it yourself.'
                            : selfLock
                              ? 'Your own role: you can’t take this away from yourself.'
                              : dependents.length
                                ? `Unticking also removes ${dependents.map(nameOf).join(', ').toLowerCase()}.`
                                : undefined;
                          return (
                            <TableCell key={r.role} className={cn('px-1 py-1.5 text-center', on !== was && 'bg-primary/10')} title={reason}>
                              <Checkbox
                                checked={on || ((!!blocked || r.locked) && covers(cur, p))}
                                disabled={r.locked || !!blocked || selfLock || save.isPending}
                                onCheckedChange={(v) => toggle(r, p, v === true)}
                                aria-label={`${r.label}: ${nameOf(p)}`}
                                className="align-middle"
                              />
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    )),
                  ];
                })}
              </TableBody>
            </Table>
          </Card>
          <CrudSummary roles={roles} grants={grantsByRole} />
        </>
      )}
      {canExport && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          title="Export roles & access"
          subtitle="Two sheets: permissions, and create/read/update/delete"
          phi={false}
          noun={['permission', 'permissions']}
          scopes={exportScopes}
          columns={exportColumns}
          filenamePrefix="roles"
          onExport={() => apiBlob('/roles/export', undefined)}
        />
      )}
    </>
  );
}

// ─── Create / read / update / delete per area, from the ticks above ───

const OP_LETTER: Record<AccessOp, string> = { create: 'C', read: 'R', update: 'U', delete: 'D' };
const OP_NAME: Record<AccessOp, string> = { create: 'Create', read: 'Read', update: 'Update', delete: 'Delete' };

function LevelCell({ level }: { level: AccessLevel }) {
  if (level === 'yes') return <Check className="mx-auto size-4 text-primary" aria-label="Yes" />;
  if (level === 'own')
    return (
      <HelpTarget help={ADMIN_HELP.ownOnly}>
        <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
          Own only
        </Badge>
      </HelpTarget>
    );
  return <Minus className="mx-auto size-4 text-muted-foreground/50" aria-label="No" />;
}

function CrudSummary({ roles, grants }: { roles: RoleAccess[]; grants: Record<Role, Permission[]> }) {
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="py-4">
        <CardTitle className="text-base"><HelpTarget help={ADMIN_HELP.crudSummary}>What that means: create, read, update, delete</HelpTarget></CardTitle>
        <CardDescription>
          Follows the ticks above, including unsaved ones. Sessions and clients come from Clockify, so nobody creates them here.
        </CardDescription>
      </CardHeader>
      <Table className="text-sm">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="min-w-64 max-md:sticky max-md:left-0 max-md:z-10 max-md:w-36 max-md:min-w-36 max-md:max-w-36 max-md:bg-card">Area</TableHead>
            {roles.map((r) => (
              <TableHead key={r.role} className="w-32 text-center max-md:w-24 max-md:min-w-24 max-md:px-1">
                {r.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {ACCESS_AREAS.flatMap((area) =>
            ACCESS_OPS.filter((op) => area.ops[op]).map((op, i) => (
              <TableRow key={`${area.key}:${op}`} className={cn(i === 0 && 'border-t-2')}>
                <TableCell className="py-1.5 whitespace-normal max-md:sticky max-md:left-0 max-md:z-10 max-md:w-36 max-md:min-w-36 max-md:max-w-36 max-md:bg-card max-md:px-2">
                  {i === 0 && <span className="block font-medium">{area.label}</span>}
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <span
                      className="inline-flex size-5 shrink-0 items-center justify-center rounded border text-[10px] font-semibold"
                      title={OP_NAME[op]}
                      aria-label={OP_NAME[op]}
                    >
                      {OP_LETTER[op]}
                    </span>
                    {area.ops[op]!.label}
                  </span>
                </TableCell>
                {roles.map((r) => (
                  <TableCell key={r.role} className="text-center max-md:px-1">
                    <LevelCell level={accessLevel(grants[r.role] ?? [], area, op)} />
                  </TableCell>
                ))}
              </TableRow>
            )),
          )}
        </TableBody>
      </Table>
    </Card>
  );
}
