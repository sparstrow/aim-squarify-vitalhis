import { useState } from 'react';
import { ListFilter, Search } from 'lucide-react';
import type { CalendarResponse, CalendarSession } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/** Key for sessions with no staff / discipline / location. */
const NONE = '__none';

/** What is switched off, per list. Empty everywhere = no filter, and new items start switched on. */
export interface ScheduleFilters {
  staff: ReadonlySet<string>;
  discipline: ReadonlySet<string>;
  location: ReadonlySet<string>;
}
export const NO_FILTERS: ScheduleFilters = { staff: new Set(), discipline: new Set(), location: new Set() };

type Section = keyof ScheduleFilters;
interface Option {
  key: string;
  label: string;
}

/** Number of lists with something switched off. */
export const activeFilterCount = (f: ScheduleFilters) => [f.staff, f.discipline, f.location].filter((s) => s.size > 0).length;

/** Whether a session passes every list. */
export function matchesFilters(s: CalendarSession, f: ScheduleFilters): boolean {
  return !f.staff.has(s.staffId ?? NONE) && !f.discipline.has(s.disciplineId ?? NONE) && !f.location.has(s.location ?? NONE);
}

/** The options each list offers for this range. */
function optionsFor(data: CalendarResponse | undefined): Record<Section, Option[]> {
  const sessions = data?.sessions ?? [];
  const locations = [...new Set(sessions.flatMap((s) => (s.location ? [s.location] : [])))].sort((a, b) => a.localeCompare(b));
  const staff = (data?.staff ?? []).map((p) => ({ key: p.id, label: p.name }));
  if (sessions.some((s) => !s.staffId)) staff.push({ key: NONE, label: 'No staff' });
  return {
    staff,
    discipline: [...(data?.disciplines ?? []).map((d) => ({ key: d.id, label: d.name })), { key: NONE, label: 'No discipline' }],
    location: [...locations.map((l) => ({ key: l, label: l })), { key: NONE, label: 'Not set' }],
  };
}

/** One checklist with Select all / Clear. */
function FilterList({
  title,
  options,
  off,
  onChange,
  searchable,
}: {
  title: string;
  options: Option[];
  off: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  searchable?: boolean;
}) {
  const [q, setQ] = useState('');
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) : options;
  const toggle = (key: string) => {
    const next = new Set(off);
    if (!next.delete(key)) next.add(key);
    onChange(next);
  };
  return (
    <fieldset className="space-y-1.5">
      <div className="flex items-center justify-between">
        <legend className="text-xs font-semibold">{title}</legend>
        <div className="flex gap-2 text-xs">
          <button type="button" className="text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-9 pointer-coarse:px-1" onClick={() => onChange(new Set())}>
            Select all
          </button>
          <button type="button" className="text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-9 pointer-coarse:px-1" onClick={() => onChange(new Set(options.map((o) => o.key)))}>
            Clear
          </button>
        </div>
      </div>
      {searchable && (
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${title.toLowerCase()}`} aria-label={`Search ${title.toLowerCase()}`} className="h-7 pl-7 text-xs" autoComplete="off" />
        </div>
      )}
      <div className="max-h-40 space-y-0.5 overflow-y-auto">
        {shown.map((o) => (
          <label key={o.key} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-xs hover:bg-muted pointer-coarse:min-h-9">
            <Checkbox checked={!off.has(o.key)} onCheckedChange={() => toggle(o.key)} />
            <span className="truncate">{o.label}</span>
          </label>
        ))}
        {!shown.length && <p className="px-1 py-1 text-xs text-muted-foreground">Nothing matches.</p>}
      </div>
    </fieldset>
  );
}

/** Whether one person's sessions differ enough to filter: more than one discipline or location. */
const worthFiltering = (sessions: readonly CalendarSession[]) =>
  new Set(sessions.map((s) => s.disciplineId)).size > 1 || new Set(sessions.map((s) => s.location)).size > 1;

/**
 * "Filter" button with a popover of Staff, Discipline and Location checklists. `own`: someone's own
 * calendar, so no Staff list, and no button when their sessions are all of one kind.
 */
export function FilterPopover({ data, filters, onChange, own }: { data: CalendarResponse | undefined; filters: ScheduleFilters; onChange: (f: ScheduleFilters) => void; own?: boolean }) {
  const options = optionsFor(data);
  const count = activeFilterCount(filters);
  if (own && !count && !worthFiltering(data?.sessions ?? [])) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5" aria-label={count ? `Filter, ${count} active` : 'Filter'}>
          <ListFilter aria-hidden="true" />
          Filter
          {count > 0 && <Badge className="h-4 min-w-4 justify-center px-1 text-[10px]">{count}</Badge>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] space-y-4 max-md:max-h-[70dvh] max-md:overflow-y-auto">
        {!own && <FilterList title="Staff" searchable options={options.staff} off={filters.staff} onChange={(staff) => onChange({ ...filters, staff })} />}
        <FilterList title="Discipline" options={options.discipline} off={filters.discipline} onChange={(discipline) => onChange({ ...filters, discipline })} />
        <FilterList title="Location" options={options.location} off={filters.location} onChange={(location) => onChange({ ...filters, location })} />
      </PopoverContent>
    </Popover>
  );
}
