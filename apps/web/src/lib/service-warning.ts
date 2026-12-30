import { formatDate } from '@/lib/format';

const day = (d: string) => formatDate(`${d}T12:00:00`);
/** The warning on a session whose service is paused, or after it ended. */
export const serviceWarningText = (w: { kind: 'service_held'; until: string | null; from?: string } | { kind: 'service_ended'; endedOn: string }) =>
  w.kind === 'service_held' ? `Service on hold${w.from ? ` from ${day(w.from)}` : ''}${w.until ? ` until ${day(w.until)}` : ''}` : `Service ended on ${day(w.endedOn)}`;
