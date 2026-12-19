import { useMemo, useState } from 'react';
import { Link, Navigate, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { NoAccess } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { SETTINGS_HELP } from './help';
import { areaOf, firstPage, searchPages, visibleAreas, type SettingsArea, type SettingsPage } from './nav';

function useSettingsNav() {
  const { data } = useSession();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const areas = useMemo(() => visibleAreas(data?.user.permissions ?? []), [data]);
  const current = areas.find((a) => a.id === areaOf(pathname)?.id) ?? areas[0];
  return { areas, current, pathname };
}

/**
 * Settings: a second menu beside the main one, as in the prototype. The area (Organization,
 * Configuration) picks the groups shown; a search finds a page in any area. Below md the rail
 * becomes one menu above the page.
 */
export function SettingsLayout() {
  const { areas, current, pathname } = useSettingsNav();
  if (!current) return <NoAccess />;
  return (
    <div className="-m-3 flex flex-1 md:-mx-5 md:-my-5">
      <aside aria-label="Settings menu" className="sticky top-0 hidden h-[calc(100svh-3.5rem)] w-60 shrink-0 flex-col border-r bg-background md:flex">
        <SettingsRail areas={areas} current={current} pathname={pathname} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col gap-5 p-3 md:px-6 md:py-5">
        <MobileSettingsMenu areas={areas} current={current} pathname={pathname} />
        <Outlet />
      </div>
    </div>
  );
}

/** /settings itself: the first page this person may open. */
export function SettingsIndex() {
  const { current } = useSettingsNav();
  if (!current) return <NoAccess />;
  return <Navigate to={firstPage(current)} replace />;
}

function SettingsRail({ areas, current, pathname }: { areas: SettingsArea[]; current: SettingsArea; pathname: string }) {
  const [query, setQuery] = useState('');
  const results = searchPages(areas, query);
  return (
    <>
      <div className="space-y-3 px-3 pt-5 pb-3">
        <div className="px-2">
          <HelpTarget help={SETTINGS_HELP.areas}>
            <p className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">Settings</p>
          </HelpTarget>
          <AreaSwitcher areas={areas} current={current} />
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            placeholder="Search settings…"
            aria-label="Search settings"
            className="h-9 pl-8"
          />
        </div>
      </div>
      <nav className="flex-1 space-y-4 overflow-y-auto px-3 pb-5" aria-label={query ? 'Settings search results' : `${current.label} settings`}>
        {query ? (
          results.length ? (
            <ul className="space-y-0.5">
              {results.map((p) => (
                <li key={p.to}>
                  <RailLink page={p} pathname={pathname} caption={`${p.area} · ${p.group}`} onNavigate={() => setQuery('')} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-2 text-sm text-muted-foreground">No settings match “{query}”.</p>
          )
        ) : (
          current.groups.map((g) => (
            <section key={g.label} className="space-y-0.5">
              <h3 className="px-2 pb-1 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">{g.label}</h3>
              <ul className="space-y-0.5">
                {g.pages.map((p) => (
                  <li key={p.to}>
                    <RailLink page={p} pathname={pathname} />
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </nav>
    </>
  );
}

function RailLink({ page, pathname, caption, onNavigate }: { page: SettingsPage; pathname: string; caption?: string; onNavigate?: () => void }) {
  const Icon = page.icon;
  const active = pathname.startsWith(page.to);
  return (
    <Link
      to={page.to}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-foreground/80 outline-none transition-colors duration-(--dur-fast) hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50',
        active && 'bg-primary/10 font-medium text-primary hover:bg-primary/15 hover:text-primary',
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0">
        <span className="block truncate">{page.label}</span>
        {caption && <span className="block truncate text-xs font-normal text-muted-foreground">{caption}</span>}
      </span>
    </Link>
  );
}

/** The area title, which switches to another area (the same choice as the main sidebar's Settings menu). */
function AreaSwitcher({ areas, current }: { areas: SettingsArea[]; current: SettingsArea }) {
  const navigate = useNavigate();
  if (areas.length < 2) return <h2 className="text-lg font-semibold tracking-tight">{current.label}</h2>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="-ml-1 flex items-center gap-1 rounded-md px-1 text-lg font-semibold tracking-tight outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <h2>{current.label}</h2>
        <ChevronsUpDown className="size-4 text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">Switch settings area</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {areas.map((a) => {
          const Icon = a.icon;
          return (
            <DropdownMenuItem key={a.id} onSelect={() => void navigate({ to: firstPage(a) })} className="items-start">
              <Icon className="mt-0.5" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{a.label}</span>
                <span className="block text-xs text-muted-foreground">{a.description}</span>
              </span>
              {a.id === current.id && <Check className="mt-0.5" aria-hidden="true" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Phones: every settings page in one menu, by area and group. */
function MobileSettingsMenu({ areas, current, pathname }: { areas: SettingsArea[]; current: SettingsArea; pathname: string }) {
  const navigate = useNavigate();
  const page = current.groups.flatMap((g) => g.pages).find((p) => pathname.startsWith(p.to));
  return (
    <div className="md:hidden">
      <DropdownMenu>
        <DropdownMenuTrigger className="flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <span className="truncate">
            <span className="text-muted-foreground">Settings · {current.label} · </span>
            <span className="font-medium">{page?.label ?? 'Pick a page'}</span>
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
          {areas.map((a, i) => (
            <DropdownMenuGroup key={a.id}>
              {i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel>{a.label}</DropdownMenuLabel>
              {a.groups.flatMap((g) => g.pages).map((p) => {
                const Icon = p.icon;
                return (
                  <DropdownMenuItem key={p.to} onSelect={() => void navigate({ to: p.to })}>
                    <Icon aria-hidden="true" /> {p.label}
                    {pathname.startsWith(p.to) && <Check className="ml-auto" aria-hidden="true" />}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
