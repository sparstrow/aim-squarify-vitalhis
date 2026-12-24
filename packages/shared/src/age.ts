/** Full months between two dates (YYYY-MM-DD). Someone born on the 31st gains a month on the 1st after a shorter one. */
function monthsBetween(from: string, to: string): number {
  const [fy = 0, fm = 0, fd = 0] = from.split('-').map(Number);
  const [ty = 0, tm = 0, td = 0] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0);
}

/** Someone's age in full years on a day, or null before they were born. */
export function ageInYears(dateOfBirth: string, on: string): number | null {
  const months = monthsBetween(dateOfBirth, on);
  return months < 0 ? null : Math.floor(months / 12);
}

/** Under this many years the age is said in months: at the clinic's youngest ages a year says too little. */
const MONTHS_UNDER_YEARS = 2;

/** "7 years", or "14 months" under two. Null when there is no date, or it is ahead. Never stored, so it's always today's. */
export function ageText(dateOfBirth: string | null, on: string): string | null {
  if (!dateOfBirth) return null;
  const months = monthsBetween(dateOfBirth, on);
  if (months < 0) return null;
  const [n, unit] = months < MONTHS_UNDER_YEARS * 12 ? [months, 'month'] : [Math.floor(months / 12), 'year'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}
