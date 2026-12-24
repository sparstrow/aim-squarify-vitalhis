import type { UseQueryResult } from '@tanstack/react-query';
import { ChevronRight, ScrollText } from 'lucide-react';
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
 */
export function SummaryCard<Tab extends string>({ lines, reads, tabs, onTab }: { lines: () => SummaryLine<Tab>[]; reads: Pick<UseQueryResult, 'isLoading' | 'isError'>[]; /** The tabs this person has. */ tabs: readonly string[]; onTab: (t: Tab) => void }) {
  const loading = reads.some((r) => r.isLoading);
  return (
    <Card className="gap-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <ScrollText className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={SUMMARY_HELP.summary}>Summary</HelpTarget>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-3 py-1" role="status" aria-label="Writing the summary">
            <Skeleton className="h-5 w-full max-w-2xl" />
            <Skeleton className="h-5 w-full max-w-xl" />
            <Skeleton className="h-5 w-full max-w-lg" />
          </div>
        ) : (
          <>
            <ul className="-mx-2">
              {lines().map((l) => {
                const body = (
                  <>
                    <span className={cn('w-32 shrink-0 text-muted-foreground max-md:text-xs', l.look && 'font-medium text-warning')}>{l.label}</span>
                    <span className="max-w-[85ch] min-w-0 flex-1 break-words whitespace-pre-line text-foreground">{l.text}</span>
                  </>
                );
                const row = 'flex w-full items-start gap-x-3 gap-y-0.5 px-2 py-1.5 text-left text-sm leading-relaxed max-md:flex-col';
                const { tab } = l;
                return (
                  <li key={l.key}>
                    {tab && tabs.includes(tab) ? (
                      <button
                        type="button"
                        onClick={() => onTab(tab)}
                        className={cn(row, 'group/line rounded-md transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none')}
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
            {reads.some((r) => r.isError) && <p className="mt-1 text-xs text-muted-foreground">Part of the profile couldn’t be loaded, so something may be missing here. Reload the page to try again.</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
