import { useEffect, useId, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Layers, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type {
  Appointment,
  AppointmentBulkChanges,
  AppointmentBulkResult,
  AppointmentFilterOptions,
  EditOptions,
  ServiceOptions,
  StatusPreview,
  StatusPreviewResponse,
  SessionType,
} from '@vitalhis/shared';
import { TAG_MODES } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { HelpEntry } from '@/components/help/types';
import { HelpTarget } from '@/components/help/help-target';
import { APPOINTMENTS_HELP } from '@/components/appointments-help';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Combobox, NO_SERVICE, TagPicker } from '@/components/appointment-panel';
import { FreeCancellationTick, showCancellations } from '@/components/free-cancellation';
import { StatusSelect, statusPreviewMessage } from '@/components/session-status';
import { TherapistCancelHint } from '@/components/time-off-sessions/cancelled-hint';
import { SessionTypeField } from '@/components/session-type';
import { api, ApiRequestError } from '@/lib/api';
import { useClinicSettings } from '@/lib/clinic-settings';
import { formatDate, formatTimeRange } from '@/lib/format';
import { useCan } from '@/lib/session';
import { narrowServices } from '@/lib/service-therapists';
import { cn } from '@/lib/utils';

type Field = 'billable' | 'client' | 'location' | 'room' | 'status' | 'type' | 'tags';
const FIELD_LABELS: Record<Field, string> = { billable: 'Billable', client: 'Client & service', location: 'Location', room: 'Room', status: 'Status', type: 'Session type', tags: 'Tags' };
const TAG_MODE_LABELS: Record<(typeof TAG_MODES)[number], string> = { add: 'Add these tags', remove: 'Remove these tags', replace: 'Replace all tags with' };

interface FormState {
  on: Record<Field, boolean>;
  billable: boolean;
  clientId: string;
  serviceId: string | null;
  location: string;
  room: string;
  status: string;
  useFree: boolean;
  type: SessionType | null;
  coveringFor: string | null;
  tagMode: (typeof TAG_MODES)[number];
  tagIds: string[];
}

const EMPTY: FormState = {
  on: { billable: false, client: false, location: false, room: false, status: false, type: false, tags: false },
  billable: false,
  clientId: '',
  serviceId: null,
  location: '',
  room: '',
  status: '',
  useFree: true,
  type: 'one_time',
  coveringFor: null,
  tagMode: 'add',
  tagIds: [],
};

/** The changes to send, or a reason the form isn't ready. */
function toChanges(f: FormState): { changes: AppointmentBulkChanges } | { missing: string } {
  const c: AppointmentBulkChanges = {};
  if (f.on.billable) c.billable = f.billable;
  if (f.on.client) {
    if (!f.clientId) return { missing: 'Pick a client' };
    c.client = { projectId: f.clientId, taskId: f.serviceId };
  }
  if (f.on.location) c.location = f.location.trim() || null;
  if (f.on.room) c.room = f.room.trim() || null;
  if (f.on.status) {
    if (!f.status) return { missing: 'Pick a status' };
    c.status = f.status;
    if (!f.useFree) c.useFree = false;
  }
  if (f.on.type && f.type !== 'standing') {
    c.type = f.type;
    c.coveringFor = f.type === 'coverage' ? f.coveringFor : null;
  }
  if (f.on.tags) {
    if (f.tagMode !== 'replace' && !f.tagIds.length) return { missing: 'Pick tags' };
    c.tags = { mode: f.tagMode, tagIds: f.tagIds };
  }
  if (!Object.keys(c).length) return { missing: 'Turn on a field to change' };
  return { changes: c };
}

const BULK_FIELD_HELP: Partial<Record<Field, HelpEntry>> = {
  billable: APPOINTMENTS_HELP.billable,
  client: APPOINTMENTS_HELP.bulkClient,
  location: APPOINTMENTS_HELP.location,
  room: APPOINTMENTS_HELP.room,
  status: APPOINTMENTS_HELP.statusBulk,
  type: APPOINTMENTS_HELP.sessionType,
  tags: APPOINTMENTS_HELP.bulkTags,
};

