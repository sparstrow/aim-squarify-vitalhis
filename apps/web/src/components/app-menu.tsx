import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { BookOpen, Building2, CalendarCheck2, CalendarClock, CalendarDays, CalendarSearch, CalendarX2, Check, MapPin, Menu, MessagesSquare, NotebookPen, Receipt, Repeat, Scale, Settings, Stethoscope, Tent, TreePalm, UserCog, UserRoundX, Users, Workflow, type LucideIcon } from 'lucide-react';
import { APP_PAGES, menuFor, phoneBarFor, type AppPath, type MenuEntry, type MenuGroupName, type MenuPage } from '@vitalhis/shared';
import { useQuery } from '@tanstack/react-query';
import { AskIcon } from '@/components/ai-chat/ask-panel';
import { LogoMark } from '@/components/logo';
import { firstPage, visibleAreas } from '@/components/settings/nav';
import { UserMenu } from '@/components/top-bar';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useUnreadChats } from '@/lib/chat';
import { useCan, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { timeOffSummaryQuery } from '@/pages/time-off';

/**
 * The app's menu, from what the person may open (packages/shared/src/app-menu.ts): the rail on a
 * computer, whose groups open beside it, and the bar at the bottom of a phone with everything else
 * under More.
 */
const PAGE_ICONS: Record<AppPath, LucideIcon> = {
  '/chat': MessagesSquare,
  '/calendar': CalendarDays,
  '/appointments': CalendarClock,
  '/standing-sessions': Repeat,
  '/programs': Tent,
  '/cancellations': CalendarX2,
  '/slot-finder': CalendarSearch,
  '/cover': UserRoundX,
  '/schedule-proposals': CalendarCheck2,
  '/clients': Users,
  '/notes': NotebookPen,
  '/staff': UserCog,
  '/time-off': TreePalm,
  '/invoices': Receipt,
  '/amounts-check': Scale,
  '/services': Stethoscope,
  '/locations': MapPin,
  '/procedures': Workflow,
  '/knowledge': BookOpen,
};
const GROUP_ICONS: Record<MenuGroupName, LucideIcon> = {
  Sessions: CalendarClock,
  Planning: CalendarSearch,
  Team: UserCog,
  Billing: Receipt,
  Clinic: Building2,
  Guides: BookOpen,
};

/** Every page with its icon, for the breadcrumb and the command palette. */
export const NAV = APP_PAGES.map((p) => ({ ...p, icon: PAGE_ICONS[p.to] }));

const isOn = (pathname: string, to: string) => pathname === to || pathname.startsWith(`${to}/`);
const usePathname = () => useRouterState({ select: (s) => s.location.pathname });

/** What waits on each page: chats with something new, requests for the scheduling team to answer. */
type Counts = Partial<Record<AppPath, { n: number; text: string }>>;
function useCounts(): Counts {
  const canApprove = useCan('time_off.approve');
  const { data } = useQuery({ ...timeOffSummaryQuery, enabled: canApprove });
  const chats = useUnreadChats();
  const waiting = canApprove ? (data?.pending ?? 0) : 0;
  return {
    ...(chats > 0 && { '/chat': { n: chats, text: chats === 1 ? '1 chat with new messages' : `${chats} chats with new messages` } }),
    ...(waiting > 0 && { '/time-off': { n: waiting, text: `${waiting} waiting for approval` } }),
  };
}
const countOf = (counts: Counts, pages: readonly MenuPage[]) => {
  const found = pages.flatMap((p) => counts[p.to] ?? []);
  return found.length ? { n: found.reduce((sum, c) => sum + c.n, 0), text: found.map((c) => c.text).join(', ') } : undefined;
};

function CountBadge({ n, className }: { n: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-primary-foreground tabular-nums', className)}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

/** An icon with its name under it, as on the rail and the phone's bar. */
function Glyph({ icon: Icon, label, count }: { icon: LucideIcon | typeof AskIcon; label: string; count?: { n: number } }) {
  return (
    <>
      <span className="relative">
        <Icon className="size-[18px]" aria-hidden="true" />
        {count && <CountBadge n={count.n} className="absolute -top-2 left-2.5" />}
      </span>
      <span className="max-w-full truncate text-[11px] leading-3.5">{label}</span>
    </>
  );
}

// Rows share the height there is (--rail-row), so the whole menu fits a small laptop; a shorter window scrolls it.
const RAIL_ITEM =
  'flex h-(--rail-row) w-full shrink-0 flex-col items-center justify-center gap-0.5 rounded-md px-0.5 text-sidebar-foreground/75 outline-none transition-colors duration-(--dur-fast) hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50 data-[on=true]:bg-primary/15 data-[on=true]:font-medium data-[on=true]:text-sky-800 data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground dark:data-[on=true]:bg-primary/25 dark:data-[on=true]:text-sky-300';

const named = (label: string, count?: { text: string }) => (count ? `${label}, ${count.text}` : label);

function RailPage({ page, counts, on }: { page: MenuPage; counts: Counts; on: boolean }) {
  const count = counts[page.to];
  return (
    <Link to={page.to} data-on={on} aria-label={named(page.label, count)} title={page.short === page.label ? undefined : page.label} className={RAIL_ITEM}>
      <Glyph icon={PAGE_ICONS[page.to]} label={page.short} count={count} />
    </Link>
  );
}

/** A list that opens to the right of the rail. */
function Flyout({ name, trigger, children, align = 'start' }: { name: string; trigger: ReactNode; children: ReactNode; align?: 'start' | 'end' }) {
  return (
    <DropdownMenu>
      {trigger}
      <DropdownMenuContent side="right" align={align} sideOffset={10} collisionPadding={8} className="w-76 p-1.5">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{name}</DropdownMenuLabel>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FlyoutRow({ icon: Icon, label, about, on, count }: { icon: LucideIcon; label: string; about: string; on: boolean; count?: { n: number; text: string } }) {
  return (
    <>
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-md border', on ? 'border-transparent bg-primary/15 text-primary' : 'text-muted-foreground')}>
        <Icon className="size-4 text-current" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{about}</span>
      </span>
      {count && (
        <>
          <CountBadge n={count.n} />
          <span className="sr-only">{count.text}</span>
        </>
      )}
      {on && <Check className="size-4 text-primary" aria-hidden="true" />}
    </>
  );
}

function RailGroup({ entry, counts, pathname }: { entry: Extract<MenuEntry, { kind: 'group' }>; counts: Counts; pathname: string }) {
  const count = countOf(counts, entry.pages);
  return (
    <Flyout
      name={entry.name}
      trigger={
        <DropdownMenuTrigger data-on={entry.pages.some((p) => isOn(pathname, p.to))} aria-label={named(entry.name, count)} className={RAIL_ITEM}>
          <Glyph icon={GROUP_ICONS[entry.name]} label={entry.name} count={count} />
        </DropdownMenuTrigger>
      }
    >
      {entry.pages.map((p) => {
        const on = isOn(pathname, p.to);
        return (
          <DropdownMenuItem key={p.to} asChild className="gap-2.5 py-2">
            <Link to={p.to} aria-current={on ? 'page' : undefined}>
              <FlyoutRow icon={PAGE_ICONS[p.to]} label={p.label} about={p.about} on={on} count={counts[p.to]} />
            </Link>
          </DropdownMenuItem>
        );
      })}
    </Flyout>
  );
}

/** Settings: its areas (Organization, Configuration), each with its own second menu beside the page. */
function RailSettings({ pathname }: { pathname: string }) {
  const { data } = useSession();
  const navigate = useNavigate();
  const areas = visibleAreas(data?.user.permissions ?? []);
  if (!areas.length) return null;
  return (
    <Flyout
      name="Settings"
      align="end"
      trigger={
        <DropdownMenuTrigger data-on={isOn(pathname, '/settings')} aria-label="Settings" className={RAIL_ITEM}>
          <Glyph icon={Settings} label="Settings" />
        </DropdownMenuTrigger>
      }
    >
      {areas.map((a) => (
        <DropdownMenuItem key={a.id} className="gap-2.5 py-2" onSelect={() => void navigate({ to: firstPage(a) })}>
          <FlyoutRow icon={a.icon} label={a.label} about={a.description} on={false} />
        </DropdownMenuItem>
      ))}
    </Flyout>
  );
}

/** Computers and tablets: the menu down the left side. */
export function AppRail({ onAsk }: { onAsk?: () => void }) {
  const { data } = useSession();
  const pathname = usePathname();
  const counts = useCounts();
  const granted = data?.user.permissions ?? [];
  const entries = menuFor(granted);
  const rows = entries.length + (onAsk ? 1 : 0) + (visibleAreas(granted).length ? 1 : 0);
  return (
    <aside aria-label="Main navigation" className="hidden h-svh w-19 shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex" style={{ '--rail-row': `clamp(39px, calc((100svh - 4.5rem) / ${rows} - 2px), 52px)` } as CSSProperties}>
      <div className="grid h-12 shrink-0 place-items-center">
        <LogoMark className="size-7" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto px-1 pb-1.5 [scrollbar-width:none]">
        <nav aria-label="Pages" className="flex flex-col gap-0.5">
          {entries.map((e) =>
            e.kind === 'page' ? <RailPage key={e.page.to} page={e.page} counts={counts} on={isOn(pathname, e.page.to)} /> : <RailGroup key={e.name} entry={e} counts={counts} pathname={pathname} />,
          )}
        </nav>
        <div className="mt-auto flex shrink-0 flex-col gap-0.5 border-t border-sidebar-border pt-1">
          {onAsk && (
            <button type="button" onClick={onAsk} aria-label="Ask VitalHIS" title="Ask VitalHIS" className={RAIL_ITEM}>
              <Glyph icon={AskIcon} label="Ask" />
            </button>
          )}
          <RailSettings pathname={pathname} />
        </div>
      </div>
    </aside>
  );
}

const BAR_ITEM =
  'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset data-[on=true]:font-medium data-[on=true]:text-primary';
const TILE =
  'flex min-h-14 flex-col items-center justify-center gap-1 rounded-lg border bg-card px-1 py-1.5 text-center text-xs leading-tight font-medium outline-none active:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[on=true]:border-primary/50 data-[on=true]:bg-primary/10';

function Tile({ icon: Icon, label, note }: { icon: LucideIcon | typeof AskIcon; label: string; note?: string }) {
  return (
    <>
      <Icon className="size-[18px] text-muted-foreground" aria-hidden="true" />
      <span>
        {label}
        {note && <span className="block text-[11px] text-primary">{note}</span>}
      </span>
    </>
  );
}

/** Phones: the bar at the bottom. It holds what this person's work needs most; More has the rest. */
export function PhoneBar({ onAsk, onSignOut }: { onAsk?: () => void; onSignOut: () => void }) {
  const { data } = useSession();
  const pathname = usePathname();
  const counts = useCounts();
  const [more, setMore] = useState(false);
  // Also for links in the account menu.
  useEffect(() => setMore(false), [pathname]);
  const granted = data?.user.permissions ?? [];
  const bar = phoneBarFor(granted);
  const inBar = (p: MenuPage) => bar.some((b) => b.to === p.to);
  const rest = menuFor(granted).map((e) => ({ name: e.kind === 'group' ? e.name : null, pages: (e.kind === 'group' ? e.pages : [e.page]).filter((p) => !inBar(p)) }));
  const groups = rest.filter((g) => g.name && g.pages.length);
  const single = rest.filter((g) => !g.name).flatMap((g) => g.pages);
  const settings = visibleAreas(granted).length > 0;
  const waiting = countOf(counts, rest.flatMap((g) => g.pages));
  const close = () => setMore(false);
  const tile = (p: MenuPage) => (
    <Link key={p.to} to={p.to} onClick={close} data-on={isOn(pathname, p.to)} className={TILE}>
      <Tile icon={PAGE_ICONS[p.to]} label={p.label} note={counts[p.to] && `${counts[p.to]!.n} waiting`} />
    </Link>
  );
  return (
    <>
      <nav aria-label="Main navigation" className="flex h-[calc(3.5rem+env(safe-area-inset-bottom))] shrink-0 border-t bg-sidebar px-1 pb-[env(safe-area-inset-bottom)] md:hidden">
        {bar.map((p) => (
          <Link key={p.to} to={p.to} data-on={isOn(pathname, p.to)} aria-label={named(p.label, counts[p.to])} className={BAR_ITEM}>
            <Glyph icon={PAGE_ICONS[p.to]} label={p.short} count={counts[p.to]} />
          </Link>
        ))}
        <button type="button" onClick={() => setMore(true)} aria-haspopup="dialog" aria-expanded={more} aria-label={named('More', waiting)} data-on={more || !bar.some((p) => isOn(pathname, p.to))} className={BAR_ITEM}>
          <Glyph icon={Menu} label="More" count={waiting} />
        </button>
      </nav>
      <Sheet open={more} onOpenChange={setMore}>
        <SheetContent side="bottom" className="max-h-[92svh] gap-0 rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)] md:hidden">
          <SheetTitle className="shrink-0 px-4 pt-3.5 pb-1.5 text-base">More</SheetTitle>
          <SheetDescription className="sr-only">Every other page you can open, and your account.</SheetDescription>
          <div className="min-h-0 space-y-2 overflow-y-auto px-3 pb-3">
            {groups.map((g) => (
              <section key={g.name} aria-label={g.name!}>
                <h3 className="mb-1 px-1 text-xs text-muted-foreground">{g.name}</h3>
                <div className="grid grid-cols-3 gap-1.5">{g.pages.map(tile)}</div>
              </section>
            ))}
            {(single.length > 0 || onAsk || settings) && (
              <div className={cn('grid grid-cols-3 gap-1.5', groups.length > 0 && 'border-t pt-2')}>
                {single.map(tile)}
                {onAsk && (
                  <button type="button" className={TILE} onClick={() => { close(); onAsk(); }}>
                    <Tile icon={AskIcon} label="Ask VitalHIS" />
                  </button>
                )}
                {settings && (
                  <Link to="/settings" onClick={close} data-on={isOn(pathname, '/settings')} className={TILE}>
                    <Tile icon={Settings} label="Settings" />
                  </Link>
                )}
              </div>
            )}
          </div>
          <div className="shrink-0 border-t px-3 py-1.5">
            <UserMenu onSignOut={onSignOut} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
