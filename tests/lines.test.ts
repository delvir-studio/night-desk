import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BUSY_LINE, BUSY_TWIML, CLOSED_LINE, CLOSED_TWIML, HANGUP_TWIML, HARD_STOP_MS, MinuteCap } from '../src/cap.js';
import { listCaseFiles } from '../src/cases.js';
import { loadCase } from '../src/engine.js';
import { buildServer, isSignedRelayPath, MAX_LIVE_CALLS, relayPath, speechHints, type ServerConfig } from '../src/server.js';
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
  const dial = (from?: string, path = '/relay') => new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: from ? { 'x-forwarded-for': from } : {} }); open.push(w); w.on('open', () => res(w)); w.on('error', rej); });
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
    expect((await s.phone(3)).said).toBe(BUSY_LINE);
    expect((await s.post('/voice', { CallSid: sid(4), From: 'x' })).body).toBe(BUSY_TWIML);
  });
});

describe('one token opens one session', () => {
  it('a second socket with the same token is closed without a word, during the call and after it', async () => {
    const s = await server(); const path = relayPath(TOKEN, sid(1));
    const first = await s.phone(1); expect(first.said).toBeTruthy();
    expect((await s.phone(1)).said).toBeNull();
    const again = await s.dial('10.0.0.9', path); again.send(JSON.stringify({ type: 'setup', callSid: sid(1), customParameters: { token: path.split('/').at(-1) } })); await closed(again);
    expect(s.cap.liveCalls()).toBe(1); expect(first.w.readyState).toBe(first.w.OPEN);
    first.w.close(); while (s.cap.liveCalls()) await pause(5); const used = s.cap.usedMinutes();
    expect((await s.phone(1)).said).toBeNull(); expect(s.cap.usedMinutes()).toBe(used); expect(s.cap.liveCalls()).toBe(0);
    expect((await s.phone(2)).said).toBeTruthy();
  });
  it('two sockets racing with the same token: one session', async () => {
    const s = await server(); const both = await Promise.all([s.phone(1), s.phone(1)]);
    expect(both.filter((x) => x.said).length).toBe(1); expect(s.cap.liveCalls()).toBe(1);
  });
  it('a refused call cannot come back on the same token', async () => {
    const s = await server({ maxConnections: 1 }); const a = await s.phone(1); expect((await s.phone(2)).said).toBe(BUSY_LINE);
    a.w.close(); while (s.cap.liveCalls()) await pause(5); expect((await s.phone(2)).said).toBeNull();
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
  it('admits a call only while its 20:45, and what the live calls may still use, fit in the day', () => {
    let t = Date.UTC(2030, 0, 1, 1);
    const cap = new MinuteCap(62.25, undefined, () => t);
    const stops = [cap.start(), cap.start()];
    expect(cap.room()).toBe('ok'); stops.push(cap.start()); expect(cap.room()).toBe('busy');
    t += 5 * 60_000; expect(cap.room()).toBe('busy'); // 15 used, 47:15 still held
    for (const s of stops) s(); expect(cap.room()).toBe('ok');
    cap.addSeconds(26.5 * 60); expect(cap.room()).toBe('ok'); cap.addSeconds(1); expect(cap.room()).toBe('closed');
  });
  it('20 callers with 0.1 minutes left are all refused', () => {
    const cap = new MinuteCap(180); cap.addSeconds(179.9 * 60);
    for (let i = 0; i < 20; i++) expect(cap.room()).toBe('closed');
  });
  it('a full day of callers who all stay the full 20:45 never passes the cap', () => {
    let t = Date.UTC(2030, 0, 1);
    const cap = new MinuteCap(180, undefined, () => t); const live: { stop: () => void; until: number }[] = []; let calls = 0;
    for (let step = 0; step < 4 * 1439; step++, t += 15_000) {
      for (const c of live.splice(0)) if (c.until <= t) c.stop(); else live.push(c);
      while (live.length < MAX_LIVE_CALLS && cap.room() === 'ok') { calls++; live.push({ stop: cap.start(), until: t + HARD_STOP_MS }); }
    }
    expect(calls).toBe(8); expect(cap.usedMinutes()).toBeCloseTo(8 * 20.75);
  });
  it('a cap below one reserve still takes one call at a time', () => { const cap = new MinuteCap(5); const stop = cap.start(); expect(cap.room()).toBe('busy'); stop(); expect(cap.room()).toBe('ok'); expect(new MinuteCap(0).room()).toBe('closed'); });
  it('the webhook and the socket both apply it, and a caller refused at the socket hears why', async () => {
    let t = Date.UTC(2030, 0, 1, 12);
    const s = await server({ cap: new MinuteCap(41.5, undefined, () => t) });
    const voice = async () => (await s.post('/voice', { CallSid: sid(3), From: String(Math.random()) })).body;
    expect(await voice()).toContain('<ConversationRelay');
    const a = await s.phone(1); const b = await s.phone(2);
    expect(await voice()).toBe(BUSY_TWIML); expect((await s.phone(3)).said).toBe(BUSY_LINE);
    t += 11 * 60_000;
    expect(await voice()).toBe(CLOSED_TWIML); expect((await s.phone(4)).said).toBe(CLOSED_LINE);
    a.w.close(); b.w.close();
  });
  it('the fifth caller at once hears the busy line', async () => {
    const s = await server({ cap: new MinuteCap(1000) });
    for (let i = 1; i <= MAX_LIVE_CALLS; i++) expect((await s.phone(i)).said).not.toBe(BUSY_LINE);
    expect(MAX_LIVE_CALLS).toBe(4); expect((await s.phone(9)).said).toBe(BUSY_LINE); expect(s.cap.liveCalls()).toBe(4);
    expect((await s.post('/voice', { CallSid: sid(10), From: 'x' })).body).toBe(BUSY_TWIML);
  });
});

describe('a flood between a call\'s connect and its setup', () => {
  it('70 sockets from 70 addresses do not push out a socket opened with the signed address from the TwiML', async () => {
    const s = await server();
    const body = (await s.post('/voice', { CallSid: sid(1), From: 'x' })).body;
    const path = /url="wss:\/\/[^/]+(\/[^"]+)"/.exec(body)![1]!;
    const w = await s.dial('10.1.1.1', path);
    const first = await s.dial('10.1.1.2');
    for (let i = 0; i < 70; i++) await s.dial(`10.0.0.${i}`);
    await closed(first);
    const said = new Promise((res) => { w.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.token) res(m.token); }); w.on('close', () => res(null)); });
    w.send(JSON.stringify({ type: 'setup', callSid: sid(1), customParameters: { token: /name="token" value="([^"]+)"/.exec(body)![1] } }));
    expect(await said).toBeTruthy();
  });
  it('only an address signed for that call, and not expired, is trusted; it is still closed if no setup follows', async () => {
    const good = relayPath(TOKEN, sid(1));
    expect(isSignedRelayPath(TOKEN, good)).toBe(true);
    for (const bad of ['/relay', good.replace(sid(1), sid(2)), good.slice(0, -1) + (good.endsWith('0') ? '1' : '0'), relayPath('other', sid(1)), relayPath(TOKEN, sid(1), Date.now() - 400_000), good + '/x', '/relay/%2e/1.a']) expect(isSignedRelayPath(TOKEN, bad)).toBe(false);
    const s = await server({ setupTimeoutMs: 150 }); await closed(await s.dial('10.0.0.1', good)); expect(s.cap.usedMinutes()).toBe(0);
  });
  it('setup and the next messages written in one chunk are all taken', async () => {
    const s = await server(); const w = await s.dial('10.0.0.1', relayPath(TOKEN, sid(1))); let text = ''; w.on('message', (d) => { text += JSON.parse(d.toString()).token ?? ''; });
    const sock = (w as unknown as { _socket: { cork(): void; uncork(): void } })._socket;
    sock.cork(); w.send(JSON.stringify({ type: 'setup', callSid: sid(1), customParameters: { token: makeSessionToken(TOKEN, sid(1)) } }));
    w.send(JSON.stringify({ type: 'dtmf', digit: '1' })); w.send(JSON.stringify({ type: 'prompt', voicePrompt: 'recap', last: true })); sock.uncork();
    for (let i = 0; i < 100 && !text.includes('So far'); i++) await pause(10);
    expect(text).toContain('Night Desk.'); expect(text).toContain('So far'); expect(w.readyState).toBe(w.OPEN);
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
