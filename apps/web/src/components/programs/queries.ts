import { useQuery } from '@tanstack/react-query';
import type {
  ProgramClientServices,
  ProgramDetail,
  ProgramListResponse,
  ProgramOptions,
} from '@vitalhis/shared';
import { api } from '@/lib/api';

export const programsListKey = ['programs'] as const;
export const programDetailKey = (programId: string) => ['programs', 'detail', programId] as const;
export const programOptionsKey = ['programs', 'options'] as const;
export const programClientServicesKey = (clientId: string) => ['programs', 'client-services', clientId] as const;

export function useProgramsList(enabled: boolean) {
  return useQuery({
    queryKey: programsListKey,
    queryFn: () => api<ProgramListResponse>('/programs'),
    enabled,
  });
}

export function useProgramDetail(programId: string, enabled: boolean) {
  return useQuery({
    queryKey: programDetailKey(programId),
    queryFn: () => api<ProgramDetail>(`/programs/${encodeURIComponent(programId)}`),
    enabled: enabled && !!programId,
  });
}

/** A weekly group's dates before this week, newest first. */
export function useEarlierDates(programId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...programDetailKey(programId), 'earlier'],
    queryFn: () => api<ProgramDetail>(`/programs/${encodeURIComponent(programId)}?earlier=true`),
    enabled,
  });
}

export function useProgramOptions(enabled: boolean) {
  return useQuery({
    queryKey: programOptionsKey,
    queryFn: () => api<ProgramOptions>('/programs/options'),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useProgramClientServices(clientId: string, enabled: boolean) {
  return useQuery({
    queryKey: programClientServicesKey(clientId),
    queryFn: () => api<ProgramClientServices>(`/programs/options/clients/${encodeURIComponent(clientId)}/services`),
    enabled: enabled && !!clientId,
    staleTime: 5 * 60_000,
  });
}
