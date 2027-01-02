import type { CalendarFilterValues, CalendarResponse, CalendarSession } from './calendar.ts';
import { SESSION_TYPES, SESSION_TYPE_LABELS, SESSION_TYPE_NOT_SET } from './session-type.ts';
import { WORK_SETTINGS, WORK_SETTING_LABELS } from './staff.ts';
import { SESSION_STATUS_KINDS } from './name-rules.ts';
import { evaluateFilterTree, type EvalFieldDef, type EvalFieldMap } from './evaluate-filter.ts';
import { flattenFilterConditions, isFilterGroup, type FilterCondition, type FilterTree } from './table-filter.ts';

/**
 * The calendar's Filter: the same on the Schedule, Staff view, Client view, My calendar, the Schedule
 * tab of a profile and the usual week. It runs in the browser on the sessions already loaded, so a
 * filter (which can name a client) is only sent when someone saves it as a view. Ticked values of one
 * field are "any of these"; fields add up ("Clinic A" and "Cancelled"). The Advanced filter also has
 * Any, groups and "is not".
 */
export const CALENDAR_FILTER_FIELDS = ['goal', 'location', 'type', 'status', 'setting', 'discipline', 'service', 'staff', 'client', 'room'] as const;
export type CalendarFilterField = (typeof CALENDAR_FILTER_FIELDS)[number];
/** What a session says about itself; `goal` is about a client's week instead. */
export type SessionFilterField = Exclude<CalendarFilterField, 'goal'>;
export type CalendarFilter = FilterTree<CalendarFilterField>;

export const CALENDAR_FILTER_LABELS: Record<CalendarFilterField, string> = {
  location: 'Location',
  type: 'Session type',
  status: 'Status',
  setting: 'Setting',
  discipline: 'Discipline',
  service: 'Service',
  staff: 'Staff',
  client: 'Client',
  room: 'Room',
  goal: 'Goal',
};

/** A client's weekly goals in the week shown (Client view, schedule.plan). */
export const GOAL_STATES = ['met', 'off', 'none'] as const;
export type GoalState = (typeof GOAL_STATES)[number];
export const GOAL_STATE_LABELS: Record<GoalState, string> = { met: 'Goal met', off: 'Goal not met', none: 'No goal' };

/** Status of a session that is still a draft: it has none in Clockify yet. */
export const DRAFT_STATUS_LABEL = 'Draft';

/** The value a session has for a field; '' = not set. */
export function sessionFilterValue(s: CalendarSession, field: SessionFilterField): string {
  switch (field) {
    case 'location':
      return s.location ?? '';
    case 'type':
      return s.type ?? '';
    case 'status':
      return s.status?.label ?? (s.draft ? DRAFT_STATUS_LABEL : '');
    case 'setting':
      return s.setting ?? '';
    case 'discipline':
      return s.disciplineId ?? '';
    case 'service':
      return s.serviceName ?? '';
    case 'staff':
      return s.staffId ?? '';
    case 'client':
      return s.clientId ?? '';
    case 'room':
      return s.room ?? '';
  }
}

const SESSION_FIELDS = CALENDAR_FILTER_FIELDS.filter((f): f is SessionFilterField => f !== 'goal');
const SESSION_FIELD_MAP = Object.fromEntries(
  SESSION_FIELDS.map((f): [SessionFilterField, EvalFieldDef<CalendarSession>] => [f, { kind: 'text', getValue: (s) => sessionFilterValue(s, f) }]),
) as EvalFieldMap<CalendarSession>;

/**
 * Whether a session passes the filter. `goalOf` (Client view) is its client's week; without it a rule
 * about the weekly goal is left out.
 */
export function matchesCalendarFilter(s: CalendarSession, filter: CalendarFilter, goalOf?: (clientId: string | null) => GoalState | undefined): boolean {
  if (!filter.items.length) return true;
  return evaluateFilterTree<CalendarSession, string>(s, filter, goalOf ? { ...SESSION_FIELD_MAP, goal: { kind: 'text', getValue: (x) => goalOf(x.clientId) } } : SESSION_FIELD_MAP);
}

/**
 * Whether a row of the Staff or Client view stays. `shown` is how many of its sessions passed the
 * filter. A row picked by name (or left out by it) is judged on its name, so it stays with nothing on
 * it: an empty week is an answer too. A rule about sessions needs one that matches.
 */
