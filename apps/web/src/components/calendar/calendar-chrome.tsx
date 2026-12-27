import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Search, UserCog, Users, type LucideIcon } from 'lucide-react';
import { useOwnSessionsOnly } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PageHeader } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { CALENDAR_HELP } from './help';
import { AppointmentDetailsPane } from '@/components/appointment-panel';
import { RemoveSession, SessionEditContext, SessionEditPane, type SessionEdit } from './session-edit';
import { WEEK_STARTS_ON } from '@/lib/calendar';
import { cn } from '@/lib/utils';

const SCREENS: { to: '/calendar' | '/calendar/staff' | '/calendar/clients'; label: string; icon: LucideIcon }[] = [
  { to: '/calendar', label: 'Schedule', icon: CalendarDays },
  { to: '/calendar/staff', label: 'Staff view', icon: UserCog },
  { to: '/calendar/clients', label: 'Client view', icon: Users },
];

/**
 * "Calendar" header with links between Schedule, Staff view and Client view. Someone who sees only
 * their own sessions gets "My calendar" without the links: the other two views compare people.
 */
export function CalendarHeader({ description, actions }: { description: string; actions?: ReactNode }) {
  const own = useOwnSessionsOnly();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const screen = SCREENS.find((s) => s.to === pathname);
  const tabTitle = screen && screen.to !== '/calendar' ? screen.label : 'Calendar';
  if (own) {
    return (
      <div className="max-md:[&>div>div>p]:hidden">
        <PageHeader title="My calendar" help={CALENDAR_HELP.mine} description="Your sessions, from Clockify. Click one for details." actions={actions} />
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="max-md:[&>div>div>p]:hidden">
        <PageHeader
          title="Calendar"
          tabTitle={tabTitle}
          help={CALENDAR_HELP.calendar}
          description={description}
          actions={actions}
        />
      </div>
      <div className="flex max-w-full min-w-0 items-center gap-1">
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
      <HelpTarget help={CALENDAR_HELP.screens} label="the calendar screens"><span className="sr-only">Calendar screens</span></HelpTarget>
      </div>
    </div>
  );
}

/**
 * Today, previous / next, a heading that opens a month picker, and a search box.
 * `children` go on the right (view toggles, legend). Steps are the caller's (day, week or month).
 */
export function CalendarToolbar(props: {
  heading: string;
  date: Date;
  onDateChange: (d: Date) => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  /** e.g. "previous week" */
  stepLabel: string;
  search: string;
  onSearchChange: (s: string) => void;
  searchPlaceholder: string;
  searchRef?: RefObject<HTMLInputElement | null>;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex w-full min-w-0 items-center gap-1 md:contents">
        <Button variant="outline" size="sm" className="h-8 shrink-0 max-md:order-1" onClick={props.onToday} title="Today (T)">
          Today
        </Button>
        <div className="contents md:flex md:items-center">
          <Button variant="ghost" size="icon" className="size-8 shrink-0 max-md:order-2" onClick={props.onPrev} aria-label={`Previous ${props.stepLabel}`} title={`Previous ${props.stepLabel} (←)`}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon" className="size-8 shrink-0 max-md:order-4" onClick={props.onNext} aria-label={`Next ${props.stepLabel}`} title={`Next ${props.stepLabel} (→)`}>
            <ChevronRight />
          </Button>
        </div>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="h-8 min-w-0 gap-1 px-2 text-base font-semibold max-md:order-3 max-md:flex-1 max-md:justify-center max-md:px-1 max-md:text-sm" aria-label={`${props.heading}. Pick a date`}>
              <span className="truncate">{props.heading}</span>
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
      <div className="relative w-full md:w-56">
        <Label htmlFor="calendar-search" className="sr-only">
          {props.searchPlaceholder}
        </Label>
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          ref={props.searchRef}
          id="calendar-search"
          type="search"
          placeholder={`${props.searchPlaceholder} (/)`}
          className="h-8 pl-8 text-xs"
          value={props.search}
          onChange={(e) => props.onSearchChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.currentTarget.blur();
          }}
          autoComplete="off"
        />
      </div>
      <div className={cn('ml-auto flex flex-wrap items-center gap-2 max-md:ml-0 max-md:w-full')}>{props.children}</div>
    </div>
  );
}

/**
 * The calendar body beside the appointment details pane. `openId` = the session shown in the pane.
 * Edit, a drag and Duplicate put their form there instead, so the calendar stays in reach (`edit`,
 * from useSessionEdit); Cancel brings back what was there.
 */
export function CalendarWithPane({ openId, onClose, onOpen, edit, children }: { openId: string | null; onClose: () => void; onOpen: (id: string) => void; edit: SessionEdit; children: ReactNode }) {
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
  // contain:size: the box takes the space left on screen instead of growing with its content, so
  // only the grid (and the pane) scroll, not the whole page.
  return (
    <SessionEditContext.Provider value={edit}>
      <div ref={box} className={cn('flex flex-1 gap-4 max-md:min-h-0 md:[contain:size]', editing ? 'md:min-h-[34rem]' : 'md:min-h-80')}>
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
