import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

const HOLD_MS = 420;
/** Further than this isn't holding still any more. */
const SLOP_PX = 10;
const SWIPE_AT_PX = 56;
const SWIPE_MAX_PX = 76;
const CLICK_AFTER_MS = 60;

/**
 * Fingers only: press and hold (`onHold`), and drag right and let go (`onSwipe`). The element with `ref` follows
 * the finger through `--swipe` (a number of px) without rendering; the `handlers` can go on it or around it.
 * Scrolling up and down stays the browser's.
 */
export function useTouchGestures({ onHold, onSwipe }: { onHold?: () => void; onSwipe?: () => void }) {
  const at = useRef<{ x: number; y: number; id: number; mode: 'wait' | 'swipe' | 'done' } | null>(null);
  const timer = useRef<number>(undefined);
  const ref = useRef<HTMLDivElement>(null);
  const held = useRef(false);

  const move = (px: number, settle: boolean) => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('--swipe', String(Math.round(px)));
    el.toggleAttribute('data-settle', settle);
    el.toggleAttribute('data-ready', px >= SWIPE_AT_PX);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  /** The click that follows lifting the finger is swallowed, and nothing after it. */
  const release = () => {
    if (held.current) window.setTimeout(() => (held.current = false), CLICK_AFTER_MS);
  };
  const end = () => {
    window.clearTimeout(timer.current);
    ref.current?.removeAttribute('data-pressed');
    at.current = null;
  };

  const cancel = (e: PointerEvent) => {
    // A finger starts out captured by whatever it touched (the text, a card). Taking it over for the swipe
    // makes that let go, which isn't the end of the swipe.
    if (e.type === 'lostpointercapture' && e.target !== ref.current) return;
    if (at.current && at.current.id !== e.pointerId) return;
    if (at.current?.mode === 'swipe') move(0, true);
    end();
    release();
  };

  return {
    ref,
    handlers: {
      onPointerDown: (e: PointerEvent) => {
        held.current = false;
        if (e.pointerType === 'mouse' || !e.isPrimary || !(onHold || onSwipe)) return;
        // Not from a menu this opened: React passes those on too, though they're elsewhere on the page.
        if (!e.currentTarget.contains(e.target as Node)) return;
        at.current = { x: e.clientX, y: e.clientY, id: e.pointerId, mode: 'wait' };
        ref.current?.setAttribute('data-pressed', '');
        timer.current = window.setTimeout(() => {
          if (at.current?.mode !== 'wait') return;
          held.current = true;
          end();
          navigator.vibrate?.(10);
          onHold?.();
        }, HOLD_MS);
      },
      onPointerMove: (e: PointerEvent) => {
        const s = at.current;
        if (!s || s.id !== e.pointerId || s.mode === 'done') return;
        const dx = e.clientX - s.x;
        const dy = e.clientY - s.y;
        if (s.mode === 'wait') {
          if (Math.hypot(dx, dy) < SLOP_PX) return;
          window.clearTimeout(timer.current);
          ref.current?.removeAttribute('data-pressed');
          s.mode = onSwipe && dx > 0 && dx > Math.abs(dy) * 1.5 ? 'swipe' : 'done';
          if (s.mode === 'swipe') {
            try {
              ref.current?.setPointerCapture(e.pointerId);
            } catch {
              // The finger is already up.
            }
          }
        }
        // Gets heavier towards the end, so it's felt when it's far enough.
        if (s.mode === 'swipe') move(Math.max(0, dx <= SWIPE_AT_PX ? dx : Math.min(SWIPE_MAX_PX, SWIPE_AT_PX + (dx - SWIPE_AT_PX) / 4)), false);
      },
      onPointerUp: (e: PointerEvent) => {
        const s = at.current;
        if (s && s.id !== e.pointerId) return;
        if (s?.mode === 'swipe') {
          held.current = true;
          const far = e.clientX - s.x >= SWIPE_AT_PX;
          move(0, true);
          if (far) onSwipe?.();
        }
        end();
        release();
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      // A hold or swipe that started on a card or a quote doesn't also press it.
      onClickCapture: (e: MouseEvent) => {
        if (!held.current) return;
        held.current = false;
        e.preventDefault();
        e.stopPropagation();
      },
      // Android's own menu for a long press.
      onContextMenu: (e: MouseEvent) => {
        if (at.current || held.current) e.preventDefault();
      },
    },
  };
}
