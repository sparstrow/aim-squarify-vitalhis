import type { LanguageModel } from 'ai';
import type { Ai } from '../lib/ai.ts';

/**
 * A stand-in AI for the demo clinic when no provider is set: it understands a few kinds of question by
 * their words, uses the app's real lookups, and says it's a stand-in. Nothing leaves the computer.
 */
type V4 = Extract<LanguageModel, { specificationVersion: 'v4' }>;
type Session = { date: string; start: string; end: string | null; client: string | null; service: string | null; therapist: string | null; location: string | null; cancelled?: boolean };

const NOTE = '\n\n(Demo answer: a simple stand-in, not a real AI.)';
const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (today: string, n: number) => {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};

function lookup(q: string, today: string): { tool: string; input: object } | null {
  const [from, to] = /next week/.test(q) ? [day(today, 7), day(today, 13)] : /this week|week/.test(q) ? [today, day(today, 6)] : /tomorrow/.test(q) ? [day(today, 1), day(today, 1)] : [today, day(today, 6)];
  if (/how (do|can) (i|we)|how to/.test(q)) return { tool: 'how_to', input: { guide: /cover|sick/.test(q) ? 'sick-day-cover' : /time off/.test(q) ? 'time-off-requests' : 'team-chat' } };
  if (/\b(off|away|holiday)\b/.test(q)) return { tool: 'who_is_away', input: { from, to } };
  if (/session|appointment|booked|schedule|fit|when|tomorrow|today|week/.test(q)) return { tool: 'find_sessions', input: { from, to } };
  return null;
}

function answer(tool: string, r: Record<string, unknown>): string {
  if (r.lookupFailed) return `I couldn’t check that: ${String(r.lookupFailed)}`;
  if (tool === 'find_sessions') {
    const list = (r.sessions as Session[]).filter((s) => !s.cancelled);
    if (!list.length) return 'Nothing is booked for those days.';
    return `${String(r.matching)} sessions are booked. The first ones:\n${list.slice(0, 6).map((s) => `- ${s.date}, ${s.start} to ${s.end}: ${s.client} with ${s.therapist} (${s.service}${s.location ? `, ${s.location}` : ''})`).join('\n')}`;
  }
  if (tool === 'who_is_away') {
    const list = r.therapistsAway as { therapist: string; from: string; to: string; status: string }[];
    return list.length ? `These therapists are away:\n${list.map((t) => `- ${t.therapist}: ${t.from} to ${t.to} (${t.status})`).join('\n')}` : 'No therapist has time off on those days.';
  }
  const steps = (r.steps as unknown[] | undefined) ?? [];
  return `Here’s how:\n${steps.slice(0, 5).map((s) => `- ${typeof s === 'string' ? s : String((s as { text?: string }).text ?? '')}`).join('\n')}`;
}

const model: V4 = {
  specificationVersion: 'v4',
  provider: 'demo',
  modelId: 'stand-in',
  supportedUrls: {},
  async doGenerate(o) {
    await new Promise((r) => setTimeout(r, 900));
    const usage = { inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 0, text: 0, reasoning: undefined } };
    const text = (t: string) => ({ content: [{ type: 'text' as const, text: t + NOTE }], finishReason: { unified: 'stop' as const, raw: undefined }, usage, warnings: [] });
    const last = o.prompt.at(-1)!;
    if (last.role === 'tool') {
      const result = last.content.find((c) => c.type === 'tool-result');
      if (result?.type === 'tool-result' && result.output.type === 'json') return text(answer(result.toolName, result.output.value as Record<string, unknown>));
      return text('I couldn’t check that.');
    }
    const question = last.role === 'user' ? last.content.map((c) => (c.type === 'text' ? c.text : '')).join(' ') : '';
    const today = iso(new Date());
    const wanted = lookup(question.toLowerCase(), today);
    if (wanted && o.tools?.some((t) => t.name === wanted.tool)) {
      return { content: [{ type: 'tool-call' as const, toolCallId: 'demo', toolName: wanted.tool, input: JSON.stringify(wanted.input) }], finishReason: { unified: 'tool-calls' as const, raw: undefined }, usage, warnings: [] };
    }
    return text('In the demo I can answer about sessions, who is away, and how to do things. Try “What sessions do we have tomorrow?”');
  },
  async doStream() {
    throw new Error('not used');
  },
};

export const demoAi: Ai = { model, label: 'Demo stand-in' };