function FieldBlock(props: { id: string; field: Field; on: boolean; onToggle: (on: boolean) => void; disabledReason?: string; children: ReactNode }) {
  return (
    <section className={cn('rounded-lg border transition-colors duration-(--dur-fast)', props.on && 'border-primary/40 bg-primary/[0.03]')}>
      <div className="flex items-center justify-between gap-3 px-3 py-2.5">
        {BULK_FIELD_HELP[props.field] ? (
          <HelpTarget help={BULK_FIELD_HELP[props.field]!} label={FIELD_LABELS[props.field]}>
            <Label htmlFor={`${props.id}-${props.field}-on`} className="font-medium">
              {FIELD_LABELS[props.field]}
            </Label>
          </HelpTarget>
        ) : (
          <Label htmlFor={`${props.id}-${props.field}-on`} className="font-medium">
            {FIELD_LABELS[props.field]}
          </Label>
        )}
        <Switch
          id={`${props.id}-${props.field}-on`}
          checked={props.on}
          onCheckedChange={props.onToggle}
          disabled={!!props.disabledReason}
          aria-label={`Change ${FIELD_LABELS[props.field].toLowerCase()}`}
        />
      </div>
      {props.disabledReason ? (
        <p className="px-3 pb-2.5 text-xs text-muted-foreground">{props.disabledReason}</p>
      ) : (
        props.on && <div className="space-y-2 border-t px-3 py-3">{props.children}</div>
      )}
    </section>
  );
}