export function calendarRowMatches(filter: CalendarFilter, row: { kind: 'staff' | 'client'; id: string; shown: number; goal?: GoalState }): boolean {
  const forRow = (c: FilterCondition<CalendarFilterField>): FilterCondition => {
    const blank = c.values.length === 0 && c.op !== 'is_empty' && c.op !== 'is_not_empty';
    return blank || c.field === row.kind || c.field === 'goal' ? c : { field: 'shown', op: 'is', values: ['true'] };
  };
  const tree: FilterTree = { match: filter.match, items: filter.items.map((i) => (isFilterGroup(i) ? { ...i, conditions: i.conditions.map(forRow) } : forRow(i))) };
  return evaluateFilterTree<typeof row, string>(row, tree, {
    [row.kind]: { kind: 'text', getValue: (r) => r.id },
    goal: { kind: 'text', getValue: (r) => r.goal },
    shown: { kind: 'boolean', getValue: (r) => r.shown > 0 },
  });
}

export interface CalendarFilterOption {
  value: string;
  label: string;
  /** Sessions with it in the dates shown. */
  count?: number;
}

/** The values of a field that has no names of its own. */
const listed = (field: SessionFilterField, every: CalendarFilterValues): string[] =>
  field === 'status' ? every.status.map((s) => s.label) : field === 'location' || field === 'room' || field === 'service' ? every[field] : [];

const byLabel = (a: CalendarFilterOption, b: CalendarFilterOption) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });
const NOT_SET: Record<SessionFilterField, string> = {
  location: 'Not set',
  type: SESSION_TYPE_NOT_SET,
  status: 'Not set',
  setting: 'Not set',
  discipline: 'No discipline',
  service: 'No service',
  staff: 'No staff',
  client: 'No client',
  room: 'Not set',
};

/**
 * What each field offers, with how many of these sessions have it, "not set" last. That is everything
 * there is, with 0 when no session in the dates has it: a filter can be set first and the dates moved
 * after. A ticked value nobody knows (someone who left) stays listed, so it can be unticked.
 */
export function calendarFilterOptions(
  sessions: readonly CalendarSession[],
  data: Pick<CalendarResponse, 'disciplines'> & { staff: readonly { id: string; name: string }[]; clients: readonly { id: string; name: string }[] },
  filter: CalendarFilter,
  every: CalendarFilterValues,
): Record<SessionFilterField, CalendarFilterOption[]> {
  const names: Partial<Record<SessionFilterField, Map<string, string>>> = {
    type: new Map(SESSION_TYPES.map((t) => [t, SESSION_TYPE_LABELS[t]])),
    setting: new Map(WORK_SETTINGS.map((s) => [s, WORK_SETTING_LABELS[s]])),
    discipline: new Map(data.disciplines.map((d) => [d.id, d.name])),
    staff: new Map(data.staff.map((p) => [p.id, p.name])),
    client: new Map(data.clients.map((c) => [c.id, c.name])),
  };
  const statusOrder = new Map<string, number>([[DRAFT_STATUS_LABEL, -1]]);
  for (const s of every.status) statusOrder.set(s.label, SESSION_STATUS_KINDS.indexOf(s.kind));
  for (const s of sessions) {
    if (s.staffId && s.staffName && !names.staff!.has(s.staffId)) names.staff!.set(s.staffId, s.staffName);
    if (s.clientId && s.clientName && !names.client!.has(s.clientId)) names.client!.set(s.clientId, s.clientName);
    if (s.status) statusOrder.set(s.status.label, SESSION_STATUS_KINDS.indexOf(s.status.kind));
  }
  const ticked = flattenFilterConditions(filter).filter((c) => c.op === 'is' || c.op === 'is_not');

  const optionsFor = (field: SessionFilterField): CalendarFilterOption[] => {
    const counts = new Map<string, number>();
    for (const v of names[field]?.keys() ?? listed(field, every)) counts.set(v, 0);
    for (const c of ticked) if (c.field === field) for (const v of c.values) counts.set(v, 0);
    for (const s of sessions) {
      const v = sessionFilterValue(s, field);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    const none = counts.get('');
    counts.delete('');
    const list = [...counts].map(([value, count]) => ({ value, count, label: names[field]?.get(value) ?? (names[field] ? 'Not in these dates' : value) }));
    // Lists with an order of their own keep it; the rest go by name.
    if (field === 'type' || field === 'setting' || field === 'discipline') {
      const order = [...names[field]!.keys()];
      list.sort((a, b) => order.indexOf(a.value) - order.indexOf(b.value));
    } else if (field === 'status') list.sort((a, b) => (statusOrder.get(a.value) ?? 99) - (statusOrder.get(b.value) ?? 99) || byLabel(a, b));
    else list.sort(byLabel);
    return none === undefined ? list : [...list, { value: '', label: NOT_SET[field], count: none }];
  };
  return Object.fromEntries(SESSION_FIELDS.map((f) => [f, optionsFor(f)])) as Record<SessionFilterField, CalendarFilterOption[]>;
}
