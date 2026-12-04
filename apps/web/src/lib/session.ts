import { queryOptions, useQuery } from '@tanstack/react-query';
import { can, type Permission, type SessionResponse } from '@vitalhis/shared';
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

export function useSession() {
  return useQuery(sessionQuery);
}

/** UI-only check for showing or hiding things. The API enforces the real rule. */
export function useCan(permission: Permission): boolean {
  const { data } = useSession();
  return data ? can(data.user.role, permission) : false;
}

/** Only allow same-app paths as a post-login destination (no open redirects). */
export function safeRedirect(target: string | undefined): string {
  return target && target.startsWith('/') && !target.startsWith('//') ? target : '/';
}
