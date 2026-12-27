import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PHONE_ALERT_PERMISSIONS, type PushStatus } from '@vitalhis/shared';
import { api, ApiRequestError } from '@/lib/api';
import { useCanAny, useSession } from '@/lib/session';

export type ChatAlertsState = 'loading' | 'unavailable' | 'unsupported' | 'install' | 'blocked' | 'off' | 'on';

export interface UseChatAlertsResult {
  state: ChatAlertsState;
  turnOn: () => Promise<void>;
  turnOff: () => Promise<void>;
  busy: boolean;
  error: string | null;
}

const SW_PATH = '/sw.js';

export const chatAlertsConfigKey = ['chat-alerts', 'config'] as const;
const chatAlertsDeviceKey = (userId: string | undefined, publicKey: string | null | undefined) =>
  ['chat-alerts', 'device', userId ?? null, publicKey ?? null] as const;

function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (/iPad|iPhone|iPod/.test(navigator.userAgent)) return true;
  // iPadOS 13+ reports MacIntel with multi-touch.
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function currentPermission(): NotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'default';
  return Notification.permission;
}

function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string | null {
  if (!buf) return null;
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sameKey(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a) return false;
  const view = new Uint8Array(a);
  if (view.length !== b.length) return false;
  for (let i = 0; i < view.length; i++) {
    if (view[i] !== b[i]) return false;
  }
  return true;
}

function isOurServiceWorker(reg: ServiceWorkerRegistration): boolean {
  const scriptUrl = (reg.active ?? reg.waiting ?? reg.installing)?.scriptURL;
  if (!scriptUrl) return false;
  try {
    return new URL(scriptUrl).pathname === SW_PATH;
  } catch {
    return false;
  }
}

async function getExistingRegistration(): Promise<ServiceWorkerRegistration | null> {
  const registrations = await navigator.serviceWorker.getRegistrations();
  return registrations.find(isOurServiceWorker) ?? null;
}

async function waitForActive(reg: ServiceWorkerRegistration): Promise<ServiceWorkerRegistration> {
  if (reg.active) return reg;
  const worker = reg.installing ?? reg.waiting;
  if (!worker) return navigator.serviceWorker.ready;
  await new Promise<void>((resolve, reject) => {
    const onState = () => {
      if (worker.state === 'activated') {
        worker.removeEventListener('statechange', onState);
        resolve();
      } else if (worker.state === 'redundant') {
        worker.removeEventListener('statechange', onState);
        reject(new Error('Couldn’t start phone alerts on this device. Reload the page and try again.'));
      }
    };
    worker.addEventListener('statechange', onState);
    onState();
  });
  return reg;
}

async function checkDeviceSubscription(publicKey: string): Promise<boolean> {
  const existing = await getExistingRegistration();
  if (!existing) return false;

  // Already registered: refresh registration without ever registering on first visit.
  const reg = await waitForActive(await navigator.serviceWorker.register(SW_PATH, { scope: '/' }));
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return false;

  const expectedKey = urlBase64ToUint8Array(publicKey);
  if (!sameKey(sub.options.applicationServerKey, expectedKey)) {
    await sub.unsubscribe().catch(() => {});
    return false;
  }

  const { mine } = await api<{ mine: boolean }>('/chats/alerts/check', { method: 'POST', body: { endpoint: sub.endpoint } });
  if (!mine) {
    await sub.unsubscribe().catch(() => {});
    return false;
  }
  return true;
}

async function deviceSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const reg = await getExistingRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

/** On signing in: alerts someone else left on in this browser stop. */
export async function dropOthersAlerts(): Promise<void> {
  const sub = await deviceSubscription();
  if (!sub) return;
  const { mine } = await api<{ mine: boolean }>('/chats/alerts/check', { method: 'POST', body: { endpoint: sub.endpoint } });
  if (!mine) await sub.unsubscribe();
}

