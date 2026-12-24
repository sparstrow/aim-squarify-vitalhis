import { useQuery } from '@tanstack/react-query';
import type {
  CreateOptions,
  EditOptions,
  ProgramClientServices,
  ProgramDetail,
  ProgramListResponse,
  ProgramOptions,
} from '@vitalhis/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';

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

/**
 * Clockify tags for the program's optional tag picker. Reuses the appointment booking options
 * endpoints; gracefully returns an empty list if the user lacks appointments.create or Clockify
 * isn't connected.
 */
export function useProgramTags(enabled: boolean) {
  const canCreate = useCan('appointments.create');
  const createOpts = useQuery({
    queryKey: ['appointment-create-options'],
    queryFn: () => api<CreateOptions>('/appointments/create-options'),
    enabled: enabled && canCreate,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const workspaceId = createOpts.data?.workspaceIds[0] ?? null;
  const editOpts = useQuery({
    queryKey: ['appointment-edit-options', workspaceId],
    queryFn: () => api<EditOptions>(`/appointments/edit-options?workspaceId=${encodeURIComponent(workspaceId!)}`),
    enabled: enabled && canCreate && !!workspaceId,
    staleTime: 5 * 60_000,
    retry: false,
  });

  return {
    tags: editOpts.data?.tags ?? [],
    isLoading: canCreate && (createOpts.isLoading || (!!workspaceId && editOpts.isLoading)),
    unavailable: !canCreate || createOpts.isError || editOpts.isError,
  };
}

export function useProgramClientServices(clientId: string, enabled: boolean) {
  return useQuery({
    queryKey: programClientServicesKey(clientId),
    queryFn: () => api<ProgramClientServices>(`/programs/options/clients/${encodeURIComponent(clientId)}/services`),
    enabled: enabled && !!clientId,
    staleTime: 5 * 60_000,
  });
}
