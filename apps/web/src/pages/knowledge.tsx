import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowLeft, BookOpen, ImageOff, Search, Workflow } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { EmptyState, NoAccess, PageHeader } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { KNOWLEDGE_HELP } from '@/components/knowledge/help';
import { canUseGuide, GUIDE_AREAS, GUIDES, type Guide, type GuideShot } from '@vitalhis/shared';
import { useCan, useSession } from '@/lib/session';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';

/**
 * Knowledge center: how-to guides for each part of the app, with screenshots from the demo clinic.
 * Static content in the web bundle (packages/shared/src/guides.ts, public/knowledge/): no PHI.
 */
export function KnowledgePage() {
  const { guide: selected } = useSearch({ from: '/app/knowledge' });
  const navigate = useNavigate({ from: '/knowledge' });
  const phone = usePhone();
  const allowed = useCan('knowledge.read');
  const canProcedures = useCan('procedures.read');
  const [query, setQuery] = useState('');

  // Only the guides for what this person can use.
  const permissions = useSession().data?.user.permissions;
  const mine = useMemo(() => GUIDES.filter((g) => canUseGuide(g, permissions ?? [])), [permissions]);

  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return mine;
    return mine.filter((g) => {
      const text = [g.title, g.summary, g.area, ...g.steps.map((s) => s.text), ...g.situations.flatMap((s) => [s.when, s.shows])].join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [query, mine]);
  const picked = selected ? mine.find((g) => g.id === selected) : undefined;
  const guide = picked ?? matches[0] ?? mine[0]!;
  const open = (id: string) => {
    void navigate({ search: { guide: id }, replace: true });
    // The app's main panel is the scroller, not the window.
    document.querySelector('main')?.scrollTo({ top: 0 });
  };
  const backToList = () => {
    void navigate({ search: {}, replace: true });
    document.querySelector('main')?.scrollTo({ top: 0 });
  };
  const showList = !phone || !picked;
  const showGuide = !phone || !!picked;
  if (!allowed) return <NoAccess />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge center"
        tabTitle={picked ? picked.title : undefined}
        description="How to use VitalHIS, step by step, and what the app shows you along the way."
        help={KNOWLEDGE_HELP.page}
        actions={canProcedures &&
          <Button asChild variant="outline" size="sm">
            <Link to="/procedures">
              <Workflow aria-hidden="true" />
              Scheduling procedures
            </Link>
          </Button>
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        {showList && (
          <nav aria-label="Guides" className="min-w-0 space-y-4 lg:sticky lg:top-4 lg:self-start">
            <div className="space-y-1.5">
              <HelpTarget help={KNOWLEDGE_HELP.search}>
                <label htmlFor="guide-search" className="text-sm font-medium">
                  Search guides
                </label>
              </HelpTarget>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input id="guide-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search…" className="pl-8" />
              </div>
            </div>
            {!matches.length ? (
              <p className="text-sm text-muted-foreground">No guide matches “{query}”. Try fewer words.</p>
            ) : (
              GUIDE_AREAS.map((area) => {
                const inArea = matches.filter((g) => g.area === area);
                if (!inArea.length) return null;
                return (
                  <div key={area} className="space-y-1">
                    <h2 className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{area}</h2>
                    <ul>
                      {inArea.map((g) => {
                        const active = !phone && g.id === guide.id;
                        return (
                          <li key={g.id}>
                            <button
                              type="button"
                              onClick={() => open(g.id)}
                              aria-current={active ? 'page' : undefined}
                              className={cn(
                                'w-full rounded-md px-2 py-1.5 text-left text-sm transition-colors duration-(--dur-fast) hover:bg-accent pointer-coarse:min-h-9',
                                active && 'bg-accent font-medium',
                              )}
                            >
                              {g.title}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })
            )}
          </nav>
        )}
        {showGuide &&
          (mine.length ? <GuideView guide={guide} mine={mine} onOpen={open} onBack={phone ? backToList : undefined} /> : <EmptyState icon={<BookOpen />} title="No guides yet" />)}
      </div>
    </div>
  );
}

function GuideView({ guide, mine, onOpen, onBack }: { guide: Guide; mine: readonly Guide[]; onOpen: (id: string) => void; onBack?: () => void }) {
  const [zoom, setZoom] = useState<GuideShot | null>(null);
  // A prerequisite whose guide id doesn't exist keeps its text but loses the link, as does one this person doesn't use.
  const prereqs = (guide.prereqs ?? []).map((p) => ({ text: p.text, target: mine.find((g) => g.id === p.guide) }));
  return (
    <article className="min-w-0 space-y-6" aria-labelledby="guide-title">
      {onBack && (
        <Button type="button" variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          All guides
        </Button>
      )}
      <header className="space-y-2">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{guide.area}</p>
        <h2 id="guide-title" className="text-xl font-semibold tracking-tight">
          {guide.title}
        </h2>
        <p className="max-w-3xl text-muted-foreground">{guide.summary}</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <HelpTarget help={KNOWLEDGE_HELP.who}>
            <span className="text-muted-foreground">Who</span>
          </HelpTarget>
          <Badge variant="secondary">{guide.who}</Badge>
        </div>
      </header>

      {prereqs.length > 0 && (
        <section className="space-y-3" aria-labelledby="guide-prereqs">
          <h3 id="guide-prereqs" className="text-base font-semibold">
            <HelpTarget help={KNOWLEDGE_HELP.prereqs}>Before you start</HelpTarget>
          </h3>
          <ul className="space-y-2 rounded-xl border bg-card p-4 text-sm">
            {prereqs.map((p, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-2">
                <span>{p.text}</span>
                {p.target && (
                  <Button variant="link" size="sm" className="h-auto p-0" onClick={() => onOpen(p.target!.id)}>
                    Open: {p.target.title}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3" aria-labelledby="guide-steps">
        <h3 id="guide-steps" className="text-base font-semibold">
          <HelpTarget help={KNOWLEDGE_HELP.steps}>Steps</HelpTarget>
        </h3>
        <ol className="space-y-3">
          {guide.steps.map((step, i) => (
            <li
              key={i}
              className={cn('grid grid-cols-1 gap-4 rounded-xl border bg-card p-4', step.shot && 'lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start')}
            >
              <div className="flex min-w-0 gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary tabular-nums" aria-hidden="true">
                  {i + 1}
                </span>
                <p className="min-w-0 pt-0.5 text-sm">
                  <span className="sr-only">Step {i + 1}: </span>
                  {step.text}
                </p>
              </div>
              {step.shot && (
                <figure className="min-w-0 space-y-1.5">
                  <button
                    type="button"
                    onClick={() => setZoom(step.shot!)}
                    className="block max-w-full overflow-hidden rounded-lg border bg-muted/30 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    aria-label={`See larger: ${step.shot.caption}`}
                  >
                    <Shot src={step.shot.src} alt={step.shot.caption} />
                  </button>
                  <figcaption className="text-xs text-muted-foreground">{step.shot.caption}</figcaption>
                </figure>
              )}
            </li>
          ))}
        </ol>
      </section>

      <Card>
        <CardHeader className="max-md:px-4">
          <CardTitle className="text-base">
            <HelpTarget help={KNOWLEDGE_HELP.situations}>What you’ll see</HelpTarget>
          </CardTitle>
        </CardHeader>
        <CardContent className="max-md:px-4">
          <dl className="divide-y text-sm">
            {guide.situations.map((s, i) => (
              <div key={i} className="grid grid-cols-1 gap-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-4">
                <dt className="min-w-0 font-medium">{s.when}</dt>
                <dd className="min-w-0 text-muted-foreground">{s.shows}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <Dialog open={!!zoom} onOpenChange={(o) => !o && setZoom(null)}>
        <DialogContent className="grid-cols-1 max-h-[95vh] overflow-auto sm:max-w-[min(95vw,1600px)]">
          <DialogTitle className="text-base">{guide.title}</DialogTitle>
          <DialogDescription>{zoom?.caption}</DialogDescription>
          {zoom && <Shot src={zoom.src} alt={zoom.caption} />}
        </DialogContent>
      </Dialog>
    </article>
  );
}

function Shot({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <div className="flex aspect-video items-center justify-center gap-2 text-sm text-muted-foreground">
        <ImageOff className="size-4" aria-hidden="true" /> Screenshot not found
      </div>
    );
  return <img src={`/knowledge/${src}`} alt={alt} loading="lazy" className="block h-auto max-w-full" onError={() => setFailed(true)} />;
}
