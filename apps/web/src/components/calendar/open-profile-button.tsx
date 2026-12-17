import { ExternalLink } from 'lucide-react';
import { openClientProfileInNewTab } from '@/lib/client-profile';

const CLASS =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-9';

/** Small icon beside a staff name in the calendar: their profile in a new tab. A staff id isn't PHI, so it's a plain link. */
export function OpenStaffProfile({ staffId, name }: { staffId: string; name: string }) {
  return (
    <a href={`/staff/${staffId}`} target="_blank" rel="noopener" className={CLASS} aria-label={`Open ${name}’s profile in a new tab`} title="Open profile in a new tab">
      <ExternalLink className="size-3.5" aria-hidden="true" />
    </a>
  );
}

/** Same for a client. The id never goes in the URL, so it's a button that hands the id to the new tab. */
export function OpenClientProfile({ clientId, name }: { clientId: string; name: string }) {
  return (
    <button type="button" onClick={() => openClientProfileInNewTab(clientId)} className={CLASS} aria-label={`Open ${name}’s profile in a new tab`} title="Open profile in a new tab">
      <ExternalLink className="size-3.5" aria-hidden="true" />
    </button>
  );
}
