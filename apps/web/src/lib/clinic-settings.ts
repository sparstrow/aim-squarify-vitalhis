import { useQuery } from '@tanstack/react-query';
import type { ClinicSettings } from '@vitalhis/shared';
import { api } from '@/lib/api';

export const clinicSettingsKey = ['clinic-settings'] as const;

/** The clinic's feature switches (Settings page). Readable by everyone signed in. */
export function useClinicSettings() {
  return useQuery({ queryKey: clinicSettingsKey, queryFn: () => api<ClinicSettings>('/settings'), staleTime: 5 * 60_000 });
}
