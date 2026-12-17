import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import { AI_PROVIDER_LABELS, type AiProvider } from '@vitalhis/shared';
import type { Config } from '../config.ts';

/** The AI behind Ask VitalHIS: any provider's model, and how to name it. */
export interface Ai {
  model: LanguageModel;
  label: string;
  /** How long it thinks: short, so staff aren't kept waiting. Left out where the model may not take it. */
  reasoning?: 'low';
}

/** Providers reached through the OpenAI-style API they all offer. Add one here and in AI_PROVIDERS. */
const COMPATIBLE: Record<Exclude<AiProvider, 'anthropic' | 'openai' | 'google' | 'custom'>, string> = {
  xai: 'https://api.x.ai/v1',
  mistral: 'https://api.mistral.ai/v1',
  deepseek: 'https://api.deepseek.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  together: 'https://api.together.xyz/v1',
  cohere: 'https://api.cohere.ai/compatibility/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

/**
 * The provider chosen in the server's settings (AI_PROVIDER, AI_MODEL, AI_API_KEY), or null when
 * none is. Everything else in the app is the same for all of them.
 */
export function createAi(config: Config): Ai | null {
  const { provider, model, apiKey, baseUrl } = config.ai;
  if (!provider || !model || !apiKey) return null;
  const languageModel = (): LanguageModel => {
    switch (provider) {
      case 'anthropic':
        return createAnthropic({ apiKey })(model);
      case 'openai':
        return createOpenAI({ apiKey })(model);
      case 'google':
        return createGoogle({ apiKey })(model);
      default:
        return createOpenAICompatible({ name: provider, apiKey, baseURL: provider === 'custom' ? baseUrl! : COMPATIBLE[provider] })(model);
    }
  };
  return { model: languageModel(), label: AI_PROVIDER_LABELS[provider], ...(['anthropic', 'openai', 'google'].includes(provider) ? { reasoning: 'low' } : {}) };
}
