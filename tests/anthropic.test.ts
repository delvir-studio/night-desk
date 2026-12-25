import { describe, expect, it, vi } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { AnthropicAdapter, FALLBACK_LINE, MODEL, selectProvider } from '../src/anthropic.js';
import { MockAdapter } from '../src/llm.js';
import { CLOSED_TWIML, MinuteCap } from '../src/cap.js';
import { buildServer, configFromEnv } from '../src/server.js';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const delta = (text: string) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
function fakeClient(events: unknown[], stop: string, fail?: Error) {
  const stream = vi.fn((_params: unknown, _opts?: unknown) => ({
    async *[Symbol.asyncIterator]() { if (fail) throw fail; for (const e of events) yield e; },
    finalMessage: async () => ({ stop_reason: stop }),
  }));
  return { client: { messages: { stream } } as unknown as Anthropic, stream };
}
const msgs = [
  { role: 'system' as const, content: 'STABLE case file' },
  { role: 'system' as const, content: 'Mood now: calm' },
  { role: 'user' as const, content: 'Where were you?' },
];
async function collect(it: AsyncIterable<string>) { const o: string[] = []; for await (const t of it) o.push(t); return o; }
const quiet = () => {};

describe('AnthropicAdapter', () => {
  it('streams text deltas and sends the phone-latency request shape', async () => {
    const { client, stream } = fakeClient([delta('Hello '), delta('there.')], 'end_turn');
    const out = await collect(new AnthropicAdapter({ client, log: quiet }).generate(msgs));
    expect(out).toEqual(['Hello ', 'there.']);
    const p = stream.mock.calls[0]![0] as Record<string, unknown>;
    expect(p.model).toBe(MODEL);
    expect(MODEL).toBe('claude-haiku-5-5');
    expect(p.thinking).toEqual({ type: 'disabled' });
    expect(p.output_config).toEqual({ effort: 'low' });
    expect(p.max_tokens).toBe(80);
    for (const k of ['temperature', 'top_p', 'top_k']) expect(p).not.toHaveProperty(k);
    const sys = p.system as Array<{ text: string; cache_control?: unknown }>;
    expect(sys.map((b) => b.text)).toEqual(['STABLE case file', 'Mood now: calm']);
    // The case file is about as long as the shortest prompt that can be cached, so no caching is requested or claimed.
    expect(JSON.stringify(sys)).not.toContain('cache_control');
    const m = p.messages as Array<{ role: string }>;
    expect(m[m.length - 1]!.role).toBe('user');
  });
  it('falls back on refusal and logs only the event', async () => {
    const log = vi.fn();
    const { client } = fakeClient([], 'refusal');
    expect(await collect(new AnthropicAdapter({ client, log }).generate(msgs))).toEqual([FALLBACK_LINE]);
    expect(log).toHaveBeenCalledWith('llm_refusal');
  });
  it('falls back on API error and logs the error type only', async () => {
    const log = vi.fn();
    const err = new Anthropic.RateLimitError(429, { type: 'error' }, 'secret detail', new Headers());
    const { client } = fakeClient([], 'end_turn', err);
    expect(await collect(new AnthropicAdapter({ client, log }).generate(msgs))).toEqual([FALLBACK_LINE]);
    expect(log).toHaveBeenCalledWith('llm_error', { type: 'rate_limit' });
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret detail');
  });
});

describe('a reply that breaks off', () => {
  it('throws after the first words so the session can close the sentence, without provider detail', async () => {
    const stream = vi.fn(() => ({ async *[Symbol.asyncIterator]() { yield delta('I was at'); throw new Error('secret detail'); }, finalMessage: async () => ({}) }));
    const log = vi.fn();
    const got: string[] = [];
    const run = async () => { for await (const t of new AnthropicAdapter({ client: { messages: { stream } } as unknown as Anthropic, log }).generate(msgs)) got.push(t); };
    await expect(run()).rejects.toMatchObject({ name: 'broken_reply', message: '' });
    expect(got).toEqual(['I was at']);
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret detail');
  });
});

describe('provider selection', () => {
  it('defaults to mock without a key, anthropic with one, mock when forced', () => {
    expect(selectProvider({})).toBe('mock');
    expect(selectProvider({ LLM_PROVIDER: 'anthropic' })).toBe('mock');
    expect(selectProvider({ ANTHROPIC_API_KEY: 'k' })).toBe('anthropic');
    expect(selectProvider({ ANTHROPIC_API_KEY: 'k', LLM_PROVIDER: 'anthropic' })).toBe('anthropic');
    expect(selectProvider({ ANTHROPIC_API_KEY: 'k', LLM_PROVIDER: 'mock' })).toBe('mock');
  });
  it('configFromEnv wires the adapter', () => {
    expect(configFromEnv({ NODE_ENV: 'development' }).llm).toBeUndefined();
    expect(configFromEnv({ NODE_ENV: 'development', ANTHROPIC_API_KEY: 'k', DATA_DIR: tmpdir() }).llm).toBeInstanceOf(AnthropicAdapter);
    expect(new MockAdapter()).toBeDefined();
  });
});

describe('daily minute cap', () => {
  it('trips at the limit, persists, and resets on a new day', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nd-'));
    const file = join(dir, 'sub', 'minutes.json');
    let t = Date.UTC(2030, 0, 1, 12);
    const cap = new MinuteCap(2, file, () => t);
    cap.addSeconds(60);
    expect(cap.exceeded()).toBe(false);
    cap.addSeconds(60);
    expect(cap.exceeded()).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ day: '2030-01-01', seconds: 120 });
    expect(new MinuteCap(2, file, () => t).exceeded()).toBe(true);
    t += 24 * 3600_000;
    expect(cap.exceeded()).toBe(false);
  });
  it('closed desk TwiML for new calls when over the cap', async () => {
    const cap = new MinuteCap(1);
    cap.addSeconds(61);
    const app = buildServer({ publicUrl: '', dev: true, cap });
    const r = await app.inject({ method: 'POST', url: '/voice', payload: 'CallSid=CAx&From=a', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(r.body).toBe(CLOSED_TWIML);
    expect(r.body).toContain('The Night Desk is closed for tonight. Call back tomorrow.');
    expect(r.body).toContain('<Hangup/>');
    await app.close();
  });
});
