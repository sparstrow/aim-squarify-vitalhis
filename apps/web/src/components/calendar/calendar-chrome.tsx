import { useState, type ReactNode, type RefObject } from 'react';
import { Link } from '@tanstack/react-router';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Search, UserCog, Users, type LucideIcon } from 'lucide-react';
import { useCan } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PageHeader } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { CALENDAR_HELP } from './help';
import { AppointmentDetailsPane, AppointmentEditSheet } from '@/components/appointment-panel';
import { WEEK_STARTS_ON } from '@/lib/calendar';
import { cn } from '@/lib/utils';

const SCREENS: { to: '/calendar' | '/calendar/staff' | '/calendar/clients'; label: string; icon: LucideIcon }[] = [
  { to: '/calendar', label: 'Schedule', icon: CalendarDays },
  { to: '/calendar/staff', label: 'Staff view', icon: UserCog },
  { to: '/calendar/clients', label: 'Client view', icon: Users },
];

/** "Calendar" header with links between Schedule, Staff view and Client view. */
export function CalendarHeader({ description, actions }: { description: string; actions?: ReactNode }) {
  // Staff-role accounts see only their own sessions; the client view has nothing to add for them
  // beyond Schedule, but it still works (rows = clients in their sessions), so all three stay.
  const seesAll = useCan('appointments.read');
  return (
    <div className="space-y-3">
      <PageHeader
        title="Calendar"
        help={CALENDAR_HELP.calendar}
        description={seesAll ? description : `${description} You see only your own sessions.`}
        actions={actions}
      />
      <div className="flex items-center gap-1">
      <nav aria-label="Calendar screens" className="inline-flex rounded-lg border bg-muted/50 p-0.5">
        {SCREENS.map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            activeOptions={{ exact: true }}
            className="flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-(--dur-fast) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[status=active]:bg-background data-[status=active]:text-foreground data-[status=active]:shadow-sm"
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
      <Button variant="outline" size="sm" className="h-8" onClick={props.onToday} title="Today (T)">
        Today
      </Button>
      <div className="flex items-center">
        <Button variant="ghost" size="icon" className="size-8" onClick={props.onPrev} aria-label={`Previous ${props.stepLabel}`} title={`Previous ${props.stepLabel} (←)`}>
          <ChevronLeft />
        </Button>
        <Button variant="ghost" size="icon" className="size-8" onClick={props.onNext} aria-label={`Next ${props.stepLabel}`} title={`Next ${props.stepLabel} (→)`}>
          <ChevronRight />
        </Button>
      </div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" className="h-8 gap-1 px-2 text-base font-semibold" aria-label={`${props.heading}. Pick a date`}>
            {props.heading}
            <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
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
      <div className="relative w-full sm:w-56">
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
      <div className={cn('ml-auto flex flex-wrap items-center gap-2')}>{props.children}</div>
    </div>
  );
}

/**
 * The calendar body beside the appointment details pane. `openId` = the session shown in the pane;
 * Edit opens the same slide-over form as the Appointments page (edit permission required there).
 */
export function CalendarWithPane({ openId, onClose, children }: { openId: string | null; onClose: () => void; children: ReactNode }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  // contain:size: the box takes the space left on screen instead of growing with its content, so
  // only the grid (and the pane) scroll, not the whole page.
  return (
    <div className="flex min-h-80 flex-1 gap-4 [contain:size]">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      {openId && <AppointmentDetailsPane key={openId} id={openId} onClose={onClose} onEdit={() => setEditingId(openId)} />}
      <AppointmentEditSheet id={editingId} open={!!editingId} onClose={() => setEditingId(null)} />
    </div>
  );
}
