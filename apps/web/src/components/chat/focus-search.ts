import { TOUCH_QUERY } from '@/lib/use-media';

/**
 * For a pop-up's `onOpenAutoFocus`: start in its search field, not on the first ⓘ (which would open the help).
 * With a finger, on the pop-up itself, so the keyboard doesn't cover it before it's wanted.
 */
export function focusSearch(e: Event) {
  e.preventDefault();
  const popup = e.currentTarget as HTMLElement;
  const search = window.matchMedia(TOUCH_QUERY).matches ? null : popup.querySelector<HTMLElement>('input[type=search]');
  (search ?? popup).focus();
}
