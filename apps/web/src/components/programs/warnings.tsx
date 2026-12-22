import { AlertTriangle, Info } from 'lucide-react';
import {
  CAMP_OVERLAP_TEXT,
  clientHasSessionText,
  isProgramWarningNote,
  type ProgramBilling,
  type ProgramWarning,
} from '@vitalhis/shared';
import { draftWarningText } from '@/components/schedule/draft-week';
import { cn } from '@/lib/utils';

/** Plain-language row booking error codes (all in one map). */
export const PROGRAM_BOOK_ERRORS: Record<string, string> = {
  client_excluded: 'This therapist can’t be booked with this client. Pick another therapist.',
  gender_rule: 'A male therapist isn’t booked with a female client. Pick another therapist.',
  client_not_in_clockify: 'This client’s project isn’t active in Clockify.',
  service_not_on_project: 'The service isn’t on this project in Clockify.',
  already_linked: 'A matching session in Clockify is already linked to another row.',
  clinic_closed: 'The clinic is closed then. Change the day, or the holiday in Settings.',
  room_full: 'The room is full at this time.',
  locked: 'Clockify refused it: the date is locked.',
  plan_date_range: 'Clockify’s plan doesn’t allow sessions that far ahead.',
  clockify_failed: 'Clockify couldn’t create this session. Try again.',
  unconfirmed: "Clockify didn't confirm this one. Wait for the next sync, then book again: it won't be booked twice.",
};

export function programBookErrorText(code: string | null | undefined): string | null {
  if (!code) return null;
  return PROGRAM_BOOK_ERRORS[code] ?? PROGRAM_BOOK_ERRORS.clockify_failed!;
}

export const TAG_MISSING_TEXT = 'Already in Clockify, without the tag. Add it on Appointments.';
export const NOT_BILLABLE_TEXT = "The linked session isn't billable in Clockify, so it won't be billed.";
export const PREPAID_CLIENT_HAS_SESSION_TEXT = "Already has a session then. Check it isn't billed twice.";

export function programWarningText(w: ProgramWarning, billing?: ProgramBilling | null): string {
  if (w.kind === 'camp_overlap') return CAMP_OVERLAP_TEXT;
  if (w.kind === 'client_has_session') {
    return billing === 'prepaid' ? PREPAID_CLIENT_HAS_SESSION_TEXT : clientHasSessionText(w.count);
  }
  return draftWarningText(w);
}

export interface ProgramNoticeItem {
  key: string;
  tone: 'warning' | 'info' | 'error';
  text: string;
}

export function staffRowNotices(row: {
  warnings?: ProgramWarning[];
  bookError?: string | null;
  tagMissing?: boolean;
}): ProgramNoticeItem[] {
  const out: ProgramNoticeItem[] = [];
  if (row.bookError) {
    out.push({ key: `err:${row.bookError}`, tone: 'error', text: programBookErrorText(row.bookError)! });
  }
  if (row.tagMissing) {
    out.push({ key: 'tagMissing', tone: 'info', text: TAG_MISSING_TEXT });
  }
  for (let i = 0; i < (row.warnings ?? []).length; i++) {
    const w = row.warnings![i]!;
    out.push({
      key: `w:${w.kind}:${i}`,
      tone: isProgramWarningNote(w) ? 'info' : 'warning',
      text: programWarningText(w),
    });
  }
  return out;
}

export function clientRowNotices(
  row: {
    warnings?: ProgramWarning[];
    bookError?: string | null;
    notBillable?: boolean;
  },
  billing?: ProgramBilling | null,
): ProgramNoticeItem[] {
  const out: ProgramNoticeItem[] = [];
  if (row.bookError) {
    out.push({ key: `err:${row.bookError}`, tone: 'error', text: programBookErrorText(row.bookError)! });
  }
  if (row.notBillable) {
    out.push({ key: 'notBillable', tone: 'warning', text: NOT_BILLABLE_TEXT });
  }
  for (let i = 0; i < (row.warnings ?? []).length; i++) {
    const w = row.warnings![i]!;
    out.push({
      key: `w:${w.kind}:${i}`,
      tone: isProgramWarningNote(w) ? 'info' : 'warning',
      text: programWarningText(w, billing),
    });
  }
  return out;
}

/** Displays warning/error/info items with an icon and text (never colour alone). */
export function ProgramNoticeList({ items, className }: { items: readonly ProgramNoticeItem[]; className?: string }) {
  if (items.length === 0) return null;
  return (
    <ul className={cn('space-y-1 text-xs', className)}>
      {items.map((item) => (
        <li
          key={item.key}
          role={item.tone === 'error' ? 'alert' : 'status'}
          className={cn(
            'flex items-start gap-1.5',
            item.tone === 'error' && 'text-destructive',
            item.tone === 'warning' && 'text-amber-700 dark:text-amber-400',
            item.tone === 'info' && 'text-muted-foreground',
          )}
        >
          {item.tone === 'info' ? (
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 break-words">{item.text}</span>
        </li>
      ))}
    </ul>
  );
}
