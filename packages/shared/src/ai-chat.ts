import { z } from 'zod';
import { CHAT_RECORDS_MAX, chatRecordRefSchema } from './chat.ts';

/**
 * Ask VitalHIS: a read-only AI chat. The server looks things up as the signed-in person, so an
 * answer can only use what they could already open in the app. Conversations live in the browser
 * tab and are sent back with each question; the server stores none of the text.
 */

/** `custom` is any other service with an OpenAI-style API, a self-hosted model included. */
export const AI_PROVIDERS = ['anthropic', 'openai', 'google', 'xai', 'mistral', 'deepseek', 'groq', 'together', 'cohere', 'openrouter', 'custom'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export const AI_PROVIDER_LABELS: Record<AiProvider, string> = {
  anthropic: 'Claude (Anthropic)',
  openai: 'OpenAI',
  google: 'Gemini (Google)',
  xai: 'Grok (xAI)',
  mistral: 'Mistral',
  deepseek: 'DeepSeek',
  groq: 'Groq',
  together: 'Together AI',
  cohere: 'Cohere',
  openrouter: 'OpenRouter',
  custom: 'a custom AI service',
};

export const AI_CHAT_MAX_QUESTION = 1000;
/** Messages sent with a question, the question included. */
export const AI_CHAT_MAX_MESSAGES = 13;
/** A Team chat message, and a line for each record shared in it. */
export const AI_CHAT_MAX_ABOUT = 6000;
const MAX_ANSWER = 12_000;

export const aiChatAskSchema = z
  .object({
    messages: z
      .array(
        z.discriminatedUnion('role', [
          z
            .object({
              role: z.literal('user'),
              /** Empty only when something is shared: then it says what that is. */
              text: z.string().trim().max(AI_CHAT_MAX_QUESTION),
              /** A Team chat message the person chose to ask about, as they see it. */
              about: z.string().trim().min(1).max(AI_CHAT_MAX_ABOUT).optional(),
              /** Appointments, clients and staff shared with the question. Ids only: the server reads them as this person. */
              records: z.array(chatRecordRefSchema).min(1).max(CHAT_RECORDS_MAX).optional(),
            })
            .strict()
            .refine((m) => m.text !== '' || !!m.records, { path: ['text'] }),
          z.object({ role: z.literal('assistant'), text: z.string().min(1).max(MAX_ANSWER) }).strict(),
        ]),
      )
      .min(1)
      .max(AI_CHAT_MAX_MESSAGES),
  })
  .strict()
  .refine((b) => b.messages[0]?.role === 'user' && b.messages.at(-1)?.role === 'user', { message: 'Start and end with a question.', path: ['messages'] });
export type AiChatAsk = z.infer<typeof aiChatAskSchema>;

/** Where an answer's facts came from: the page that shows them. */
export const aiChatSourceSchema = z.object({
  label: z.string(),
  to: z.enum([
    '/appointments',
    '/calendar',
    '/calendar/staff',
    '/standing-sessions',
    '/programs',
    '/programs/$programId',
    '/schedule-proposals',
    '/slot-finder',
    '/cover',
    '/clients',
    '/clients/profile',
    '/staff',
    '/staff/$staffId',
    '/services',
    '/invoices', '/amounts-check', '/cancellations',
    '/locations',
    '/time-off',
    '/notes',
    '/notifications',
    '/settings',
    '/settings/holidays',
    '/settings/users',
    '/settings/roles',
    '/settings/audit-log',
    '/settings/notifications',
    '/settings/scheduled-jobs',
    '/knowledge',
    '/procedures',
  ]),
  guide: z.string().optional(),
  /** Which one, for /procedures. */
  situation: z.string().optional(),
  /** Whose profile, for /staff/$staffId. A staff id is workforce data, not PHI. */
  staffId: z.string().optional(),
  /** Which one, for /programs/$programId. */
  programId: z.string().optional(),
  /** Whose profile, for /clients/profile. It never goes in a URL: the web app opens it as the client's name does elsewhere. */
  clientId: z.string().optional(),
});
export type AiChatSource = z.infer<typeof aiChatSourceSchema>;

export const aiChatAnswerSchema = z.object({
  answer: z.string(),
  sources: z.array(aiChatSourceSchema),
  /** Last Clockify sync, when the answer used sessions. */
  syncedAt: z.string().nullable(),
  /** Questions this person has left today. */
  remaining: z.number().int(),
});
export type AiChatAnswer = z.infer<typeof aiChatAnswerSchema>;

export const aiChatStatusSchema = z.object({
  /** The clinic switch on the Settings page. */
  enabled: z.boolean(),
  /** A provider, model and key are set on the server. */
  configured: z.boolean(),
  provider: z.string().nullable(),
  remaining: z.number().int(),
});
export type AiChatStatus = z.infer<typeof aiChatStatusSchema>;
