import { useMemo, useState } from 'react';
import { Building2, CircleDot, DoorOpen, MapPin, Repeat, Shapes, Stethoscope, Target, UserRound, Users, type LucideIcon } from 'lucide-react';
import {
  CALENDAR_FILTER_FIELDS,
  CALENDAR_FILTER_LABELS,
  calendarFilterOptions,
  countFilterConditions,
  emptyFilterTree,
  GOAL_STATE_LABELS,
  GOAL_STATES,
  type CalendarFilter,
  type CalendarFilterField,
  type CalendarSession,
} from '@vitalhis/shared';
import { FilterChips, FilterMenu, type FilterFieldDef } from '@/components/data-table';
import { HelpTarget } from '@/components/help/help-target';
import { CALENDAR_HELP } from './help';

const ICONS: Record<CalendarFilterField, LucideIcon> = {
  location: MapPin,
  type: Repeat,
  status: CircleDot,
  setting: Building2,
  discipline: Shapes,
  service: Stethoscope,
  staff: Users,
  client: UserRound,
  room: DoorOpen,
  goal: Target,
};

/** The calendar's filter. Kept in memory only: it can name a client. */
export function useCalendarFilter() {
  const [value, set] = useState<CalendarFilter>(() => emptyFilterTree<CalendarFilterField>());
  const [open, setOpen] = useState(false);
  /** The field a chip opens the menu on. */
  const [field, setField] = useState<CalendarFilterField | null>(null);
  return useMemo(
    () => ({
      value,
      set,
      clear: () => set(emptyFilterTree<CalendarFilterField>()),
      active: countFilterConditions(value) > 0,
      open,
      setOpen: (o: boolean) => {
        setOpen(o);
        if (!o) setField(null);
      },
      field,
      openMenu: (f: CalendarFilterField | null = null) => {
        setField(f);
        setOpen(true);
      },
    }),
    [value, open, field],
  );
}
export type CalendarFilterState = ReturnType<typeof useCalendarFilter>;

const NO_PEOPLE: readonly { id: string; name: string }[] = [];

/**
 * The fields worth offering for these sessions: one that says the same about all of them can't narrow
 * anything, so it's left out (a clinic with one location has no Location filter).
 */
export function useCalendarFilterFields(
  filter: CalendarFilterState,
  sessions: readonly CalendarSession[],
  data: { disciplines: { id: string; name: string }[]; staff?: readonly { id: string; name: string }[]; clients?: readonly { id: string; name: string }[] } | undefined,
  opts: { /** The view has a row for each of these: list them all. */ rows?: 'staff' | 'client'; /** One person's calendar: not by them. */ without?: 'staff' | 'client'; goals?: boolean } = {},
): FilterFieldDef<CalendarFilterField>[] {
  const { rows, without, goals } = opts;
  return useMemo(() => {
    if (!data) return [];
    const options = calendarFilterOptions(sessions, { disciplines: data.disciplines, staff: data.staff ?? NO_PEOPLE, clients: data.clients ?? NO_PEOPLE }, filter.value, rows);
    const ticked = new Set(filter.value.items.flatMap((i) => ('field' in i ? [i.field] : [])));
    return CALENDAR_FILTER_FIELDS.flatMap((key): FilterFieldDef<CalendarFilterField>[] => {
      const field = { key, label: CALENDAR_FILTER_LABELS[key], kind: 'enum' as const, icon: ICONS[key] };
      if (key === 'goal') return goals ? [{ ...field, options: GOAL_STATES.map((g) => ({ value: g, label: GOAL_STATE_LABELS[g] })) }] : [];
      if (key === without || (options[key].length < 2 && !ticked.has(key))) return [];
      return [{ ...field, options: options[key] }];
    });
  }, [sessions, data, filter.value, rows, without, goals]);
}

/** The Filter button. `shown`: what the phone sheet's button says it will show, e.g. "12 sessions". */
export function CalendarFilterButton({ filter, fields, shown }: { filter: CalendarFilterState; fields: FilterFieldDef<CalendarFilterField>[]; shown: string }) {
  if (!fields.length) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 max-md:order-3 md:@max-[60rem]:order-2">
      <FilterMenu fields={fields} value={filter.value} onChange={filter.set} open={filter.open} onOpenChange={filter.setOpen} initialField={filter.field} sheetDone={`Show ${shown}`} />
      <span className="inline-flex max-md:hidden">
        <HelpTarget help={CALENDAR_HELP.filter} label="the calendar filter">
          {null}
        </HelpTarget>
      </span>
    </span>
  );
}

/** What is filtered now, one chip per field, under the toolbar. Click one to change it. */
export function CalendarFilterChips({ filter, fields }: { filter: CalendarFilterState; fields: FilterFieldDef<CalendarFilterField>[] }) {
  return <FilterChips fields={fields} value={filter.value} onChange={filter.set} onOpenField={filter.openMenu} />;
}

