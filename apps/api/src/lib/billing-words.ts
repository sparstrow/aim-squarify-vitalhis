/**
 * Some Clockify statuses say whether a session is billable in their name ("Cancellation - More than
 * 24hr Notice (Non-Billable)"). For people without billing.status those words are left out.
 */

/** The name without them, or null when it says nothing else. */
export function withoutBillingWords(name: string): string | null {
  const rest = name.replace(/\s*\(?\s*\b(?:non[\s-]*|un)?billable\b\s*\)?/gi, '').trim();
  return rest === '' || rest.endsWith(':') ? null : rest;
}
