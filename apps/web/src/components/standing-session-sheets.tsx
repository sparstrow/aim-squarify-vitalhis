import { useEffect, useId, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpRight, CheckCircle2, Loader2, Pencil, Repeat, Trash2 } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { minutesText, REPEAT_LABELS, type StandingBulkResult, type StandingBulkUpdate, type StandingListRow, type StandingOptions, isWarningNote } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Combobox } from '@/components/appointment-panel';
import { narrowToService } from '@/lib/service-therapists';
import { useCanTouchMade, useMadePrompt } from '@/components/made-sessions-dialog';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile, OpenStaffProfile } from '@/components/open-profile-button';
import type { HelpEntry } from '@/components/help/types';
import { agreedScheduleKey, saveAgreedSchedule, useAgreedScheduleQuery } from '@/components/schedule/agreed-schedule';
import { StandingForm, standingTimeText, warningText } from '@/components/schedule/standing-sessions';
import { SidePane } from '@/components/side-pane';
import { ErrorState } from '@/components/states';
import { STANDING_HELP } from '@/components/standing-sessions-help';
import { api } from '@/lib/api';
import { useOpenClientProfile } from '@/lib/client-profile';
import { locationsQuery } from '@/lib/locations';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

export const standingListKey = ['standing-sessions'] as const;

