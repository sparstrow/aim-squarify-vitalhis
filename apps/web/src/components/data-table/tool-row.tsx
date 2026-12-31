import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * What gives way, in this order, when a `ToolRow` is too narrow for everything. A tool never goes: only words
 * do, and a button that loses its label keeps it for screen readers and in its tooltip.
 */
export const TIGHT = {
  /** How many results: the tabs and the bar under the table say it too. */
  results: "in-[[data-tight~='1']]:hidden",
  /** "Synced 5 minutes ago": also the Sync button's tooltip. */
  synced: "in-[[data-tight~='2']]:hidden",
  sync: "in-[[data-tight~='2']]:sr-only",
  /** Labels of the less used tools. */
  label: "in-[[data-tight~='3']]:sr-only",
  /** The dates beside a named range, "Has warnings" beside its count, and Cards or List. */
  detail: "in-[[data-tight~='4']]:sr-only",
  /** The last tools’ labels. */
  last: "in-[[data-tight~='5']]:sr-only",
  /** Which view is shown: kept longest, so nobody misses that there is another. */
  view: "in-[[data-tight~='6']]:sr-only",
  /** The space around each tab's name, and part of the search box. */
  tab: "in-[[data-tight~='7']]:px-1.5",
  search: "in-[[data-tight~='7']]:md:min-w-24",
} as const;
const STEPS = 7;

/**
 * A page's table tools on one row. From `md` up it measures itself and shortens words (`TIGHT`) until
 * everything fits, so the row never breaks in two at an awkward width; only if that isn't enough does it wrap.
 * On a phone it wraps, and `PhoneMore` folds the rest.
 */
export function ToolRow({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wide = window.matchMedia('(min-width: 768px)');
    const fit = () => {
      delete el.dataset.tight;
      delete el.dataset.wrap;
      if (!wide.matches) return;
      const steps: number[] = [];
      while (el.scrollWidth > el.clientWidth) {
        if (steps.length === STEPS) {
          el.dataset.wrap = '';
          return;
        }
        steps.push(steps.length + 1);
        el.dataset.tight = steps.join(' ');
      }
    };
    fit();
    // The row's width, and anything in it whose words change (counts, "Grouped by …", the dates).
    const size = new ResizeObserver(fit);
    size.observe(el);
    const words = new MutationObserver(fit);
    words.observe(el, { childList: true, characterData: true, subtree: true });
    void document.fonts?.ready.then(fit);
    return () => {
      size.disconnect();
      words.disconnect();
    };
  }, []);
  return (
    <div ref={ref} className="flex flex-wrap items-center gap-2 md:flex-nowrap md:data-wrap:flex-wrap">
      {children}
    </div>
  );
}
