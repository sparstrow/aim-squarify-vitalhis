import { useEffect } from 'react';

const APP_NAME = 'VitalHIS';

/**
 * Names the browser tab after what is on screen, and goes back to the app name on leaving.
 * Profiles pass the person's name, so it also shows in this device's browser history.
 * Call it once per screen: a parent's call would override its child's.
 */
export function useTabTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} · ${APP_NAME}`;
    return () => {
      document.title = APP_NAME;
    };
  }, [title]);
}
