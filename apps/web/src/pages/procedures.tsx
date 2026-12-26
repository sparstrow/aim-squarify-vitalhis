import { Fragment, type ReactNode } from 'react';
import { Link, useSearch } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, BookOpen, CalendarDays, Sparkles, UserCog, Users, type LucideIcon } from 'lucide-react';
import {
  GUIDES,
  canUseGuide,
  PROCEDURE_GROUPS,
  PROCEDURE_RULES,
  PROCEDURE_WARNINGS,
  PROCEDURE_WEEKLY_CHECK,
  PROCEDURES,
  type Procedure,
  type ProcedureBranch,
  type ProcedureSteps,
} from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { PROCEDURES_HELP } from '@/components/procedures/help';
import { EmptyState, NoAccess, PageHeader } from '@/components/states';
import { useCan, useSession } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * Scheduling procedures: a tree of situations, each with what to update on the therapist profile, the
 * client profile and the schedule. Static content (packages/shared/src/procedures.ts): no PHI.
 */
export function ProceduresPage() {
  const { situation } = useSearch({ from: '/app/procedures' });
  const allowed = useCan('procedures.read');
  const procedure = PROCEDURES.find((p) => p.id === situation);
  if (!allowed) return <NoAccess />;
  return (
    <div className="@container space-y-6">
      <PageHeader
        title="Scheduling procedures"
        tabTitle={procedure?.title}
        description="What happened, and what to update on the therapist’s profile, the client’s profile and the schedule."
        help={PROCEDURES_HELP.page}
      />
      {procedure ? (
        <Situation key={procedure.id} p={procedure} />
      ) : situation ? (
        <EmptyState
          icon={<BookOpen />}
          title="This situation isn’t here"
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/procedures">See all situations</Link>
            </Button>
          }
        >
          The link may be old, or the procedure may have been renamed.
        </EmptyState>
      ) : (
        <Overview />
      )}
    </div>
  );
}

/** The app's main panel is the scroller, not the window. */
const toTop = () => document.querySelector('main')?.scrollTo({ top: 0 });

