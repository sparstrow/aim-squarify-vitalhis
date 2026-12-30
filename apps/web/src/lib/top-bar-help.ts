import { useEffect, useSyncExternalStore } from 'react';
import type { HelpEntry } from '@/components/help/types';

let current: HelpEntry | null = null;
const listeners = new Set<() => void>();
const set = (next: HelpEntry | null) => {
  current = next;
  listeners.forEach((l) => l());
};

/** Puts a page's ⓘ beside its name in the top bar, while the page is open. For pages that don't repeat their title. */
export function useTopBarHelp(help: HelpEntry | undefined) {
  useEffect(() => {
    if (!help) return;
    set(help);
    return () => set(null);
  }, [help]);
}

/** What the top bar shows. */
export function useCurrentTopBarHelp(): HelpEntry | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
