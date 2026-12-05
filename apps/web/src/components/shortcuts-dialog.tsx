import { useEffect, useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { Command as CommandIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { hasOpenOverlay, isTypingTarget, OPEN_SHORTCUTS_EVENT, SHORTCUT_GROUPS } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="inline-flex h-5.5 min-w-5.5 items-center justify-center rounded-sm border border-b-2 bg-muted/60 px-1.5 font-mono text-[11px] font-semibold text-foreground shadow-2xs">
      {children}
    </kbd>
  );
}

function ShortcutChord({ keys, alt }: { keys: string[]; alt?: string[] }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {keys.map((k, i) => (
        <Kbd key={`k-${i}`}>{k}</Kbd>
      ))}
      {alt && (
        <>
          <span className="px-0.5 text-[11px] text-muted-foreground">or</span>
          {alt.map((k, i) => (
            <Kbd key={`a-${i}`}>{k}</Kbd>
          ))}
        </>
      )}
    </span>
  );
}

/**
 * Keyboard shortcuts reference dialog. Renders straight from `SHORTCUT_GROUPS`
 * and highlights the section matching the current route. Opened via `?` or the toolbar button.
 */
export function ShortcutsDialog() {
  const [open, setOpen] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    const onOpen = () => setOpen(true);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== '?') return;
      if (isTypingTarget(e.target) || hasOpenOverlay()) return;
      e.preventDefault();
      setOpen((o) => !o);
    };
    window.addEventListener(OPEN_SHORTCUTS_EVENT, onOpen);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(OPEN_SHORTCUTS_EVENT, onOpen);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[82vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="flex-row items-center gap-3 border-b px-5 py-4 text-left">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <CommandIcon className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Every shortcut in VitalHIS, grouped by scope.</DialogDescription>
          </div>
        </DialogHeader>

        <div className="space-y-5 overflow-y-auto px-5 py-4">
          {SHORTCUT_GROUPS.map((group) => {
            const isCurrent = !!group.routes?.some((r) => pathname === r || pathname.startsWith(`${r}/`));
            return (
              <section key={group.scope} className="space-y-2">
                <div className="flex items-center gap-2">
                  <h3
                    className={cn(
                      'text-[11px] font-semibold tracking-wider uppercase',
                      isCurrent ? 'text-primary' : 'text-muted-foreground',
                    )}
                  >
                    {group.scope}
                  </h3>
                  {isCurrent && (
                    <Badge variant="secondary" className="h-4 rounded-full bg-primary/15 px-2 text-[10px] font-semibold text-primary uppercase">
                      This page
                    </Badge>
                  )}
                </div>
                <div className="divide-y overflow-hidden rounded-lg border bg-card">
                  {group.items.map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-4 px-3.5 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-foreground">{item.desc}</p>
                        {item.note && <p className="mt-0.5 text-xs text-muted-foreground">{item.note}</p>}
                      </div>
                      <ShortcutChord keys={item.keys} alt={item.alt} />
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
