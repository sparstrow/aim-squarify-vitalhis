import { useMemo, useState } from 'react';
import { Check, ChevronsUpDown, CopyCheck } from 'lucide-react';
import type { NamedOption, ProgramDayClient, ProgramDetail, ProgramOptions } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { cn } from '@/lib/utils';
import { formatDayTimeRange, formatShortDay, isClientBookedOnDay, type DraftClient, type DraftDay } from './draft';
import { PROGRAMS_HELP } from './help';
import { BookedBadge, LOCKED_BOOKED_ROW_REASON, LockedHint } from './locked-hint';
import { useProgramClientServices } from './queries';
import { ProgramNoticeList, clientRowNotices } from './warnings';

const NONE = '__none__';

/** Searchable therapist picker for a regular session day, listing therapists on that day first. */
export function SessionTherapistPicker({
  value,
  dayStaffIds,
  allStaff,
  staffNameById,
  disabled,
  ariaLabel,
  onChange,
}: {
  value: string | null;
  dayStaffIds: readonly string[];
  allStaff: readonly NamedOption[];
  staffNameById: ReadonlyMap<string, string>;
  disabled: boolean;
  ariaLabel: string;
  onChange: (staffId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const dayStaffSet = useMemo(() => new Set(dayStaffIds), [dayStaffIds]);
  const onDay = useMemo(
    () => dayStaffIds.map((id) => ({ id, name: staffNameById.get(id) ?? 'Therapist' })),
    [dayStaffIds, staffNameById],
  );
  const others = useMemo(() => allStaff.filter((s) => !dayStaffSet.has(s.id)), [allStaff, dayStaffSet]);
  const selectedName = value ? (staffNameById.get(value) ?? 'Therapist') : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className="h-8 w-full justify-between bg-background font-normal text-xs"
        >
          <span className={cn('truncate', !selectedName && 'text-muted-foreground')}>{selectedName ?? 'Pick a therapist'}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search therapists…" />
          <CommandList>
            <CommandEmpty>No match.</CommandEmpty>
            {onDay.length > 0 && (
              <CommandGroup heading="On this day">
                {onDay.map((s) => (
                  <CommandItem
                    key={s.id}
                    value={`${s.name} ${s.id}`}
                    onSelect={() => {
                      onChange(s.id);
                      setOpen(false);
                    }}
                  >
                    <Check className={cn(s.id === value ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                    <span className="truncate">{s.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {others.length > 0 && (
              <CommandGroup heading={onDay.length > 0 ? 'Other therapists' : 'Therapists'}>
                {others.map((s) => (
                  <CommandItem
                    key={s.id}
                    value={`${s.name} ${s.id}`}
                    onSelect={() => {
                      onChange(s.id);
                      setOpen(false);
                    }}
                  >
                    <Check className={cn(s.id === value ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                    <span className="truncate">{s.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Per-day service and therapist pickers for a Regular session client. */
export function ClientSessionDays({
  detail,
  client,
  tickedDays,
  options,
  staffNameById,
  serverClientForDay,
  onSetDaySession,
  onUseForAllDays,
}: {
  detail: ProgramDetail;
  client: DraftClient;
  tickedDays: readonly DraftDay[];
  options: ProgramOptions;
  staffNameById: ReadonlyMap<string, string>;
  serverClientForDay: (dayId: string | undefined) => ProgramDayClient | undefined;
  onSetDaySession: (dayKey: string, patch: { staffId?: string | null; serviceId?: string | null }) => void;
  onUseForAllDays: (staffId: string | null, serviceId: string | null) => void;
}) {
  const servicesQuery = useProgramClientServices(client.clientId, true);
  const services = servicesQuery.data?.services ?? [];

  if (tickedDays.length === 0) {
    return <p className="text-xs text-muted-foreground">Tick at least one day above to pick a service and therapist.</p>;
  }

  return (
    <div className="space-y-2 rounded-md border bg-muted/30 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          <HelpTarget help={PROGRAMS_HELP.sessionDetails}>Regular sessions ({tickedDays.length})</HelpTarget>
        </span>
      </div>
      <ul className="divide-y">
        {tickedDays.map((day) => {
          const entry = day.clients.find((c) => c.clientId === client.clientId);
          const serverRow = serverClientForDay(day.id);
          const booked = isClientBookedOnDay(detail, day.id, client.clientId);
          const notices = serverRow ? clientRowNotices(serverRow, 'session') : [];
          const serviceId = entry?.serviceId ?? null;
          const staffId = entry?.staffId ?? null;
          const savedServiceMissing =
            serviceId && !services.some((s) => s.id === serviceId) && serverRow?.serviceId === serviceId && serverRow.serviceName
              ? { id: serviceId, name: serverRow.serviceName }
              : null;
          const canApplyAll = tickedDays.length > 1 && (!!staffId || !!serviceId);

          return (
            <li key={day.key} className="space-y-2 py-2 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium whitespace-nowrap">
                  {formatShortDay(day.date)}
                  <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
                    {formatDayTimeRange(day.start, day.minutes)}
                  </span>
                </span>
                {booked && <BookedBadge className="px-1.5 py-0 text-[10.5px]" />}
                {canApplyAll && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="ml-auto h-6 gap-1 px-1.5 text-xs text-muted-foreground"
                    onClick={() => onUseForAllDays(staffId, serviceId)}
                  >
                    <CopyCheck className="size-3" aria-hidden="true" />
                    Use for all days
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="min-w-0">
                  {servicesQuery.isPending ? (
                    <Skeleton className="h-8 w-full" />
                  ) : (
                    <LockedHint locked={booked} reason={LOCKED_BOOKED_ROW_REASON} className="w-full">
                      <Select
                        value={serviceId ?? NONE}
                        onValueChange={(v) => onSetDaySession(day.key, { serviceId: v === NONE ? null : v })}
                        disabled={booked || servicesQuery.isError}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label={`Service for ${client.name} on ${formatShortDay(day.date)}`}
                          className="h-8 w-full bg-background text-xs"
                        >
                          <SelectValue
                            placeholder={
                              servicesQuery.isError
                                ? 'Couldn’t load services'
                                : services.length
                                  ? 'Pick a service'
                                  : 'No services on this client'
                            }
                          />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>No service selected</SelectItem>
                          {savedServiceMissing && <SelectItem value={savedServiceMissing.id}>{savedServiceMissing.name}</SelectItem>}
                          {services.map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              {s.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </LockedHint>
                  )}
                </div>

                <div className="min-w-0">
                  <LockedHint locked={booked} reason={LOCKED_BOOKED_ROW_REASON} className="w-full">
                    <div className="w-full">
                      <SessionTherapistPicker
                        value={staffId}
                        dayStaffIds={day.staffIds}
                        allStaff={options.staff}
                        staffNameById={staffNameById}
                        disabled={booked}
                        ariaLabel={`Therapist for ${client.name} on ${formatShortDay(day.date)}`}
                        onChange={(nextStaffId) => onSetDaySession(day.key, { staffId: nextStaffId })}
                      />
                    </div>
                  </LockedHint>
                </div>
              </div>

              <ProgramNoticeList items={notices} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
