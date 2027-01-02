import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, CircleDot, DoorOpen, MapPin, Repeat, Shapes, Stethoscope, Target, UserRound, Users, type LucideIcon } from 'lucide-react';
import {
  CALENDAR_FILTER_FIELDS,
  CALENDAR_FILTER_LABELS,
  calendarFilterOptions,
  countFilterConditions,
  emptyFilterTree,
  flattenFilterConditions,
  GOAL_STATE_LABELS,
  GOAL_STATES,
  isSimpleFilterTree,
  type CalendarFilter,
  type CalendarFilterField,
  type CalendarFilterValues,
  type CalendarSession,
  type CalendarViewKey,
  type FilterOp,
  type TableView,
} from '@vitalhis/shared';
import { AdvancedFilterSheet, FilterChips, FilterMenu, useTableViews, ViewsMenu, type FilterFieldDef } from '@/components/data-table';
import { HelpTarget } from '@/components/help/help-target';
import { api } from '@/lib/api';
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

/** Fields whose value is an id or a code: "contains" would look in that, not in the name shown. */
const CODED: readonly CalendarFilterField[] = ['type', 'setting', 'discipline', 'staff', 'client', 'goal'];
const CODED_OPS: FilterOp[] = ['is', 'is_not', 'is_empty', 'is_not_empty'];

/** The calendar's filter. Kept in memory only, and in saved views on the server: it can name a client. */
export function useCalendarFilter() {
  const [value, set] = useState<CalendarFilter>(() => emptyFilterTree<CalendarFilterField>());
  const [open, setOpen] = useState(false);
  /** The field a chip opens the menu on. */
  const [field, setField] = useState<CalendarFilterField | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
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
      advancedOpen,
      setAdvancedOpen,
    }),
    [value, open, field, advancedOpen],
  );
}
export type CalendarFilterState = ReturnType<typeof useCalendarFilter>;

const NO_PEOPLE: readonly { id: string; name: string }[] = [];

/** Until they're loaded (or if they can't be), the lists still have everyone and every type. */
const NO_VALUES: CalendarFilterValues = { location: [], room: [], service: [], status: [] };

/**
 * The fields worth offering: one with a single choice can't narrow anything, so it's left out (a clinic
 * with one location has no Location filter). Each lists every value there is, whatever the dates.
 */
export function useCalendarFilterFields(
  filter: CalendarFilterState,
  sessions: readonly CalendarSession[],
  data: { disciplines: { id: string; name: string }[]; staff?: readonly { id: string; name: string }[]; clients?: readonly { id: string; name: string }[] } | undefined,
  opts: { /** Fields that say nothing here: a person's own calendar isn't filtered by them. */ without?: readonly CalendarFilterField[]; goals?: boolean } = {},
): FilterFieldDef<CalendarFilterField>[] {
  const { goals } = opts;
  const without = opts.without?.join();
  const values = useQuery({ queryKey: ['calendar', 'filter-values'], queryFn: () => api<CalendarFilterValues>('/calendar/filter-values'), staleTime: 5 * 60_000 }).data ?? NO_VALUES;
  return useMemo(() => {
    if (!data) return [];
    const options = calendarFilterOptions(sessions, { disciplines: data.disciplines, staff: data.staff ?? NO_PEOPLE, clients: data.clients ?? NO_PEOPLE }, filter.value, values);
    const ticked = new Set(flattenFilterConditions(filter.value).map((c) => c.field));
    const left = new Set(without?.split(','));
    return CALENDAR_FILTER_FIELDS.flatMap((key): FilterFieldDef<CalendarFilterField>[] => {
      const field = { key, label: CALENDAR_FILTER_LABELS[key], kind: 'enum' as const, icon: ICONS[key], ...(CODED.includes(key) ? { ops: CODED_OPS } : {}) };
      if (key === 'goal') return goals ? [{ ...field, options: GOAL_STATES.map((g) => ({ value: g, label: GOAL_STATE_LABELS[g] })) }] : [];
      if (left.has(key) || (options[key].length < 2 && !ticked.has(key))) return [];
      return [{ ...field, options: options[key] }];
    });
  }, [sessions, data, filter.value, values, without, goals]);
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
  return <FilterChips fields={fields} value={filter.value} onChange={filter.set} onOpenField={filter.openMenu} onOpenAdvanced={() => filter.setAdvancedOpen(true)} />;
}

