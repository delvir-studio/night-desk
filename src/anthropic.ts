import Anthropic from '@anthropic-ai/sdk';
import { FALLBACK_LINE, type ChatMessage, type GenerateOptions, type LlmAdapter } from './llm.js';

export { FALLBACK_LINE };

export const MODEL = 'claude-haiku-5-5';
/** Per try. With one retry this stays inside the session's own reply deadline. */
export const TRY_TIMEOUT_MS = 4500;
/** Upper bound; calls ask for 80 (see session.ts). */
export const MAX_REPLY_TOKENS = 80;

export interface AnthropicAdapterOptions {
  client?: Anthropic;
  apiKey?: string;
  log?: (msg: string, ctx?: Record<string, unknown>) => void;
}

/** Streams spoken replies from the Messages API. The first system message is the case file; later ones are per-turn state. A reply that breaks off after it started throws, so the session can close the sentence. */
export class AnthropicAdapter implements LlmAdapter {
  private readonly client: Anthropic;
  private readonly log: (msg: string, ctx?: Record<string, unknown>) => void;

  constructor(opts: AnthropicAdapterOptions = {}) {
    this.client = opts.client ?? new Anthropic({ apiKey: opts.apiKey, timeout: TRY_TIMEOUT_MS, maxRetries: 1 });
    this.log = opts.log ?? ((msg, ctx) => console.log(JSON.stringify({ msg, ...ctx })));
  }

  async *generate(messages: ChatMessage[], opts: GenerateOptions = {}): AsyncIterable<string> {
    const sys = messages.filter((m) => m.role === 'system').map((m) => m.content);
    const convo = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
    const system: Anthropic.TextBlockParam[] = [];
    if (sys[0]) system.push({ type: 'text', text: sys[0] });
    if (sys.length > 1) system.push({ type: 'text', text: sys.slice(1).join('\n') });
    if (convo.length === 0 || convo[0]!.role !== 'user') convo.unshift({ role: 'user', content: '(The detective steps up to the desk.)' });
    if (convo[convo.length - 1]!.role !== 'user') { yield FALLBACK_LINE; return; }

    let spoke = false;
    try {
      const stream = this.client.messages.stream(
        {
          model: MODEL,
          max_tokens: Math.min(opts.maxTokens ?? MAX_REPLY_TOKENS, MAX_REPLY_TOKENS),
          thinking: { type: 'disabled' },
          output_config: { effort: 'low' },
          system,
          messages: convo,
        },
        { signal: opts.signal },
      );
      for await (const event of stream) {
        if (opts.signal?.aborted) return;
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta' && event.delta.text) {
          spoke = true;
          yield event.delta.text;
        }
      }
      const final = await stream.finalMessage();
      if (final.stop_reason === 'refusal') {
        this.log('llm_refusal');
        if (spoke) throw new BrokenReply();
        yield FALLBACK_LINE;
      }
    } catch (err) {
      if (opts.signal?.aborted) return;
      if (err instanceof BrokenReply) throw err;
      this.log('llm_error', { type: errorType(err) });
      if (spoke) throw new BrokenReply();
      yield FALLBACK_LINE;
    }
  }
}

/** The reply stopped partway. Carries no provider detail. */
export class BrokenReply extends Error { override name = 'broken_reply'; }

function errorType(err: unknown): string {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return 'timeout';
  if (err instanceof Anthropic.APIConnectionError) return 'connection';
  if (err instanceof Anthropic.RateLimitError) return 'rate_limit';
  if (err instanceof Anthropic.AuthenticationError) return 'auth';
  if (err instanceof Anthropic.BadRequestError) return 'bad_request';
  if (err instanceof Anthropic.APIError) return `api_${err.status ?? 'unknown'}`;
  return 'unknown';
}

/** LLM_PROVIDER=anthropic|mock; defaults to mock when no key is set. */
export function selectProvider(env: NodeJS.ProcessEnv = process.env): 'anthropic' | 'mock' {
  const want = (env.LLM_PROVIDER ?? '').toLowerCase();
  if (want === 'mock') return 'mock';
  if (!env.ANTHROPIC_API_KEY) return 'mock';
  return 'anthropic';
}
