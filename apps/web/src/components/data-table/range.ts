/**
 * The from–to filter in the Filter dropdown is a `between` condition. When only one side is filled in,
 * the other is one of these far-off bounds, and the chip reads "from …" or "up to …".
 */
export const RANGE_BOUNDS = {
  date: ['1900-01-01', '2999-12-31'],
  number: ['0', '1000000000'],
} as const;

export function rangeLabel(values: string[], format: (v: string) => string = (v) => v): string {
  const [from = '', to = ''] = values;
  const open = (v: string) => Object.values(RANGE_BOUNDS).some((b) => (b as readonly string[]).includes(v));
  if (open(to) && !open(from)) return `from ${format(from)}`;
  if (open(from) && !open(to)) return `up to ${format(to)}`;
  return `${format(from)} – ${format(to)}`;
}
