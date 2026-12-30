import type { HelpMap } from '@/components/help/types';

/** ⓘ help for Settings → Organization → Scheduled jobs. */
export const JOBS_HELP = {
  page: {
    title: 'Scheduled jobs',
    body: 'The things the app does by itself on a timer. For each one you can switch it on or off, choose when it runs, see when it last ran and what it did, and run it right now.',
    note: 'Times are in the clinic’s time zone on the server. Owners and admins only; every change is in the audit log.',
  },
  autoSessions: {
    title: 'Make sessions ahead',
    body: 'Creates each client’s sessions in Clockify for the coming weeks from their recurring sessions, and the coming dates of groups that repeat every week, so nobody has to build the weeks by hand. Sessions with warnings are still created; you can review them from the result.',
    note: 'Check the Weekly recurring sessions page before switching it on. Off to begin with.',
  },
  clockifySync: {
    title: 'Clockify sync',
    body: 'Brings sessions, clients and staff from Clockify into the app, so calendars, lists and warnings are up to date. Without it the app only knows what it last read.',
    note: 'Needs Clockify connected on the server.',
  },
  lastDays: {
    title: 'Last days',
    body: 'Once a staff member’s or client’s last day has passed, sets them inactive (staff accounts are turned off, clients move to stopped service) and tells owners and admins. It also reminds them a week ahead when a paused service is due back.',
    note: 'While it is off, they keep their access and status until it runs again.',
  },
  schedule: {
    title: 'Schedule',
    body: 'When the job runs. Pick from the choices; each job only allows the kind that makes sense for it (every few minutes, once a day, or once a week).',
  },
  enabled: {
    title: 'On or off',
    body: 'While a job is off it never runs by itself. You can still run it by hand with Run now.',
  },
  runNow: {
    title: 'Run now',
    body: 'Starts one run straight away, without waiting for the schedule. It is added to the recent runs below when it finishes.',
  },
  runs: {
    title: 'Recent runs',
    body: 'The last ten times this job ran, by the schedule or by someone pressing Run now, with how each ended and what it did. Counts only; no names.',
  },
} satisfies HelpMap;
