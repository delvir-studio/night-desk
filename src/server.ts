import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import { loadTodaysCase } from './cases.js';
import type { CaseFile } from './engine.js';
import { MockAdapter, type LlmAdapter } from './llm.js';
import { AnthropicAdapter, selectProvider } from './anthropic.js';
import { BUSY_TWIML, CLOSED_TWIML, HANGUP_TWIML, MinuteCap, type Room } from './cap.js';
import { join } from 'node:path';
import { MAX_MESSAGE_BYTES } from './protocol.js';
import { CallSession } from './session.js';
import { makeSessionToken, validateTwilioSignature, TOKEN_TTL_S, verifySessionToken } from './signature.js';
import { loadVoices, type VoiceMap } from './voices.js';

export interface ServerConfig {
  publicUrl: string; authToken?: string; dev: boolean; llm?: LlmAdapter; cap?: MinuteCap; kase?: CaseFile; voices?: VoiceMap; record?: boolean; secPerWord?: number;
  maxCallsPerMinute?: number; salt?: string;
  /** Close a socket that has not completed setup within this time (default 5 s). */
  setupTimeoutMs?: number;
  /** Overrides HUNCH_QUESTIONS_PER_CALL (emergency.ts), which ships as 0: net off. */
  hunchQuestions?: number;
  /** MODEL_DANGER_FLAG (danger_marker.ts), off by default. */
  modelDangerFlag?: boolean;
  /** Verified calls at once (default MAX_LIVE_CALLS). Sockets that have not proved they are a call never count here. */
  maxConnections?: number;
  /** Sockets waiting for setup, in total (default 64) and per source address (default 8). A newcomer pushes out the oldest. Sockets opened with a signed call address are not in this list. */
  maxPending?: number;
  maxPendingPerAddress?: number;
}

export function configFromEnv(env = process.env): ServerConfig {
  const dev = env.NODE_ENV === 'development';
  const cfg: ServerConfig = { publicUrl: (env.PUBLIC_URL ?? '').replace(/\/$/, ''), authToken: env.TWILIO_AUTH_TOKEN, dev, salt: env.HASH_SALT, record: env.RECORD_CALLS === '1', secPerWord: Number(env.END_SEC_PER_WORD ?? 0.42) };
  cfg.modelDangerFlag = /^(?:1|on|true)$/i.test(env.MODEL_DANGER_FLAG ?? '');
  if (/^\d+$/.test(env.HUNCH_QUESTIONS ?? '')) cfg.hunchQuestions = Number(env.HUNCH_QUESTIONS);
  if (selectProvider(env) === 'anthropic') cfg.llm = new AnthropicAdapter({ apiKey: env.ANTHROPIC_API_KEY });
  const capMin = Number(env.DAILY_MINUTE_CAP ?? 60);
  cfg.cap = new MinuteCap(Number.isFinite(capMin) && capMin >= 0 ? capMin : 60, join(env.DATA_DIR ?? 'data', 'minutes.json'));
  if (!dev && !cfg.publicUrl) throw new Error('PUBLIC_URL is required unless NODE_ENV=development');
  return cfg;
}

