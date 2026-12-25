import type { TurnPlan } from './engine.js';

export const FALLBACK_LINE = 'The line crackles... say that again?';

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface GenerateOptions { plan?: TurnPlan; maxTokens?: number; signal?: AbortSignal }
export interface LlmAdapter {
  generate(messages: ChatMessage[], opts?: GenerateOptions): AsyncIterable<string>;
}

/** Deterministic adapter: streams the engine's scripted line word by word. */
export class MockAdapter implements LlmAdapter {
  async *generate(_messages: ChatMessage[], opts: GenerateOptions = {}): AsyncIterable<string> {
    const text = opts.plan?.scriptLine ?? 'Go on.';
    const words = text.split(/(?<=\s)/);
    for (const w of words) {
      if (opts.signal?.aborted) return;
      yield w;
    }
  }
}
