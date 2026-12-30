import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { AlertTriangle, ChevronRight, ScrollText } from 'lucide-react';
import type { SummaryLine } from '@vitalhis/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpMap } from '@/components/help/types';
import { cn } from '@/lib/utils';

export const SUMMARY_HELP = {
  summary: {
    title: 'Summary',
    body: 'This profile in plain English: who they are, their usual week, what’s coming up, what needs a look and what to keep in mind. Click a line to open the tab it comes from.',
    note: 'The app writes it from what’s on the profile, each time you open it. No AI is used and nothing is sent anywhere. You only see what your access lets you see on the other tabs.',
  },
} satisfies HelpMap;

/**
 * A profile's Summary, on top of Overview. The sentences come from `clientSummary` / `staffSummary`
 * (packages/shared/src/profile-summary.ts). `reads` are the reads it is written from: it waits for
 * them, so lines don't jump in one by one, and says so when one failed instead of leaving a gap.
 *
 * `first`: the lines (by key) in the order to read them, the others after; something to act on is shaded. `action` sits beside the title.
 */
export function SummaryCard<Tab extends string>({ lines, reads, tabs, onTab, first, action }: { lines: () => SummaryLine<Tab>[]; reads: Pick<UseQueryResult, 'isLoading' | 'isError'>[]; /** The tabs this person has. */ tabs: readonly string[]; onTab: (t: Tab) => void; first: readonly string[]; action?: ReactNode }) {
  const loading = reads.some((r) => r.isLoading);
  const place = (key: string) => (first.includes(key) ? first.indexOf(key) : 99);
  const ordered = () => [...lines()].sort((a, b) => place(a.key) - place(b.key));
  return (
    <Card className="gap-1.5 overflow-hidden pt-2.5 pb-0">
      <CardHeader className="flex min-h-7 flex-wrap items-center justify-between gap-2 px-4">
        <CardTitle className="flex items-center gap-2 text-sm">
          <ScrollText className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={SUMMARY_HELP.summary}>Summary</HelpTarget>
        </CardTitle>
        {action}
      </CardHeader>
      <CardContent className="px-4">
        {loading ? (
          <div className="space-y-3 pt-1 pb-4" role="status" aria-label="Writing the summary">
            <Skeleton className="h-5 w-full max-w-2xl" />
            <Skeleton className="h-5 w-full max-w-xl" />
            <Skeleton className="h-5 w-full max-w-lg" />
          </div>
        ) : (
          <>
            <ul className="-mx-4 divide-y border-t">
              {ordered().map((l) => {
                const body = (
                  <>
                    <span className={cn('w-32 shrink-0 text-muted-foreground max-md:text-xs', l.look && 'flex items-center gap-1.5 font-medium text-warning')}>
                      {l.look && <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />}
                      {l.label}
                    </span>
                    <span className="max-w-[85ch] min-w-0 flex-1 break-words whitespace-pre-line text-foreground">{l.text}</span>
                  </>
                );
                const row = 'flex w-full items-start gap-x-3 gap-y-0.5 px-4 py-2 text-left text-sm leading-snug max-md:flex-col';
                const { tab } = l;
                return (
                  <li key={l.key} className={cn(l.look && 'bg-warning/10')}>
                    {tab && tabs.includes(tab) ? (
                      <button
                        type="button"
                        onClick={() => onTab(tab)}
                        className={cn(row, 'group/line transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset')}
                      >
                        {body}
                        <ChevronRight className="mt-1 ml-auto size-4 shrink-0 text-muted-foreground opacity-60 group-hover/line:opacity-100 max-md:hidden" aria-hidden="true" />
                      </button>
                    ) : (
                      <div className={row}>{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            {reads.some((r) => r.isError) && <p className="mt-1 pb-3 text-xs text-muted-foreground">Part of the profile couldn’t be loaded, so something may be missing here. Reload the page to try again.</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
