import { useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Trash2, Undo2, UserPlus } from 'lucide-react';
import {
  PROGRAM_BILLING,
  PROGRAM_BILLING_LABELS,
  PROGRAM_CLIENTS_MAX,
  type NamedOption,
  type ProgramBilling,
  type ProgramDetail,
  type ProgramOptions,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile } from '@/components/open-profile-button';
import { cn } from '@/lib/utils';
import { ClientSessionDays } from './client-session-days';
import { EachWeek } from './each-week';
import {
  formatShortDay,
  isClientBookedAnywhere,
  isClientBookedOnDay,
  type DraftClient,
  type DraftDay,
} from './draft';
import { PROGRAMS_HELP } from './help';
import { LOCKED_BOOKED_ROW_REASON, LockedHint } from './locked-hint';
import { ProgramNoticeList, clientRowNotices } from './warnings';
import { SAVE_FIRST_REASON } from './weekly-card';

/** Searchable multi-pick popover to add one or more clients to the program. */
function AddClientsPicker({
  available,
  remaining,
  onAdd,
}: {
  available: readonly NamedOption[];
  remaining: number;
  onAdd: (clients: NamedOption[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const toggle = (id: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < remaining) next.add(id);
      return next;
    });
  };

  const handleAdd = () => {
    const chosen = available.filter((c) => picked.has(c.id));
    if (chosen.length) onAdd(chosen);
    setPicked(new Set());
    setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setPicked(new Set());
      }}
    >
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={remaining <= 0 || available.length === 0}>
          <UserPlus aria-hidden="true" />
          Add clients
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="end">
        <Command>
          <CommandInput placeholder="Search clients…" />
          <CommandList>
            <CommandEmpty>No match.</CommandEmpty>
            <CommandGroup>
              {available.map((c) => {
                const isOn = picked.has(c.id);
                const disabled = !isOn && picked.size >= remaining;
                return (
                  <CommandItem key={c.id} value={`${c.name} ${c.id}`} disabled={disabled} onSelect={() => toggle(c.id)}>
                    <Check className={cn(isOn ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                    <span className="truncate">{c.name}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
        <div className="flex items-center justify-between gap-2 border-t p-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            {picked.size ? `${picked.size} selected` : 'Pick clients to add'}
          </span>
          <Button type="button" size="xs" disabled={picked.size === 0} onClick={handleAdd}>
            Add {picked.size || ''}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function ClientsCard({
  detail,
  clients,
  days,
  options,
  hasBilling,
  staffNameById,
  dirty,
  onAddClients,
  onRemoveClient,
  onSetBilling,
  onToggleClientDay,
  onToggleClientAllDays,
  onSetClientDaySession,
  onApplyClientSessionAllDays,
  onSetEachWeek,
  onLeave,
  onStay,
}: {
  detail: ProgramDetail;
  clients: readonly DraftClient[];
  days: readonly DraftDay[];
  options: ProgramOptions;
  hasBilling: boolean;
  dirty: boolean;
  staffNameById: ReadonlyMap<string, string>;
  onAddClients: (added: NamedOption[]) => void;
  onRemoveClient: (clientId: string) => void;
  onSetBilling: (clientId: string, billing: ProgramBilling) => void;
  onToggleClientDay: (clientId: string, dayKey: string, ticked: boolean) => void;
  onToggleClientAllDays: (clientId: string, tickAll: boolean) => void;
  onSetClientDaySession: (clientId: string, dayKey: string, patch: { staffId?: string | null; serviceId?: string | null }) => void;
  onApplyClientSessionAllDays: (clientId: string, staffId: string | null, serviceId: string | null) => void;
  /** Weekly groups: what a regular session client has on every date. */
  onSetEachWeek: (clientId: string, patch: { staffId?: string | null; serviceId?: string | null }) => void;
  /** Weekly groups: take a saved client out from a date on, or undo that. */
  onLeave: (client: { clientId: string; name: string }) => void;
  onStay: (clientId: string) => void;
}) {
  const { weekly } = detail;
  const savedIds = useMemo(() => new Set(detail.clients.map((c) => c.clientId)), [detail.clients]);
  /** Weekly groups: clients whose single dates are open to change. */
  const [openDates, setOpenDates] = useState<ReadonlySet<string>>(new Set());
  const sortedDays = useMemo(() => [...days].sort((a, b) => a.date.localeCompare(b.date)), [days]);
  const sortedClients = useMemo(() => [...clients].sort((a, b) => a.name.localeCompare(b.name)), [clients]);
  const existingClientIds = useMemo(() => new Set(clients.map((c) => c.clientId)), [clients]);
  const availableClients = useMemo(
    () => options.clients.filter((c) => !existingClientIds.has(c.id)),
    [options.clients, existingClientIds],
  );
  const serverDayById = useMemo(() => new Map(detail.days.map((d) => [d.id, d])), [detail.days]);

  const billingCounts = useMemo(() => {
    let prepaid = 0;
    let session = 0;
    let unset = 0;
    for (const c of clients) {
      if (c.billing === 'prepaid') prepaid++;
      else if (c.billing === 'session') session++;
      else unset++;
    }
    return { prepaid, session, unset };
  }, [clients]);

  return (
    <Card>
      <CardHeader className="max-md:px-4">
        <CardTitle>
          <HelpTarget help={weekly ? PROGRAMS_HELP.weeklyClients : PROGRAMS_HELP.clients}>{weekly ? 'Clients every week' : 'Clients'}</HelpTarget>
        </CardTitle>
        <CardAction>
          <AddClientsPicker
            available={availableClients}
            remaining={Math.max(0, PROGRAM_CLIENTS_MAX - clients.length)}
            onAdd={onAddClients}
          />
        </CardAction>
      </CardHeader>

      <CardContent className="max-md:px-4">
        {sortedClients.length === 0 ? (
          <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            No clients yet. Click <span className="font-medium text-foreground">Add clients</span> to add attendees. {weekly ? 'They’re put on every coming date, and on each new one.' : 'New clients are ticked on all days.'}
          </div>
        ) : (
          <ul className="divide-y rounded-md border" aria-label="Program clients">
            {sortedClients.map((client) => {
              const bookedAnywhere = isClientBookedAnywhere(detail, client.clientId);
              const tickedDays = sortedDays.filter((d) => d.clients.some((c) => c.clientId === client.clientId));
              const allTicked = sortedDays.length > 0 && tickedDays.length === sortedDays.length;
              const someTicked = tickedDays.length > 0 && !allTicked;

              const serverClientForDay = (dayId: string | undefined) =>
                dayId ? serverDayById.get(dayId)?.clients.find((c) => c.clientId === client.clientId) : undefined;

              // In a weekly group the single dates of a regular session are folded away: their notices show here then.
              const datesOpen = !weekly || openDates.has(client.clientId);
              const flatNotices =
                !hasBilling || client.billing !== 'session' || !datesOpen
                  ? tickedDays.flatMap((d) => {
                      const row = serverClientForDay(d.id);
                      if (!row) return [];
                      const prefix = sortedDays.length > 1 ? `${formatShortDay(d.date)}: ` : '';
                      return clientRowNotices(row, hasBilling ? client.billing : null).map((n) => ({
                        ...n,
                        key: `${d.key}:${n.key}`,
                        text: `${prefix}${n.text}`,
                      }));
                    })
                  : [];

              return (
                <li key={client.clientId} className="space-y-3 p-3.5 max-md:p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-medium break-words">{client.name}</span>
                      <OpenClientProfile clientId={client.clientId} name={client.name} className="-ml-1" />
                      {hasBilling && client.billing === null && (
                        <Badge
                          variant="outline"
                          className="gap-1 border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                        >
                          <AlertTriangle className="size-3" aria-hidden="true" />
                          Choose billing
                        </Badge>
                      )}
                      {client.leftOn && (
                        <>
                          <Badge variant="outline" className="font-normal">
                            <HelpTarget help={PROGRAMS_HELP.leaveGroup}>Not in the group from {formatShortDay(client.leftOn)}</HelpTarget>
                          </Badge>
                          <LockedHint locked={dirty} reason={SAVE_FIRST_REASON}>
                            <Button type="button" variant="ghost" size="xs" disabled={dirty} onClick={() => onStay(client.clientId)}>
                              <Undo2 aria-hidden="true" />
                              Keep in the group
                            </Button>
                          </LockedHint>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {hasBilling && (
                        <div className="flex items-center gap-1">
                          <LockedHint locked={bookedAnywhere} reason={LOCKED_BOOKED_ROW_REASON}>
                            <div
                              role="group"
                              aria-label={`Billing for ${client.name}`}
                              className={cn(
                                'inline-flex rounded-md border p-0.5',
                                client.billing === null && 'border-amber-500/60 bg-amber-500/5',
                              )}
                            >
                              {PROGRAM_BILLING.map((choice) => {
                                const active = client.billing === choice;
                                return (
                                  <button
                                    key={choice}
                                    type="button"
                                    disabled={bookedAnywhere}
                                    aria-pressed={active}
                                    onClick={() => onSetBilling(client.clientId, choice)}
                                    className={cn(
                                      'rounded-sm px-2.5 py-1 text-xs font-medium transition-colors duration-(--dur-fast) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:min-h-8',
                                      active
                                        ? 'bg-primary text-primary-foreground'
                                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                                    )}
                                  >
                                    {PROGRAM_BILLING_LABELS[choice]}
                                  </button>
                                );
                              })}
                            </div>
                          </LockedHint>
                          <HelpTarget help={PROGRAMS_HELP.billing} label="client billing">
                            {null}
                          </HelpTarget>
                        </div>
                      )}

                      {weekly && savedIds.has(client.clientId) ? (
                        !client.leftOn && (
                          <LockedHint locked={dirty} reason={SAVE_FIRST_REASON}>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              disabled={dirty}
                              aria-label={`Take ${client.name} out of the group`}
                              className="text-muted-foreground hover:text-destructive"
                              onClick={() => onLeave(client)}
                            >
                              Take out…
                            </Button>
                          </LockedHint>
                        )
                      ) : (
                        <LockedHint locked={bookedAnywhere} reason={LOCKED_BOOKED_ROW_REASON}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            disabled={bookedAnywhere}
                            aria-label={`Remove ${client.name}`}
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => onRemoveClient(client.clientId)}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </Button>
                        </LockedHint>
                      )}
                    </div>
                  </div>

                  {sortedDays.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                      <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                        <Checkbox
                          checked={allTicked ? true : someTicked ? 'indeterminate' : false}
                          onCheckedChange={() => onToggleClientAllDays(client.clientId, !allTicked)}
                          aria-label={`All days for ${client.name}`}
                        />
                        {weekly ? 'All dates' : 'All days'}
                      </label>
                      {sortedDays.map((day) => {
                        const ticked = day.clients.some((c) => c.clientId === client.clientId);
                        const bookedDay = isClientBookedOnDay(detail, day.id, client.clientId);
                        return (
                          <LockedHint key={day.key} locked={bookedDay} reason={LOCKED_BOOKED_ROW_REASON}>
                            <label
                              className={cn(
                                'flex items-center gap-1.5',
                                bookedDay ? 'cursor-not-allowed opacity-80' : 'cursor-pointer',
                              )}
                            >
                              <Checkbox
                                checked={ticked}
                                disabled={bookedDay}
                                onCheckedChange={(v) => onToggleClientDay(client.clientId, day.key, !!v)}
                                aria-label={`${client.name} on ${formatShortDay(day.date)}`}
                              />
                              <span className="whitespace-nowrap">{formatShortDay(day.date)}</span>
                            </label>
                          </LockedHint>
                        );
                      })}
                    </div>
                  )}

                  {weekly && hasBilling && client.billing === 'session' && (
                    <div className="space-y-2">
                      <EachWeek
                        client={client}
                        leadName={weekly.lead.name}
                        staff={options.staff}
                        staffNameById={staffNameById}
                        onChange={(patch) => onSetEachWeek(client.clientId, patch)}
                      />
                      {tickedDays.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          aria-expanded={datesOpen}
                          className="text-muted-foreground"
                          onClick={() =>
                            setOpenDates((prev) => {
                              const next = new Set(prev);
                              if (!next.delete(client.clientId)) next.add(client.clientId);
                              return next;
                            })
                          }
                        >
                          <ChevronDown className={cn('transition-transform duration-(--dur-fast)', datesOpen && 'rotate-180')} aria-hidden="true" />
                          {datesOpen ? 'Hide single dates' : 'Change a single date'}
                        </Button>
                      )}
                    </div>
                  )}

                  {hasBilling && client.billing === 'session' && datesOpen ? (
                    <ClientSessionDays
                      detail={detail}
                      client={client}
                      tickedDays={tickedDays}
                      options={options}
                      staffNameById={staffNameById}
                      serverClientForDay={serverClientForDay}
                      onSetDaySession={(dayKey, patch) => onSetClientDaySession(client.clientId, dayKey, patch)}
                      onUseForAllDays={(staffId, serviceId) => onApplyClientSessionAllDays(client.clientId, staffId, serviceId)}
                    />
                  ) : (
                    <ProgramNoticeList items={flatNotices} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>

      {hasBilling && clients.length > 0 && (
        <CardFooter className="border-t pt-4 text-xs text-muted-foreground tabular-nums max-md:px-4">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{billingCounts.prepaid} prepaid</span>
            <span aria-hidden="true">·</span>
            <span>{billingCounts.session} regular session</span>
            {billingCounts.unset > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                  {billingCounts.unset} to choose
                </span>
              </>
            )}
          </div>
        </CardFooter>
      )}
    </Card>
  );
}
