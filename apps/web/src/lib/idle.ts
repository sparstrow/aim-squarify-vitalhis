import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { sessionQuery } from './session';

const ACTIVITY_KEY = 'vitalhis.lastActivity';
const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
const WARN_BEFORE_MS = 60_000;
const HEARTBEAT_MS = 5 * 60_000;
/** How long the last look at the server may take before signing out anyway. */
const CHECK_TIMEOUT_MS = 10_000;

/**
 * Automatic logoff (HIPAA). Signs the user out after `timeoutSeconds` without
 * input, so PHI doesn't stay on an unattended screen, warning a minute before.
 * Activity is shared across tabs through localStorage. While the user is active
 * it pings the server so the server-side idle timer stays in step.
 *
 * The limit is a clinic setting, so it can change while a tab is open: each ping brings the
 * current one, and it is asked for once more before signing out. `null` = off: only pings then, so a
 * screen left open still closes when the account is turned off or the clinic sets a limit again.
 */
export function useIdleLogout(timeoutSeconds: number | null, onTimeout: (reason: 'idle' | 'expired') => void) {
  const queryClient = useQueryClient();
  const onTimeoutRef = useRef(onTimeout);
  onTimeoutRef.current = onTimeout;

  const doneRef = useRef(false);

  // Opening the app is activity; the limit changing isn't.
  useEffect(() => {
    doneRef.current = false;
    localStorage.setItem(ACTIVITY_KEY, String(Date.now()));
    return () => {
      doneRef.current = true;
    };
  }, []);

  useEffect(() => {
    const timeoutMs = timeoutSeconds === null ? null : timeoutSeconds * 1000;
    const heartbeatMs = timeoutMs === null ? HEARTBEAT_MS : Math.min(HEARTBEAT_MS, timeoutMs / 3);
    let lastWrite = 0;
    let lastPing = Date.now();
    let warningId: string | number | null = null;
    let checking = false;

    const lastActivity = () => Number(localStorage.getItem(ACTIVITY_KEY)) || Date.now();
    const markActive = () => {
      const now = Date.now();
      if (now - lastWrite < 1000) return;
      lastWrite = now;
      localStorage.setItem(ACTIVITY_KEY, String(now));
      if (warningId !== null) {
        toast.dismiss(warningId);
        warningId = null;
      }
    };
    /** The session as the server has it now (null = ended), kept for the whole app. */
    const refresh = () => queryClient.fetchQuery({ ...sessionQuery, staleTime: 0 });
    /** Once: asking the server can answer after this effect has started again. */
    const signOut = () => {
      if (doneRef.current) return;
      doneRef.current = true;
      onTimeoutRef.current(timeoutMs === null ? 'expired' : 'idle');
    };

    const tick = () => {
      const now = Date.now();
      const idleFor = now - lastActivity();
      if (timeoutMs !== null && idleFor >= timeoutMs) {
        if (checking) return;
        checking = true;
        const tooLong = new Promise<never>((_, reject) => setTimeout(reject, CHECK_TIMEOUT_MS));
        Promise.race([refresh(), tooLong])
          // A changed limit starts this effect again, with the new one.
          .then((s) => (!s || s.idleTimeoutSeconds === timeoutSeconds) && signOut(), signOut)
          .finally(() => (checking = false));
        return;
      }
      if (timeoutMs !== null && idleFor >= timeoutMs - WARN_BEFORE_MS && warningId === null) {
        warningId = toast.warning('You’ll be signed out in 1 minute because of inactivity.', {
          duration: WARN_BEFORE_MS,
          action: { label: 'Stay signed in', onClick: () => { lastWrite = 0; markActive(); } },
        });
      }
      if ((timeoutMs === null || idleFor < heartbeatMs) && now - lastPing >= heartbeatMs) {
        lastPing = now;
        refresh().then((s) => !s && signOut(), () => {});
      }
    };

    EVENTS.forEach((e) => window.addEventListener(e, markActive, { passive: true }));
    const id = window.setInterval(tick, 5_000);
    return () => {
      EVENTS.forEach((e) => window.removeEventListener(e, markActive));
      window.clearInterval(id);
      if (warningId !== null) toast.dismiss(warningId);
    };
  }, [timeoutSeconds, queryClient]);
}
