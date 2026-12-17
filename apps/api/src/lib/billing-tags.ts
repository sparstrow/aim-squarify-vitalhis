/**
 * Some Clockify tags say whether a session is billable in their name ("Cancellation - 24hr Notice
 * (Non-Billable)"). For people without billing.status those words are left out, and a tag that says
 * nothing else ("Invoice: Non-Billable") isn't shown at all.
 */

/** What to show for a tag, or null to hide it. Keep in step with `tagsSql`. */
export function tagWithoutBilling(name: string): string | null {
  const rest = name.replace(/\s*\(?\s*\b(?:non[\s-]*|un)?billable\b\s*\)?/gi, '').trim();
  return rest === '' || rest.endsWith(':') ? null : rest;
}

/** The tags of a clockify_time_entries row as this person sees them. */
export const tagsFor = (tags: readonly string[], billable: boolean): string[] =>
  billable ? [...tags] : tags.map(tagWithoutBilling).filter((t) => t !== null);

/** SQL text[] of a row's tags as this person sees them, for filters, sorting and counts. */
export function tagsSql(billable: boolean): string {
  if (billable) return 'tags';
  return `ARRAY(SELECT shown.name
                  FROM unnest(tags) AS raw_tag(name)
                 CROSS JOIN LATERAL (SELECT btrim(regexp_replace(raw_tag.name, '\\s*\\(?\\s*\\m(non[\\s-]*|un)?billable\\M\\s*\\)?', '', 'gi')) AS name) AS shown
                 WHERE shown.name <> '' AND shown.name NOT LIKE '%:')`;
}