function Results({ result, rows }: { result: AppointmentBulkResult; rows: Appointment[] }) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const failed = result.results.filter((r) => r.status === 'failed');
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2 text-center">
        {(
          [
            ['Updated', result.updated, 'text-primary'],
            ['Already set', result.unchanged, 'text-muted-foreground'],
            ['Not changed', result.failed, result.failed ? 'text-destructive' : 'text-muted-foreground'],
          ] as const
        ).map(([label, n, tone]) => (
          <div key={label} className="rounded-lg border p-3">
            <p className={cn('text-2xl font-semibold tabular-nums', tone)}>{n}</p>
            <p className="text-xs text-muted-foreground">{label}</p>
          </div>
        ))}
      </div>
      {failed.length > 0 ? (
        <div className="space-y-2">
          <p className="text-sm font-medium">These sessions weren’t changed</p>
          <p className="text-xs text-muted-foreground">They stay selected, so you can fix what’s needed and try again.</p>
          <ul className="divide-y rounded-lg border">
            {failed.map((f) => {
              const a = byId.get(f.id);
              return (
                <li key={f.id} className="space-y-0.5 px-3 py-2 text-sm">
                  <p className="font-medium">
                    {a ? `${formatDate(a.startAt)} · ${formatTimeRange(a.startAt, a.endAt)}` : 'Session'}
                    {a?.clientName && <span className="font-normal text-muted-foreground"> · {a.clientName}</span>}
                  </p>
                  <p className="text-xs text-destructive">{f.message ?? 'Couldn’t be changed.'}</p>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <Alert>
          <CheckCircle2 aria-hidden="true" />
          <AlertTitle>All done</AlertTitle>
          <AlertDescription>Every selected session is saved in Clockify.</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

/**
 * Right-hand panel that applies the same change to every selected session. Only the fields turned
 * on are changed; each session keeps everything else. Saved to Clockify one session at a time.
 */
export function BulkEditPanel({ rows, open, onClose }: { rows: Appointment[]; open: boolean; onClose: (keepSelectedIds?: string[]) => void }) {
  const seesBillable = useCan('billing.status');
  const policyEnabled = useClinicSettings().data?.statusBilling.enabled;
  const queryClient = useQueryClient();
  const ids = useId();
  const [form, setForm] = useState<FormState>(EMPTY);
  const set = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }));
  const toggle = (field: Field, on: boolean) => setForm((f) => ({ ...f, on: { ...f.on, [field]: on } }));

  const workspaces = [...new Set(rows.map((r) => r.workspaceId))];
  const ws = workspaces.length === 1 ? workspaces[0]! : null;
  const running = rows.filter((r) => !r.endAt).length;

  const needOptions = open && !!ws;
  const options = useQuery({
    queryKey: ['appointment-edit-options', ws],
    queryFn: () => api<EditOptions>(`/appointments/edit-options?workspaceId=${encodeURIComponent(ws!)}`),
    enabled: needOptions,
    staleTime: 5 * 60_000,
  });
  const services = useQuery({
    queryKey: ['appointment-services', ws, form.clientId],
    queryFn: () => api<ServiceOptions>(`/appointments/edit-options/services?workspaceId=${encodeURIComponent(ws!)}&clientId=${encodeURIComponent(form.clientId)}`),
    enabled: open && !!ws && form.on.client && !!form.clientId,
    staleTime: 5 * 60_000,
  });
  // Several therapists can be in the selection, so services follow the client only.
  const narrowed = narrowServices(services.data, form.clientId);
  const servicesNarrow = narrowed && { ...narrowed, keep: (id: string) => id === NO_SERVICE || narrowed.keep(id) };
  const filterOptions = queryClient.getQueryData<AppointmentFilterOptions>(['appointments', 'filter-options']);

  const rowIds = rows.map((r) => r.id);
  const previewEnabled = open && form.on.status && form.status !== '' && rowIds.length > 0 && rowIds.length <= 500;
  const statusPreview = useQuery({
    queryKey: ['appointments', 'status-preview', rowIds, form.status, form.useFree],
    queryFn: () =>
      api<StatusPreviewResponse>('/appointments/status-preview', {
        method: 'POST',
        body: { ids: rowIds, status: form.status, useFree: form.useFree } satisfies StatusPreview,
      }),
    enabled: previewEnabled,
    retry: false,
    placeholderData: (prev, q) => (q?.queryKey[3] === form.status ? prev : undefined),
  });
  const statusPreviewNote = previewEnabled
    ? statusPreviewMessage({
        data: statusPreview.data,
        isLoading: statusPreview.isPending,
        isError: statusPreview.isError,
        seesBilling: seesBillable,
        manualOverride: form.on.client || form.on.billable,
        bulk: true,
        policyEnabled,
      })
    : null;

  const save = useMutation({
    mutationFn: (changes: AppointmentBulkChanges) =>
      api<AppointmentBulkResult>('/appointments/bulk-update', { method: 'POST', body: { ids: rows.map((r) => r.id), changes } }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      if (!r.failed) toast.success(`${r.updated} session${r.updated === 1 ? '' : 's'} saved to Clockify.`);
      const clients = new Map(rows.map((row) => [row.id, row.clientName]));
      showCancellations(r.cancellations, (id) => clients.get(id));
    },
  });

  // Fresh form each time the panel opens.
  useEffect(() => {
    if (open) {
      setForm(EMPTY);
      save.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const ready = toChanges(form);
  const turnedOn = (Object.keys(form.on) as Field[]).filter((f) => form.on[f]);
  const dirty = turnedOn.length > 0 && !save.data;
  const err = save.error instanceof ApiRequestError ? save.error : null;
  const n = rows.length;
  const plural = (k: number) => `${k} session${k === 1 ? '' : 's'}`;

  const close = () => {
    if (save.isPending) return;
    if (save.data) return onClose(save.data.results.filter((r) => r.status === 'failed').map((r) => r.id));
    if (dirty && !window.confirm('Discard these changes?')) return;
    onClose();
  };

  const wsReason = ws ? undefined : 'Selected sessions are in different Clockify workspaces.';

  return (
    <Sheet open={open} onOpenChange={(o) => !o && close()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md" aria-describedby={undefined}>
        <SheetHeader className="flex-row items-center gap-3 pr-12">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden="true">
            <Layers className="size-4" />
          </span>
          <div className="min-w-0">
            <HelpTarget help={APPOINTMENTS_HELP.bulkEdit}>
              <SheetTitle>{save.data ? 'Bulk edit finished' : `Edit ${plural(n)}`}</SheetTitle>
            </HelpTarget>
            <SheetDescription>{save.data ? 'Saved to Clockify.' : 'Only the fields you turn on are changed.'}</SheetDescription>
          </div>
        </SheetHeader>

        <div className="relative min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4">
          {save.data ? (
            <Results result={save.data} rows={rows} />
          ) : (
            <>
              {err && (
                <Alert variant="destructive">
                  <AlertTriangle aria-hidden="true" />
                  <AlertTitle>Nothing was saved</AlertTitle>
                  <AlertDescription>{err.message}</AlertDescription>
                </Alert>
              )}
              {running > 0 && (
                <p className="text-xs text-muted-foreground">
                  {plural(running)} still running in Clockify will be skipped.
                </p>
              )}

              {seesBillable && (
                <FieldBlock id={ids} field="billable" on={form.on.billable} onToggle={(on) => toggle('billable', on)}>
                  <div role="radiogroup" aria-label="Billable" className="grid grid-cols-2 gap-2">
                    {[true, false].map((v) => (
                      <Button
                        key={String(v)}
                        type="button"
                        role="radio"
                        aria-checked={form.billable === v}
                        variant={form.billable === v ? 'default' : 'outline'}
                        onClick={() => set({ billable: v })}
                      >
                        {v ? 'Billable' : 'Non-billable'}
                      </Button>
                    ))}
                  </div>
                </FieldBlock>
              )}

              <FieldBlock id={ids} field="client" on={form.on.client} onToggle={(on) => toggle('client', on)} disabledReason={wsReason}>
                {options.isPending ? (
                  <Skeleton className="h-9 w-full" />
                ) : options.isError ? (
                  <p className="text-sm text-destructive">{options.error.message}</p>
                ) : (
                  <>
                    <Label htmlFor={`${ids}-client`} className="sr-only">
                      Client
                    </Label>
                    <Combobox
                      id={`${ids}-client`}
                      value={form.clientId}
                      options={options.data?.clients ?? []}
                      placeholder="Pick a client"
                      onChange={(clientId) => set({ clientId, serviceId: clientId === form.clientId ? form.serviceId : null })}
                    />
                    <Label htmlFor={`${ids}-service`} className="sr-only">
                      Service
                    </Label>
                    <Combobox
                      id={`${ids}-service`}
                      value={form.serviceId ?? NO_SERVICE}
                      options={[{ id: NO_SERVICE, name: 'No service' }, ...(services.data?.services ?? [])]}
                      narrow={servicesNarrow}
                      placeholder="Pick a service"
                      searchPlaceholder="Search services…"
                      onChange={(v) => set({ serviceId: v === NO_SERVICE ? null : v })}
                      disabled={!form.clientId || services.isPending}
                    />
                  </>
                )}
              </FieldBlock>

              {(['location', 'room'] as const).map((field) => (
                <FieldBlock key={field} id={ids} field={field} on={form.on[field]} onToggle={(on) => toggle(field, on)}>
                  <Label htmlFor={`${ids}-${field}`} className="sr-only">
                    {FIELD_LABELS[field]}
                  </Label>
                  <Input
                    id={`${ids}-${field}`}
                    list={`${ids}-${field}s`}
                    value={form[field]}
                    maxLength={100}
                    placeholder="Leave empty to clear"
                    onChange={(e) => set({ [field]: e.target.value })}
                    autoComplete="off"
                  />
                  <datalist id={`${ids}-${field}s`}>
                    {filterOptions?.[field].values.map((v) => <option key={v.name} value={v.name} />)}
                  </datalist>
                  {!form[field].trim() && <p className="text-xs text-muted-foreground">Empty clears it on every selected session.</p>}
                </FieldBlock>
              ))}

              {(options.data?.statuses.length ?? 0) > 0 && (
                <FieldBlock id={ids} field="status" on={form.on.status} onToggle={(on) => toggle('status', on)}>
                  <Label htmlFor={`${ids}-status`} className="sr-only">
                    Status
                  </Label>
                  <StatusSelect
                    id={`${ids}-status`}
                    value={form.status}
                    options={options.data!.statuses}
                    onChange={(status) => set({ status, useFree: true })}
                  />
                  <p
                    aria-live="polite"
                    className={cn(
                      'text-xs',
                      statusPreviewNote
                        ? statusPreviewNote.tone === 'warning'
                          ? 'text-amber-700 dark:text-warning'
                          : 'text-muted-foreground'
                        : 'sr-only',
                    )}
                  >
                    {statusPreviewNote?.text ?? ''}
                  </p>
                  {!form.on.client && !form.on.billable && <FreeCancellationTick preview={statusPreview.data} checked={form.useFree} onChange={(useFree) => set({ useFree })} />}
                  {form.on.status && <TherapistCancelHint status={form.status} />}
                </FieldBlock>
              )}

              {options.data?.typesOn && (
                <FieldBlock id={ids} field="type" on={form.on.type} onToggle={(on) => toggle('type', on)}>
                  <SessionTypeField type={form.type} coveringFor={form.coveringFor} therapists={options.data.therapists} therapistId={null} onChange={set} hideLabel />
                  <p className="text-xs text-muted-foreground">Sessions of a recurring session keep the type they have.</p>
                </FieldBlock>
              )}

              <FieldBlock id={ids} field="tags" on={form.on.tags} onToggle={(on) => toggle('tags', on)} disabledReason={wsReason}>
                <Label htmlFor={`${ids}-tagmode`} className="sr-only">
                  How to change tags
                </Label>
                <Select value={form.tagMode} onValueChange={(v) => set({ tagMode: v as FormState['tagMode'] })}>
                  <SelectTrigger id={`${ids}-tagmode`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TAG_MODES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {TAG_MODE_LABELS[m]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {options.isPending ? (
                  <Skeleton className="h-9 w-full" />
                ) : options.isError ? (
                  <p className="text-sm text-destructive">{options.error.message}</p>
                ) : (
                  <TagPicker id={`${ids}-tags`} value={form.tagIds} options={options.data?.tags ?? []} onChange={(tagIds) => set({ tagIds })} />
                )}
                {form.tagMode === 'replace' && !form.tagIds.length && <p className="text-xs text-muted-foreground">No tags picked: removes all tags.</p>}
              </FieldBlock>
            </>
          )}
        </div>

        <SheetFooter className="flex-row items-center gap-2 border-t max-md:flex-wrap">
          {save.data ? (
            <Button className="ml-auto max-md:ml-0 max-md:flex-1" onClick={close}>
              Done
            </Button>
          ) : (
            <>
              <p className="mr-auto text-xs text-muted-foreground max-md:basis-full" aria-live="polite">
                {save.isPending ? 'Saving to Clockify…' : 'missing' in ready ? ready.missing : `Changes ${turnedOn.map((f) => FIELD_LABELS[f].toLowerCase()).join(', ')}`}
              </p>
              <Button variant="outline" className="max-md:flex-1" onClick={close} disabled={save.isPending}>
                Cancel
              </Button>
              <Button className="max-md:flex-1" onClick={() => 'changes' in ready && save.mutate(ready.changes)} disabled={!('changes' in ready) || save.isPending}>
                {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                Update {plural(n)}
              </Button>
            </>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
