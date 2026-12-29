import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker, useNavigate, useParams } from '@tanstack/react-router';
import { AlertTriangle, ArrowLeft, Loader2, RefreshCw, Save, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { APPOINTMENT_READ_PERMISSIONS, type ProgramDetail, type ProgramWeeklyResult } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { BookProgramDialog } from '@/components/programs/book-dialog';
import { ClientsCard } from '@/components/programs/clients-card';
import { DaysCard } from '@/components/programs/days-card';
import { DetailsCard } from '@/components/programs/details-card';
import { EarlierDates } from '@/components/programs/earlier-dates';
import { LeaveDialog } from '@/components/programs/leave-dialog';
import { WeeklyCard } from '@/components/programs/weekly-card';
import { WeeklyDialog } from '@/components/programs/weekly-dialog';
import {
  bookingBlockerReason,
  detailToDraft,
  draftToPatch,
  draftToPlanInput,
  hasAnyBookedRow,
  isDetailsDirty,
  isDraftDirty,
  isPlanDirty,
  type ProgramDraft,
} from '@/components/programs/draft';
import {
  addClientsToDraft,
  addDaysToDraft,
  applyClientSessionAllDaysInDraft,
  copyTherapistsInDraft,
  removeClientFromDraft,
  setClientBillingInDraft,
  setClientDaySessionInDraft,
  setClientEachWeekInDraft,
  toggleClientAllDaysInDraft,
  toggleClientDayInDraft,
} from '@/components/programs/draft-actions';
import { PROGRAMS_HELP } from '@/components/programs/help';
import { LOCKED_BOOKED_DETAILS_REASON, LockedHint } from '@/components/programs/locked-hint';
import { programDetailKey, programsListKey, useProgramDetail, useProgramOptions, useProgramTags } from '@/components/programs/queries';
import { ProgramReadOnlyView } from '@/components/programs/read-only-view';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { api, ApiRequestError } from '@/lib/api';
import { useCan, useCanAny } from '@/lib/session';

export function ProgramDetailPage() {
  const { programId } = useParams({ strict: false }) as { programId: string };
  const allowed = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  const isOwnOnly = !useCan('appointments.read') && useCan('appointments.read_own');
  const canPublish = useCan('schedule.publish');
  const canBillingStatus = useCan('billing.status');

  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const detailQuery = useProgramDetail(programId, allowed);
  const detail = detailQuery.data;
  const canEdit = detail?.canEdit ?? false;

  const optionsQuery = useProgramOptions(allowed && canEdit);
  const tagsQuery = useProgramTags(allowed && canEdit);

  const [base, setBase] = useState<ProgramDetail | null>(null);
  const [draft, setDraft] = useState<ProgramDraft | null>(null);
  const bypassBlockerRef = useRef(false);
  const tempKeyCounter = useRef(0);

  const [bookOpen, setBookOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [weeklyOpen, setWeeklyOpen] = useState(false);
  const [leaving, setLeaving] = useState<{ clientId: string; name: string } | null>(null);

  const activeBase = base && detail && base.id === detail.id ? base : null;

  // Hide all billing UI when the user lacks billing.status or the API omits billing fields.
  const billingDetail = activeBase ?? detail;
  const hasBilling =
    canBillingStatus &&
    (!billingDetail || billingDetail.clients.length === 0 || billingDetail.clients.some((c) => c.billing !== undefined));

  useEffect(() => {
    if (!detail) return;
    if (!base || !draft || base.id !== detail.id) {
      setBase(detail);
      setDraft(detailToDraft(detail));
      return;
    }
    if (detail === base) return;
    if (!isDraftDirty(draft, base, hasBilling)) {
      setBase(detail);
      setDraft(detailToDraft(detail));
    }
  }, [detail, base, draft, hasBilling]);

  const dirty = !!(activeBase && draft && canEdit && isDraftDirty(draft, activeBase, hasBilling));

  const blocker = useBlocker({
    shouldBlockFn: () => dirty && !bypassBlockerRef.current,
    enableBeforeUnload: dirty,
    withResolver: true,
  });

  const staffNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of optionsQuery.data?.staff ?? []) map.set(s.id, s.name);
    for (const d of (activeBase ?? detail)?.days ?? []) {
      for (const s of d.staff) map.set(s.staffId, s.name);
    }
    return map;
  }, [optionsQuery.data?.staff, activeBase, detail]);

  const save = useMutation({
    mutationFn: async (): Promise<ProgramDetail> => {
      if (!activeBase || !draft) throw new Error('Program not loaded.');
      const planChanged = isPlanDirty(draft, activeBase, hasBilling);
      const detailsChanged = isDetailsDirty(draft, activeBase);
      let latest = activeBase;
      if (planChanged) {
        latest = await api<ProgramDetail>(`/programs/${encodeURIComponent(activeBase.id)}/plan`, {
          method: 'PUT',
          body: draftToPlanInput(draft, activeBase, hasBilling),
        });
        queryClient.setQueryData(programDetailKey(latest.id), latest);
        void queryClient.invalidateQueries({ queryKey: programsListKey });
        setBase(latest);
        setDraft((prev) => ({
          ...detailToDraft(latest),
          details: prev ? prev.details : draft.details,
        }));
      }
      if (detailsChanged) {
        latest = await api<ProgramDetail>(`/programs/${encodeURIComponent(latest.id)}`, {
          method: 'PATCH',
          body: draftToPatch(draft, latest),
        });
      }
      return latest;
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(programDetailKey(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: programsListKey });
      setBase(saved);
      setDraft(detailToDraft(saved));
      toast.success('Program saved.');
    },
  });

  /** A change to a weekly group that is saved on its own: show it, and refresh what shows its sessions. */
  const showSaved = (next: ProgramDetail) => {
    queryClient.setQueryData(programDetailKey(next.id), next);
    void queryClient.invalidateQueries({ queryKey: programsListKey, exact: true });
    void queryClient.invalidateQueries({ queryKey: ['calendar'] });
    void queryClient.invalidateQueries({ queryKey: ['appointments'] });
    setBase(next);
    setDraft(detailToDraft(next));
  };
  const stay = useMutation({
    mutationFn: (clientId: string) =>
      api<ProgramWeeklyResult>(`/programs/${encodeURIComponent(programId)}/clients/${encodeURIComponent(clientId)}/leave`, { method: 'POST', body: { version: activeBase!.version, from: null } }),
    onSuccess: (r) => {
      toast.success('Back in the group. New dates include them; tick the coming dates they were taken off.');
      showSaved(r.detail);
    },
    onError: (err) => toast.error(err.message),
  });

  const removeProgram = useMutation({
    mutationFn: () => api<void>(`/programs/${encodeURIComponent(programId)}`, { method: 'DELETE' }),
    onSuccess: () => {
      bypassBlockerRef.current = true;
      queryClient.removeQueries({ queryKey: programDetailKey(programId) });
      void queryClient.invalidateQueries({ queryKey: programsListKey });
      toast.success('Program deleted.');
      setDeleteOpen(false);
      void navigate({ to: '/programs' });
    },
  });

  if (!allowed) return <NoAccess />;

  const backLink = (
    <Link
      to="/programs"
      className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors duration-(--dur-fast) hover:text-foreground focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      Programs &amp; events
    </Link>
  );

  const backButton = (
    <Button asChild variant="outline" size="icon" className="shrink-0" aria-label="Back to Programs &amp; events" title="Back to Programs &amp; events">
      <Link to="/programs">
        <ArrowLeft aria-hidden="true" />
      </Link>
    </Button>
  );

  if (detailQuery.isError) {
    const err = detailQuery.error;
    const isNotFound = err instanceof ApiRequestError && err.status === 404;
    return (
      <div className="mx-auto w-full max-w-5xl space-y-4">
        <PageHeader title="Programs & events" />
        {backLink}
        {isNotFound ? (
          <EmptyState
            icon={<AlertTriangle />}
            title="Program not found"
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/programs">Back to Programs &amp; events</Link>
              </Button>
            }
          >
            {err.message}
          </EmptyState>
        ) : (
          <ErrorState message={err.message} onRetry={() => void detailQuery.refetch()} />
        )}
      </div>
    );
  }

  if (detailQuery.isPending || !detail || (canEdit && (!activeBase || !draft || optionsQuery.isPending))) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-4" aria-busy="true" aria-label="Loading program">
        <PageHeader title="Programs & events" />
        {backLink}
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (canEdit && optionsQuery.isError) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-4">
        <PageHeader title={detail.name} help={PROGRAMS_HELP.detailPage} />
        {backLink}
        <ErrorState message={optionsQuery.error.message} onRetry={() => void optionsQuery.refetch()} />
      </div>
    );
  }

  if (!canEdit) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-4">
        <PageHeader back={backButton} title={detail.name} help={PROGRAMS_HELP.readOnlySchedule} />
        <ProgramReadOnlyView detail={detail} isOwnOnly={isOwnOnly} />
      </div>
    );
  }

  const options = optionsQuery.data!;
  const currentBase = activeBase!;
  const currentDraft = draft!;
  const anyBooked = hasAnyBookedRow(currentBase);
  const showBook = canPublish && hasBilling;
  const bookBlocker = showBook ? bookingBlockerReason(currentBase, dirty) : null;
  const saveApiErr = save.error instanceof ApiRequestError ? save.error : null;
  const isStaleSave = saveApiErr?.status === 409 && saveApiErr.code === 'changed';
  const changedElsewhere = currentBase.version !== detail.version;

  const handleReload = async () => {
    save.reset();
    const res = await detailQuery.refetch();
    if (res.data) {
      setBase(res.data);
      setDraft(detailToDraft(res.data));
      toast.success('Program reloaded.');
    }
  };

  const patchDraft = (fn: (prev: ProgramDraft) => ProgramDraft) => setDraft((prev) => (prev ? fn(prev) : prev));

  const daysCard = (
    <DaysCard
      detail={currentBase}
      days={currentDraft.days}
      options={options}
      staffNameById={staffNameById}
      onAddDays={(added) => patchDraft((p) => addDaysToDraft(p, added, () => `new-${++tempKeyCounter.current}`, currentBase.weekly?.lead.staffId ?? null))}
      onUpdateDay={(key, updater) => patchDraft((p) => ({ ...p, days: p.days.map((d) => (d.key === key ? updater(d) : d)) }))}
      onRemoveDay={(key) => patchDraft((p) => ({ ...p, days: p.days.filter((d) => d.key !== key) }))}
      onCopyTherapists={(src, targets) => patchDraft((p) => copyTherapistsInDraft(p, src, targets))}
    />
  );
  const clientsCard = (
    <ClientsCard
      detail={currentBase}
      clients={currentDraft.clients}
      days={currentDraft.days}
      options={options}
      hasBilling={hasBilling}
      staffNameById={staffNameById}
      dirty={dirty}
      onAddClients={(added) => patchDraft((p) => addClientsToDraft(p, added, currentBase.weekly ? (options.staff.find((x) => x.group)?.id ?? null) : null))}
      onRemoveClient={(id) => patchDraft((p) => removeClientFromDraft(p, id))}
      onSetBilling={(id, b) => patchDraft((p) => setClientBillingInDraft(p, currentBase, id, b))}
      onToggleClientDay={(id, dayKey, ticked) => patchDraft((p) => toggleClientDayInDraft(p, currentBase, id, dayKey, ticked))}
      onToggleClientAllDays={(id, all) => patchDraft((p) => toggleClientAllDaysInDraft(p, currentBase, id, all))}
      onSetClientDaySession={(id, dayKey, patch) => patchDraft((p) => setClientDaySessionInDraft(p, id, dayKey, patch))}
      onApplyClientSessionAllDays={(id, staffId, serviceId) =>
        patchDraft((p) => applyClientSessionAllDaysInDraft(p, currentBase, id, staffId, serviceId))
      }
      onSetEachWeek={(id, patch) => patchDraft((p) => setClientEachWeekInDraft(p, currentBase, id, patch))}
      onLeave={setLeaving}
      onStay={(id) => stay.mutate(id)}
    />
  );

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 pb-16">
      <PageHeader
        back={backButton}
        title={currentDraft.details.name.trim() || currentBase.name}
        help={PROGRAMS_HELP.detailPage}
        description={showBook ? (bookBlocker ?? 'Ready to review and book unbooked rows to Clockify.') : undefined}
        actions={
          <>
            {/* A weekly group that has been booked keeps its history: it ends with a last date (Change group). */}
            {!currentBase.weekly?.bookWeekly && (
              <LockedHint locked={anyBooked} reason={LOCKED_BOOKED_DETAILS_REASON}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={anyBooked}
                  className="text-destructive hover:text-destructive"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 aria-hidden="true" />
                  Delete program
                </Button>
              </LockedHint>
            )}
            {showBook && (
              <span className="flex items-center gap-1.5">
                <Button type="button" size="sm" disabled={bookBlocker !== null} onClick={() => setBookOpen(true)}>
                  <Send aria-hidden="true" />
                  Book in Clockify
                </Button>
                <HelpTarget help={PROGRAMS_HELP.bookInClockify} label="Book in Clockify">
                  {null}
                </HelpTarget>
              </span>
            )}
          </>
        }
      />

      {currentBase.weekly && <WeeklyCard detail={currentBase} weekly={currentBase.weekly} dirty={dirty} onEdit={() => setWeeklyOpen(true)} onSaved={showSaved} />}

      <DetailsCard
        detail={currentBase}
        details={currentDraft.details}
        options={options}
        tags={tagsQuery.tags}
        tagsLoading={tagsQuery.isLoading}
        tagsUnavailable={tagsQuery.unavailable}
        onChange={(patch) => patchDraft((p) => ({ ...p, details: { ...p.details, ...patch } }))}
      />

      {/* A weekly group is about who comes each week; its dates are made for it. */}
      {currentBase.weekly ? clientsCard : daysCard}
      {currentBase.weekly ? daysCard : clientsCard}

      <EarlierDates detail={currentBase} />

      {weeklyOpen && currentBase.weekly && (
        <WeeklyDialog detail={currentBase} weekly={currentBase.weekly} options={options} onClose={() => setWeeklyOpen(false)} onSaved={showSaved} />
      )}
      {leaving && <LeaveDialog detail={currentBase} client={leaving} onClose={() => setLeaving(null)} onSaved={showSaved} />}

      {dirty && (
        <div
          role="region"
          aria-label="Unsaved changes"
          className="sticky bottom-3 z-20 flex flex-col gap-2.5 rounded-lg border bg-card/95 px-3 py-2.5 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-card/85 sm:px-4 sm:py-3"
        >
          {(isStaleSave || changedElsewhere) && (
            <Alert variant="destructive" className="px-3 py-2 text-xs">
              <AlertTriangle aria-hidden="true" />
              <AlertTitle className="text-xs">Program changed elsewhere</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <p className="min-w-0 leading-snug">
                  {isStaleSave && save.error
                    ? save.error.message
                    : 'Someone else changed this program. Reload to get the latest version.'}
                </p>
                <Button type="button" variant="outline" size="xs" className="shrink-0" onClick={() => void handleReload()}>
                  <RefreshCw className="size-3" aria-hidden="true" />
                  Reload
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {save.isError && !isStaleSave && (
            <Alert variant="destructive" className="px-3 py-2 text-xs">
              <AlertTriangle aria-hidden="true" />
              <AlertTitle className="text-xs">Couldn’t save changes</AlertTitle>
              <AlertDescription className="text-xs">
                <p className="min-w-0 leading-snug">{save.error.message}</p>
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium" aria-live="polite">
              Unsaved changes
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={save.isPending}
                onClick={() => {
                  save.reset();
                  setBase(detail);
                  setDraft(detailToDraft(detail));
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={save.isPending || currentDraft.details.name.trim().length === 0}
                onClick={() => save.mutate()}
              >
                {save.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
                {save.isPending ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {showBook && (
        <BookProgramDialog
          open={bookOpen}
          onOpenChange={setBookOpen}
          detail={currentBase}
          staffNameById={staffNameById}
          onBooked={(res) => {
            setBase(res.detail);
            setDraft(detailToDraft(res.detail));
          }}
          onReload={() => void handleReload()}
        />
      )}

      <Dialog
        open={deleteOpen}
        onOpenChange={(next) => {
          if (!next && removeProgram.isPending) return;
          if (!next) removeProgram.reset();
          setDeleteOpen(next);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete this program?</DialogTitle>
            <DialogDescription>
              <span className="font-medium text-foreground">{currentBase.name}</span> and its days and client list will be deleted. Nothing in Clockify is changed.
            </DialogDescription>
          </DialogHeader>
          {removeProgram.isError && (
            <p className="text-sm text-destructive" role="alert">
              {removeProgram.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={removeProgram.isPending} onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={removeProgram.isPending} onClick={() => removeProgram.mutate()}>
              {removeProgram.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Delete program
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={blocker.status === 'blocked'} onOpenChange={(open) => !open && blocker.status === 'blocked' && blocker.reset()}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Leave without saving?</DialogTitle>
            <DialogDescription>You have unsaved changes on this program. If you leave now, those changes will be lost.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => blocker.status === 'blocked' && blocker.reset()}>
              Stay
            </Button>
            <Button type="button" variant="destructive" onClick={() => blocker.status === 'blocked' && blocker.proceed()}>
              Leave without saving
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