/** The Advanced button and its panel. `count`: how many sessions a filter would leave, for "Show 12 sessions". */
export function CalendarAdvancedFilter({ filter, fields, noun, count }: { filter: CalendarFilterState; fields: FilterFieldDef<CalendarFilterField>[]; noun: string; count?: (f: CalendarFilter) => number }) {
  const [draft, setDraft] = useState<CalendarFilter | null>(null);
  if (!fields.length) return null;
  return (
    <AdvancedFilterSheet
      open={filter.advancedOpen}
      onOpenChange={filter.setAdvancedOpen}
      fields={fields}
      value={filter.value}
      onApply={filter.set}
      onDraftChange={setDraft}
      previewCount={count && filter.advancedOpen && draft ? count(draft) : null}
      resultNoun={noun}
      triggerBadgeCount={isSimpleFilterTree(filter.value) ? 0 : countFilterConditions(filter.value)}
    />
  );
}

/** What a saved view keeps besides the filter. Never the search or the dates. */
interface ViewDisplay<M extends string> {
  mode?: M;
  onlyWithSessions?: boolean;
}

/**
 * Saved views of one calendar, kept on the server. The default one is applied once, when the page
 * opens; `keepMode` (someone asked for a view by its key) and `skipDefault` (the page was opened on one
 * session) hold it back.
 */
export function useCalendarViews<M extends string>(opts: {
  table: CalendarViewKey;
  filter: CalendarFilterState;
  modes?: readonly { id: M; label: string }[];
  display: ViewDisplay<M>;
  onDisplay: (d: ViewDisplay<M>) => void;
  enabled: boolean;
  keepMode?: boolean;
  skipDefault?: boolean;
}) {
  const { table, filter, modes, display, enabled, keepMode, skipDefault } = opts;
  const { set } = filter;
  const query = useTableViews(table, enabled);
  const [open, setOpen] = useState(false);
  // The view on screen, with what it set: any change after that and it's no longer that view.
  const [applied, setApplied] = useState<({ id: string; filter: CalendarFilter } & ViewDisplay<M>) | null>(null);
  const onDisplay = useRef(opts.onDisplay);
  useEffect(() => {
    onDisplay.current = opts.onDisplay;
  });

  const apply = useCallback(
    (v: TableView, withMode = true) => {
      const next = (v.config.filter as CalendarFilter | undefined) ?? emptyFilterTree<CalendarFilterField>();
      const shown: ViewDisplay<M> = {
        mode: withMode ? modes?.find((m) => m.id === v.config.tab)?.id : undefined,
        onlyWithSessions: v.config.onlyWithSessions,
      };
      set(next);
      onDisplay.current(shown);
      setApplied({ id: v.id, filter: next, ...shown });
    },
    [set, modes],
  );

  const started = useRef(false);
  useEffect(() => {
    if (started.current || !query.data) return;
    started.current = true;
    const def = query.data.views.find((v) => v.isDefault);
    if (def && !skipDefault && !filter.active) apply(def, !keepMode);
  }, [query.data, apply, skipDefault, keepMode, filter.active]);

  const same = !!applied && applied.filter === filter.value && (applied.mode ?? display.mode) === display.mode && (applied.onlyWithSessions ?? display.onlyWithSessions) === display.onlyWithSessions;
  return { table, views: query.data?.views ?? [], activeId: same ? applied.id : null, apply, open, setOpen, filter, modes, display };
}

/** The Views button: saved views of this calendar, and saving the current one. */
export function CalendarViews<M extends string>({ views: v }: { views: ReturnType<typeof useCalendarViews<M>> }) {
  return (
    <ViewsMenu
      table={v.table}
      views={v.views}
      activeViewId={v.activeId}
      onApply={(view) => v.apply(view)}
      buildConfig={() => ({
        ...(v.display.mode ? { tab: v.display.mode } : {}),
        ...(v.filter.active ? { filter: v.filter.value } : {}),
        ...(v.display.onlyWithSessions === undefined ? {} : { onlyWithSessions: v.display.onlyWithSessions }),
      })}
      fieldLabels={CALENDAR_FILTER_LABELS}
      groupByLabels={{}}
      tabLabels={Object.fromEntries((v.modes ?? []).map((m) => [m.id, m.label]))}
      fallbackLabel="Everything"
      align="start"
      emptyHint="Save the filters and layout you use now, to get them back in one click. Dates and searches aren’t saved."
      open={v.open}
      onOpenChange={v.setOpen}
    />
  );
}
