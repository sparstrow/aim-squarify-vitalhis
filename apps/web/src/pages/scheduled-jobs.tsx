import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronDown, Play } from 'lucide-react';
import { toast } from 'sonner';
import {
  EVERY_MINUTES,
  JOBS,
  WEEKDAY_NAMES,
  describeSchedule,
  type JobId,
  type JobRun,
  type JobStatus,
  type JobUpdate,
  type JobsResponse,
  type Schedule,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { SettingsBody } from '@/components/settings/parts';
import { ErrorState, NoAccess, PageHeader } from '@/components/states';
import { TimeField } from '@/components/time-field';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { JOBS_HELP } from './scheduled-jobs.help';

const jobsKey = ['jobs'] as const;
const JOB_HELP: Record<JobId, HelpEntry> = { auto_sessions: JOBS_HELP.autoSessions, clockify_sync: JOBS_HELP.clockifySync, last_days: JOBS_HELP.lastDays };

const CONFIRM: Partial<Record<JobId, { when: 'on' | 'off'; title: string; body: string; action: string }>> = {
  last_days: {
    when: 'off',
    title: 'Turn off Last days?',
    body: 'While this is off, staff and clients past their last day keep their access and status until it runs again.',
    action: 'Turn off',
  },
  auto_sessions: {
    when: 'on',
    title: 'Turn on Make sessions ahead?',
    body: 'Sessions will be created in Clockify for the coming weeks from every client’s recurring sessions. Check the Weekly recurring sessions page first.',
    action: 'Turn on',
  },
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A run's result in plain words. */
function RunResult({ job, run }: { job: JobId; run: JobRun }) {
  const c = run.counts;
  const n = (k: string) => Number(c[k] ?? 0);
  if (!run.finishedAt) return <>Running…</>;
  if (run.outcome === 'failed') return <>Failed{run.errorCode ? ` (${run.errorCode.replace(/_/g, ' ')})` : ''}</>;
  if (run.outcome === 'skipped') return <>Skipped: nothing to do</>;
  if (job === 'auto_sessions') {
    return (
      <>
        {plural(n('weeks'), 'week')} · {n('added')} created · {n('matched')} linked · {n('failed')} failed ·{' '}
        {n('withWarnings') > 0 ? (
          <Link to="/appointments" search={{ warnings: 1 }} className="underline underline-offset-2">
            {n('withWarnings')} with warnings
          </Link>
        ) : (
          '0 with warnings'
        )}
        {c.clockifyOff === true && <span className="block">Clockify isn’t connected: sessions were made as drafts only.</span>}
      </>
    );
  }
  if (job === 'clockify_sync') return <>{n('fetched')} read · {n('inserted')} new · {n('updated')} changed · {n('removed')} removed</>;
  return <>{plural(n('staff'), 'staff member')} · {plural(n('clients'), 'client')}</>;
}

const OUTCOME_STYLE: Record<NonNullable<JobRun['outcome']>, { label: string; variant: 'secondary' | 'destructive' | 'outline' }> = {
  success: { label: 'Succeeded', variant: 'secondary' },
  failed: { label: 'Failed', variant: 'destructive' },
  skipped: { label: 'Skipped', variant: 'outline' },
};
const OutcomeBadge = ({ run }: { run: JobRun }) =>
  run.outcome ? <Badge variant={OUTCOME_STYLE[run.outcome].variant}>{OUTCOME_STYLE[run.outcome].label}</Badge> : <Badge variant="outline">Running</Badge>;

function useJobs() {
  return useQuery({ queryKey: jobsKey, queryFn: () => api<JobsResponse>('/jobs'), refetchInterval: 30_000 });
}

/** Settings → Organization → Scheduled jobs. */
export function ScheduledJobsPage() {
  const allowed = useCan('settings.access');
  const jobs = useJobs();
  if (!allowed) return <NoAccess />;
  return (
    <SettingsBody>
      <PageHeader compact title="Scheduled jobs" description="What the app does by itself, and when." help={JOBS_HELP.page} />
      {jobs.isError ? (
        <ErrorState message={jobs.error.message} onRetry={() => void jobs.refetch()} />
      ) : !jobs.data ? (
        <div className="grid items-start gap-3 @4xl/settings:grid-cols-2">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : (
        <div className="grid items-start gap-3 @4xl/settings:grid-cols-2">
          {jobs.data.jobs.map((j) => (
            <JobCard key={j.id} job={j} />
          ))}
        </div>
      )}
    </SettingsBody>
  );
}

function JobCard({ job }: { job: JobStatus }) {
  const queryClient = useQueryClient();
  const def = JOBS[job.id];
  const [draft, setDraft] = useState<Schedule>(job.schedule);
  const [confirming, setConfirming] = useState(false);
  const [showRuns, setShowRuns] = useState(false);
  useEffect(() => setDraft(job.schedule), [job.schedule]);

  const save = useMutation({
    mutationFn: (body: JobUpdate) => api<JobsResponse>(`/jobs/${job.id}`, { method: 'PUT', body }),
    onSuccess: (next) => {
      queryClient.setQueryData(jobsKey, next);
      toast.success(`${def.name} saved`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const run = useMutation({
    mutationFn: () => api(`/jobs/${job.id}/run`, { method: 'POST' }),
    onSuccess: () => {
      toast.success(`${def.name} is running. The result shows below in a moment.`);
      for (const ms of [3000, 10_000]) setTimeout(() => void queryClient.invalidateQueries({ queryKey: jobsKey }), ms);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const confirm = CONFIRM[job.id];
  const toggle = (enabled: boolean) => {
    if (confirm && confirm.when === (enabled ? 'on' : 'off')) setConfirming(true);
    else save.mutate({ enabled });
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(job.schedule);
  const last = job.lastRun;

  return (
    <Card className="gap-3 rounded-lg py-4 shadow-none">
      <CardHeader className="px-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <CardTitle>
              <HelpTarget help={JOB_HELP[job.id]}>{def.name}</HelpTarget>
            </CardTitle>
            <CardDescription>{def.description}</CardDescription>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <HelpTarget help={JOBS_HELP.enabled}>
              <Label htmlFor={`job-${job.id}`} className="text-sm">{job.enabled ? 'On' : 'Off'}</Label>
            </HelpTarget>
            <Switch id={`job-${job.id}`} checked={job.enabled} disabled={!job.available || save.isPending} onCheckedChange={toggle} />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 px-4">
        {!job.available && <p className="text-sm text-muted-foreground">Clockify isn’t connected on this server, so this job can’t run.</p>}
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <HelpTarget help={JOBS_HELP.schedule}>
              <Label>Schedule</Label>
            </HelpTarget>
            <ScheduleControl schedule={draft} onChange={setDraft} disabled={!job.available} />
          </div>
          {dirty && (
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate({ schedule: draft })}>
              Save schedule
            </Button>
          )}
          <div className="ml-auto flex items-center gap-1">
            <Button variant="outline" size="sm" disabled={!job.available || run.isPending} onClick={() => run.mutate()}>
              <Play /> Run now
            </Button>
            <HelpTarget help={JOBS_HELP.runNow} label="Run now">{''}</HelpTarget>
          </div>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Runs</dt>
          <dd>{job.enabled ? describeSchedule(job.schedule) : 'Off'}</dd>
          <dt className="text-muted-foreground">Next run</dt>
          <dd>{job.nextRunAt ? when(job.nextRunAt) : '—'}</dd>
          <dt className="text-muted-foreground">Last run</dt>
          <dd>
            {last ? (
              <div className="space-y-0.5">
                <span className="mr-2">{when(last.startedAt)}</span>
                <OutcomeBadge run={last} />
                {last.manual && <span className="ml-2 text-muted-foreground">run by hand</span>}
                <p className="text-muted-foreground">
                  <RunResult job={job.id} run={last} />
                </p>
              </div>
            ) : (
              'Hasn’t run yet'
            )}
          </dd>
        </dl>
        <div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setShowRuns((v) => !v)} aria-expanded={showRuns}>
              <ChevronDown className={showRuns ? 'rotate-180' : ''} /> Recent runs
            </Button>
            <HelpTarget help={JOBS_HELP.runs} label="Recent runs">{''}</HelpTarget>
          </div>
          {showRuns &&
            (job.runs.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">No runs yet.</p>
            ) : (
              <ul className="divide-y text-sm">
                {job.runs.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2">
                    <span className="shrink-0">{when(r.startedAt)}</span>
                    <OutcomeBadge run={r} />
                    <span className="w-full text-muted-foreground">
                      <RunResult job={job.id} run={r} />
                    </span>
                  </li>
                ))}
              </ul>
            ))}
        </div>
      </CardContent>

      {confirm && (
        <Dialog open={confirming} onOpenChange={setConfirming}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{confirm.title}</DialogTitle>
              <DialogDescription>{confirm.body}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
              <Button
                variant={confirm.when === 'off' ? 'destructive' : 'default'}
                onClick={() => {
                  setConfirming(false);
                  save.mutate({ enabled: confirm.when === 'on' });
                }}
              >
                {confirm.action}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

/** The preset pickers for a schedule's kind: interval, time, or weekday and time. */
function ScheduleControl({ schedule, onChange, disabled }: { schedule: Schedule; onChange: (s: Schedule) => void; disabled?: boolean }) {
  if (schedule.kind === 'every') {
    return (
      <Select value={String(schedule.minutes)} disabled={disabled} onValueChange={(v) => onChange({ kind: 'every', minutes: Number(v) as 5 | 15 | 30 | 60 })}>
        <SelectTrigger className="w-44" aria-label="How often"><SelectValue /></SelectTrigger>
        <SelectContent>
          {EVERY_MINUTES.map((m) => (
            <SelectItem key={m} value={String(m)}>{describeSchedule({ kind: 'every', minutes: m })}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  const time = (
    <TimeField stepMinutes={1} value={schedule.time} disabled={disabled} className="w-32 max-md:w-36" aria-label="Time"
      onChange={(t) => t && onChange({ ...schedule, time: t })} />
  );
  if (schedule.kind === 'daily') return <div className="flex flex-wrap items-center gap-2"><span className="text-sm">Every day at</span>{time}</div>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={String(schedule.weekday)} disabled={disabled} onValueChange={(v) => onChange({ ...schedule, weekday: Number(v) })}>
        <SelectTrigger className="w-36" aria-label="Day of the week"><SelectValue /></SelectTrigger>
        <SelectContent>
          {WEEKDAY_NAMES.map((d, i) => (
            <SelectItem key={d} value={String(i + 1)}>{d}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="text-sm">at</span>
      {time}
    </div>
  );
}
