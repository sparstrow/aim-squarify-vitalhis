import { useSyncExternalStore } from 'react';

/** Live `matchMedia` result. False where matchMedia is missing. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', notify);
      return () => mq.removeEventListener('change', notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Touch devices: no hover, coarse pointer. */
export const TOUCH_QUERY = '(hover: none), (pointer: coarse)';
/** Phones: below Tailwind's `md`, where the menu is a bar at the bottom and tables become cards. */
export const PHONE_QUERY = '(max-width: 767px)';
export const usePhone = () => useMedia(PHONE_QUERY);

export const useTouch = () => useMedia(TOUCH_QUERY);
