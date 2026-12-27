import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { Notification, NotificationsResponse, NotificationsSummary, NotificationStatus, NotOfferedAction, ServiceReviewAction } from '@vitalhis/shared';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useCan } from '@/lib/session';

/** Owners and admins see notifications about the profiles they can read. */
export function useCanSeeNotifications(): boolean {
  const clients = useCan('clients.read');
  const staff = useCan('staff.read');
  return clients || staff;
}

/** The bell's count, refreshed every minute and after any change here. */
export function useNotificationsSummary(enabled: boolean) {
  return useQuery({
    queryKey: ['notifications', 'summary'],
    queryFn: () => api<NotificationsSummary>('/notifications/summary'),
    enabled,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

/** Open or closed (history) notifications. Lists names, so each fetch is audited. */
export function useNotifications(status: NotificationStatus, enabled = true) {
  return useQuery({
    queryKey: ['notifications', 'list', status],
    queryFn: () => api<NotificationsResponse>('/notifications/query', { method: 'POST', body: { status } }),
    enabled,
    staleTime: 15_000,
  });
}

/** Refresh everything a notification change can affect: counts, lists, and the profiles. */
function useRefresh() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    void queryClient.invalidateQueries({ queryKey: ['clients'] });
    void queryClient.invalidateQueries({ queryKey: ['staff'] });
  };
}

/** Close a notification for me (the X). It moves to my history. */
export function useDismissNotification() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: string) => api(`/notifications/${id}/dismiss`, { method: 'POST' }),
    onSuccess: () => {
      refresh();
      toast.success('Notification closed. It’s in History.');
    },
    onError: (err) => toast.error(err.message),
  });
}

/** Remove or Keep the service a review notification is about. */
export function useReviewFromNotification() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ n, action }: { n: Notification; action: ServiceReviewAction['action'] }) =>
      api(`/${n.subject.type === 'client' ? 'clients' : 'staff'}/${n.subject.id}/services/${n.service!.id}/review`, { method: 'POST', body: { action } }),
    onSuccess: (_d, { n, action }) => {
      refresh();
      toast.success(action === 'remove' ? `Removed ${n.service!.name} from ${n.subject.name}` : `Kept ${n.service!.name} on ${n.subject.name}`);
    },
    onError: (err) => toast.error(err.message),
  });
}

/** Add the service to the therapist's list, or ignore those sessions as a one-off. */
export function useNotOfferedAction() {
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ n, action }: { n: Notification; action: NotOfferedAction['action'] }) =>
      api(`/staff/${n.subject.id}/services/${n.service!.id}/not-offered`, { method: 'POST', body: { action } }),
    onSuccess: (_d, { n, action }) => {
      refresh();
      if (action === 'add') for (const queryKey of [['appointments'], ['appointment-services'], ['standing-sessions'], ['agreed-schedule'], ['draft-week'], ['staff-availability']]) void queryClient.invalidateQueries({ queryKey });
      toast.success(action === 'add' ? `Added ${n.service!.name} to ${n.subject.name}` : 'Ignored as a one-off');
    },
    onError: (err) => toast.error(err.message),
  });
}

/** The headline and the problem, in plain words. */
export function describeNotification(n: Notification): { title: string; problem: string } {
  if (n.kind === 'service_resume') {
    const day = n.resumeOn ? formatDate(`${n.resumeOn}T12:00:00`) : 'soon';
    return {
      title: `${n.service!.name} is due back ${day}`,
      problem: `${n.service!.name} is on hold and the family expects to restart on ${day}. Confirm with them that they’re ready, then click Resume service and set the first day back so sessions are made again. If the date changed, use Change dates on the client’s services.`,
    };
  }
  if (n.kind === 'service_not_offered') {
    const many = (n.notOffered?.sessions ?? 1) !== 1;
    return {
      title: `${n.subject.name} was booked for ${n.service!.name}`,
      problem: `${many ? 'Sessions were' : 'A session was'} booked for ${n.service!.name}, which isn’t on their services for ${many ? 'those days' : 'that day'}. Add it if they offer it now, or Ignore it if this was a one-off. If it was coverage, set its Session type to Coverage and this closes by itself. If the session is under the wrong service, correct it and this closes too.`,
    };
  }
  if (n.kind === 'client_left') {
    const day = n.left ? formatDate(`${n.left.lastDay}T12:00:00`) : 'their last day';
    return {
      title: `${n.subject.name} has stopped service`,
      problem: `Their last day was ${day}, so the app set their status to Stopped service. If they’re continuing after all, change their status and last day on their profile.`,
    };
  }
  if (n.kind === 'staff_left') {
    const day = n.left ? formatDate(`${n.left.lastDay}T12:00:00`) : 'their last day';
    return {
      title: `${n.subject.name} has left`,
      problem: `Their last day was ${day}, so the app set them to inactive${n.left?.account === 'turned_off' ? ' and turned their app account off' : ''}. If they’re staying after all, change the last day on their profile and turn them back on.`,
    };
  }
  const who = n.subject.type === 'client' ? 'client' : 'staff member';
  return {
    title: `${n.service!.name} needs review`,
    problem: `Clockify sessions added ${n.service!.name} to this ${who}, but no session uses it any more. A session was probably logged under the wrong service and then corrected or deleted in Clockify. Remove it if it was a mistake, or Keep it if they really ${n.subject.type === 'client' ? 'take' : 'offer'} it.`,
  };
}