export const dayName = (weekday: number) => new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(2024, 0, weekday)); // Jan 1 2024 was a Monday
export const shortDate = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${iso}T00:00:00`));

export const standingOptionsQuery = { queryKey: [...standingListKey, 'options'], queryFn: () => api<StandingOptions>('/standing-sessions/options') };

const plural = (n: number) => `${n} recurring session${n === 1 ? '' : 's'}`;

/** After any change: the list, and each client's agreed schedule, are stale. */
function useRefresh() {
  const queryClient = useQueryClient();
  return (clientIds: readonly string[]) => {
    void queryClient.invalidateQueries({ queryKey: standingListKey });
    void queryClient.invalidateQueries({ queryKey: ['week-goals'] });
    for (const id of new Set(clientIds)) void queryClient.invalidateQueries({ queryKey: agreedScheduleKey(id) });
    void queryClient.invalidateQueries({ queryKey: ['clients'] });
  };
}

// ─── Details pane ───

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right break-words">{children}</dd>
    </div>
  );
}

export function StandingDetailsPane({ row, onClose, onEdit, onRemove }: { row: StandingListRow; onClose: () => void; /** Left out: only to look at. */ onEdit?: () => void; onRemove?: () => void }) {
  const canClients = useCan('clients.read');
  const openProfile = useOpenClientProfile();
  const problems = row.warnings.filter((w) => !isWarningNote(w));
  const notes = row.warnings.filter(isWarningNote);
  return (
    <SidePane
      label="Recurring session details"
      icon={<Repeat />}
      title={row.clientName}
      description={`${dayName(row.weekday)}s, ${standingTimeText(row)}`}
      onClose={onClose}
      footer={onEdit && onRemove &&
        <>
          <Button variant="ghost" size="sm" className="mr-auto text-destructive hover:text-destructive" onClick={onRemove}>
            <Trash2 aria-hidden="true" /> Remove
          </Button>
          <Button size="sm" onClick={onEdit}>
            <Pencil aria-hidden="true" /> Edit
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {problems.length > 0 && (
          <ul className="space-y-1 rounded-lg border border-amber-500/50 p-3">
            {problems.map((w, i) => (
              <li key={i} className="flex items-start gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                {warningText(w)}
              </li>
            ))}
          </ul>
        )}
        {notes.map((w, i) => (
          <p key={i} className="text-xs text-muted-foreground">
            {warningText(w)}
          </p>
        ))}
        <dl className="divide-y">
          <Detail label="Service">{row.serviceName}</Detail>
          <Detail label="Therapist">
            <span className="inline-flex items-center gap-1">
              {row.staffName}
              <OpenStaffProfile staffId={row.staffId} name={row.staffName} />
            </span>
          </Detail>
          <Detail label="Day">{dayName(row.weekday)}</Detail>
          <Detail label="Time">{standingTimeText(row)}</Detail>
          <Detail label="Repeats">{REPEAT_LABELS[row.everyWeeks]}</Detail>
          <Detail label="Length">{minutesText(row.minutes)}</Detail>
          <Detail label="Location">{row.location ?? 'Not set'}</Detail>
          <Detail label="Room">{row.room ?? 'Not set'}</Detail>
          <Detail label="From">{shortDate(row.startsOn)}</Detail>
          <Detail label="Until">{row.endsOn ? shortDate(row.endsOn) : 'Ongoing'}</Detail>
          <Detail label="Next date">{row.checkedOn ? shortDate(row.checkedOn) : 'Ended'}</Detail>
        </dl>
        {canClients && <div className="flex items-center gap-1.5">
          <Button variant="outline" size="sm" className="min-w-0 flex-1" onClick={() => openProfile(row.clientId, 'recurring')}>
            <ArrowUpRight aria-hidden="true" /> Open the client’s recurring sessions
          </Button>
          <OpenClientProfile clientId={row.clientId} name={row.clientName} tab="recurring" className="size-8 border" />
        </div>}
      </div>
    </SidePane>
  );
}

// ─── Add and edit ───

/** The sheet around the client's standing session form. `target` null = closed; no row = a new one. */
export function StandingFormSheet({ target, onClose }: { target: { row: StandingListRow | null } | null; onClose: () => void }) {
  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md">
        <SheetHeader className="pr-12">
          <SheetTitle className="truncate">{target?.row ? target.row.clientName : 'New recurring session'}</SheetTitle>
          <SheetDescription>{target?.row ? 'Change this weekly session.' : 'Pick the client first.'}</SheetDescription>
        </SheetHeader>
        {target && <FormBody key={target.row?.id ?? 'new'} row={target.row} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function FormBody({ row, onClose }: { row: StandingListRow | null; onClose: () => void }) {
  const ids = useId();
  const queryClient = useQueryClient();
  const [clientId, setClientId] = useState(row?.clientId ?? '');
  const options = useQuery({ ...standingOptionsQuery, enabled: !row });
  const schedule = useAgreedScheduleQuery(clientId || null);

  return (
    <>
      {!row && (
        <div className="space-y-2 px-4 pb-1">
          <HelpTarget help={STANDING_HELP.newOne} label="Client">
            <Label htmlFor={`${ids}-client`}>Client</Label>
          </HelpTarget>
          {options.isError ? (
            <ErrorState message={options.error.message} onRetry={() => void options.refetch()} />
          ) : (
            <Combobox
              id={`${ids}-client`}
              value={clientId}
              options={options.data?.clients ?? []}
              placeholder={options.isPending ? 'Loading…' : 'Pick a client'}
              onChange={setClientId}
              disabled={options.isPending}
            />
          )}
        </div>
      )}
      {!clientId ? (
        <p className="p-4 text-sm text-muted-foreground">Clients with no services taken aren’t listed. Add their services on the Clients page first.</p>
      ) : schedule.isError ? (
        <div className="p-4">
          <ErrorState message={schedule.error.message} onRetry={() => void schedule.refetch()} />
        </div>
      ) : !schedule.data ? (
        <div className="space-y-3 p-4" aria-label="Loading">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : (
        <StandingForm
          key={clientId}
          clientId={clientId}
          schedule={schedule.data}
          standing={row ? (schedule.data.standing.find((s) => s.id === row.id) ?? row) : null}
          onSaved={(next) => saveAgreedSchedule(queryClient, clientId, next)}
          onDone={onClose}
        />
      )}
    </>
  );
}

// ─── Bulk edit ───

type Field = 'staff' | 'place' | 'ends';
const FIELD_LABELS: Record<Field, string> = { staff: 'Therapist', place: 'Location and room', ends: 'Until' };
const FIELD_HELP: Record<Field, HelpEntry> = { staff: STANDING_HELP.bulkStaff, place: STANDING_HELP.bulkPlace, ends: STANDING_HELP.bulkEnds };
const NONE = '__none__';

function FieldBlock(props: { id: string; field: Field; on: boolean; onToggle: (on: boolean) => void; children: ReactNode }) {
  return (
    <section className={cn('rounded-lg border transition-colors duration-(--dur-fast)', props.on && 'border-primary/40 bg-primary/[0.03]')}>
      <div className="flex items-center justify-between gap-3 px-3 py-2.5">
        <HelpTarget help={FIELD_HELP[props.field]} label={FIELD_LABELS[props.field]}>
          <Label htmlFor={`${props.id}-${props.field}-on`} className="font-medium">
            {FIELD_LABELS[props.field]}
          </Label>
        </HelpTarget>
        <Switch
          id={`${props.id}-${props.field}-on`}
          checked={props.on}
          onCheckedChange={props.onToggle}
          aria-label={`Change ${FIELD_LABELS[props.field].toLowerCase()}`}
        />
      </div>
      {props.on && <div className="space-y-2 border-t px-3 py-3">{props.children}</div>}
    </section>
  );
}

function Lines({ rows, ids, notes }: { rows: readonly StandingListRow[]; ids: readonly string[]; notes?: ReadonlyMap<string, string> }) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return (
    <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border">
      {ids.map((id) => {
        const r = byId.get(id);
        return (
          <li key={id} className="space-y-0.5 px-3 py-2 text-sm">
            <p className="font-medium">{r ? `${dayName(r.weekday)} ${standingTimeText(r)}` : 'Recurring session'}</p>
            {r && (
              <p className="truncate text-xs text-muted-foreground">
                {r.clientName} · {r.staffName}
              </p>
            )}
            {notes?.get(id) && <p className="text-xs text-destructive">{notes.get(id)}</p>}
          </li>
        );
      })}
    </ul>
  );
}

function Failures({ result, rows }: { result: StandingBulkResult; rows: readonly StandingListRow[] }) {
  const failed = result.results.filter((r) => r.status === 'failed');
  if (!failed.length) return null;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Not changed</p>
      <Lines rows={rows} ids={failed.map((f) => f.id)} notes={new Map(failed.map((f) => [f.id, f.message ?? '']))} />
    </div>
  );
}

const failedIds = (r: StandingBulkResult) => r.results.filter((x) => x.status === 'failed').map((x) => x.id);

/** `onClose` gets the ids to leave ticked (the ones that didn't change), when something was tried. */
export function StandingBulkEditSheet({ rows, open, onClose }: { rows: StandingListRow[]; open: boolean; onClose: (keepSelectedIds?: string[]) => void }) {
  const save = useBulk('/standing-sessions/bulk-update', rows);
  return (
    <Sheet open={open} onOpenChange={(o) => !o && !save.isPending && onClose(save.data && failedIds(save.data))}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md">
        <SheetHeader className="pr-12">
          <SheetTitle>Edit {plural(rows.length)}</SheetTitle>
          <SheetDescription>Only the fields you switch on are changed.</SheetDescription>
        </SheetHeader>
        {open && <BulkForm rows={rows} save={save} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function useBulk(path: string, rows: readonly StandingListRow[]) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: object) => api<StandingBulkResult>(path, { method: 'POST', body }),
    onSuccess: () => refresh(rows.map((r) => r.clientId)),
    onError: (err) => toast.error(err.message),
  });
}

function BulkForm({ rows, save, onClose }: { rows: StandingListRow[]; save: ReturnType<typeof useBulk>; onClose: (keep?: string[]) => void }) {
  const ids = useId();
  const canReadLocations = useCan('locations.read');
  const options = useQuery(standingOptionsQuery);
  const locations = useQuery({ ...locationsQuery, enabled: canReadLocations });
  const [on, setOn] = useState<Record<Field, boolean>>({ staff: false, place: false, ends: false });
  const [staffId, setStaffId] = useState('');
  const [location, setLocation] = useState('');
  const [room, setRoom] = useState('');
  const [endsOn, setEndsOn] = useState('');

  const { reset } = save;
  useEffect(() => reset(), [reset]);

  // Sessions already made from the ones that changed keep their old values unless the person changes them too.
  const canTouchMade = useCanTouchMade('update');
  const madePrompt = useMadePrompt();
  const { ask } = madePrompt;
  useEffect(() => {
    const done = save.data?.results.filter((r) => r.status === 'done').map((r) => r.id) ?? [];
    if (canTouchMade && done.length) ask({ standingSessionIds: done, from: format(new Date(), 'yyyy-MM-dd'), mode: 'update' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.data]);

  const toggle = (field: Field) => (value: boolean) => setOn((cur) => ({ ...cur, [field]: value }));
  const rooms = locations.data?.locations.find((l) => l.clockifyValue === location)?.rooms ?? [];
  const missing = !Object.values(on).some(Boolean) ? 'Turn on a field to change' : on.staff && !staffId ? 'Pick a therapist' : on.place && room && !location ? 'Pick a location for the room' : null;

  const submit = () => {
    const changes: StandingBulkUpdate['changes'] = {
      ...(on.staff ? { staffId } : {}),
      ...(on.place ? { place: { location: location.trim() || null, room: room.trim() || null } } : {}),
      ...(on.ends ? { endsOn: endsOn || null } : {}),
    };
    save.mutate({ ids: rows.map((r) => r.id), changes });
  };

  if (save.data) {
    const { done, unchanged, failed } = save.data;
    return (
      <>
        <div className="relative min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">
          <Alert>
            {failed ? <AlertTriangle /> : <CheckCircle2 />}
            <AlertTitle>{plural(done)} updated</AlertTitle>
            <AlertDescription>
              {unchanged > 0 && `${unchanged} already set. `}
              {failed > 0 ? `${failed} not changed; they stay ticked.` : 'Each week’s next draft uses the new values.'}
            </AlertDescription>
          </Alert>
          <Failures result={save.data} rows={rows} />
        </div>
        <SheetFooter className="border-t">
          <Button onClick={() => onClose(failedIds(save.data))}>Done</Button>
        </SheetFooter>
        {madePrompt.element}
      </>
    );
  }

  return (
    <>
      <div className="relative min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4">
        <FieldBlock id={ids} field="staff" on={on.staff} onToggle={toggle('staff')}>
          {options.isError ? (
            <ErrorState message={options.error.message} onRetry={() => void options.refetch()} />
          ) : (
            <Combobox
              aria-label="Therapist"
              value={staffId}
              narrow={narrowToService(options.data?.staff ?? [], rows.map((r) => r.serviceId), format(new Date(), 'yyyy-MM-dd'))}
              options={(options.data?.staff ?? []).map((s) => ({
                ...s,
                note: s.bookingStatus === 'open' ? undefined : s.bookingStatus === 'not_bookable' ? 'not taking sessions' : 'no new clients',
              }))}
              placeholder={options.isPending ? 'Loading…' : 'Pick a therapist'}
              searchPlaceholder="Search therapists…"
              disabled={options.isPending}
              onChange={setStaffId}
            />
          )}
        </FieldBlock>
        <FieldBlock id={ids} field="place" on={on.place} onToggle={toggle('place')}>
          {canReadLocations ? (
            <>
              <Select
                value={location || NONE}
                onValueChange={(v) => {
                  setLocation(v === NONE ? '' : v);
                  setRoom('');
                }}
              >
                <SelectTrigger className="w-full" aria-label="Location">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No location</SelectItem>
                  {locations.data?.locations.map((l) => (
                    <SelectItem key={l.id} value={l.clockifyValue}>
                      {l.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={room || NONE} onValueChange={(v) => setRoom(v === NONE ? '' : v)} disabled={!location}>
                <SelectTrigger className="w-full" aria-label="Room">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No room</SelectItem>
                  {rooms.map((r) => (
                    <SelectItem key={r.id} value={r.clockifyValue}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          ) : (
            <>
              <Input aria-label="Location" placeholder="Location" value={location} maxLength={120} onChange={(e) => setLocation(e.target.value)} />
              <Input aria-label="Room" placeholder="Room" value={room} maxLength={120} onChange={(e) => setRoom(e.target.value)} />
            </>
          )}
        </FieldBlock>
        <FieldBlock id={ids} field="ends" on={on.ends} onToggle={toggle('ends')}>
          <Input type="date" aria-label="Until" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className="w-44" />
          <p className="text-xs text-muted-foreground">{endsOn ? `They stop after ${shortDate(endsOn)}.` : 'Empty: they keep going with no end date.'}</p>
        </FieldBlock>
      </div>
      <SheetFooter className="border-t">
        {missing && <p className="text-xs text-muted-foreground">{missing}</p>}
        <Button onClick={submit} disabled={!!missing || save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          Update {plural(rows.length)}
        </Button>
      </SheetFooter>
    </>
  );
}

// ─── Remove ───

/** Lists what will be removed and needs a tick. `onClose` gets the ids to leave ticked. */
export function StandingRemoveDialog({ rows, open, onClose }: { rows: StandingListRow[]; open: boolean; onClose: (keepSelectedIds?: string[]) => void }) {
  const id = useId();
  const [understood, setUnderstood] = useState(false);
  const del = useBulk('/standing-sessions/bulk-delete', rows);
  const canDeleteMade = useCanTouchMade('delete');
  const madePrompt = useMadePrompt();
  const { ask } = madePrompt;
  const { reset } = del;
  // Sessions already made from the removed ones stay in Clockify unless the person deletes them too.
  useEffect(() => {
    const done = del.data?.results.filter((r) => r.status === 'done').map((r) => r.id) ?? [];
    if (canDeleteMade && done.length) ask({ standingSessionIds: done, from: format(new Date(), 'yyyy-MM-dd'), mode: 'delete' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [del.data]);
  useEffect(() => {
    if (open) {
      setUnderstood(false);
      reset();
    }
  }, [open, reset]);

  const close = () => !del.isPending && onClose(del.data && failedIds(del.data));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={STANDING_HELP.remove}>Remove {plural(rows.length)}</HelpTarget>
          </DialogTitle>
          <DialogDescription>
            {del.data
              ? `${plural(del.data.done)} removed.`
              : 'For ones entered by mistake. If the schedule just changed, set an Until date instead. Nothing in Clockify changes.'}
          </DialogDescription>
        </DialogHeader>
        {del.data ? <Failures result={del.data} rows={rows} /> : <Lines rows={rows} ids={rows.map((r) => r.id)} />}
        {!del.data && (
          <Label htmlFor={`${id}-ok`} className="flex items-start gap-2 text-sm font-normal">
            <Checkbox id={`${id}-ok`} checked={understood} onCheckedChange={(v) => setUnderstood(v === true)} />I understand these weekly sessions will be removed.
          </Label>
        )}
        <DialogFooter>
          {del.data ? (
            <Button onClick={close}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={close} disabled={del.isPending}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={!understood || del.isPending} onClick={() => del.mutate({ ids: rows.map((r) => r.id) })}>
                {del.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                Remove {plural(rows.length)}
              </Button>
            </>
          )}
        </DialogFooter>
        {madePrompt.element}
      </DialogContent>
    </Dialog>
  );
}
