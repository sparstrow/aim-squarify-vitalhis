import { useMemo, useState } from 'react';
import { Check, Copy, Plus, UserPlus, X } from 'lucide-react';
import { PROGRAM_DAY_STAFF_MAX, type NamedOption, type ProgramDayStaff } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { OpenStaffProfile, PROFILE_BUTTON_IN_BADGE } from '@/components/open-profile-button';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TimeField } from '@/components/time-field';
import { cn } from '@/lib/utils';
import { endHhmmOf, formatMinutesShort, formatShortDay, hhmmToMinutes, minutesBetween, type DraftDay } from './draft';
import { BookedBadge, LOCKED_BOOKED_DAY_REASON, LOCKED_BOOKED_ROW_REASON, LockedHint } from './locked-hint';
import { ProgramNoticeList, staffRowNotices } from './warnings';

export function AddTherapistPicker({
  available,
  disabled,
  onPick,
}: {
  available: readonly NamedOption[];
  disabled: boolean;
  onPick: (staffId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="xs" disabled={disabled || available.length === 0} className="gap-1">
          <UserPlus className="size-3" aria-hidden="true" />
          Add therapist
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search therapists…" />
          <CommandList>
            <CommandEmpty>No match.</CommandEmpty>
            <CommandGroup>
              {available.map((s) => (
                <CommandItem
                  key={s.id}
                  value={`${s.name} ${s.id}`}
                  onSelect={() => {
                    onPick(s.id);
                    setOpen(false);
                  }}
                >
                  <Plus className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">{s.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function CopyTherapistsPopover({
  sourceDay,
  otherDays,
  onCopy,
}: {
  sourceDay: DraftDay;
  otherDays: readonly DraftDay[];
  onCopy: (targetKeys: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [targets, setTargets] = useState<Set<string>>(new Set());

  const toggle = (key: string) => {
    setTargets((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const allPicked = otherDays.length > 0 && targets.size === otherDays.length;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setTargets(new Set());
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={otherDays.length === 0 || sourceDay.staffIds.length === 0}
          className="gap-1 text-muted-foreground"
        >
          <Copy className="size-3" aria-hidden="true" />
          Copy therapists to…
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 space-y-3 p-3" align="end">
        <div className="space-y-1">
          <p className="text-sm font-medium">Copy therapists to…</p>
          <p className="text-xs text-muted-foreground">
            Adds {formatShortDay(sourceDay.date)}&apos;s therapists to the chosen days. Existing therapists stay.
          </p>
        </div>
        <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
          <label className="flex cursor-pointer items-center gap-2 border-b pb-1.5 text-xs font-medium">
            <Checkbox
              checked={allPicked}
              onCheckedChange={() => setTargets(allPicked ? new Set() : new Set(otherDays.map((d) => d.key)))}
            />
            All other days ({otherDays.length})
          </label>
          {otherDays.map((d) => (
            <label key={d.key} className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox checked={targets.has(d.key)} onCheckedChange={() => toggle(d.key)} />
              <span className="truncate">
                {formatShortDay(d.date)}
                {d.label.trim() ? ` · ${d.label.trim()}` : ''}
              </span>
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="xs" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            size="xs"
            disabled={targets.size === 0}
            onClick={() => {
              onCopy([...targets]);
              setOpen(false);
            }}
          >
            <Check className="size-3" aria-hidden="true" />
            Copy ({targets.size})
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function DayTimeEditor({
  day,
  locked,
  onChange,
}: {
  day: DraftDay;
  locked: boolean;
  onChange: (patch: { start?: string; minutes?: number }) => void;
}) {
  const endVal = endHhmmOf(day.start, day.minutes);
  const handleStart = (nextStart: string) => {
    const ns = hhmmToMinutes(nextStart);
    if (ns === null) return;
    const sameEnd = minutesBetween(nextStart, endVal);
    if (sameEnd !== null) {
      onChange({ start: nextStart, minutes: sameEnd });
      return;
    }
    const maxMins = Math.min(day.minutes, 24 * 60 - ns);
    if (maxMins >= 5) onChange({ start: nextStart, minutes: maxMins });
  };
  const handleEnd = (nextEnd: string) => {
    const mins = minutesBetween(day.start, nextEnd);
    if (mins !== null) onChange({ minutes: mins });
  };

  return (
    <LockedHint locked={locked} reason={LOCKED_BOOKED_DAY_REASON}>
      <div className="flex flex-wrap items-center gap-1.5">
        <TimeField
          stepMinutes={1}
          value={day.start}
          disabled={locked}
          aria-label={`Start time on ${formatShortDay(day.date)}`}
          className="h-8 w-32 px-2 text-xs max-md:w-36"
          onChange={handleStart}
        />
        <span className="text-xs text-muted-foreground" aria-hidden="true">
          –
        </span>
        <TimeField
          stepMinutes={1}
          value={endVal}
          disabled={locked}
          aria-label={`End time on ${formatShortDay(day.date)}`}
          className="h-8 w-32 px-2 text-xs max-md:w-36"
          onChange={handleEnd}
        />
        <span className="text-xs text-muted-foreground tabular-nums">{formatMinutesShort(day.minutes)}</span>
      </div>
    </LockedHint>
  );
}

export function TherapistsCell({
  day,
  serverStaffById,
  staffNameById,
  allStaff,
  onAdd,
  onRemove,
}: {
  day: DraftDay;
  serverStaffById: ReadonlyMap<string, ProgramDayStaff>;
  staffNameById: ReadonlyMap<string, string>;
  allStaff: readonly NamedOption[];
  onAdd: (staffId: string) => void;
  onRemove: (staffId: string) => void;
}) {
  const pickedSet = useMemo(() => new Set(day.staffIds), [day.staffIds]);
  const available = useMemo(() => allStaff.filter((s) => !pickedSet.has(s.id)), [allStaff, pickedSet]);
  const atMax = day.staffIds.length >= PROGRAM_DAY_STAFF_MAX;

  const notices = day.staffIds.flatMap((staffId) => {
    const server = serverStaffById.get(staffId);
    if (!server) return [];
    const name = server.name || staffNameById.get(staffId) || 'Therapist';
    return staffRowNotices(server).map((n) => ({
      ...n,
      key: `${staffId}:${n.key}`,
      text: `${name}: ${n.text}`,
    }));
  });

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {day.staffIds.map((staffId) => {
          const server = serverStaffById.get(staffId);
          const name = server?.name ?? staffNameById.get(staffId) ?? 'Therapist';
          const booked = server?.booked ?? false;
          return (
            <Badge
              key={staffId}
              variant="secondary"
              className={cn(
                'max-w-full gap-1.5 py-0.5 pr-1 font-normal',
                booked && 'border-emerald-600/40 bg-emerald-600/10 text-foreground',
              )}
            >
              <span className="truncate">{name}</span>
              <OpenStaffProfile staffId={staffId} name={name} className={PROFILE_BUTTON_IN_BADGE} />
              {booked ? (
                <LockedHint locked reason={LOCKED_BOOKED_ROW_REASON}>
                  <BookedBadge className="px-1.5 py-0 text-[10.5px]" />
                </LockedHint>
              ) : (
                <button
                  type="button"
                  onClick={() => onRemove(staffId)}
                  aria-label={`Remove ${name} from ${formatShortDay(day.date)}`}
                  className="rounded-sm p-0.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              )}
            </Badge>
          );
        })}
        <AddTherapistPicker available={available} disabled={atMax} onPick={onAdd} />
      </div>
      <ProgramNoticeList items={notices} />
    </div>
  );
}
