/** Date-range presets, computed in the browser's local time zone. */
export const PRESETS = {
  today: 'Today',
  yesterday: 'Yesterday',
  'this-week': 'This week',
  'last-week': 'Last week',
  'past-two-weeks': 'Past two weeks',
  'this-month': 'This month',
  'last-month': 'Last month',
  'this-year': 'This year',
  'last-year': 'Last year',
  'next-12-weeks': 'Next 12 weeks',
  custom: 'Custom range',
} as const;
export type Preset = keyof typeof PRESETS;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** First day of the week for the user's locale (1 = Monday ... 7 = Sunday). */
export function firstDayOfWeek(): number {
  try {
    const loc = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    return loc.getWeekInfo?.().firstDay ?? loc.weekInfo?.firstDay ?? 1;
  } catch {
    return 1;
  }
}

function startOfWeek(d: Date): Date {
  const first = firstDayOfWeek() % 7; // JS: 0 = Sunday
  const diff = (d.getDay() - first + 7) % 7;
  return addDays(startOfDay(d), -diff);
}

/** [from, to) for a preset. */
export function presetRange(preset: Exclude<Preset, 'custom'>, now = new Date()): { from: Date; to: Date } {
  const today = startOfDay(now);
  switch (preset) {
    case 'today':
      return { from: today, to: addDays(today, 1) };
    case 'yesterday':
      return { from: addDays(today, -1), to: today };
    case 'this-week': {
      const s = startOfWeek(now);
      return { from: s, to: addDays(s, 7) };
    }
    case 'last-week': {
      const s = addDays(startOfWeek(now), -7);
      return { from: s, to: addDays(s, 7) };
    }
    case 'this-month':
      return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: new Date(now.getFullYear(), now.getMonth() + 1, 1) };
    case 'last-month':
      return { from: new Date(now.getFullYear(), now.getMonth() - 1, 1), to: new Date(now.getFullYear(), now.getMonth(), 1) };
    case 'past-two-weeks': {
      // Last week and this week.
      const s = addDays(startOfWeek(now), -7);
      return { from: s, to: addDays(s, 14) };
    }
    case 'this-year':
      return { from: new Date(now.getFullYear(), 0, 1), to: new Date(now.getFullYear() + 1, 0, 1) };
    case 'last-year':
      return { from: new Date(now.getFullYear() - 1, 0, 1), to: new Date(now.getFullYear(), 0, 1) };
    case 'next-12-weeks':
      return { from: today, to: addDays(today, 12 * 7) };
  }
}

/** yyyy-mm-dd (local) <-> Date at local midnight, for <input type="date">. */
export const toInputDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function fromInputDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
export { addDays };
