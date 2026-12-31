import { useQuery } from '@tanstack/react-query';
import { DEFAULT_NAME_RULES, type ClinicSettings, type NameRules } from '@vitalhis/shared';
import { api } from '@/lib/api';

export const clinicSettingsKey = ['clinic-settings'] as const;

/** The clinic's feature switches (Settings page). Readable by everyone signed in. */
export function useClinicSettings() {
  return useQuery({ queryKey: clinicSettingsKey, queryFn: () => api<ClinicSettings>('/settings'), staleTime: 5 * 60_000 });
}

/**
 * How the clinic reads Clockify service and status names (Settings → Name rules). The defaults stand in
 * until settings load, so a check never waits; the server applies the saved rules either way.
 */
export function useNameRules(): NameRules {
  return useClinicSettings().data?.nameRules ?? DEFAULT_NAME_RULES;
}
