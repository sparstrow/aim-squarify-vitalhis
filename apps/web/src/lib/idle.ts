import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { api } from './api';

const ACTIVITY_KEY = 'vitalhis.lastActivity';
const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
const WARN_BEFORE_MS = 60_000;
const HEARTBEAT_MS = 5 * 60_000;

/**
 * Automatic logoff (HIPAA). Signs the user out after `timeoutSeconds` without
 * input, so PHI doesn't stay on an unattended screen, warning a minute before.
 * Activity is shared across tabs through localStorage. While the user is active
 * it pings the server so the server-side idle timer stays in step.
 */
export function useIdleLogout(timeoutSeconds: number, onTimeout: () => void) {
  const onTimeoutRef = useRef(onTimeout);
  onTimeoutRef.current = onTimeout;

  useEffect(() => {
    const timeoutMs = timeoutSeconds * 1000;
    let lastWrite = 0;
    let lastPing = Date.now();
    let warningId: string | number | null = null;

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
    markActive();

    const tick = () => {
      const now = Date.now();
      const idleFor = now - lastActivity();
      if (idleFor >= timeoutMs) {
        onTimeoutRef.current();
        return;
      }
      if (idleFor >= timeoutMs - WARN_BEFORE_MS && warningId === null) {
        warningId = toast.warning('You’ll be signed out in 1 minute because of inactivity.', {
          duration: WARN_BEFORE_MS,
          action: { label: 'Stay signed in', onClick: () => { lastWrite = 0; markActive(); } },
        });
      }
      if (idleFor < HEARTBEAT_MS && now - lastPing >= HEARTBEAT_MS) {
        lastPing = now;
        api('/auth/session').catch(() => {});
      }
    };

    EVENTS.forEach((e) => window.addEventListener(e, markActive, { passive: true }));
    const id = window.setInterval(tick, 5_000);
    return () => {
      EVENTS.forEach((e) => window.removeEventListener(e, markActive));
      window.clearInterval(id);
      if (warningId !== null) toast.dismiss(warningId);
    };
  }, [timeoutSeconds]);
}
