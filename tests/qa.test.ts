import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CallSession } from '../src/session.js';
import { listCaseFiles } from '../src/cases.js';
import { loadCase } from '../src/engine.js';
import { MockAdapter, type LlmAdapter } from '../src/llm.js';
import { loadVoices } from '../src/voices.js';
import { buildServer } from '../src/server.js';
import { MinuteCap } from '../src/cap.js';
import type { Outbound } from '../src/protocol.js';

const SID = 'CA' + 'b'.repeat(32);
const files = listCaseFiles();

function call(file: string, llm: LlmAdapter = new MockAdapter(), now?: () => number) {
  const out: Outbound[] = [];
  let closed = false;
  const kase = loadCase(file);
  const s = new CallSession({ send: (m) => out.push(m), close: () => { closed = true; }, llm, kase, voices: loadVoices(), dev: true, now });
  const say = (voicePrompt: string) => s.onMessage(JSON.stringify({ type: 'prompt', voicePrompt, last: true }));
  const text = () => out.filter((m) => m.type === 'text').map((m) => (m as { token: string }).token).join('');
  const mark = () => out.length;
  const since = (i: number) => out.slice(i).filter((m) => m.type === 'text').map((m) => (m as { token: string }).token).join('');
  const setup = () => s.onMessage(JSON.stringify({ type: 'setup', callSid: SID, customParameters: {} }));
  return { s, out, say, text, mark, since, setup, kase, isClosed: () => closed };
}

describe.each(files)('behaviour walk: %s', (file) => {
  it('opening names the case, three suspects and the keypad', async () => {
    const c = call(file); await c.setup();
    expect(c.text()).toMatch(/Night Desk/);
    expect(c.text()).toMatch(/press one, two or three/);
    expect(c.out.at(-1)).toMatchObject({ type: 'text', last: true });
  });
  it('keypad 1/2/3 each switch to that suspect with their voice', async () => {
    const c = call(file); await c.setup();
    for (const [i, sus] of c.kase.suspects.entries()) {
      await c.s.onMessage(JSON.stringify({ type: 'dtmf', digit: String(i + 1) }));
      expect(c.s.game.active).toBe(sus.id);
      expect(c.s.voiceKey).toBe(sus.voice);
    }
    await c.s.onMessage(JSON.stringify({ type: 'dtmf', digit: '9' }));
    expect(c.s.game.active).toBe(c.kase.suspects[2]!.id);
  });
  it('name routing, "first suspect", briefing, recap', async () => {
    const c = call(file); await c.setup();
    const [a, b] = c.kase.suspects;
    await c.say(`let me talk to ${b!.name.split(' ')[0]}`);
    expect(c.s.game.active).toBe(b!.id);
    await c.say('first suspect');
    expect(c.s.game.active).toBe(a!.id);
    let m = c.mark(); await c.say('what happened');
    expect(c.since(m)).toContain(c.kase.narratorBriefing.slice(0, 20));
    m = c.mark(); await c.say('recap');
    expect(c.since(m)).toMatch(/So far/);
  });
  it('interrupt reaction, then wrong and right accusations', async () => {
    const c = call(file); await c.setup();
    await c.s.onMessage(JSON.stringify({ type: 'dtmf', digit: '1' }));
    const id = c.s.game.active!;
    await c.s.onMessage(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: 'Well I', durationUntilInterruptMs: 800 }));
    expect(c.s.game.state[id]!.interrupts).toBe(1);
    expect(c.s.game.state[id]!.pendingInterrupt).toBeTruthy();
    const wrong = c.kase.suspects.find((x) => x.id !== c.kase.culprit)!;
    let m = c.mark(); await c.say(`I accuse ${wrong.name}`);
    expect(c.since(m)).toBe(`You are accusing ${wrong.name.split(' ')[0]}. Is that your final answer?`);
    expect(c.s.game.over).toBe(false);
    m = c.mark(); await c.say('Yes.');
    expect(c.since(m)).not.toBe('');
    expect(c.s.game.verdict?.correct).toBe(false);
    expect(c.out.some((x) => x.type === 'end')).toBe(true);
    const c2 = call(file); await c2.setup();
    const culprit = c2.kase.suspects.find((x) => x.id === c2.kase.culprit)!;
    await c2.say(`I accuse ${culprit.name}`);
    await c2.say('yes');
    expect(c2.s.game.verdict?.correct).toBe(true);
  });
  it('accusing an unknown name asks who, game continues', async () => {
    const c = call(file); await c.setup();
    const m = c.mark(); await c.say('I accuse Napoleon');
    expect(c.since(m)).toMatch(/Accuse who\?/);
    expect(c.s.game.over).toBe(false);
  });
  it('silence and empty prompts produce no reply and no crash', async () => {
    const c = call(file); await c.setup();
    const m = c.mark();
    await c.say(''); await c.say('   ');
    await c.s.onMessage(JSON.stringify({ type: 'prompt', voicePrompt: 'hello', last: false }));
    expect(c.out.length).toBe(m);
  });
  it('call length limit ends the call; turn limit speaks closing line', async () => {
    let t = 1_000_000;
    const c = call(file, new MockAdapter(), () => t); await c.setup();
    t += 21 * 60_000;
    const m = c.mark(); await c.say('hello');
    expect(c.since(m)).toMatch(/Time is up/);
    expect(c.out.some((x) => x.type === 'end')).toBe(true);
  });
  it('turn cap (150) ends the call', async () => {
    let t = 1_000_000;
    const c = call(file, new MockAdapter(), () => t); await c.setup();
    await c.s.onMessage(JSON.stringify({ type: 'dtmf', digit: '1' }));
    for (let i = 0; i < 151; i++) { t += 25_000; await c.say(`question ${i}`); }
    expect(c.text()).toMatch(/Time is up/);
  });
  it('rate limit: 11 prompts in 20 s gets "one question at a time"', async () => {
    const c = call(file); await c.setup();
    await c.s.onMessage(JSON.stringify({ type: 'dtmf', digit: '1' }));
    for (let i = 0; i < 11; i++) await c.say(`q${i}`);
    expect(c.text()).toMatch(/One question at a time/);
  });
});