/** The proxy on this machine appends the real client to X-Forwarded-For; from anywhere else that header is not trusted. */
export function sourceAddress(req: IncomingMessage): string {
  const peer = req.socket.remoteAddress ?? 'unknown';
  if (!/^(?:127\.|::1$|::ffff:127\.)/.test(peer)) return peer;
  return String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim() || peer;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Words the speech recognizer should expect: the suspects, the ways to refer to them and the game commands. */
export function speechHints(kase: CaseFile): string {
  const cap = (w: string) => w.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  const names = kase.suspects.flatMap((s) => [s.name, ...s.name.split(' '), ...s.aliases.filter((a) => /^(?:miss|mister) /.test(a)).map(cap)]);
  const roles = kase.suspects.flatMap((s) => s.aliases.filter((a) => !/^(?:miss|mister) /.test(a) && !s.name.toLowerCase().includes(a)));
  const victim = kase.victim.split(',')[0]!;
  const words = [...names, victim, ...roles, 'I accuse', 'let me talk to', 'next suspect', 'number one', 'number two', 'number three', 'recap', 'what happened'];
  return [...new Set(words.map((w) => w.replace(/,/g, ' ').trim()))].join(',');
}

/** At about $0.08 a minute (README: $0.40 per 5 minutes) four full-length calls cost about $6.40; twenty would cost $32. */
export const MAX_LIVE_CALLS = 4;

/** The relay address of one call: /relay/<call>/<signed token>, so its socket is known to be a real call before it says a word. */
export function relayPath(secret: string, callSid: string, nowMs = Date.now()): string {
  return `/relay/${encodeURIComponent(callSid)}/${makeSessionToken(secret, callSid, nowMs)}`;
}
export function isSignedRelayPath(secret: string, url: string): boolean {
  const m = /^\/relay\/([A-Za-z0-9]{1,64})\/([0-9]+\.[0-9a-f]+)$/.exec(url);
  return !!m && verifySessionToken(secret, m[1]!, m[2]);
}

export interface TwimlOptions { record?: boolean; hints?: string; action?: string }

export function buildTwiml(wsUrl: string, token: string, v: { ttsProvider: string; voice: string; ttsLanguage: string }, opts: TwimlOptions = {}): string {
  const rec = opts.record ? '<Start><Recording track="both" channels="dual"/></Start>' : '';
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${rec}<Connect${opts.action ? ` action="${esc(opts.action)}" method="POST"` : ''}>` +
    `<ConversationRelay url="${esc(wsUrl)}" language="${esc(v.ttsLanguage)}" ttsProvider="${esc(v.ttsProvider)}" voice="${esc(v.voice)}" ` +
    `transcriptionProvider="Deepgram" dtmfDetection="true" interruptible="any"${opts.hints ? ` hints="${esc(opts.hints)}"` : ''}>` +
    `<Parameter name="token" value="${esc(token)}"/></ConversationRelay></Connect></Response>`;
}

export function buildServer(cfg: ServerConfig): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  const voices = cfg.voices ?? loadVoices();
  const llm = cfg.llm ?? new MockAdapter();
  const cap = cfg.cap ?? new MinuteCap(60);
  const secret = cfg.authToken ?? 'dev-secret';
  const log = (msg: string, ctx: Record<string, unknown> = {}) => console.log(JSON.stringify({ msg, ...ctx }));
  const hits = new Map<string, number[]>();
  const limit = cfg.maxCallsPerMinute ?? 6;
  const maxCalls = cfg.maxConnections ?? MAX_LIVE_CALLS;
  let liveCalls = 0;
  const room = (): Room => { const r = cap.room(); return r === 'ok' && liveCalls >= maxCalls ? 'busy' : r; };
  /** Unsigned sockets that have not proved they are a call, oldest first, with their source address. */
  const pending = new Map<WebSocket, string>();

  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  app.get('/healthz', async () => ({ ok: true }));

  /** Twilio webhooks only: answers and returns false when the request is not a signed one. */
  const signed = (req: FastifyRequest, reply: FastifyReply): boolean => {
    if (cfg.dev) return true;
    if (!cfg.authToken) { log('voice_unconfigured'); void reply.code(503).send('service unavailable'); return false; }
    const params = (req.body ?? {}) as Record<string, string>;
    if (validateTwilioSignature(cfg.authToken, cfg.publicUrl + req.url, params, req.headers['x-twilio-signature'] as string | undefined)) return true;
    log('signature_rejected');
    void reply.code(403).send('forbidden');
    return false;
  };

  /** Twilio asks here when the relay is over. If it failed to connect or dropped, the caller hears why instead of dead air. */
  app.post('/relay-ended', async (req, reply) => {
    if (!signed(req, reply)) return reply;
    const p = (req.body ?? {}) as Record<string, string>;
    const failed = p.SessionStatus === 'failed' || Boolean(p.ErrorCode);
    if (failed) log('relay_failed', { code: String(p.ErrorCode ?? '').replace(/\D/g, '').slice(0, 8) });
    return reply.type('text/xml').send(!failed ? HANGUP_TWIML : cap.room() === 'closed' ? CLOSED_TWIML : BUSY_TWIML);
  });

  app.post('/voice', async (req, reply) => {
    if (!signed(req, reply)) return reply;
    const params = (req.body ?? {}) as Record<string, string>;
    const free = room();
    if (free === 'closed') { log('daily_cap_reached'); return reply.type('text/xml').send(CLOSED_TWIML); }
    if (free === 'busy') { log('all_lines_busy'); return reply.type('text/xml').send(BUSY_TWIML); }
    const callSid = String(params.CallSid ?? '').slice(0, 64);
    if (!/^CA[0-9a-f]{32}$/i.test(callSid) && !cfg.dev) return reply.code(400).send('bad request');
    const who = createHash('sha256').update((cfg.salt ?? '') + String(params.From ?? '')).digest('hex').slice(0, 16);
    const now = Date.now();
    const recent = (hits.get(who) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= limit) {
      hits.set(who, recent);
      return reply.type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response><Say>The line is busy. Try again in a minute.</Say><Hangup/></Response>');
    }
    recent.push(now); hits.set(who, recent);
    const web = cfg.publicUrl || `http://${req.headers.host}`;
    const base = web.replace(/^http/, 'ws');
    const token = makeSessionToken(secret, callSid);
    return reply.type('text/xml').send(buildTwiml(base + relayPath(secret, callSid), token, voices.narrator ?? { ttsProvider: 'Google', voice: 'en-US-Chirp3-HD-Orus', ttsLanguage: 'en-US' }, { record: cfg.record === true, hints: speechHints(cfg.kase ?? loadTodaysCase()), action: `${web}/relay-ended` }));
  });

  /** Calls that have had their session, until their token has long expired. One token opens one session, ever. */
  const usedCalls = new Map<string, number>();
  const firstUse = (callSid: string): boolean => {
    const now = Date.now();
    for (const [k, until] of usedCalls) { if (until > now) break; usedCalls.delete(k); }
    if (usedCalls.has(callSid)) return false;
    usedCalls.set(callSid, now + 2 * TOKEN_TTL_S * 1000);
    return true;
  };

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  app.server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/relay') || (!cfg.dev && !cfg.authToken)) { log('ws_upgrade_rejected', { reason: !req.url?.startsWith('/relay') ? 'bad_path' : 'unconfigured' }); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const from = sourceAddress(req);
      // Refusing newcomers would let idle sockets lock real calls out, so the oldest idle one makes room instead.
      // A real call sends its setup at once and leaves this list within a moment.
      // One opened with a signed call address is a real call already: it never joins the list, so no flood can push it out.
      if (!isSignedRelayPath(secret, req.url ?? '')) {
        const mine = [...pending].filter(([, a]) => a === from).map(([w]) => w);
        const drop = mine.length >= (cfg.maxPendingPerAddress ?? 8) ? mine[0] : pending.size >= (cfg.maxPending ?? 64) ? pending.keys().next().value : undefined;
        if (drop) { pending.delete(drop); drop.terminate(); }
        pending.set(ws, from);
      }

      let startedAt = 0;
      let stopCounting: (() => void) | null = null;
      const kase = cfg.kase ?? loadTodaysCase();
      const session = new CallSession({
        send: (m) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); },
        close: () => { ws.close(); setTimeout(() => ws.terminate(), 1000).unref(); },
        // The call was verified: only now does it take a line and start using the day's minutes.
        onAccepted: (callSid) => {
          if (!cfg.dev && !firstUse(callSid)) return 'used';
          pending.delete(ws); clearTimeout(setupTimer);
          if (ws.readyState !== ws.OPEN) return 'busy';
          const free = room();
          if (free !== 'ok') return free;
          liveCalls++; startedAt = Date.now(); stopCounting = cap.start();
          return 'ok';
        },
        llm, kase, voices, secret: cfg.authToken, dev: cfg.dev, log, hunchQuestions: cfg.hunchQuestions, modelDangerFlag: cfg.modelDangerFlag, logReplies: process.env.LOG_REPLIES === '1', secPerWord: cfg.secPerWord ?? 0,
      });
      const setupTimer = setTimeout(() => { if (!session.ready) { log('ws_setup_timeout'); ws.terminate(); } }, cfg.setupTimeoutMs ?? 5_000);
      setupTimer.unref();
      ws.on('close', (code) => {
        pending.delete(ws); clearTimeout(setupTimer); session.dispose();
        if (!stopCounting) return;
        stopCounting(); stopCounting = null; liveCalls--;
        log('ws_close', { call: session.callRef, code, duration_s: Math.round((Date.now() - startedAt) / 100) / 10 });
      });
      ws.on('message', (data) => { void session.onMessage(data.toString()); });
      ws.on('error', () => ws.close());
    });
  });
  app.addHook('preClose', async () => {
    // Drop live calls first so their minutes reach the daily counter before the process exits.
    for (const c of wss.clients) c.terminate();
    for (let i = 0; i < 50 && wss.clients.size > 0; i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 20));
  });
  // Keeps the saved counter close to the truth during long calls, so even a crash loses seconds, not the whole call.
  const saver = setInterval(() => { if (liveCalls) cap.sync(); }, 15_000);
  saver.unref();
  app.addHook('onClose', async () => { clearInterval(saver); wss.close(); });
  return app;
}
