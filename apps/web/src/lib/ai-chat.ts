import { useQuery } from '@tanstack/react-query';
import type { AiChatStatus } from '@vitalhis/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';

export const aiChatKey = ['ai-chat'] as const;

/** Whether Ask VitalHIS is on, set up, and how many questions are left today. */
export function useAiChatStatus() {
  const allowed = useCan('ai_chat.use');
  return useQuery({ queryKey: aiChatKey, queryFn: () => api<AiChatStatus>('/ai-chat'), enabled: allowed, staleTime: 5 * 60_000 });
}
