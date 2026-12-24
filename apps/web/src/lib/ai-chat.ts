import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { AI_CHAT_MAX_MESSAGES, type AiChatAnswer, type AiChatAsk, type AiChatStatus, type ChatRecord } from '@vitalhis/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { randomId } from '@/lib/utils';

export const aiChatKey = ['ai-chat'] as const;

/** Whether Ask VitalHIS is on, set up, and how many questions are left today. */
export function useAiChatStatus() {
  const allowed = useCan('ai_chat.use');
  return useQuery({ queryKey: aiChatKey, queryFn: () => api<AiChatStatus>('/ai-chat'), enabled: allowed, staleTime: 5 * 60_000 });
}

/** The person can ask: their role may, the clinic switched it on, and a provider is set up. */
export function useCanAsk(): boolean {
  const s = useAiChatStatus().data;
  return !!s?.enabled && s.configured;
}

/** A Team chat message being asked about: who wrote it, and what it says (its cards written out). */
export interface AskAbout {
  from: string;
  text: string;
}
/** `records`: appointments, clients and staff shared with the question. */
export type AskMessage = { role: 'user'; text: string; about?: AskAbout; records?: ChatRecord[] } | ({ role: 'assistant'; text: string } & Pick<AiChatAnswer, 'sources' | 'syncedAt'>);

interface AskState {
  messages: AskMessage[];
  /** For the next question. */
  about: AskAbout | null;
  /** The same: shared, not sent yet. */
  records: ChatRecord[];
  pending: boolean;
  error: string | null;
  /** Which question is being answered. */
  run: string | null;
}
const EMPTY: AskState = { messages: [], about: null, records: [], pending: false, error: null, run: null };
const conversationKey = ['ai-conversation'] as const;

/**
 * The conversation with the AI, one for the sidebar panel and Team chat. It lives in the query cache: in
 * memory only, and gone on reload and sign-out.
 */
export function useAsk() {
  const queryClient = useQueryClient();
  const status = useAiChatStatus();
  const state = useQuery<AskState>({ queryKey: conversationKey, queryFn: skipToken, gcTime: Infinity }).data ?? EMPTY;
  const remaining = status.data?.remaining ?? 0;
  const blocked = state.pending || remaining === 0;

  const run = async (messages: AskMessage[]) => {
    const id = randomId();
    queryClient.setQueryData<AskState>(conversationKey, { messages, about: null, records: [], pending: true, error: null, run: id });
    const mine = () => queryClient.getQueryData<AskState>(conversationKey)?.run === id;
    // Not after signing out, or after starting over while it was thinking.
    const finish = (fn: (s: AskState) => AskState) => queryClient.setQueryData<AskState>(conversationKey, (s) => (s?.run === id ? fn(s) : s));
    try {
      const a = await api<AiChatAnswer>('/ai-chat', {
        method: 'POST',
        // Questions and answers alternate, so an odd count from the end starts on a question.
        body: {
          messages: messages.slice(-AI_CHAT_MAX_MESSAGES).map((m) =>
            m.role === 'user'
              ? {
                  role: m.role,
                  text: m.text,
                  ...(m.about ? { about: `${m.about.from} wrote:\n${m.about.text}` } : {}),
                  // Ids only: the server reads each one as it is now.
                  ...(m.records ? { records: m.records.map(({ type, id }) => ({ type, id })) } : {}),
                }
              : { role: m.role, text: m.text },
          ),
        } satisfies AiChatAsk,
      });
      finish((s) => ({ ...s, pending: false, messages: [...messages, { role: 'assistant', text: a.answer, sources: a.sources, syncedAt: a.syncedAt }] }));
      if (mine()) queryClient.setQueryData<AiChatStatus>(aiChatKey, (s) => s && { ...s, remaining: a.remaining });
    } catch (e) {
      finish((s) => ({ ...s, pending: false, error: (e as Error).message }));
      void queryClient.invalidateQueries({ queryKey: aiChatKey });
    }
  };

  // Read now, not when this was drawn: a second press before the screen catches up doesn't ask twice.
  const busy = () => remaining === 0 || !!queryClient.getQueryData<AskState>(conversationKey)?.pending;

  return {
    ...state,
    remaining,
    known: !!status.data,
    blocked,
    send: (question: string): boolean => {
      const text = question.trim();
      if ((!text && !state.records.length) || busy()) return false;
      // A question that failed is replaced, so two never go out in a row.
      const before = state.messages.at(-1)?.role === 'user' ? state.messages.slice(0, -1) : state.messages;
      void run([...before, { role: 'user', text, ...(state.about ? { about: state.about } : {}), ...(state.records.length ? { records: state.records } : {}) }]);
      return true;
    },
    retry: () => {
      if (!busy()) void run(state.messages);
    },
    setAbout: (about: AskAbout | null) => queryClient.setQueryData<AskState>(conversationKey, (s) => ({ ...(s ?? EMPTY), about })),
    setRecords: (fn: (records: ChatRecord[]) => ChatRecord[]) => queryClient.setQueryData<AskState>(conversationKey, (s) => ({ ...(s ?? EMPTY), records: fn(s?.records ?? []) })),
    clear: () => queryClient.setQueryData<AskState>(conversationKey, EMPTY),
  };
}
