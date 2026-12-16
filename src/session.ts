import { createHash } from 'node:crypto';
import {
  accuse, applyInterrupt, interruptReaction, truncateAssistantTurn, buildSystemParts, createGame, findSuspect, greeting, planTurn, recap,
  routeUtterance, slipClue, statesClue, suspectByDigit, switchTo, type CaseFile, type Game, type TurnPlan,
} from './engine.js';
import type { ChatMessage, LlmAdapter } from './llm.js';
import { filterSpeech } from './speech_filter.js';
import { parseInbound, type Outbound } from './protocol.js';
import { verifySessionToken } from './signature.js';
import type { VoiceMap } from './voices.js';

export interface SessionDeps {
  send: (m: Outbound) => void;
  close: () => void;
  llm: LlmAdapter;
  kase: CaseFile;
  voices: VoiceMap;
  secret?: string;
  dev: boolean;
  log?: (msg: string, ctx?: Record<string, unknown>) => void;
  now?: () => number;
  logReplies?: boolean;
  /** Seconds of speech per word used to delay hang-up until the last line has played (0 = hang up at once). */
  secPerWord?: number;
}

const FALLBACK = 'The line crackles... say that again?';
const MAX_PROMPT_CHARS = 500;
const MAX_TURNS = 150;
const MAX_CALL_MS = 20 * 60_000;
const RATE_WINDOW_MS = 20_000;
const RATE_MAX = 10;

export class CallSession {
  game: Game;
  ready = false;
  callRef = 'unknown';
  voiceKey: string | null = null;
  private turns = 0;
  private promptAt = 0;
  private startedAt: number;
  private stamps: number[] = [];
  private abort: AbortController | null = null;
  private history: Record<string, ChatMessage[]> = {};
  private chain: Promise<void> = Promise.resolve();

  constructor(private d: SessionDeps) {
    this.game = createGame(d.kase);
    this.startedAt = (d.now ?? Date.now)();
  }

  /** Messages are processed in order; an interrupt/new prompt aborts the speech in flight first. */
  onMessage(raw: string): Promise<void> {
    const m = parseInbound(raw);
    if (!m) { this.d.log?.('bad_message', { call: this.callRef }); return Promise.resolve(); }
    if (m.type === 'interrupt' || m.type === 'prompt') this.abort?.abort();
    this.chain = this.chain.then(() => this.handle(m)).catch((e) => this.d.log?.('handler_error', { call: this.callRef, err: String(e) }));
    return this.chain;
  }

  private async handle(m: NonNullable<ReturnType<typeof parseInbound>>): Promise<void> {
    if (m.type === 'setup') return this.onSetup(m);
    if (!this.ready || this.game.over) return;
    switch (m.type) {
      case 'interrupt': this.onInterrupt(m.utteranceUntilInterrupt, m.durationUntilInterruptMs); return;
      case 'dtmf': {
        const s = suspectByDigit(this.game, m.digit);
        if (s) await this.enterSuspect(s.id);
        return;
      }
      case 'prompt': if (m.last) await this.onPrompt(m.voicePrompt.slice(0, MAX_PROMPT_CHARS)); return;
      case 'error': this.d.log?.('twilio_error', { call: this.callRef, desc: m.description }); return;
      default: return;
    }
  }

  private onInterrupt(spoken: string, ms: number): void {
    this.d.log?.('interrupt', { call: this.callRef, ms });
    const id = this.game.active;
    const st = applyInterrupt(this.game, spoken, ms);
    if (!id || !st) return;
    const hist = this.history[id];
    if (hist) truncateAssistantTurn(hist, spoken);
    this.d.log?.('interrupt_reaction', { call: this.callRef, suspect: id, style: interruptReaction(this.game, id).style, composure: st.composure, trust: st.trust, interrupts: st.interrupts });
  }

  private async onSetup(m: Extract<ReturnType<typeof parseInbound>, { type: 'setup' }>): Promise<void> {
    this.callRef = createHash('sha256').update(m.callSid).digest('hex').slice(0, 10);
    if (!this.d.dev && !(this.d.secret && verifySessionToken(this.d.secret, m.callSid, m.customParameters.token))) {
      this.d.log?.('ws_setup_rejected', { call: this.callRef, reason: this.d.secret ? 'bad_token' : 'no_secret' });
      this.d.close();
      return;
    }
    this.ready = true;
    this.d.log?.('ws_setup_accepted', { call: this.callRef, case: this.d.kase.id });
    await this.speak('narrator', this.d.kase.narratorIntro);
  }

  private limited(): string | null {
    const now = (this.d.now ?? Date.now)();
    if (now - this.startedAt > MAX_CALL_MS || this.turns >= MAX_TURNS) return 'Time is up, detective. The night desk is closing. Call back tomorrow.';
    this.stamps = this.stamps.filter((t) => now - t < RATE_WINDOW_MS);
    if (this.stamps.length >= RATE_MAX) return 'Easy, detective. One question at a time.';
    this.stamps.push(now);
    this.turns++;
    return null;
  }

