import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Info, Search, UserCog, Users, type LucideIcon } from 'lucide-react';
import type { CalendarResponse, CalendarSession } from '@vitalhis/shared';
import { useOwnSessionsOnly } from '@/lib/session';
import { useTabTitle } from '@/lib/tab-title';
import { usePhone } from '@/lib/use-media';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { PhoneMore } from '@/components/phone-more';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { CALENDAR_HELP } from './help';
import { AppointmentDetailsPane } from '@/components/appointment-panel';
import { DisciplineLegend } from './session-chip';
import { FullDayButton } from './full-day';
import { RemoveSession, SessionEditContext, SessionEditPane, type SessionEdit } from './session-edit';
import { WEEK_STARTS_ON } from '@/lib/calendar';
import { cn } from '@/lib/utils';

const SCREENS: { to: '/calendar' | '/calendar/staff' | '/calendar/clients'; label: string; icon: LucideIcon }[] = [
  { to: '/calendar', label: 'Schedule', icon: CalendarDays },
  { to: '/calendar/staff', label: 'Staff view', icon: UserCog },
  { to: '/calendar/clients', label: 'Client view', icon: Users },
];

/**
 * A calendar page: everything above the grid is packed close, and into the page's own margin, so the
 * grid gets the height.
 */
export function CalendarPage({ children }: { children: ReactNode }) {
  return <div className="flex min-h-0 flex-1 flex-col gap-2 md:-my-3">{children}</div>;
}

/**
 * The top line of a calendar page: the links between Schedule, Staff view and Client view, with the
 * `showing` choice, the totals and the Key beside them (`children`, a CalendarStatus). The name of the
 * page is in the top bar already. A phone has no room for `showing` here: the toolbar has it. Someone who sees only their own sessions gets "My calendar" without the links: the other two
 * views compare people.
 */
export function CalendarHeader({ showing, children }: { showing?: ReactNode; children?: ReactNode }) {
  const phone = usePhone();
  const own = useOwnSessionsOnly();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const screen = SCREENS.find((s) => s.to === pathname);
  useTabTitle(own ? 'My calendar' : screen && screen.to !== '/calendar' ? screen.label : 'Calendar');
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      {own ? (
        <h1 className="text-lg leading-8 font-semibold tracking-tight">
          <HelpTarget help={CALENDAR_HELP.mine}>My calendar</HelpTarget>
        </h1>
      ) : (
        <div className="flex max-w-full min-w-0 items-center gap-1">
          <h1 className="sr-only">Calendar</h1>
          <nav aria-label="Calendar screens" className="inline-flex max-w-full overflow-x-auto rounded-lg border bg-muted/50 p-0.5">
            {SCREENS.map(({ to, label, icon: Icon }) => (
              <Link
                key={to}
                to={to}
                activeOptions={{ exact: true }}
                className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-(--dur-fast) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[status=active]:bg-background data-[status=active]:text-foreground data-[status=active]:shadow-sm pointer-coarse:h-9"
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {label}
              </Link>
            ))}
          </nav>
          <HelpTarget help={CALENDAR_HELP.calendar} label="the calendar">
            {null}
          </HelpTarget>
        </div>
      )}
      {!phone && showing && <div className="flex items-center gap-4">{showing}</div>}
      {children && <div className="@container min-w-0 flex-1 basis-72">{children}</div>}
    </div>
  );
}

/** Where the calendar is and how it moves. Left out for a usual week, which has no dates. */
export interface CalendarNav {
  heading: string;
  date: Date;
  onDateChange: (d: Date) => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  /** e.g. "week", for "Previous week". */
  stepLabel: string;
}

