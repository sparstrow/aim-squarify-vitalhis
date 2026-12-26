import { queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { allowedTo, can, canAll, type Permission, type SessionResponse } from '@vitalhis/shared';
import { api, ApiRequestError } from './api';

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: async (): Promise<SessionResponse | null> => {
    try {
      return await api<SessionResponse>('/auth/session');
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) return null;
      throw err;
    }
  },
  staleTime: 5 * 60_000,
  retry: false,
});

/**
 * At the sign-in page, however one got there, and when someone signs in: nothing the last person loaded
 * stays in memory for the next one.
 */
export function forgetEverything(queryClient: QueryClient) {
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== sessionQuery.queryKey[0] });
}

export function useSession() {
  return useQuery(sessionQuery);
}

/** Change your own name. It shows everywhere right away. */
export function useChangeOwnName(onDone: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api<SessionResponse>('/auth/name', { method: 'PUT', body: { name } }),
    onSuccess: (session) => {
      queryClient.setQueryData(sessionQuery.queryKey, session);
      for (const queryKey of [['users'], ['staff'], ['chats']]) void queryClient.invalidateQueries({ queryKey });
      onDone();
    },
  });
}

/** UI-only check for showing or hiding things. The API enforces the real rule. */
export function useCan(permission: Permission): boolean {
  const { data } = useSession();
  return data ? can(data.user.permissions, permission) : false;
}

/** True if they see only their own sessions (a therapist's account): their calendar is one person's schedule. */
export function useOwnSessionsOnly(): boolean {
  const { data } = useSession();
  return data ? ownSessionsOnly(data.user.permissions) : false;
}
export const ownSessionsOnly = (permissions: readonly Permission[]) => can(permissions, 'appointments.read_own') && !can(permissions, 'appointments.read');

/** True if the signed-in user holds every one of the permissions. */
export function useCanAll(permissions: readonly Permission[]): boolean {
  const { data } = useSession();
  return data ? canAll(data.user.permissions, permissions) : false;
}

/** True if the signed-in user holds any of the permissions. */
export function useCanAny(permissions: readonly Permission[]): boolean {
  const { data } = useSession();
  return data ? allowedTo(data.user.permissions, permissions) : false;
}

/** Only allow same-app paths as a post-login destination (no open redirects). */
export function safeRedirect(target: string | undefined): string {
  return target && target.startsWith('/') && !target.startsWith('//') ? target : '/';
}
