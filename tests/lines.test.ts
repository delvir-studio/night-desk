import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BUSY_TWIML, CLOSED_TWIML, HANGUP_TWIML, MinuteCap } from '../src/cap.js';
import { listCaseFiles } from '../src/cases.js';
import { loadCase } from '../src/engine.js';
import { buildServer, speechHints, type ServerConfig } from '../src/server.js';
import { computeTwilioSignature, makeSessionToken } from '../src/signature.js';

const TOKEN = 'test-token';
const PUB = 'https://night.example.test';
const sid = (n: number) => 'CA' + n.toString(16).padStart(32, '0');
let app: ReturnType<typeof buildServer> | undefined;
const open: WebSocket[] = [];
afterEach(async () => { for (const w of open.splice(0)) w.terminate(); await app?.close(); app = undefined; });

async function server(extra: Partial<ServerConfig> = {}) {
  const cap = new MinuteCap(60);
  app = buildServer({ publicUrl: PUB, authToken: TOKEN, dev: false, cap, ...extra });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (app.server.address() as { port: number }).port;
  const dial = (from?: string) => new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}/relay`, { headers: from ? { 'x-forwarded-for': from } : {} }); open.push(w); w.on('open', () => res(w)); w.on('error', rej); });
  /** Resolves with the first words the desk says, or null when the socket closes without any. */
  const phone = async (n: number, from?: string) => {
    const w = await dial(from);
    const said = new Promise<string | null>((res) => { w.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.type === 'text' && m.token) res(m.token); }); w.on('close', () => res(null)); });
    w.send(JSON.stringify({ type: 'setup', callSid: sid(n), customParameters: { token: makeSessionToken(TOKEN, sid(n)) } }));
    return { w, said: await said };
  };
  const post = (path: string, body: Record<string, string>, sign = true) => app!.inject({ method: 'POST', url: path, payload: new URLSearchParams(body).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', ...(sign ? { 'x-twilio-signature': computeTwilioSignature(TOKEN, PUB + path, body) } : {}) } });
  return { cap: (extra.cap ?? cap) as MinuteCap, dial, phone, post };
}
const closed = (w: WebSocket) => new Promise<void>((r) => { if (w.readyState === w.CLOSED) r(); else w.on('close', () => r()); });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('sockets that are not calls', () => {
  it('20 idle sockets neither block a signed call nor use the day\'s minutes', async () => {
    const s = await server({ setupTimeoutMs: 400 });
    const idle = await Promise.all(Array.from({ length: 20 }, () => s.dial()));
    await pause(200);
    const call = await s.phone(1);
    expect(call.said).toBeTruthy();
    call.w.close(); await closed(call.w);
    while (s.cap.liveCalls()) await pause(5); // the server sees the hang-up a moment after the caller
    const used = s.cap.usedMinutes();
    await Promise.all(idle.map(closed));
    await pause(50);
    expect(s.cap.usedMinutes()).toBe(used);
    expect(used * 60).toBeLessThan(1);
    expect(s.cap.liveCalls()).toBe(0);
  });
  it('only idle sockets: the counter does not move at all', async () => {
    const s = await server({ setupTimeoutMs: 300 });
    await Promise.all((await Promise.all(Array.from({ length: 20 }, () => s.dial()))).map(closed));
    expect(s.cap.usedMinutes()).toBe(0);
  });
  it('a flood from many addresses still lets a signed call in', async () => {
    const s = await server({ maxPending: 10 });
    for (let i = 0; i < 40; i++) await s.dial(`10.0.0.${i}`);
    expect((await s.phone(2, '10.9.9.9')).said).toBeTruthy();
  });
  it('one address holds at most its own share; others keep theirs', async () => {
    const s = await server({ maxPendingPerAddress: 3 });
    const other = await s.dial('10.0.0.2');
    const mine = []; for (let i = 0; i < 6; i++) mine.push(await s.dial('10.0.0.1'));
    await Promise.all(mine.slice(0, 3).map(closed));
    expect(mine.slice(3).every((w) => w.readyState === w.OPEN)).toBe(true);
    expect(other.readyState).toBe(other.OPEN);
  });
  it('a forged setup or any other first message closes the socket and costs nothing', async () => {
    const s = await server();
    const a = await s.dial(); a.send(JSON.stringify({ type: 'setup', callSid: sid(3), customParameters: { token: 'bad' } }));
    const b = await s.dial(); b.send(JSON.stringify({ type: 'prompt', voicePrompt: 'hello', last: true }));
    const c = await s.dial(); c.send('junk');
    await Promise.all([a, b, c].map(closed));
    expect(s.cap.usedMinutes()).toBe(0);
  });
  it('idle sockets do not count against the lines real calls use', async () => {
    const s = await server({ maxConnections: 2 });
    for (let i = 0; i < 8; i++) await s.dial();
    expect((await s.phone(1)).said).toBeTruthy(); expect((await s.phone(2)).said).toBeTruthy();
    expect((await s.phone(3)).said).toBeNull();
    expect((await s.post('/voice', { CallSid: sid(4), From: 'x' })).body).toBe(BUSY_TWIML);
  });
});

describe('the daily cap counts calls in progress', () => {
  it('adds live time, persists nothing twice, and stops when the call stops', () => {
    let t = Date.UTC(2030, 0, 1, 12);
    const cap = new MinuteCap(10, undefined, () => t);
    const a = cap.start(); const b = cap.start();
    t += 4 * 60_000; expect(cap.usedMinutes()).toBe(8); expect(cap.exceeded()).toBe(false);
    t += 60_000; expect(cap.exceeded()).toBe(true);
    a(); a(); t += 60_000; expect(cap.usedMinutes()).toBe(11);
    b(); t += 60 * 60_000; expect(cap.usedMinutes()).toBe(11); expect(cap.liveCalls()).toBe(0);
  });
  it('a call across midnight UTC gives each day its own part', () => {
    let t = Date.UTC(2030, 0, 1, 23, 58);
    const cap = new MinuteCap(10, undefined, () => t);
    const stop = cap.start(); t += 5 * 60_000; stop();
    expect(cap.usedMinutes()).toBe(3);
  });
  it('refuses a new call while the calls using the last minutes are still up', async () => {
    let t = Date.UTC(2030, 0, 1, 12);
    const s = await server({ cap: new MinuteCap(10, undefined, () => t) });
    await s.phone(1); await s.phone(2);
    expect((await s.post('/voice', { CallSid: sid(3), From: 'x' })).body).toContain('<ConversationRelay');
    t += 5 * 60_000;
    expect((await s.post('/voice', { CallSid: sid(3), From: 'x' })).body).toBe(CLOSED_TWIML);
    expect((await s.phone(3)).said).toBeNull();
  });
});

describe('when the relay ends', () => {
  it('a failed connection is spoken, a normal end just hangs up, an unsigned request is refused', async () => {
    const s = await server();
    const body = { CallSid: sid(1), SessionStatus: 'failed', ErrorCode: '39001' };
    expect((await s.post('/relay-ended', body)).body).toBe(BUSY_TWIML);
    expect((await s.post('/relay-ended', { CallSid: sid(1), SessionStatus: 'ended' })).body).toBe(HANGUP_TWIML);
    expect((await s.post('/relay-ended', { CallSid: sid(1), SessionStatus: 'completed' })).body).toBe(HANGUP_TWIML);
    expect((await s.post('/relay-ended', body, false)).statusCode).toBe(403);
    s.cap.addSeconds(3601); expect((await s.post('/relay-ended', body)).body).toBe(CLOSED_TWIML);
  });
  it('the call TwiML names that address and the speech hints', async () => {
    const s = await server({ kase: loadCase('krln-dead-air.json') });
    const b = (await s.post('/voice', { CallSid: sid(1), From: 'x' })).body;
    expect(b).toContain(`<Connect action="${PUB}/relay-ended" method="POST"><ConversationRelay `);
    expect(b).toMatch(/ hints="[^"]*Theo Marchetti[^"]*I accuse[^"]*"/);
  });
  it.each(listCaseFiles())('hints for %s name every suspect and give nothing away', (f) => {
    const k = loadCase(f); const h = speechHints(k).split(',');
    for (const s of k.suspects) { expect(h).toContain(s.name); expect(h).toContain(s.name.split(' ')[0]); }
    expect(h).toContain('I accuse'); expect(h.length).toBeLessThanOrEqual(40); expect(new Set(h).size).toBe(h.length);
    expect(h.every((w) => w && !/["<>&]/.test(w))).toBe(true);
  });
});
