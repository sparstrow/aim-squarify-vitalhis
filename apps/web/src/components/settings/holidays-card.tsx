import { useId, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { format } from 'date-fns';
import { AlertTriangle, CalendarOff, ChevronDown, ChevronRight, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  HOLIDAY_NAME_MAX,
  HOLIDAYS_MAX,
  holidayInputSchema,
  type Holiday,
  type HolidayList,
} from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { EmptyState, ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { EndTimeField, TimeField, offStep } from '@/components/time-field';
import { useClinicSettings } from '@/lib/clinic-settings';
import { clockLabel } from '@/lib/format';
import { useDeleteHoliday, useHolidays, useMarkHolidaySessions, useSaveHoliday } from '@/lib/holidays';
import { useCan } from '@/lib/session';
import { SETTINGS_HELP } from './help';

const WHOLE_CLINIC = '__whole_clinic__';

const formatHolidayDate = (iso: string) => format(new Date(`${iso}T00:00:00`), 'EEE, MMM d, yyyy');

function partDayBadge(start: string | null, end: string | null): string | null {
  if (!start || !end) return null;
  if (end === '24:00') return `From ${clockLabel(start)}`;
  return `${clockLabel(start)} to ${clockLabel(end)}`;
}

const sessionCount = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'session' : 'sessions'}`;

/**
 * Settings → Configuration → Scheduling → Holidays: one list of closed days for the whole clinic
 * or a single location, all day or part of it, optionally repeating every year.
 */
export function HolidaysCard() {
  const query = useHolidays();
  const settings = useClinicSettings();
  const canEditAppointments = useCan('appointments.edit');
  const canManageUsers = useCan('users.manage');

  const [editing, setEditing] = useState<{ holiday: Holiday | null } | null>(null);
  const [removing, setRemoving] = useState<Holiday | null>(null);
  const [marking, setMarking] = useState<Holiday | null>(null);
  const [showOver, setShowOver] = useState(false);

  if (query.isError) {
    return (
      <div>
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const data = query.data;
  if (!data) {
    return (
      <Card className="gap-4 rounded-lg py-4 shadow-none" aria-busy="true" aria-label="Loading holidays">
        <CardHeader>
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </CardContent>
      </Card>
    );
  }

  const locationName = (id: string | null) => (id ? (data.locations.find((l) => l.id === id)?.name ?? null) : null);
  const comingUp = data.holidays.filter((h) => h.next !== null);
  const over = data.holidays.filter((h) => h.next === null);
  const atLimit = data.holidays.length >= HOLIDAYS_MAX;

  return (
    <>
      <Card className="gap-4 rounded-lg py-4 shadow-none">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <CardTitle>
              <HelpTarget help={SETTINGS_HELP.holidaysCard}>Closed days</HelpTarget>
            </CardTitle>
            <CardDescription>
              Recurring sessions show as a holiday in a closed time, not billed. Nothing else can be booked then. Sessions already booked stay until you mark them.
            </CardDescription>
          </div>
          <Button size="sm" disabled={atLimit} onClick={() => setEditing({ holiday: null })}>
            <Plus aria-hidden="true" />
            Add holiday
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {data.holidays.length === 0 ? (
            <EmptyState
              icon={<CalendarOff />}
              title="No holidays yet"
              action={
                <Button size="sm" onClick={() => setEditing({ holiday: null })}>
                  <Plus aria-hidden="true" />
                  Add holiday
                </Button>
              }
            >
              Add days the clinic is closed. Recurring sessions then show as a holiday, and nothing else is scheduled.
            </EmptyState>
          ) : (
            <>
              <section className="space-y-2" aria-label="Coming up">
                <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Coming up ({comingUp.length})
                </h3>
                {comingUp.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No upcoming holidays.</p>
                ) : (
                  <ul className="divide-y rounded-lg border">
                    {comingUp.map((h) => (
                      <HolidayRow
                        key={h.id}
                        holiday={h}
                        date={h.next!}
                        locationName={locationName(h.locationId)}
                        holidayStatus={data.holidayStatus}
                        statusProblem={data.holidayStatusProblem}
                        canEditAppointments={canEditAppointments}
                        canManageUsers={canManageUsers}
                        onEdit={() => setEditing({ holiday: h })}
                        onRemove={() => setRemoving(h)}
                        onMark={() => setMarking(h)}
                      />
                    ))}
                  </ul>
                )}
              </section>

              {over.length > 0 && (
                <section className="space-y-2 border-t pt-4" aria-label="Over">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-ml-2 h-8 text-xs font-medium tracking-wide text-muted-foreground uppercase hover:text-foreground"
                    aria-expanded={showOver}
                    onClick={() => setShowOver((v) => !v)}
                  >
                    {showOver ? <ChevronDown className="size-4" aria-hidden="true" /> : <ChevronRight className="size-4" aria-hidden="true" />}
                    Over ({over.length})
                  </Button>
                  {showOver && (
                    <ul className="divide-y rounded-lg border">
                      {over.map((h) => (
                        <HolidayRow
                          key={h.id}
                          holiday={h}
                          date={h.date}
                          locationName={locationName(h.locationId)}
                          holidayStatus={data.holidayStatus}
                          statusProblem={data.holidayStatusProblem}
                          canEditAppointments={canEditAppointments}
                          canManageUsers={canManageUsers}
                          onEdit={() => setEditing({ holiday: h })}
                          onRemove={() => setRemoving(h)}
                          onMark={() => setMarking(h)}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {atLimit && (
                <p className="text-xs text-muted-foreground">
                  Maximum of {HOLIDAYS_MAX} holidays reached. Remove an older one to add another.
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {editing && (
        <HolidayDialog
          holiday={editing.holiday}
          locations={data.locations}
          onClose={() => setEditing(null)}
        />
      )}

      {removing && (
        <RemoveHolidayDialog
          holiday={removing}
          onClose={() => setRemoving(null)}
        />
      )}

      {marking && data.holidayStatus && (
        <MarkHolidayDialog
          holiday={marking}
          holidayStatus={data.holidayStatus}
          policyEnabled={settings.data?.statusBilling.enabled}
          onClose={() => setMarking(null)}
        />
      )}
    </>
  );
}

function HolidayRow({
  holiday: h,
  date,
  locationName,
  holidayStatus,
  statusProblem,
  canEditAppointments,
  canManageUsers,
  onEdit,
  onRemove,
  onMark,
}: {
  holiday: Holiday;
  date: string;
  locationName: string | null;
  holidayStatus: string | null;
  statusProblem: HolidayList['holidayStatusProblem'];
  canEditAppointments: boolean;
  canManageUsers: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onMark: () => void;
}) {
  const hours = partDayBadge(h.start, h.end);
  return (
    <li className="group/row space-y-2 px-3 py-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium break-words">{h.name}</span>
            <span className="text-sm text-muted-foreground tabular-nums">{formatHolidayDate(date)}</span>
          </div>
          {(h.repeatsYearly || locationName || hours) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {h.repeatsYearly && (
                <HelpTarget help={SETTINGS_HELP.holidayRepeats} reveal="hover">
                  <Badge variant="secondary" className="font-normal">
                    Every year
                  </Badge>
                </HelpTarget>
              )}
              {locationName && (
                <HelpTarget help={SETTINGS_HELP.holidayWhere} reveal="hover">
                  <Badge variant="outline" className="font-normal">
                    {locationName}
                  </Badge>
                </HelpTarget>
              )}
              {hours && (
                <HelpTarget help={SETTINGS_HELP.holidayAllDay} reveal="hover">
                  <Badge variant="outline" className="font-normal tabular-nums">
                    {hours}
                  </Badge>
                </HelpTarget>
              )}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button variant="ghost" size="icon" className="size-8" onClick={onEdit} aria-label={`Edit ${h.name}`}>
            <Pencil className="size-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground hover:text-destructive"
            onClick={onRemove}
            aria-label={`Remove ${h.name}`}
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {h.booked > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-xs">
          <div className="min-w-0 space-y-0.5">
            <p className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-warning">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              <span>
                {h.booked === 1 ? '1 session is still booked then.' : `${h.booked.toLocaleString()} sessions are still booked then.`}
              </span>
            </p>
            {statusProblem === 'not_set_up' && (
              <p className="text-muted-foreground">
                They can’t be marked from here yet: this server isn’t connected to the Session Status field in Clockify. Whoever manages the server needs to set
                CLOCKIFY_STATUS_FIELD_ID.
              </p>
            )}
            {statusProblem === 'unreadable' && (
              <p className="text-muted-foreground">They can’t be marked right now: Clockify couldn’t be reached. Reload the page to try again.</p>
            )}
            {statusProblem === 'no_match' && (
              <p className="text-muted-foreground">
                They can’t be marked yet: Clockify’s Session Status field has no choice with the holiday status name. Check the name (
                {canManageUsers ? (
                  <Link to="/settings/name-rules" className="underline underline-offset-4 hover:text-foreground">
                    Settings → Clockify names
                  </Link>
                ) : (
                  'Settings → Clockify names'
                )}
                ) or add the choice in Clockify.
              </p>
            )}
          </div>
          {canEditAppointments && holidayStatus !== null && (
            <div className="flex shrink-0 items-center gap-1">
              <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={onMark}>
                Mark as {holidayStatus}
              </Button>
              <HelpTarget help={SETTINGS_HELP.holidayMark} label={`Mark as ${holidayStatus}`}>
                <span className="sr-only">Mark as {holidayStatus}</span>
              </HelpTarget>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function HolidayDialog({
  holiday,
  locations,
  onClose,
}: {
  holiday: Holiday | null;
  locations: HolidayList['locations'];
  onClose: () => void;
}) {
  const ids = useId();
  const todayIso = format(new Date(), 'yyyy-MM-dd');
  const [name, setName] = useState(holiday?.name ?? '');
  const [date, setDate] = useState(holiday?.date ?? todayIso);
  const [locationId, setLocationId] = useState<string | null>(holiday?.locationId ?? null);
  const [allDay, setAllDay] = useState(holiday ? holiday.start === null : true);
  const [start, setStart] = useState(holiday?.start ?? '13:00');
  const [end, setEnd] = useState(holiday?.end ?? '24:00');
  const [repeatsYearly, setRepeatsYearly] = useState(holiday?.repeatsYearly ?? false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const save = useSaveHoliday();
  const clearErrors = () => {
    setValidationError(null);
    if (save.isError) save.reset();
  };

  const startBlank = !allDay && !start;
  const endBlank = !allDay && !end;
  const startOffStep = !allDay && offStep(start, 15);
  const endOffStep = !allDay && offStep(end, 15);
  const rangeBad = !allDay && !startBlank && !endBlank && !startOffStep && !endOffStep && start >= end;
  const timeError = startOffStep || endOffStep
    ? 'Use times on a 15-minute step.'
    : startBlank || endBlank
      ? 'Enter both a start and end time.'
      : rangeBad
        ? 'The end must be after the start.'
        : null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (save.isPending || timeError) return;
    const parsed = holidayInputSchema.safeParse({
      name,
      date,
      repeatsYearly,
      locationId,
      start: allDay ? null : start,
      end: allDay ? null : end,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? 'Check the holiday details.');
      return;
    }
    setValidationError(null);
    save.mutate(
      { id: holiday?.id ?? null, body: parsed.data },
      {
        onSuccess: () => {
          toast.success(holiday ? 'Holiday saved' : 'Holiday added');
          onClose();
        },
      },
    );
  };

  const errorText = validationError ?? (save.isError ? save.error.message : null);

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{holiday ? 'Edit holiday' : 'Add holiday'}</DialogTitle>
          <DialogDescription>
            Recurring sessions not made yet show as a holiday then, not billed. Sessions already booked stay until marked.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor={`${ids}-name`}>Name</Label>
            <Input
              id={`${ids}-name`}
              value={name}
              maxLength={HOLIDAY_NAME_MAX}
              placeholder="e.g. Christmas Day"
              autoFocus
              onChange={(e) => {
                setName(e.target.value);
                clearErrors();
              }}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor={`${ids}-date`}>Date</Label>
            <Input
              id={`${ids}-date`}
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                clearErrors();
              }}
            />
          </div>

          <div className="space-y-2">
            <HelpTarget help={SETTINGS_HELP.holidayWhere}>
              <Label htmlFor={`${ids}-where`}>Where</Label>
            </HelpTarget>
            <Select
              value={locationId ?? WHOLE_CLINIC}
              onValueChange={(v) => {
                setLocationId(v === WHOLE_CLINIC ? null : v);
                clearErrors();
              }}
            >
              <SelectTrigger id={`${ids}-where`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={WHOLE_CLINIC}>Whole clinic</SelectItem>
                {locations.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-3 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <HelpTarget help={SETTINGS_HELP.holidayAllDay}>
                  <Label htmlFor={`${ids}-all-day`}>Closed all day</Label>
                </HelpTarget>
                <p className="text-xs text-muted-foreground">Turn off to close for part of the day.</p>
              </div>
              <Switch
                id={`${ids}-all-day`}
                checked={allDay}
                onCheckedChange={(v) => {
                  setAllDay(v);
                  clearErrors();
                }}
              />
            </div>

            {!allDay && (
              <div className="space-y-2 border-t pt-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor={`${ids}-from`}>From</Label>
                    <TimeField
                      id={`${ids}-from`}
                      stepMinutes={15}
                      value={start}
                      aria-invalid={startBlank || rangeBad || undefined}
                      aria-describedby={timeError ? `${ids}-time-error` : undefined}
                      onChange={(v) => {
                        setStart(v);
                        clearErrors();
                      }}
                    />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor={`${ids}-to`}>To</Label>
                    <EndTimeField
                      id={`${ids}-to`}
                      stepMinutes={15}
                      start={start}
                      value={end}
                      aria-invalid={endBlank || rangeBad || undefined}
                      aria-describedby={timeError ? `${ids}-time-error` : undefined}
                      onChange={(v) => {
                        setEnd(v);
                        clearErrors();
                      }}
                    />
                  </div>
                </div>
                {timeError && (
                  <p id={`${ids}-time-error`} role="alert" className="text-xs text-destructive">
                    {timeError}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <div className="min-w-0 space-y-0.5">
              <HelpTarget help={SETTINGS_HELP.holidayRepeats}>
                <Label htmlFor={`${ids}-yearly`}>Every year</Label>
              </HelpTarget>
              <p className="text-xs text-muted-foreground">Repeats on the same date each year, starting from this date.</p>
            </div>
            <Switch id={`${ids}-yearly`} checked={repeatsYearly} onCheckedChange={setRepeatsYearly} />
          </div>

          {errorText && (
            <p role="alert" className="text-sm text-destructive">
              {errorText}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending || !!timeError}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {holiday ? 'Save' : 'Add holiday'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveHolidayDialog({ holiday, onClose }: { holiday: Holiday; onClose: () => void }) {
  const remove = useDeleteHoliday();
  const dateLabel = formatHolidayDate(holiday.next ?? holiday.date);
  return (
    <Dialog open onOpenChange={(o) => !o && !remove.isPending && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Remove {holiday.name}?</DialogTitle>
          <DialogDescription>
            {dateLabel} will be open for scheduling again. Sessions already in Clockify aren’t changed: ones saved as a holiday stay so until you change their status.
          </DialogDescription>
        </DialogHeader>
        {remove.isError && (
          <p role="alert" className="text-sm text-destructive">
            {remove.error.message}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={remove.isPending} onClick={onClose}>
            Keep it
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(holiday.id, {
                onSuccess: () => {
                  toast.success('Holiday removed');
                  onClose();
                },
              })
            }
          >
            {remove.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MarkHolidayDialog({
  holiday,
  holidayStatus,
  policyEnabled,
  onClose,
}: {
  holiday: Holiday;
  holidayStatus: string;
  policyEnabled: boolean | undefined;
  onClose: () => void;
}) {
  const mark = useMarkHolidaySessions();
  const dateLabel = formatHolidayDate(holiday.next ?? holiday.date);

  const onConfirm = () => {
    mark.mutate(
      { id: holiday.id, status: holidayStatus },
      {
        onSuccess: ({ total, result }) => {
          if (total === 0 || !result) {
            toast.info('No sessions are still booked then.');
            onClose();
            return;
          }
          if (result.failed === 0) {
            const marked = result.updated + result.unchanged;
            toast.success(`${sessionCount(marked)} marked as ${holidayStatus}.`);
            onClose();
          }
        },
      },
    );
  };

  const result = mark.data?.result ?? null;
  const failed = result?.results.filter((r) => r.status === 'failed') ?? [];

  return (
    <Dialog open onOpenChange={(o) => !o && !mark.isPending && onClose()}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => mark.isPending && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>
            {result ? 'Finished marking sessions' : `Mark ${sessionCount(holiday.booked)} as ${holidayStatus}?`}
          </DialogTitle>
          <DialogDescription>
            {result
              ? `${sessionCount(result.updated + result.unchanged)} marked as ${holidayStatus}, ${result.failed.toLocaleString()} failed.`
              : `For ${holiday.name} (${dateLabel}).`}
          </DialogDescription>
        </DialogHeader>

        {!result ? (
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>
              Each booked session’s status in Clockify will change to <span className="font-medium text-foreground">“{holidayStatus}”</span>.
            </p>
            <p>
              {policyEnabled === undefined
                ? 'Checking cancellation policy…'
                : policyEnabled
                  ? 'Billing for each session will follow the cancellation policy.'
                  : 'Billing won’t change because the cancellation policy is off.'}
            </p>
          </div>
        ) : (
          failed.length > 0 && (
            <Alert variant="destructive">
              <AlertTriangle aria-hidden="true" />
              <AlertTitle>{sessionCount(failed.length)} couldn’t be updated</AlertTitle>
              <AlertDescription>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                  {failed.slice(0, 5).map((f) => (
                    <li key={f.id}>{f.message ?? 'Update failed.'}</li>
                  ))}
                  {failed.length > 5 && <li>And {failed.length - 5} more.</li>}
                </ul>
              </AlertDescription>
            </Alert>
          )
        )}

        {mark.isError && (
          <p role="alert" className="text-sm text-destructive">
            {mark.error.message}
          </p>
        )}

        <DialogFooter>
          {result ? (
            <Button type="button" onClick={onClose}>
              Done
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" disabled={mark.isPending} onClick={onClose}>
                Cancel
              </Button>
              <Button type="button" disabled={mark.isPending || policyEnabled === undefined} onClick={onConfirm}>
                {mark.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                Mark as {holidayStatus}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
