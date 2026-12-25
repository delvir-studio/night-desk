import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildServer, configFromEnv } from '../src/server.js';
import { loadCase } from '../src/engine.js';
import { computeTwilioSignature, makeSessionToken, validateTwilioSignature, verifySessionToken } from '../src/signature.js';

const TOKEN = 'test-token';
const PUB = 'https://night.example.test';
const SID = 'CA' + 'a'.repeat(32);
const body = `CallSid=${SID}&From=caller-one`;
const params = { CallSid: SID, From: 'caller-one' };
let app: ReturnType<typeof buildServer> | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

describe('signature', () => {
  it('matches the documented algorithm and rejects tampering', () => {
    const sig = computeTwilioSignature(TOKEN, `${PUB}/voice`, params);
    expect(validateTwilioSignature(TOKEN, `${PUB}/voice`, params, sig)).toBe(true);
    expect(validateTwilioSignature(TOKEN, `${PUB}/voice`, { ...params, From: 'x' }, sig)).toBe(false);
    expect(validateTwilioSignature(TOKEN, `${PUB}/voice`, params, undefined)).toBe(false);
    expect(validateTwilioSignature('other', `${PUB}/voice`, params, sig)).toBe(false);
  });
  it('session tokens expire and bind to the call', () => {
    const t = makeSessionToken('s', SID, 1_000_000);
    expect(verifySessionToken('s', SID, t, 1_000_000)).toBe(true);
    expect(verifySessionToken('s', 'CAother', t, 1_000_000)).toBe(false);
    expect(verifySessionToken('s', SID, t, 1_000_000 + 400_000)).toBe(false);
  });
});

describe('POST /voice', () => {
  const post = (a: ReturnType<typeof buildServer>, sig?: string) =>
    a.inject({ method: 'POST', url: '/voice', payload: body, headers: { 'content-type': 'application/x-www-form-urlencoded', ...(sig ? { 'x-twilio-signature': sig } : {}) } });

  it('403 without a valid signature, TwiML with one', async () => {
    app = buildServer({ publicUrl: PUB, authToken: TOKEN, dev: false });
    expect((await post(app)).statusCode).toBe(403);
    expect((await post(app, 'bad')).statusCode).toBe(403);
    const ok = await post(app, computeTwilioSignature(TOKEN, `${PUB}/voice`, params));
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toMatch(new RegExp(`<ConversationRelay url="wss://night\\.example\\.test/relay/${SID}/[0-9]+\\.[0-9a-f]{64}"`));
    expect(ok.body).toContain('<Parameter name="token"');
  });
  it('adds a dual-channel recording only when record is on', async () => {
    const sig = computeTwilioSignature(TOKEN, `${PUB}/voice`, params);
    app = buildServer({ publicUrl: PUB, authToken: TOKEN, dev: false });
    expect((await post(app, sig)).body).not.toContain('<Recording');
    await app.close();
    app = buildServer({ publicUrl: PUB, authToken: TOKEN, dev: false, record: true });
    const b = (await post(app, sig)).body;
    expect(b).toContain('<Start><Recording track="both" channels="dual"/></Start><Connect ');
    expect(configFromEnv({ NODE_ENV: 'development', RECORD_CALLS: '1' }).record).toBe(true);
    expect(configFromEnv({ NODE_ENV: 'development' }).record).toBe(false);
  });
  it('dev mode skips the signature', async () => {
    app = buildServer({ publicUrl: '', dev: true });
    expect((await post(app)).statusCode).toBe(200);
  });
  it('rate limits per caller', async () => {
    app = buildServer({ publicUrl: '', dev: true, maxCallsPerMinute: 2 });
    await post(app); await post(app);
    expect((await post(app)).body).toContain('busy');
  });
});

describe('websocket call', () => {
  it('streams narrator intro, switches voice, handles interrupt and verdict', async () => {
    app = buildServer({ publicUrl: '', dev: true, kase: loadCase() });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/relay`);
    const msgs: { type: string; token?: string; voice?: string; last?: boolean }[] = [];
    ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
    await new Promise((r) => ws.on('open', r));
    const waitLast = async (n: number) => { for (let i = 0; i < 100 && msgs.filter((m) => m.last).length < n; i++) await new Promise((r) => setTimeout(r, 20)); };
    ws.send(JSON.stringify({ type: 'setup', callSid: SID, customParameters: {} }));
    await waitLast(1);
    ws.send(JSON.stringify({ type: 'dtmf', digit: '1' }));
    await waitLast(2);
    ws.send(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: 'Well', durationUntilInterruptMs: 500 }));
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'where were you', last: true }));
    await waitLast(3);
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'I accuse Odette Marsh', last: true }));
    await waitLast(4);
    expect(msgs.some((m) => m.type === 'end')).toBe(false);
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'Yes.', last: true }));
    await waitLast(5);
    const voices = msgs.filter((m) => m.type === 'language').map((m) => m.voice);
    expect(voices).toEqual(['en-US-Chirp3-HD-Orus', 'en-US-Journey-F', 'en-US-Chirp3-HD-Orus']);
    const text = msgs.filter((m) => m.type === 'text').map((m) => m.token).join('');
    expect(text).toContain('Say a name, or press one, two or three');
    expect(text).toContain('Let me finish');
    expect(text).toContain('Case closed');
    expect(msgs.some((m) => m.type === 'end')).toBe(true);
    ws.close();
  });
  it('rejects setup without a valid token outside dev', async () => {
    app = buildServer({ publicUrl: PUB, authToken: TOKEN, dev: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/relay`);
    const got: string[] = [];
    ws.on('message', (d) => got.push(d.toString()));
    await new Promise((r) => ws.on('open', r));
    const closed = new Promise((r) => ws.on('close', r));
    ws.send(JSON.stringify({ type: 'setup', callSid: SID, customParameters: { token: 'bad' } }));
    await closed;
    expect(got).toHaveLength(0);
  });
});
