import type { KeyboardEvent, MouseEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import { openClientProfileInNewTab, type ClientProfileTab } from '@/lib/client-profile';
import type { StaffProfileTab } from '@/lib/staff-profile';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

/*
 * The small icon beside a client's or therapist's name: their profile in a new tab, so the page you
 * are on stays as it is. Shows only to someone who can open that profile, and only when the name has one.
 */

const CLASS =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-[color,background-color,opacity] duration-(--dur-fast) ease-(--ease-standard) hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-9';

/** For table rows (`group/row`): quieter until the row is pointed at. */
export const PROFILE_BUTTON_IN_ROW = 'opacity-60 group-hover/row:opacity-100 pointer-coarse:opacity-100';

/** Beside a name inside a badge. */
export const PROFILE_BUTTON_IN_BADGE = '-mr-1 size-4 rounded-sm pointer-coarse:size-6 [&>svg]:size-3';

// In a row that opens something when clicked, the icon does only its own job.
const alone = {
  onDoubleClick: (e: MouseEvent) => e.stopPropagation(),
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
  },
};
const words = (name: string) => ({ 'aria-label': `Open ${name}’s profile in a new tab`, title: 'Open profile in a new tab' });

/** A staff id isn't PHI, so it's a plain link. */
export function OpenStaffProfile({ staffId, name, tab, className }: { staffId: string | null | undefined; name: string; tab?: StaffProfileTab; className?: string }) {
  const allowed = useCan('staff.read');
  if (!allowed || !staffId) return null;
  return (
    <a href={`/staff/${staffId}${tab ? `?tab=${tab}` : ''}`} target="_blank" rel="noopener" onClick={(e) => e.stopPropagation()} {...alone} className={cn(CLASS, className)} {...words(name)}>
      <ExternalLink className="size-3.5" aria-hidden="true" />
    </a>
  );
}

/** A client id never goes in the URL, so it's a button that hands the id to the new tab. */
export function OpenClientProfile({ clientId, name, tab, className }: { clientId: string | null | undefined; name: string; tab?: ClientProfileTab; className?: string }) {
  const allowed = useCan('clients.read');
  if (!allowed || !clientId) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        openClientProfileInNewTab(clientId, tab);
      }}
      {...alone}
      className={cn(CLASS, className)}
      {...words(name)}
    >
      <ExternalLink className="size-3.5" aria-hidden="true" />
    </button>
  );
}
