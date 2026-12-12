import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck2, ChevronRight } from "lucide-react";
import {
  PROPOSAL_LIST_STATUSES,
  PROPOSAL_LIST_STATUS_LABELS,
  type ProposalList,
  type ProposalListStatus,
} from "@vitalhis/shared";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  EmptyState,
  ErrorState,
  NoAccess,
  PageHeader,
} from "@/components/states";
import { HelpTarget } from "@/components/help/help-target";
import { PROPOSAL_HELP } from "@/components/schedule-proposals/help";
import { api } from "@/lib/api";
import { useOpenClientProfile } from "@/lib/client-profile";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";

/**
 * Schedule Proposals (scheduling plan step 11c): every new client's proposal by status, and the
 * clients still waiting for one. A row opens the client's Proposal tab. Needs schedule.plan.
 */

const dateFmt = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});
const dayText = (iso: string) => dateFmt.format(new Date(`${iso}T00:00:00`));
const daysLeft = (iso: string) => {
  const today = new Date();
  const ms =
    new Date(`${iso}T23:59:59`).getTime() -
    new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return Math.max(0, Math.floor(ms / 86_400_000));
};

export const STATUS_TONE: Record<ProposalListStatus, string> = {
  needs_schedule: "border-warning/50 text-warning",
  drafting: "border-primary/40 text-primary",
  proposed: "border-primary/40 bg-primary/10 text-primary",
  changes_requested: "border-warning/50 bg-warning/10 text-warning",
  accepted: "border-success/40 text-success",
  declined: "text-muted-foreground",
  withdrawn: "text-muted-foreground",
};

export function ScheduleProposalsPage() {
  const allowed = useCan("schedule.plan");
  const open = useOpenClientProfile();
  const [filter, setFilter] = useState<ProposalListStatus | "all">("all");
  const list = useQuery({
    queryKey: ["schedule-proposals"],
    queryFn: () => api<ProposalList>("/schedule-proposals"),
    enabled: allowed,
  });
  const counts = useMemo(() => {
    const m = new Map<ProposalListStatus, number>();
    for (const i of list.data?.items ?? [])
      m.set(i.status, (m.get(i.status) ?? 0) + 1);
    return m;
  }, [list.data]);
  if (!allowed) return <NoAccess />;
  const items = (list.data?.items ?? []).filter(
    (i) => filter === "all" || i.status === filter,
  );

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4">
      <PageHeader
        title="Schedule Proposals"
        description="New clients’ weekly schedules, from waiting to accepted."
        help={PROPOSAL_HELP.page}
      />
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label="Filter by status"
      >
        {(["all", ...PROPOSAL_LIST_STATUSES] as const).map((s) => {
          const n =
            s === "all" ? (list.data?.items.length ?? 0) : (counts.get(s) ?? 0);
          if (s !== "all" && !n) return null;
          return (
            <button
              key={s}
              type="button"
              aria-pressed={filter === s}
              onClick={() => setFilter(s)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs transition-colors duration-(--dur-fast)",
                filter === s
                  ? "border-primary bg-primary text-primary-foreground"
                  : "hover:bg-accent",
              )}
            >
              {s === "all" ? "All" : PROPOSAL_LIST_STATUS_LABELS[s]}{" "}
              <span className="tabular-nums opacity-80">{n}</span>
            </button>
          );
        })}
        <HelpTarget help={PROPOSAL_HELP.statuses}>{null}</HelpTarget>
        {(list.data?.items ?? []).some(
          (i) => i.holdUntil && daysLeft(i.holdUntil) <= 2,
        ) && (
          <span className="ml-auto flex items-center gap-1 text-xs text-warning">
            <HelpTarget help={PROPOSAL_HELP.holdEnds}>
              Holds ending soon
            </HelpTarget>
          </span>
        )}
      </div>
      <Card className="gap-0 overflow-hidden py-0">
        {list.isPending ? (
          <div
            className="space-y-2 p-4"
            aria-busy="true"
            aria-label="Loading proposals"
          >
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : list.isError ? (
          <ErrorState
            message={list.error.message}
            onRetry={() => void list.refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<CalendarCheck2 />}
            title={
              filter === "all"
                ? "No new clients waiting"
                : "None with this status"
            }
          >
            {filter === "all"
              ? "A client shows here once they have a weekly goal and no standing sessions, or a proposal."
              : "Pick another status above."}
          </EmptyState>
        ) : (
          <ul className="divide-y">
            {items.map((i) => (
              <li key={i.clientId}>
                <button
                  type="button"
                  onClick={() => open(i.clientId, "proposal")}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {i.clientName}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {i.status === "needs_schedule"
                        ? "Has a weekly goal, no standing sessions yet"
                        : [
                            i.version ? `Version ${i.version}` : null,
                            `${i.sessions} ${i.sessions === 1 ? "session" : "sessions"}`,
                            i.holdUntil
                              ? `held until ${dayText(i.holdUntil)} (${daysLeft(i.holdUntil)} days left)`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                    </span>
                  </span>
                  {i.holdUntil && daysLeft(i.holdUntil) <= 2 && (
                    <Badge
                      variant="outline"
                      className="shrink-0 border-warning/50 text-warning"
                    >
                      Hold ends soon
                    </Badge>
                  )}
                  <Badge
                    variant="outline"
                    className={cn("shrink-0", STATUS_TONE[i.status])}
                  >
                    {PROPOSAL_LIST_STATUS_LABELS[i.status]}
                  </Badge>
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
