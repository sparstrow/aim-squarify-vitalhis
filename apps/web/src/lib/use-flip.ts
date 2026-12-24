import { useLayoutEffect, useRef, type RefObject } from 'react';

const DURATION_MS = 300;

/**
 * When a list changes order, its rows slide from where they were. Rows carry `data-flip="<id>"`; `order` is
 * the ids joined, or '' to leave it still (while searching, say).
 */
export function useFlip(list: RefObject<HTMLElement | null>, order: string) {
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    // Hidden (a phone showing the conversation) or searching: where rows are now says nothing.
    if (!order || !list.current?.offsetParent) {
      tops.current = new Map();
      return;
    }
    const before = tops.current;
    const now = new Map<string, number>();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const row of list.current.querySelectorAll<HTMLElement>('[data-flip]')) {
      const id = row.dataset.flip!;
      now.set(id, row.offsetTop);
      const from = before.get(id);
      if (still || from === undefined || from === row.offsetTop) continue;
      row.animate([{ transform: `translateY(${from - row.offsetTop}px)` }, { transform: 'none' }], { duration: DURATION_MS, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    }
    tops.current = now;
  }, [list, order]);
}