  private async onPrompt(text: string): Promise<void> {
    if (!text.trim() || this.ending) return;
    this.d.log?.('prompt', { call: this.callRef, chars: text.length });
    this.promptAt = Date.now();
    const lim = this.limited();
    if (lim) {
      await this.speak('narrator', lim);
      if (lim.startsWith('Time')) this.finish(lim);
      return;
    }
    const g = this.game;
    const r = routeUtterance(g, text);
    switch (r.kind) {
      case 'accuse': {
        const v = accuse(g, r.id);
        const said = await this.speak('narrator', v.text);
        this.finish(said || v.text);
        return;
      }
      case 'accuse-unknown': await this.speak('narrator', `Accuse who? Name ${this.game.kase.suspects.map((x) => x.name).join(', ').replace(/, ([^,]*)$/, ', or $1')}.`); return;
      case 'briefing': await this.speak('narrator', `${this.game.kase.narratorBriefing} ${this.game.kase.narratorHelp}`); return;
      case 'recap': await this.speak('narrator', `${this.game.kase.narratorHelp} ${recap(g)}`); return;
      case 'switch': await this.enterSuspect(r.id); return;
      case 'say': break;
    }
    if (!g.active) { await this.speak('narrator', this.game.kase.narratorHelp); return; }
    const plan = planTurn(g, text);
    const suspect = g.kase.suspects.find((s) => s.id === plan.suspectId)!;
    if (plan.clueId) this.d.log?.('clue_slip', { call: this.callRef, suspect: suspect.id, clue: plan.clueId });
    const hist = (this.history[suspect.id] ??= []);
    hist.push({ role: 'user', content: text });
    const clue = slipClue(g, plan);
    const reply = await this.speak(suspect.voice, (sig) => this.guardSlip(filterSpeech(this.stream(hist, plan, sig), [suspect.name]), clue, sig));
    if (reply) hist.push({ role: 'assistant', content: reply });
    if (hist.length > 12) hist.splice(0, hist.length - 12);
  }

  /** If the reply for a slip turn never states the clue, append the clue's plain sentence. */
  private async *guardSlip(src: AsyncIterable<string>, clue: { id: string; keywords: string[]; slipLine: string } | null, signal: AbortSignal): AsyncIterable<string> {
    let out = '';
    for await (const tok of src) { out += tok; yield tok; }
    if (clue && !signal.aborted && !statesClue(out, { id: clue.id, text: '', keywords: clue.keywords, slipLine: clue.slipLine })) {
      this.d.log?.('slip_guard', { call: this.callRef, clue: clue.id });
      yield `${out && !/\s$/.test(out) ? ' ' : ''}${clue.slipLine}`;
    }
  }

  private async enterSuspect(id: string): Promise<void> {
    this.d.log?.('suspect_switch', { call: this.callRef, to: id });
    switchTo(this.game, id);
    const s = this.game.kase.suspects.find((x) => x.id === id)!;
    const line = greeting(this.game, id);
    if (line) await this.speak(s.voice, line);
    else if (this.voiceKey !== s.voice) { const v = this.d.voices[s.voice]; if (v) this.d.send({ type: 'language', ttsLanguage: v.ttsLanguage, ttsProvider: v.ttsProvider, voice: v.voice }); this.voiceKey = s.voice; }
  }

  private stream(hist: ChatMessage[], plan: TurnPlan, signal: AbortSignal): AsyncIterable<string> {
    const parts = buildSystemParts(this.game, plan);
    const messages: ChatMessage[] = [{ role: 'system', content: parts.stable }, { role: 'system', content: parts.turn }, ...hist];
    return this.d.llm.generate(messages, { plan, maxTokens: 80, signal });
  }

  private ending = false;

  /** Hang up only after the last line has had time to play: Twilio drops the call the moment it gets 'end'. */
  private finish(lastLine = ''): void {
    if (this.ending) return;
    const spw = this.d.secPerWord ?? 0;
    const words = lastLine.trim() ? lastLine.trim().split(/\s+/).length : 0;
    const wait = spw && words ? Math.round(words * spw * 1000) + 2000 : 0;
    if (wait) this.ending = true;
    this.d.log?.('end_scheduled', { call: this.callRef, wait_ms: wait });
    const end = () => { this.d.send({ type: 'end' }); setTimeout(() => this.d.close(), 3000).unref?.(); };
    if (wait) setTimeout(end, wait).unref?.(); else end();
  }

  /** Switches voice if needed, streams tokens as they arrive, returns the spoken text. */
  private async speak(voiceKey: string, content: string | ((signal: AbortSignal) => AsyncIterable<string>)): Promise<string> {
    const ac = (this.abort = new AbortController());
    if (this.voiceKey !== voiceKey) {
      const v = this.d.voices[voiceKey];
      if (v) this.d.send({ type: 'language', ttsLanguage: v.ttsLanguage, ttsProvider: v.ttsProvider, voice: v.voice });
      this.voiceKey = voiceKey;
    }
    let out = '';
    let n = 0;
    const t0 = this.promptAt;
    const src = typeof content === 'function' ? content(ac.signal) : typeof content === 'string' ? (async function* () { for (const w of content.split(/(?<=\s)/)) yield w; })() : content;
    try {
      for await (const tok of src) {
        if (ac.signal.aborted) return out;
        out += tok;
        if (++n === 1 && typeof content === 'function' && t0) this.d.log?.('reply_start', { call: this.callRef, voice: voiceKey, latency_ms: Date.now() - t0 });
        this.d.send({ type: 'text', token: tok, last: false });
      }
    } catch (e) {
      if (ac.signal.aborted) return out;
      this.d.log?.('reply_error', { call: this.callRef, err: e instanceof Error ? e.name : 'unknown' });
      if (!out) { out = FALLBACK; this.d.send({ type: 'text', token: out, last: false }); }
    }
    if (!ac.signal.aborted) this.d.send({ type: 'text', token: '', last: true });
    this.d.log?.('reply_done', { call: this.callRef, voice: voiceKey, tokens: n, aborted: ac.signal.aborted, ...(this.d.logReplies ? { text: out } : {}) });
    return out;
  }
}

export { findSuspect };
