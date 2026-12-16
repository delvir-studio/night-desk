import { createHash } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { WebSocketServer } from 'ws';
import { loadTodaysCase } from './cases.js';
import type { CaseFile } from './engine.js';
import { MockAdapter, type LlmAdapter } from './llm.js';
import { AnthropicAdapter, selectProvider } from './anthropic.js';
import { CLOSED_TWIML, MinuteCap } from './cap.js';
import { join } from 'node:path';
import { MAX_MESSAGE_BYTES } from './protocol.js';
import { CallSession } from './session.js';
import { makeSessionToken, validateTwilioSignature } from './signature.js';
import { loadVoices, type VoiceMap } from './voices.js';

export interface ServerConfig {
  publicUrl: string; authToken?: string; dev: boolean; llm?: LlmAdapter; cap?: MinuteCap; kase?: CaseFile; voices?: VoiceMap; record?: boolean; secPerWord?: number;
  maxCallsPerMinute?: number; salt?: string;
  /** Close a socket that has not completed setup within this time (default 10 s). */
  setupTimeoutMs?: number;
  /** Refuse new WebSocket upgrades beyond this many live sockets (default 20). */
  maxConnections?: number;
}

export function configFromEnv(env = process.env): ServerConfig {
  const dev = env.NODE_ENV === 'development';
  const cfg: ServerConfig = { publicUrl: (env.PUBLIC_URL ?? '').replace(/\/$/, ''), authToken: env.TWILIO_AUTH_TOKEN, dev, salt: env.HASH_SALT, record: env.RECORD_CALLS === '1', secPerWord: Number(env.END_SEC_PER_WORD ?? 0.42) };
  if (selectProvider(env) === 'anthropic') cfg.llm = new AnthropicAdapter({ apiKey: env.ANTHROPIC_API_KEY });
  const capMin = Number(env.DAILY_MINUTE_CAP ?? 60);
  cfg.cap = new MinuteCap(Number.isFinite(capMin) && capMin >= 0 ? capMin : 60, join(env.DATA_DIR ?? 'data', 'minutes.json'));
  if (!dev && !cfg.publicUrl) throw new Error('PUBLIC_URL is required unless NODE_ENV=development');
  return cfg;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildTwiml(wsUrl: string, token: string, v: { ttsProvider: string; voice: string; ttsLanguage: string }, record = false): string {
  const rec = record ? '<Start><Recording track="both" channels="dual"/></Start>' : '';
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${rec}<Connect>` +
    `<ConversationRelay url="${esc(wsUrl)}" language="${esc(v.ttsLanguage)}" ttsProvider="${esc(v.ttsProvider)}" voice="${esc(v.voice)}" ` +
    `transcriptionProvider="Deepgram" dtmfDetection="true" interruptible="any">` +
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

  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  app.get('/healthz', async () => ({ ok: true }));

  app.post('/voice', async (req, reply) => {
    const params = (req.body ?? {}) as Record<string, string>;
    if (!cfg.dev && !cfg.authToken) { log('voice_unconfigured'); return reply.code(503).send('service unavailable'); }
    if (!cfg.dev) {
      const url = cfg.publicUrl + req.url;
      if (!cfg.authToken || !validateTwilioSignature(cfg.authToken, url, params, req.headers['x-twilio-signature'] as string | undefined)) {
        log('signature_rejected');
        return reply.code(403).send('forbidden');
      }
    }
    if (cap.exceeded()) { log('daily_cap_reached'); return reply.type('text/xml').send(CLOSED_TWIML); }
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
    const base = (cfg.publicUrl || `http://${req.headers.host}`).replace(/^http/, 'ws');
    const token = makeSessionToken(secret, callSid);
    return reply.type('text/xml').send(buildTwiml(`${base}/relay`, token, voices.narrator ?? { ttsProvider: 'Google', voice: 'en-US-Chirp3-HD-Orus', ttsLanguage: 'en-US' }, cfg.record === true));
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  app.server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/relay') || (!cfg.dev && !cfg.authToken)) { log('ws_upgrade_rejected', { reason: !req.url?.startsWith('/relay') ? 'bad_path' : 'unconfigured' }); socket.destroy(); return; }
    if (wss.clients.size >= (cfg.maxConnections ?? 20)) { log('ws_upgrade_rejected', { reason: 'too_many' }); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const startedAt = Date.now();
      const kase = cfg.kase ?? loadTodaysCase();
      log('ws_open', { case: kase.id });
      ws.on('close', (code) => { const sec = (Date.now() - startedAt) / 1000; cap.addSeconds(sec); log('ws_close', { call: session.callRef, code, duration_s: Math.round(sec * 10) / 10 }); });
      const session = new CallSession({
        send: (m) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); },
        close: () => ws.close(),
        llm, kase, voices, secret: cfg.authToken, dev: cfg.dev, log, logReplies: process.env.LOG_REPLIES === '1', secPerWord: cfg.secPerWord ?? 0,
      });
      const setupTimer = setTimeout(() => { if (!session.ready) { log('ws_setup_timeout'); ws.terminate(); } }, cfg.setupTimeoutMs ?? 10_000);
      setupTimer.unref();
      ws.on('close', () => clearTimeout(setupTimer));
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
  app.addHook('onClose', async () => { wss.close(); });
  return app;
}
