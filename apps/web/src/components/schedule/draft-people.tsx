import { useState } from 'react';
import type { UseMutationResult } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ChevronDown, Loader2, Search, Send } from 'lucide-react';
import { draftToCheck, minutesText, type DraftPerson, type DraftPublishResult, type DraftSession } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { draftIssues, useDraftStatus } from '@/components/schedule/draft-week';
import { SessionStatusBadge } from '@/components/session-status';
import { formatDate, formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/** The search box shows from this many people on. */
const SEARCH_FROM = 8;

interface PersonRow {
  id: string;
  name: string;
  sessions: DraftSession[];
  toCheck: number;
}

/** The draft sessions not in Clockify yet, by client or by therapist. */
function byPerson(sessions: readonly DraftSession[], kind: DraftPerson['kind']): PersonRow[] {
  const rows = new Map<string, PersonRow>();
  for (const s of sessions) {
    const [id, name] = kind === 'client' ? [s.clientId, s.clientName] : [s.staffId, s.staffName];
    const row = rows.get(id) ?? { id, name, sessions: [], toCheck: 0 };
    row.sessions.push(s);
    if (draftToCheck(s.warnings) || s.publishError) row.toCheck++;
    rows.set(id, row);
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** One person's sessions, to look over before publishing them. */
export function DraftSessionLines({ sessions, kind }: { sessions: readonly DraftSession[]; kind: DraftPerson['kind'] }) {
  const statusOf = useDraftStatus();
  return (
    <ul className="max-h-64 space-y-1.5 overflow-y-auto">
      {sessions.map((s) => (
        <li key={s.id} className="rounded-md border bg-background px-2.5 py-1.5 text-xs">
          <span className="block font-medium tabular-nums">
            {formatDate(s.startAt)}, {formatTime(s.startAt)} · {minutesText(s.minutes)}
          </span>
          <span className="block text-muted-foreground">{[s.serviceName, kind === 'client' ? s.staffName : s.clientName, s.location].filter(Boolean).join(' · ')}</span>
          {statusOf(s) && <SessionStatusBadge className="mt-1 text-[11px]" status={{ label: statusOf(s)!.status, kind: 'cancelled' }} />}
          {draftIssues(s).map((issue) => (
            <span key={issue} className="mt-0.5 flex items-start gap-1.5 text-destructive">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
              {issue}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

/**
 * Publish one by one: everyone with sessions still in the week's draft. Opening a person shows their
 * sessions and warnings; publishing creates only theirs in Clockify and leaves the rest as a draft.
 */
export function PublishPeopleDialog({
  sessions,
  startWith,
  week,
  publish,
  onClose,
}: {
  /** Not published yet. */
  sessions: readonly DraftSession[];
  startWith: DraftPerson['kind'];
  /** "week of Jan 4, 2027" */
  week: string;
  publish: UseMutationResult<DraftPublishResult, Error, DraftPerson | undefined>;
  onClose: () => void;
}) {
  const [kind, setKind] = useState(startWith);
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const people = byPerson(sessions, kind);
  const words = search.trim().toLowerCase();
  const shown = people.filter((p) => p.name.toLowerCase().includes(words));
  const show = (next: DraftPerson['kind']) => {
    setKind(next);
    setOpenId(null);
    setSearch('');
    publish.reset();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !publish.isPending && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={SCHEDULE_HELP.publishOneByOne}>Publish one by one</HelpTarget>
          </DialogTitle>
          <DialogDescription>For the {week}. Open someone to look over their sessions, then publish only theirs. Everyone else stays in the draft.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="List by" className="flex rounded-md border p-0.5">
            {(['staff', 'client'] as const).map((k) => (
              <Button key={k} type="button" size="sm" variant={kind === k ? 'secondary' : 'ghost'} className="h-7" aria-pressed={kind === k} disabled={publish.isPending} onClick={() => show(k)}>
                {k === 'staff' ? 'Therapists' : 'Clients'}
              </Button>
            ))}
          </div>
          {people.length >= SEARCH_FROM && (
            <div className="relative min-w-40 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find someone" aria-label="Find someone" className="h-8 pl-8 text-sm" />
            </div>
          )}
        </div>
        {people.length === 0 ? (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            Every session in this draft is in Clockify.
          </p>
        ) : shown.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">Nobody by that name has draft sessions this week.</p>
        ) : (
          <ul className="min-h-0 flex-1 divide-y overflow-y-auto rounded-md border">
            {shown.map((p) => {
              const isOpen = p.id === openId;
              const n = `${p.sessions.length} ${p.sessions.length === 1 ? 'session' : 'sessions'}`;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    disabled={publish.isPending}
                    onClick={() => {
                      publish.reset();
                      setOpenId(isOpen ? null : p.id);
                    }}
                    className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                    {p.toCheck > 0 && <span className="shrink-0 text-xs text-destructive tabular-nums">{p.toCheck} to check</span>}
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{n}</span>
                    <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-fast)', isOpen && 'rotate-180')} aria-hidden="true" />
                  </button>
                  {isOpen && (
                    <div className="space-y-2.5 bg-muted/30 px-3 pt-1 pb-3">
                      <DraftSessionLines sessions={p.sessions} kind={kind} />
                      {p.toCheck > 0 && <p className="text-xs text-destructive">Sessions with warnings are published too, except on days the clinic is closed, after the client’s last day, or while the client is on hold. To fix one first, close this and click it in the calendar.</p>}
                      {publish.isError && (
                        <p className="text-xs text-destructive" role="alert">
                          {publish.error.message}
                        </p>
                      )}
                      <Button size="sm" disabled={publish.isPending} onClick={() => publish.mutate({ kind, id: p.id })}>
                        {publish.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
                        {publish.isPending ? 'Publishing…' : `Publish ${n} to Clockify`}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