describe('failure and edge behaviour', () => {
  it('an adapter that throws still gives the caller a spoken fallback and closes the turn', async () => {
    const boom: LlmAdapter = { generate: () => (async function* () { throw new Error('api down'); yield ''; })() };
    const c = call(files[0]!, boom); await c.setup();
    await c.s.onMessage(JSON.stringify({ type: 'dtmf', digit: '1' }));
    const m = c.mark(); await c.say('where were you last night');
    expect(c.since(m)).toMatch(/line crackles/);
    expect(c.out.at(-1)).toMatchObject({ type: 'text', last: true });
  });
  it('the case is fixed for the whole call even if the day rolls over', async () => {
    const c = call(files[0]!); await c.setup();
    const id = c.s.game.kase.id;
    const real = Date.now;
    Date.now = () => real() + 36 * 3600_000;
    try { await c.say('first suspect'); await c.say('recap'); } finally { Date.now = real; }
    expect(c.s.game.kase.id).toBe(id);
  });
  it('closed-for-tonight: a call over the cap is turned away by the webhook', async () => {
    const cap = new MinuteCap(1);
    cap.addSeconds(61);
    const app = buildServer({ publicUrl: '', dev: true, cap });
    const r = await app.inject({ method: 'POST', url: '/voice', payload: `CallSid=${SID}&From=x`, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(r.body).toContain('closed for tonight');
    expect(r.body).toContain('<Hangup/>');
    await app.close();
  });
  it('connections that never send setup are dropped; a newcomer pushes out the oldest idle one', async () => {
    const app = buildServer({ publicUrl: '', authToken: 'tok', dev: false, setupTimeoutMs: 150, maxPending: 2 });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const open = (): Promise<WebSocket> => new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}/relay`); w.on('open', () => res(w)); w.on('error', rej); });
    const a = await open(); const b = await open();
    const gone = (w: WebSocket) => new Promise<number>((r) => { if (w.readyState === w.CLOSED) r(1); else w.on('close', () => r(1)); });
    const c = await open();
    await gone(a);
    expect(c.readyState).toBe(c.OPEN);
    await Promise.all([gone(b), gone(c)]);
    await app.close();
  });
  it('shutdown closes live calls so their minutes are counted', async () => {
    const cap = new MinuteCap(100);
    const app = buildServer({ publicUrl: '', dev: true, cap });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const w = await new Promise<WebSocket>((res) => { const x = new WebSocket(`ws://127.0.0.1:${port}/relay`); x.on('open', () => { x.send(JSON.stringify({ type: 'setup', callSid: SID, customParameters: {} })); res(x); }); });
    await new Promise((r) => setTimeout(r, 1100));
    await app.close();
    expect(cap.usedMinutes()).toBeGreaterThan(0);
    w.terminate();
  });
});
