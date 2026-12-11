import { useMemo, useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { BookOpen, ImageOff, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { EmptyState, PageHeader } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { GUIDES } from '@/components/knowledge/guides';
import { KNOWLEDGE_HELP } from '@/components/knowledge/help';
import { GUIDE_AREAS, type Guide } from '@/components/knowledge/types';
import { cn } from '@/lib/utils';

/**
 * Knowledge center: how-to guides for each part of the app, with screenshots from the demo clinic.
 * Static content in the web bundle (components/knowledge/guides.ts, public/knowledge/): no PHI.
 */
export function KnowledgePage() {
  const { guide: selected } = useSearch({ from: '/app/knowledge' });
  const navigate = useNavigate({ from: '/knowledge' });
  const [query, setQuery] = useState('');

  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return GUIDES;
    return GUIDES.filter((g) => {
      const text = [g.title, g.summary, g.area, ...g.steps, ...g.situations.flatMap((s) => [s.when, s.shows])].join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [query]);
  const guide = GUIDES.find((g) => g.id === selected) ?? matches[0] ?? GUIDES[0]!;
  const open = (id: string) => void navigate({ search: { guide: id }, replace: true });

  return (
    <div className="space-y-6">
      <PageHeader title="Knowledge center" description="How to use VitalHIS, step by step, and what the app shows you along the way." help={KNOWLEDGE_HELP.page} />
      <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <nav aria-label="Guides" className="space-y-4 lg:sticky lg:top-4 lg:self-start">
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
                    {inArea.map((g) => (
                      <li key={g.id}>
                        <button
                          type="button"
                          onClick={() => open(g.id)}
                          aria-current={g.id === guide.id ? 'page' : undefined}
                          className={cn(
                            'w-full rounded-md px-2 py-1.5 text-left text-sm transition-colors duration-(--dur-fast) hover:bg-accent',
                            g.id === guide.id && 'bg-accent font-medium',
                          )}
                        >
                          {g.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })
          )}
        </nav>
        {GUIDES.length ? <GuideView guide={guide} /> : <EmptyState icon={<BookOpen />} title="No guides yet" />}
      </div>
    </div>
  );
}

function GuideView({ guide }: { guide: Guide }) {
  const [zoom, setZoom] = useState<Guide['shots'][number] | null>(null);
  return (
    <article className="min-w-0 space-y-6" aria-labelledby="guide-title">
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

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              <HelpTarget help={KNOWLEDGE_HELP.steps}>Steps</HelpTarget>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="list-decimal space-y-2 pl-5 text-sm marker:text-muted-foreground">
              {guide.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              <HelpTarget help={KNOWLEDGE_HELP.situations}>What you’ll see</HelpTarget>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="divide-y text-sm">
              {guide.situations.map((s, i) => (
                <div key={i} className="grid gap-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-4">
                  <dt className="font-medium">{s.when}</dt>
                  <dd className="text-muted-foreground">{s.shows}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      </div>

      {!!guide.shots.length && (
        <section className="space-y-3" aria-labelledby="guide-shots">
          <h3 id="guide-shots" className="text-base font-semibold">
            <HelpTarget help={KNOWLEDGE_HELP.screenshots}>Screenshots</HelpTarget>
          </h3>
          <div className="grid gap-4 xl:grid-cols-2">
            {guide.shots.map((shot) => (
              <figure key={shot.src} className="space-y-2">
                <button
                  type="button"
                  onClick={() => setZoom(shot)}
                  className="block w-full overflow-hidden rounded-lg border bg-muted/30 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  aria-label={`See larger: ${shot.caption}`}
                >
                  <Shot src={shot.src} alt={shot.caption} />
                </button>
                <figcaption className="text-sm text-muted-foreground">{shot.caption}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      <Dialog open={!!zoom} onOpenChange={(o) => !o && setZoom(null)}>
        <DialogContent className="max-h-[95vh] overflow-auto sm:max-w-[min(95vw,1600px)]">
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
  return <img src={`/knowledge/${src}`} alt={alt} loading="lazy" className="h-auto w-full" onError={() => setFailed(true)} />;
}
