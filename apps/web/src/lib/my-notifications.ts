import { useEffect } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  PHONE_ALERT_PERMISSIONS,
  TIME_OFF_LABELS,
  type MyNotification,
  type MyNotificationSettingsResponse,
  type MyNotificationSettingsUpdate,
  type MyNotificationsResponse,
  type MyNotificationsSummary,
  type MySessionNotice,
} from '@vitalhis/shared';
import { api } from '@/lib/api';
import { dropOthersAlerts } from '@/lib/chat-alerts';
import { formatDate, formatTimeRange } from '@/lib/format';
import { useCanAny, useSession } from '@/lib/session';

const keys = { all: ['my-notifications'] as const, summary: ['my-notifications', 'summary'] as const, list: ['my-notifications', 'list'] as const, settings: ['my-notifications', 'settings'] as const };

export function useMyNotificationSettings() {
  return useQuery({ queryKey: keys.settings, queryFn: () => api<MyNotificationSettingsResponse>('/my-notifications/settings'), staleTime: 5 * 60_000 });
}

export function useSaveMyNotificationSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: MyNotificationSettingsUpdate) => api<MyNotificationSettingsResponse>('/my-notifications/settings', { method: 'PUT', body }),
    onSuccess: (next) => {
      queryClient.setQueryData(keys.settings, next);
      toast.success('Saved');
    },
    onError: (e) => toast.error(e.message),
  });
}

/** Someone linked to a staff member has sessions, time off and hours to hear about. */
export const useHasMyNotifications = (): boolean => useMyNotificationSettings().data?.linked ?? false;

/** Unread, refreshed every minute like the clinic's. */
export function useMyUnread(enabled: boolean): number {
  const { data } = useQuery({ queryKey: keys.summary, queryFn: () => api<MyNotificationsSummary>('/my-notifications/summary'), enabled, refetchInterval: 60_000, staleTime: 30_000 });
  return enabled ? (data?.unread ?? 0) : 0;
}

/** Names clients, so each fetch is audited. */
export function useMyNotifications(enabled: boolean) {
  return useQuery({ queryKey: keys.list, queryFn: () => api<MyNotificationsResponse>('/my-notifications'), enabled, staleTime: 15_000 });
}

/** Mark some as read, or all of them. */
export function useReadMine() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) => api('/my-notifications/read', { method: 'POST', body: ids ? { ids } : {} }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.summary });
      void queryClient.invalidateQueries({ queryKey: keys.list });
    },
    onError: (e) => toast.error(e.message),
  });
}

/** Used once, by the app shell: taps on a phone alert while the app is open, and alerts someone else left on here. */
export function usePhoneAlertTaps() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useSession().data?.user.id;
  const allowed = useCanAny(PHONE_ALERT_PERMISSIONS);
  useEffect(() => {
    if (!me || !allowed) return;
    void dropOthersAlerts().catch(() => {});
    const onAlert = (e: MessageEvent<{ type?: string; chatId?: string }>) => {
      if (e.data?.type === 'open-chat') void navigate({ to: '/chat', search: e.data.chatId ? { chat: e.data.chatId } : {} });
      if (e.data?.type === 'open-notifications') {
        void queryClient.invalidateQueries({ queryKey: keys.all });
        void navigate({ to: '/notifications', search: { tab: 'mine' } });
      }
    };
    navigator.serviceWorker?.addEventListener('message', onAlert);
    return () => navigator.serviceWorker?.removeEventListener('message', onAlert);
  }, [me, allowed, navigate, queryClient]);
}

// ─── Words ───

const day = (iso: string) => formatDate(`${iso}T12:00:00`);
const dates = (from: string, to: string) => (from === to ? day(from) : `${day(from)} to ${day(to)}`);
const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

/** The headline, and a line about it when there are no sessions to list. */
export function describeMine(n: MyNotification): { title: string; text: string | null } {
  if (n.timeOff) {
    const t = n.timeOff;
    const title = {
      approved: 'Your time off was approved',
      declined: 'Your time off was declined',
      reopened: 'Your time off is waiting for approval again',
      added: t.status === 'pending' ? 'Time off was entered for you, waiting for approval' : 'Time off was added for you',
      changed: t.status === 'pending' ? 'Your time off was changed and is waiting for approval' : 'Your time off was changed',
      removed: 'Your time off was removed',
    }[t.action];
    return { title, text: `${TIME_OFF_LABELS[t.kind]}, ${dates(t.startsOn, t.endsOn)}` };
  }
  if (n.hours) {
    const h = n.hours;
    const title = { approved: 'Your new hours were approved', declined: 'Your new hours were declined', changed: 'Your weekly hours were changed' }[h.action];
    return { title, text: h.startsOn ? (h.endsOn ? dates(h.startsOn, h.endsOn) : `From ${day(h.startsOn)}`) : h.endsOn ? `Until ${day(h.endsOn)}` : null };
  }
  const title = {
    session_booked: count(n.total, 'New session', 'new sessions'),
    session_changed: count(n.total, 'Session changed', 'sessions changed'),
    session_cancelled: count(n.total, 'Session cancelled', 'sessions cancelled'),
    time_off: '',
    hours: '',
  }[n.kind];
  return { title, text: null };
}

type Place = Pick<MySessionNotice, 'start' | 'end' | 'location' | 'room' | 'client' | 'service'>;
export const sessionWhen = (p: Place) => `${formatDate(p.start)}, ${formatTimeRange(p.start, p.end)}`;
export const sessionWhere = (p: Place) => [p.location, p.room].filter(Boolean).join(', ');

/** What a changed session was, naming only what is different. */
export function sessionWas(s: MySessionNotice): string | null {
  if (!s.was) return null;
  const parts = [
    ...(s.was.start !== s.start || s.was.end !== s.end ? [sessionWhen(s.was)] : []),
    ...(sessionWhere(s.was) !== sessionWhere(s) ? [sessionWhere(s.was) || 'no place set'] : []),
    ...(s.was.client !== s.client ? [s.was.client ?? 'no client'] : []),
    ...(s.was.service !== s.service ? [s.was.service ?? 'no service'] : []),
  ];
  return parts.length ? `Was ${parts.join(' · ')}` : null;
}