function SituationLink({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  return (
    <Link to="/procedures" search={{ situation: id }} onClick={toTop} className={cn('rounded-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50', className)}>
      {children}
    </Link>
  );
}

/** **bold** = something named in the app, _stressed_ = a word that matters. */
function Rich({ text }: { text: string }) {
  return text.split(/(\*\*.+?\*\*|_.+?_)/g).map((part, i) =>
    part.startsWith('**') ? (
      <strong key={i} className="font-semibold">
        {part.slice(2, -2)}
      </strong>
    ) : part.startsWith('_') ? (
      <em key={i} className="font-medium">
        {part.slice(1, -1)}
      </em>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

/** A connector of a tree. */
const Line = ({ className }: { className: string }) => <span aria-hidden="true" className={cn('absolute bg-[color-mix(in_oklab,var(--primary)_40%,var(--card))]', className)} />;

function Overview() {
  return (
    <>
      <section aria-labelledby="procedures-tree" className="rounded-xl border bg-card p-4 @5xl:p-6">
        <div className="flex @5xl:justify-center">
          <h2 id="procedures-tree" className="rounded-lg bg-primary px-4 py-2 text-base font-semibold text-primary-foreground">
            What happened?
          </h2>
          <HelpTarget help={PROCEDURES_HELP.tree} className="ml-1">
            <span className="sr-only">About the tree</span>
          </HelpTarget>
        </div>
        <div className="relative ml-5 h-5 @5xl:ml-0 @5xl:h-6">
          <Line className="top-0 left-0 h-full w-0.5 @5xl:left-1/2" />
        </div>
        <ul className="ml-5 @5xl:ml-0 @5xl:grid @5xl:grid-cols-6 @5xl:pt-6">
          {PROCEDURE_GROUPS.map((g) => (
            <li key={g.name} className="group/g relative pb-5 pl-6 last:pb-0 @5xl:px-1.5 @5xl:pb-0">
              {/* Narrow: down the side. Wide: across the top. */}
              <Line className="top-0 left-0 h-full w-0.5 group-last/g:h-[19px] @5xl:hidden" />
              <Line className="top-[18px] left-0 h-0.5 w-6 @5xl:-top-6 @5xl:w-full @5xl:group-first/g:left-1/2 @5xl:group-first/g:w-1/2 @5xl:group-last/g:w-1/2" />
              <Line className="hidden @5xl:-top-6 @5xl:left-1/2 @5xl:block @5xl:h-6 @5xl:w-0.5" />
              <h3 className="relative w-fit rounded-md border border-primary/40 bg-primary/10 px-3 py-1.5 text-sm font-semibold @5xl:w-full @5xl:text-center">{g.name}</h3>
              <ul className="ml-3 pt-1">
                {g.procedures.map((p) => (
                  <li key={p.id} className="group/p relative pl-5">
                    <Line className="-top-1 left-0 h-[calc(100%+4px)] w-0.5 group-last/p:h-[23px]" />
                    <Line className="top-[18px] left-0 h-0.5 w-3.5" />
                    <SituationLink id={p.id} className="flex min-h-9 items-center rounded-md px-1.5 py-1.5 text-sm leading-snug hover:bg-accent hover:no-underline pointer-coarse:min-h-11">
                      {p.label}
                    </SituationLink>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="procedures-rules" className="space-y-3">
        <h2 id="procedures-rules" className="text-base font-semibold">
          <HelpTarget help={PROCEDURES_HELP.rules}>Rules for every situation</HelpTarget>
        </h2>
        <ul className="grid gap-x-8 gap-y-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
          {PROCEDURE_RULES.map((r) => (
            <li key={r.title} className="text-sm">
              <p className="font-medium">{r.title}</p>
              <p className="text-muted-foreground">
                <Rich text={r.text} />
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="procedures-warnings" className="space-y-3">
        <div>
          <h2 id="procedures-warnings" className="text-base font-semibold">
            <HelpTarget help={PROCEDURES_HELP.warnings}>A warning shows on a session</HelpTarget>
          </h2>
          <p className="text-sm text-muted-foreground">Click the session to read all its warnings. Fix the cause and the warning goes away by itself.</p>
        </div>
        <ul className="divide-y rounded-xl border bg-card px-4 text-sm">
          {PROCEDURE_WARNINGS.map((w) => (
            <li key={w.kinds[0]} className="grid gap-1 py-3 @3xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)_minmax(0,3fr)] @3xl:gap-5">
              <ul className="font-medium">
                {w.says.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              <p className="text-muted-foreground">
                <Rich text={w.means} />
              </p>
              <p>
                <SituationLink id={w.go} className="inline-flex items-center gap-1 font-medium text-primary pointer-coarse:min-h-11">
                  {PROCEDURES.find((p) => p.id === w.go)?.label}
                  <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
                </SituationLink>
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="procedures-weekly" className="space-y-3">
        <div>
          <h2 id="procedures-weekly" className="text-base font-semibold">
            <HelpTarget help={PROCEDURES_HELP.weekly}>Weekly check</HelpTarget>
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">A suggested routine, before the app makes the coming weeks’ sessions from the recurring sessions (if that job is switched on).</p>
        </div>
        <ol className="grid gap-x-8 gap-y-4 @2xl:grid-cols-2 @5xl:grid-cols-5 @5xl:gap-x-6">
          {PROCEDURE_WEEKLY_CHECK.map((c, i) => (
            <li key={c.title} className="text-sm">
              <p className="font-medium">
                {i + 1}. {c.title}
              </p>
              <p className="text-muted-foreground">
                <Rich text={c.text} />
              </p>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

function Situation({ p }: { p: Procedure }) {
  const canGuides = useCan('knowledge.read');
  const permissions = useSession().data?.user.permissions ?? [];
  const group = PROCEDURE_GROUPS.find((g) => g.procedures.includes(p))!;
  const guides = p.guides.flatMap((id) => GUIDES.find((g) => g.id === id && canUseGuide(g, permissions)) ?? []);
  return (
    <article className="space-y-5" aria-labelledby="situation-title">
      <Button asChild variant="outline" size="sm">
        <Link to="/procedures" onClick={toTop}>
          <ArrowLeft aria-hidden="true" />
          All situations
        </Link>
      </Button>
      <header className="space-y-1.5">
        <p className="text-sm text-muted-foreground">{group.name}</p>
        <h2 id="situation-title" className="text-xl font-semibold tracking-tight text-balance">
          <HelpTarget help={PROCEDURES_HELP.steps}>{p.title}</HelpTarget>
        </h2>
        <p className="max-w-3xl text-sm text-muted-foreground">
          <HelpTarget help={PROCEDURES_HELP.who} className="font-medium text-foreground">
            Who
          </HelpTarget>{' '}
          {p.who}
        </p>
      </header>

      <div>
        {p.first && (
          <>
            <section className="overflow-hidden rounded-xl border border-primary/50 bg-card">
              <h3 className="border-b bg-primary/10 px-4 py-2.5 text-sm font-semibold">{p.first.title}</h3>
              <Lanes steps={p.first} columns={columns([p.first])} none="Nothing yet" />
            </section>
            <div className="relative h-5">
              <Line className="left-5 h-full w-0.5 @5xl:left-20" />
            </div>
          </>
        )}
        <div className="@5xl:grid @5xl:grid-cols-[10rem_minmax(0,1fr)] @5xl:items-start">
          <h3 className="relative w-fit rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-balance text-primary-foreground @5xl:w-full @5xl:text-center">{p.question}</h3>
          <div className="relative ml-5">
            <Line className="top-[21px] -left-5 hidden h-0.5 w-5 @5xl:block" />
            <ul>
              {p.branches.map((b) => (
                <li
                  key={b.when}
                  className="group/b relative pt-4 pl-5 @5xl:grid @5xl:grid-cols-[9rem_minmax(0,1fr)] @5xl:items-center @5xl:gap-5 @5xl:py-2 @5xl:pl-6"
                >
                  <Line className="top-0 left-0 h-full w-0.5 group-last/b:h-9 @5xl:group-first/b:top-[21px] @5xl:group-first/b:h-[calc(100%-21px)] @5xl:group-last/b:h-1/2 @5xl:group-only/b:hidden" />
                  <Line className="top-[35px] left-0 h-0.5 w-5 @5xl:top-1/2 @5xl:w-6" />
                  <h4 className="relative mb-2 w-fit rounded-lg border border-primary/50 bg-background px-3 py-2 text-sm leading-snug font-semibold @5xl:mb-0 @5xl:w-full">
                    {b.when}
                    <Line className="top-1/2 left-full hidden h-0.5 w-5 @5xl:block" />
                  </h4>
                  <Outcome b={b} columns={columns(p.branches)} />
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {canGuides && guides.length > 0 && (
        <section aria-labelledby="situation-guides" className="space-y-1.5">
          <h3 id="situation-guides" className="text-sm font-semibold">
            See the screens
          </h3>
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {guides.map((g) => (
              <li key={g.id}>
                <Link to="/knowledge" search={{ guide: g.id }} onClick={toTop} className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline pointer-coarse:min-h-11">
                  <BookOpen className="size-3.5 shrink-0" aria-hidden="true" />
                  {g.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}

const TILE_TONES = {
  waiting: 'border-dashed border-amber-600 text-amber-800 dark:border-warning dark:text-warning',
  settled: 'border-success/60 text-green-800 dark:text-success',
  closed: 'border-border text-muted-foreground',
};

function Outcome({ b, columns }: { b: ProcedureBranch; columns: string }) {
  return (
    <div className="min-w-0 divide-y overflow-hidden rounded-xl border bg-card text-sm">
      <Lanes steps={b} columns={columns} none="No change" />
      {b.tile && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 text-muted-foreground">
          The away therapist’s session then says
          <span className={cn('rounded-md border px-2 py-0.5 text-xs font-medium', TILE_TONES[b.tile.tone])}>{b.tile.text}</span>
        </p>
      )}
      {b.app && (
        <p className="flex gap-2 bg-muted/50 px-4 py-2">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>
            <span className="font-medium">The app:</span> <Rich text={b.app} />
          </span>
        </p>
      )}
      {b.next && (
        <p className="px-4 py-2">
          <SituationLink id={b.next} className="inline-flex items-center gap-1 font-medium text-primary pointer-coarse:min-h-11">
            Next: {PROCEDURES.find((x) => x.id === b.next)?.title}
            <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
          </SituationLink>
        </p>
      )}
    </div>
  );
}

const LANES: { key: keyof ProcedureSteps; title: string; icon: LucideIcon }[] = [
  { key: 'therapist', title: 'Therapist profile', icon: UserCog },
  { key: 'client', title: 'Client profile', icon: Users },
  { key: 'schedule', title: 'Schedule', icon: CalendarDays },
];

/** A record that none of these boxes touches gets a narrow column, so the steps have the room. */
const columns = (all: ProcedureSteps[]) => LANES.map(({ key }) => (all.some((s) => s[key]) ? 'minmax(0,1fr)' : '10.5rem')).join(' ');

function Lanes({ steps, columns, none }: { steps: ProcedureSteps; columns: string; none: string }) {
  if (!LANES.some(({ key }) => steps[key])) return <p className="px-4 py-3 text-sm text-muted-foreground">Nothing to update.</p>;
  return (
    <div className="divide-y text-sm @3xl:grid @3xl:grid-cols-(--lanes) @3xl:divide-x @3xl:divide-y-0" style={{ '--lanes': columns } as React.CSSProperties}>
      {LANES.map(({ key, title, icon: Icon }) => (
        <div key={key} className={cn('min-w-0 px-4 py-3', !steps[key] && 'text-muted-foreground @max-3xl:flex @max-3xl:gap-2 @max-3xl:py-2')}>
          <h5 className="flex items-center gap-1.5 font-medium">
            <Icon className={cn('size-4 shrink-0', steps[key] && 'text-primary')} aria-hidden="true" />
            {title}
          </h5>
          {steps[key] ? (
            <ul className="mt-1.5 list-disc space-y-1.5 pl-5 marker:text-muted-foreground">
              {steps[key].map((s) => (
                <li key={s} className="pl-0.5">
                  <Rich text={s} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="@3xl:mt-1.5">{none}</p>
          )}
        </div>
      ))}
    </div>
  );
}
