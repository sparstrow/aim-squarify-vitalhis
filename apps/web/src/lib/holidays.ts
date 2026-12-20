import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AppointmentBulkResult,
  AppointmentBulkUpdate,
  HolidayInput,
  HolidayList,
  HolidaySessions,
} from '@vitalhis/shared';
import { api } from '@/lib/api';

export const holidaysKey = ['holidays'] as const;

/** Days, or part of a day, the clinic or a location is closed (Settings → Holidays). */
export function useHolidays(enabled = true) {
  return useQuery({
    queryKey: holidaysKey,
    queryFn: () => api<HolidayList>('/holidays'),
    enabled,
  });
}

function useInvalidateScheduling() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['calendar'] });
    void queryClient.invalidateQueries({ queryKey: ['draft-week'] });
    void queryClient.invalidateQueries({ queryKey: ['staff-availability'] });
    void queryClient.invalidateQueries({ queryKey: ['slot-finder'] });
    void queryClient.invalidateQueries({ queryKey: ['cover'] });
  };
}

export function useSaveHoliday() {
  const queryClient = useQueryClient();
  const invalidateScheduling = useInvalidateScheduling();
  return useMutation({
    mutationFn: ({ id, body }: { id: string | null; body: HolidayInput }) =>
      api<HolidayList>(id ? `/holidays/${id}` : '/holidays', { method: id ? 'PUT' : 'POST', body }),
    onSuccess: (next) => {
      queryClient.setQueryData(holidaysKey, next);
      invalidateScheduling();
    },
  });
}

export function useDeleteHoliday() {
  const queryClient = useQueryClient();
  const invalidateScheduling = useInvalidateScheduling();
  return useMutation({
    mutationFn: (id: string) => api<HolidayList>(`/holidays/${id}`, { method: 'DELETE' }),
    onSuccess: (next) => {
      queryClient.setQueryData(holidaysKey, next);
      invalidateScheduling();
    },
  });
}

/** Looks up sessions still booked on a holiday's next day, then marks them with the holiday status. */
export function useMarkHolidaySessions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }): Promise<{ total: number; result: AppointmentBulkResult | null }> => {
      const sessions = await api<HolidaySessions>(`/holidays/${id}/sessions`);
      if (!sessions.ids.length) return { total: 0, result: null };
      const body: AppointmentBulkUpdate = { ids: sessions.ids, changes: { status } };
      const result = await api<AppointmentBulkResult>('/appointments/bulk-update', { method: 'POST', body });
      return { total: sessions.ids.length, result };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: holidaysKey });
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      void queryClient.invalidateQueries({ queryKey: ['calendar'] });
    },
  });
}