function DateNav(props: CalendarNav) {
  const [open, setOpen] = useState(false);
  const phone = usePhone();
  // A phone has no room for the year; it shows it only when it isn't this one.
  const thisYear = props.date.getFullYear() === new Date().getFullYear();
  const heading = phone && thisYear ? props.heading.replace(/, \d{4}/g, '') : props.heading;
  return (
    <div className="order-1 flex min-w-0 items-center gap-1 max-md:w-full">
      <Button variant="outline" size="sm" className="h-8 shrink-0" onClick={props.onToday} title="Today (T)">
        Today
      </Button>
      <Button variant="ghost" size="icon" className="size-8 shrink-0" onClick={props.onPrev} aria-label={`Previous ${props.stepLabel}`} title={`Previous ${props.stepLabel} (←)`}>
        <ChevronLeft />
      </Button>
      <Button variant="ghost" size="icon" className="size-8 shrink-0 max-md:order-last" onClick={props.onNext} aria-label={`Next ${props.stepLabel}`} title={`Next ${props.stepLabel} (→)`}>
        <ChevronRight />
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" className="h-8 min-w-0 gap-1 px-2 text-base font-semibold max-md:flex-1 max-md:justify-center max-md:px-1 max-md:text-sm" aria-label={`${props.heading}. Pick a date`}>
            <span className="truncate">{heading}</span>
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            selected={props.date}
            defaultMonth={props.date}
            weekStartsOn={WEEK_STARTS_ON}
            onSelect={(d) => {
              if (!d) return;
              props.onDateChange(d);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/**
 * The toolbar of every calendar, always in this order: the dates, what narrows them (search, Filter,
 * `tools`, `options`), then what is shown and how (`showing`, `modes`) and New session (`action`).
 * One row where it fits, else the dates and the view on the first and the rest on the second; on a
 * tablet the dates, search and Filter come first. It goes by its own width (a container query), so a
 * profile or an open sidebar counts too. On a phone: dates; search and Filter, with the rest folded;
 * then the view and New session, in thumb reach.
 */
export function CalendarToolbar(props: {
  nav?: CalendarNav;
  search: string;
  onSearchChange: (s: string) => void;
  searchPlaceholder: string;
  searchRef?: RefObject<HTMLInputElement | null>;
  filter?: ReactNode;
  /** Advanced filter and saved views. */
  tools?: ReactNode;
  options?: ReactNode;
  showing?: ReactNode;
  modes?: ReactNode;
  action?: ReactNode;
}) {
  const { nav, tools, options, showing, modes, action } = props;
  // A phone's last row has room for one of the two beside New session.
  const phone = usePhone();
  const foldShowing = phone && !!nav && !!modes;
  const folded = foldShowing ? showing : null;
  // One row from the width its controls need, the search giving way: with `options` they take more.
  // Too narrow for the dates and the view together (a tablet): the search and Filter go beside the
  // dates, the search giving way, so ticking a filter never moves the row; the rest goes below.
  const [narrowOrder, viewOrder] = options
    ? ['@[79rem]:order-2 @[79rem]:w-auto @[79rem]:min-w-min @[79rem]:flex-1 @[79rem]:flex-nowrap', '@[79rem]:order-3']
    : ['@[76rem]:order-2 @[76rem]:w-auto @[76rem]:min-w-min @[76rem]:flex-1 @[76rem]:flex-nowrap', '@[76rem]:order-3'];
  return (
    <div className="@container">
      <div className="flex flex-wrap items-center gap-2">
        {nav && <DateNav {...nav} />}
        <div className={cn('flex min-w-0 flex-wrap items-center gap-2 max-md:contents md:@max-[60rem]:contents', nav ? cn('order-3 w-full', narrowOrder) : 'order-1')}>
          <div className="relative max-md:order-2 max-md:min-w-0 max-md:flex-1 max-md:basis-24 md:max-w-56 md:min-w-28 md:flex-1 md:@max-[60rem]:max-w-none md:@max-[60rem]:order-2 md:@max-[60rem]:min-w-0 md:@max-[60rem]:basis-24">
            <Label htmlFor="calendar-search" className="sr-only">
              {props.searchPlaceholder}
            </Label>
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              ref={props.searchRef}
              id="calendar-search"
              type="search"
              placeholder={phone ? 'Search' : props.searchPlaceholder}
              title={`${props.searchPlaceholder} (/)`}
              className="h-8 pl-8 text-xs"
              value={props.search}
              onChange={(e) => props.onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') e.currentTarget.blur();
              }}
              autoComplete="off"
            />
          </div>
          {props.filter}
          {(tools || options || folded) && (
            <PhoneMore label="Options" className="gap-x-4 max-md:order-5 md:@max-[60rem]:order-3 md:@max-[60rem]:flex md:@max-[60rem]:items-center md:@max-[60rem]:gap-x-3" buttonClassName="max-md:order-4">
              {folded}
              {tools}
              {options}
            </PhoneMore>
          )}
        </div>
        <div className={cn('order-2 ml-auto flex items-center gap-2 max-md:order-6 max-md:ml-0 max-md:w-full max-md:justify-between md:@max-[60rem]:order-4', viewOrder)}>
          {!foldShowing && showing}
          {modes}
          {action}
        </div>
      </div>
    </div>
  );
}

/** Day / Week / … switch, the same on every calendar. */
export function CalendarModes<M extends string>({ modes, value, onChange }: { modes: readonly { id: M; label: string; key: string }[]; value: M; onChange: (m: M) => void }) {
  return (
    <div role="group" aria-label="Calendar view" className="inline-flex rounded-lg border bg-muted/50 p-0.5">
      {modes.map((m) => (
        <button
          key={m.id}
          type="button"
          aria-pressed={value === m.id}
          title={`${m.label} (${m.key})`}
          onClick={() => onChange(m.id)}
          className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm max-md:px-2 pointer-coarse:h-9"
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

/** An on/off choice in the toolbar, with its ⓘ. */
export function ToolbarSwitch({ label, help, checked, onChange }: { label: string; help: HelpEntry; checked: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} />
      <HelpTarget help={help}>
        <Label htmlFor={id} className="cursor-pointer text-xs font-normal">
          {label}
        </Label>
      </HelpTarget>
    </div>
  );
}

/** How the lists in the Key are laid out: one under the other. */
export const KEY_LIST = 'flex-col items-start gap-y-2';

/** "Key": what the colours and marks on the sessions mean. */
export function KeyButton({ colours, marks, className, variant = 'ghost' }: { colours: ReactNode; marks: ReactNode; className?: string; variant?: 'ghost' | 'outline' }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant={variant} size="sm" className={cn('gap-1.5 px-2 text-xs font-normal text-muted-foreground', className)}>
          <Info className="size-3.5" aria-hidden="true" />
          Key
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70dvh] w-64 space-y-3 overflow-y-auto" onOpenAutoFocus={(e) => e.preventDefault()}>
        <section className="space-y-2">
          <h2 className="text-xs font-semibold">Colours</h2>
          {colours}
        </section>
        <section className="space-y-2">
          <h2 className="text-xs font-semibold">Marks</h2>
          {marks}
        </section>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The totals on the left, the colours and the Key on the right: beside the calendar's links, or under
 * the toolbar on a profile. `marks`
 * (the outlines, symbols and shading) are explained in the Key; a phone has the colours there too.
 */
export function CalendarStatus({ summary, disciplines, only, draft, marks, hours }: { /** Undefined while loading. */ summary?: ReactNode; disciplines: CalendarResponse['disciplines']; only?: readonly CalendarSession[]; draft?: boolean; marks?: ReactNode; /** The view has hours down the side: offer Full day. */ hours?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-x-4 gap-y-1 max-md:items-center">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground tabular-nums md:min-h-6" aria-live="polite">
        {summary ?? <Skeleton className="h-3.5 w-44" />}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <DisciplineLegend part="colours" disciplines={disciplines} only={only} className="max-md:hidden @max-[48rem]:hidden" />
        {hours && <FullDayButton />}
        <KeyButton
          className="h-6 max-md:h-8 max-md:border"
          colours={<DisciplineLegend part="colours" disciplines={disciplines} only={only} className={KEY_LIST} />}
          marks={
            <>
              <DisciplineLegend part="marks" disciplines={disciplines} only={only} draft={draft} className={KEY_LIST} />
              {marks}
            </>
          }
        />
      </div>
    </div>
  );
}

/**
 * The calendar body beside the appointment details pane. `openId` = the session shown in the pane.
 * Edit, a drag and Duplicate put their form there instead, so the calendar stays in reach (`edit`,
 * from useSessionEdit); Cancel brings back what was there.
 */
export function CalendarWithPane({ page, openId, onClose, onOpen, edit, children }: { /** On a calendar page, not a profile. */ page?: boolean; openId: string | null; onClose: () => void; onOpen: (id: string) => void; edit: SessionEdit; children: ReactNode }) {
  const gone = (id: string) => id === openId && onClose();
  const { removing, closeRemoving } = edit;
  const onRemoved = useCallback(
    (deleted: boolean) => {
      closeRemoving();
      if (deleted && removing === openId) onClose();
    },
    [closeRemoving, removing, openId, onClose],
  );
  // On a profile the calendar is further down the page: bring all of the form in view, with its Save.
  const box = useRef<HTMLDivElement>(null);
  const editing = edit.editing && `${edit.editing.kind}:${edit.editing.id}`;
  useEffect(() => {
    if (!editing) return;
    box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    // The form takes room from the calendar: the card being changed can end up behind its right edge.
    const card = box.current?.querySelector('[data-unsaved]');
    const scroller = card?.closest('[data-drag-scroll]');
    if (!card || !scroller) return;
    const hidden = card.getBoundingClientRect().right - (scroller.getBoundingClientRect().left + scroller.clientWidth);
    if (hidden > 0) scroller.scrollBy({ left: hidden + 8, behavior: 'smooth' });
  }, [editing]);
  // The form needs height for its fields, but a calendar page must not get longer than the screen.
  const height = page ? 'md:min-h-64' : editing ? 'md:min-h-[34rem]' : 'md:min-h-92';
  // contain:size: the box takes the space left on screen instead of growing with its content, so
  // only the grid (and the pane) scroll, not the whole page.
  return (
    <SessionEditContext.Provider value={edit}>
      <div ref={box} className={cn('flex flex-1 gap-4 max-md:min-h-0 md:[contain:size]', height)}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
        {editing ? (
          // A therapist change replaces the session: its old details are gone, so the pane closes.
          <SessionEditPane key={editing} edit={edit} onReplaced={gone} />
        ) : (
          openId && <AppointmentDetailsPane key={openId} id={openId} onClose={onClose} onEdit={() => edit.edit?.(openId)} onOpen={onOpen} onDuplicate={edit.duplicate && (() => edit.duplicate!(openId))} />
        )}
        {removing && <RemoveSession id={removing} onClose={onRemoved} />}
      </div>
    </SessionEditContext.Provider>
  );
}
