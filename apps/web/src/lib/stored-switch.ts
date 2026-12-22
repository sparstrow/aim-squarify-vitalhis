import { useCallback, useState } from 'react';

/**
 * An on/off display choice kept in this browser, so it is the same the next time the page opens
 * (a view preference only: never data). `defaultOn` is used until the user flips it once.
 */
export function useStoredSwitch(key: string, defaultOn = false): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === '1' ? true : raw === '0' ? false : defaultOn;
    } catch {
      return defaultOn;
    }
  });
  const set = useCallback(
    (v: boolean) => {
      setOn(v);
      try {
        localStorage.setItem(key, v ? '1' : '0');
      } catch {
        // Ignore storage errors in restricted browser contexts.
      }
    },
    [key],
  );
  return [on, set];
}
