const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

export const formatDate = (iso: string) => dateFmt.format(new Date(iso));

const shortDateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

/** "Today, 9:00 AM", "Tomorrow, 9:00 AM", "Thu, Dec 31, 9:00 AM"; another year says so. */
export function formatWhen(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const days = daysApart(now.toISOString(), iso);
  const day = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : (Math.abs(days) > 180 ? dateFmt : shortDateFmt).format(d);
  return `${day}, ${timeFmt.format(d)}`;
}

export const formatTime = (iso: string) => timeFmt.format(new Date(iso));

/** Whole calendar days (local) between two instants: 1 when a session ends the next day. */
export function daysApart(startIso: string, endIso: string): number {
  const s = new Date(startIso);
  const e = new Date(endIso);
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((day(e) - day(s)) / 86_400_000);
}

export function formatTimeRange(startIso: string, endIso: string | null): string {
  const start = new Date(startIso);
  if (!endIso) return timeFmt.format(start);
  return timeFmt.formatRange(start, new Date(endIso));
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function formatHours(seconds: number): string {
  return `${(seconds / 3600).toLocaleString(undefined, { maximumFractionDigits: 1 })} h`;
}

export function formatRelative(iso: string): string {
  const diffSec = (new Date(iso).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diffSec);
  if (abs < 45) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(diffSec / 3600), 'hour');
  return rtf.format(Math.round(diffSec / 86_400), 'day');
}

/** A clock time "14:30" as "2:30 PM". */
export const clockLabel = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
