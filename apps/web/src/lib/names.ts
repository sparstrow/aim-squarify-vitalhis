/** "Ann", "Ann and Ben", "Ann, Ben and Cat", "Ann, Ben, Cat and 2 more". */
export function someNames(names: readonly string[], shown = 3): string {
  const parts = names.length > shown ? [...names.slice(0, shown), `${names.length - shown} more`] : names;
  return parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