/** On pressing Sign out, while still signed in. The automatic sign-out leaves alerts on: that's when they're needed. */
export async function stopAlertsHere(): Promise<void> {
  const sub = await deviceSubscription();
  if (!sub) return;
  await api('/chats/alerts/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}

function subscriptionKeys(sub: PushSubscription): { p256dh: string; auth: string } {
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh ?? arrayBufferToBase64Url(sub.getKey('p256dh'));
  const auth = json.keys?.auth ?? arrayBufferToBase64Url(sub.getKey('auth'));
  if (!p256dh || !auth) throw new Error('This browser didn’t provide alert keys. Try again or use another browser.');
  return { p256dh, auth };
}

function describeError(err: unknown): string {
  if (err instanceof ApiRequestError) return err.message;
  if (err instanceof DOMException && err.name === 'AbortError') {
    return 'This browser couldn’t reach its alert service. Check your connection or browser settings and try again.';
  }
  // Only our own plain messages: the browser's (TypeError, DOMException) are technical.
  if (err instanceof Error && err.name === 'Error' && err.message) return err.message;
  return 'Couldn’t change alerts on this device. Check your connection, reload VitalHIS and try again.';
}

/**
 * Phone and browser alerts on this device: Team chat, and one's own notifications. Never registers `/sw.js` until the user
 * turns alerts on, or if it is already registered from an earlier session.
 */
export function useChatAlerts(): UseChatAlertsResult {
  const queryClient = useQueryClient();
  const session = useSession();
  const allowed = useCanAny(PHONE_ALERT_PERMISSIONS);
  const userId = session.data?.user.id;

  const [permission, setPermission] = useState<NotificationPermission>(currentPermission);
  const [requesting, setRequesting] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  // Reflect permission changes made in browser settings while this tab is open.
  useEffect(() => {
    if (!isPushSupported()) return;
    const sync = () => setPermission(currentPermission());
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);

    let status: PermissionStatus | null = null;
    let active = true;
    navigator.permissions
      ?.query({ name: 'notifications' })
      .then((s) => {
        if (!active) return;
        status = s;
        s.addEventListener('change', sync);
      })
      .catch(() => {});

    return () => {
      active = false;
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
      status?.removeEventListener('change', sync);
    };
  }, []);

  const configQuery = useQuery({
    queryKey: chatAlertsConfigKey,
    queryFn: () => api<PushStatus>('/chats/alerts'),
    enabled: allowed,
    staleTime: 5 * 60_000,
  });

  const publicKey = configQuery.data?.publicKey ?? null;
  const needsInstall = isIosDevice() && !isStandalone();
  const supported = !needsInstall && isPushSupported();
  const blocked = supported && permission === 'denied';
  const canCheckDevice = Boolean(publicKey) && supported && !blocked;

  const deviceQuery = useQuery({
    queryKey: chatAlertsDeviceKey(userId, publicKey),
    queryFn: () => checkDeviceSubscription(publicKey!),
    enabled: canCheckDevice,
    staleTime: 60_000,
    retry: false,
  });

  const turnOnMutation = useMutation({
    mutationFn: async (key: string) => {
      const reg = await waitForActive(await navigator.serviceWorker.register(SW_PATH, { scope: '/' }));
      const appKey = urlBase64ToUint8Array(key);

      let sub = await reg.pushManager.getSubscription();
      let created = false;
      if (sub && !sameKey(sub.options.applicationServerKey, appKey)) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }
      if (!sub) {
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
        created = true;
      }

      try {
        await api('/chats/alerts/subscribe', {
          method: 'POST',
          body: { endpoint: sub.endpoint, keys: subscriptionKeys(sub) },
        });
      } catch (err) {
        if (created) await sub.unsubscribe().catch(() => {});
        throw err;
      }
    },
    onSuccess: (_data, key) => {
      queryClient.setQueryData(chatAlertsDeviceKey(userId, key), true);
    },
    onError: () => {
      setPermission(currentPermission());
    },
  });

  const turnOffMutation = useMutation({
    mutationFn: async () => {
      const reg = await getExistingRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        await api('/chats/alerts/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
        await sub.unsubscribe();
      }
    },
    onSuccess: () => {
      queryClient.setQueryData(chatAlertsDeviceKey(userId, publicKey), false);
    },
  });

  const busy = requesting || turnOnMutation.isPending || turnOffMutation.isPending;

  async function turnOn(): Promise<void> {
    if (busy) return;
    setPermissionError(null);
    turnOnMutation.reset();
    turnOffMutation.reset();

    if (!publicKey) {
      if (configQuery.isError) await configQuery.refetch();
      return;
    }
    if (!supported) return;

    // Ask permission directly inside the click gesture (required by iOS Safari).
    let perm = currentPermission();
    if (perm !== 'granted') {
      setRequesting(true);
      try {
        perm = await Notification.requestPermission();
      } catch (err) {
        setPermissionError(describeError(err));
        return;
      } finally {
        setRequesting(false);
      }
      setPermission(perm);
    }
    if (perm !== 'granted') return;

    try {
      await turnOnMutation.mutateAsync(publicKey);
    } catch {
      // Surfaced via `error`.
    }
  }

  async function turnOff(): Promise<void> {
    if (busy) return;
    setPermissionError(null);
    turnOnMutation.reset();
    turnOffMutation.reset();

    try {
      await turnOffMutation.mutateAsync();
    } catch {
      // Surfaced via `error`.
    }
  }

  let state: ChatAlertsState;
  if (session.isPending) {
    state = 'loading';
  } else if (!allowed) {
    state = 'unavailable';
  } else if (configQuery.isPending) {
    state = 'loading';
  } else if (configQuery.isError) {
    state = 'off';
  } else if (publicKey === null) {
    state = 'unavailable';
  } else if (needsInstall) {
    state = 'install';
  } else if (!supported) {
    state = 'unsupported';
  } else if (blocked) {
    state = 'blocked';
  } else if (deviceQuery.isPending) {
    state = 'loading';
  } else {
    state = deviceQuery.data ? 'on' : 'off';
  }

  const rawError =
    permissionError ??
    (turnOnMutation.isError ? describeError(turnOnMutation.error) : null) ??
    (turnOffMutation.isError ? describeError(turnOffMutation.error) : null) ??
    (configQuery.isError ? describeError(configQuery.error) : null) ??
    (deviceQuery.isError ? describeError(deviceQuery.error) : null);

  return { state, turnOn, turnOff, busy, error: rawError };
}
