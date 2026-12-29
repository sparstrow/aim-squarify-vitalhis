import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, Pencil } from 'lucide-react';
import type { UpcomingWarnings } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { AppointmentDetailsPane, AppointmentEditSheet } from '@/components/appointment-panel';
import { APPOINTMENTS_HELP } from '@/components/appointments-help';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile, OpenStaffProfile } from '@/components/open-profile-button';
import { draftWarningText } from '@/components/schedule/draft-week';
import { ErrorState } from '@/components/states';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

/** Listed before "Show all". */
const FIRST_SHOWN = 5;

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export type WarningsPerson = { kind: 'client' | 'staff'; id: string };

/** Needs `schedule.plan`. */
export const upcomingWarningsQuery = (person: WarningsPerson) => ({
  // Under "appointments", so it is read again whenever a session changes.
  queryKey: ['appointments', 'upcoming-warnings', person.kind, person.id],
  queryFn: () => api<UpcomingWarnings>('/appointments/warnings/upcoming', { method: 'POST', body: person.kind === 'client' ? { clientId: person.id } : { staffId: person.id } }),
});

/**
 * A profile's Overview: their upcoming appointments with something to check, by the clinic's own
 * checks (Settings, Scheduling rules). Clicking one opens its details; Edit opens the form. Needs
 * `schedule.plan`; the caller hides it without.
 */
export function UpcomingWarningsCard({ person, openId, onOpen, dense }: { person: WarningsPerson; openId: string | null; onOpen: (id: string) => void; /** Packed close, for the narrow column beside the Summary. */ dense?: boolean }) {
  const canEdit = useCan('appointments.edit');
  const [all, setAll] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const q = useQuery(upcomingWarningsQuery(person));
  const sessions = q.data?.sessions ?? [];
  const shown = all ? sessions : sessions.slice(0, FIRST_SHOWN);
  const ahead = q.data ? (q.data.weeks === 1 ? 'the next week' : `the next ${q.data.weeks} weeks`) : '';

  return (
    <Card className={cn('gap-3', dense && 'gap-2 overflow-hidden py-3', sessions.length > 0 && 'border-warning/40')}>
      <CardHeader className={cn(dense && 'gap-1 px-4')}>
        <CardTitle className="flex items-center gap-2 text-sm">
          <AlertTriangle className={cn('size-4', sessions.length ? 'text-warning' : 'text-muted-foreground')} aria-hidden="true" />
          <HelpTarget help={APPOINTMENTS_HELP.upcomingWarnings}>Upcoming appointment warnings</HelpTarget>
          {sessions.length > 0 && (
            <Badge variant="outline" className="border-warning/40 bg-warning/10 px-1.5 text-warning tabular-nums">
              {sessions.length}
            </Badge>
          )}
        </CardTitle>
        {sessions.length > 0 && (
          <CardDescription className={cn(dense && 'text-xs')}>
            {sessions.length} of {q.data!.checked} {q.data!.checked === 1 ? 'appointment' : 'appointments'} in {ahead} {sessions.length === 1 ? 'needs' : 'need'} a look.
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className={cn(dense && 'px-4')}>
        {q.isPending ? (
          <div className="space-y-2" role="status" aria-label="Checking upcoming appointments">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : q.isError ? (
          <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />
        ) : sessions.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            {q.data.checked > 0 && <Check className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
            {q.data.checked === 0 ? `No appointments in ${ahead}.` : `Nothing to check in ${ahead}.`}
          </p>
        ) : (
          <>
            <ul className={dense ? '-mx-4 -mb-3 divide-y border-t' : 'space-y-2'}>
              {shown.map((s) => {
                const start = new Date(s.startAt);
                const when = `${dayFmt.format(start)}, ${timeFmt.format(start)} – ${timeFmt.format(new Date(s.endAt))}`;
                return (
                  <li key={s.id} className={cn('flex items-start transition-colors duration-(--dur-fast)', dense ? 'gap-0.5' : 'gap-2 rounded-md border bg-muted/30', s.id === openId && 'border-primary bg-primary/5')}>
                    <button
                      type="button"
                      onClick={() => onOpen(s.id)}
                      aria-current={s.id === openId || undefined}
                      className={cn('min-w-0 flex-1 py-2 text-left hover:bg-muted/60', dense ? 'pr-1 pl-4 focus-visible:ring-inset' : 'rounded-md px-3', 'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none')}
                    >
                      <span className="block text-sm font-medium tabular-nums">{when}</span>
                      <span className="block text-xs text-muted-foreground">
                        {[s.serviceName, person.kind === 'client' ? s.staffName : s.clientName, s.location].filter(Boolean).join(' · ')}
                      </span>
                      <span className="mt-1 block space-y-0.5">
                        {s.warnings.map((w, i) => (
                          <span key={i} className="flex items-start gap-1.5 text-xs text-destructive">
                            <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                            {draftWarningText(w)}
                          </span>
                        ))}
                      </span>
                    </button>
                    {person.kind === 'client' ? (
                      <OpenStaffProfile staffId={s.staffId} name={s.staffName} className="mt-1.5 size-8" />
                    ) : (
                      <OpenClientProfile clientId={s.clientId} name={s.clientName} className="mt-1.5 size-8" />
                    )}
                    {canEdit && (
                      <Button variant="ghost" size="sm" className="mt-1.5 mr-1.5 shrink-0" onClick={() => setEditingId(s.id)} aria-label={`Edit the appointment on ${when}`}>
                        <Pencil aria-hidden="true" />
                        Edit
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            {sessions.length > FIRST_SHOWN && (
              <Button variant="link" size="sm" className={cn('mt-2 h-auto p-0', dense && 'mt-5')} onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : `Show all ${sessions.length}`}
              </Button>
            )}
          </>
        )}
      </CardContent>
      <AppointmentEditSheet id={editingId} open={!!editingId} onClose={() => setEditingId(null)} />
    </Card>
  );
}

/** An Overview beside the details of the appointment opened from its warnings. */
export function OverviewWithAppointment({ openId, onClose, children }: { openId: string | null; onClose: () => void; children: ReactNode }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  return (
    <div className="flex min-w-0 items-start gap-4">
      <div className="min-w-0 flex-1 space-y-4">{children}</div>
      {openId && (
        <div className="lg:sticky lg:top-14 lg:flex lg:max-h-[calc(100dvh-9rem)]">
          <AppointmentDetailsPane key={openId} id={openId} onClose={onClose} onEdit={() => setEditingId(openId)} />
        </div>
      )}
      {/* A therapist change replaces the session: its old details are gone, so the pane closes. */}
      <AppointmentEditSheet id={editingId} open={!!editingId} onClose={() => setEditingId(null)} onReplaced={(oldId) => oldId === openId && onClose()} />
    </div>
  );
}
