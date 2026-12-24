import { z } from 'zod';

/** Scheduled jobs (Settings → Organization → Scheduled jobs). Not PHI: ids, schedules and counts only. */
export const JOB_IDS = ['auto_sessions', 'clockify_sync', 'last_days'] as const;
export type JobId = (typeof JOB_IDS)[number];
export const jobIdSchema = z.enum(JOB_IDS);

/** Minutes between runs for "every" schedules. */
export const EVERY_MINUTES = [5, 15, 30, 60] as const;
const hhmm = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .refine((v) => Number(v.slice(3)) % 5 === 0, 'five-minute steps');

/** Presets, never free-text cron. Times are clinic time. Weekdays are ISO: 1 = Monday ... 7 = Sunday. */
export const scheduleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('every'), minutes: z.union([z.literal(5), z.literal(15), z.literal(30), z.literal(60)]) }),
  z.object({ kind: z.literal('daily'), time: hhmm }),
  z.object({ kind: z.literal('weekly'), weekday: z.number().int().min(1).max(7), time: hhmm }),
]);
export type Schedule = z.infer<typeof scheduleSchema>;
export type ScheduleKind = Schedule['kind'];

export const jobUpdateSchema = z
  .object({ enabled: z.boolean().optional(), schedule: scheduleSchema.optional() })
  .refine((v) => v.enabled !== undefined || v.schedule !== undefined, 'nothing to change');
export type JobUpdate = z.infer<typeof jobUpdateSchema>;

export interface JobDefinition {
  name: string;
  description: string;
  /** Which kinds of schedule this job allows. */
  kinds: readonly ScheduleKind[];
  defaultEnabled: boolean;
  defaultSchedule: Schedule;
}

export const JOBS: Record<JobId, JobDefinition> = {
  auto_sessions: {
    name: 'Make sessions ahead',
    description: 'Creates each client’s sessions in Clockify for the coming weeks from their recurring sessions, and the coming dates of groups that repeat every week.',
    kinds: ['weekly'],
    defaultEnabled: false,
    defaultSchedule: { kind: 'weekly', weekday: 7, time: '01:00' },
  },
  clockify_sync: {
    name: 'Clockify sync',
    description: 'Brings sessions, clients and staff from Clockify into the app so calendars and lists are up to date.',
    kinds: ['every'],
    defaultEnabled: true,
    defaultSchedule: { kind: 'every', minutes: 15 },
  },
  last_days: {
    name: 'Last days',
    description: 'Once a staff member’s or client’s last day has passed, sets them inactive, turns off staff accounts and tells owners and admins. Also reminds them a week ahead when a paused service is due back.',
    kinds: ['daily'],
    defaultEnabled: true,
    defaultSchedule: { kind: 'daily', time: '00:05' },
  },
};

export const scheduleAllowed = (job: JobId, s: Schedule) => JOBS[job].kinds.includes(s.kind);

/** The one place a preset becomes cron (5 fields, in the clinic time zone). */
export function scheduleToCron(s: Schedule): string {
  if (s.kind === 'every') return s.minutes === 60 ? '0 * * * *' : `*/${s.minutes} * * * *`;
  const [h, m] = s.time.split(':').map(Number) as [number, number];
  if (s.kind === 'daily') return `${m} ${h} * * *`;
  return `${m} ${h} * * ${s.weekday % 7}`;
}

export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

/** "Every 15 minutes", "Daily at 00:05", "Sundays at 01:00". */
/** "13:05" → "1:05 PM", as times are shown across the app. */
function clock(time: string): string {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export function describeSchedule(s: Schedule): string {
  if (s.kind === 'every') return s.minutes === 60 ? 'Every hour' : `Every ${s.minutes} minutes`;
  if (s.kind === 'daily') return `Daily at ${clock(s.time)}`;
  return `${WEEKDAY_NAMES[s.weekday - 1]}s at ${clock(s.time)}`;
}

export const JOB_OUTCOMES = ['success', 'failed', 'skipped'] as const;
export type JobOutcome = (typeof JOB_OUTCOMES)[number];

export interface JobRun {
  id: number;
  startedAt: string;
  finishedAt: string | null;
  outcome: JobOutcome | null;
  /** Numbers and flags only, never names. */
  counts: Record<string, number | boolean>;
  errorCode: string | null;
  /** Started with Run now by someone, rather than by the schedule. */
  manual: boolean;
}

export interface JobStatus {
  id: JobId;
  enabled: boolean;
  schedule: Schedule;
  kinds: ScheduleKind[];
  /** When it next runs, or null while it's off. */
  nextRunAt: string | null;
  /** False when it can't run here (the Clockify sync without a Clockify connection). */
  available: boolean;
  lastRun: JobRun | null;
  runs: JobRun[];
}

export interface JobsResponse {
  jobs: JobStatus[];
  /** Whether Clockify is connected on the server. */
  clockifyConnected: boolean;
}
