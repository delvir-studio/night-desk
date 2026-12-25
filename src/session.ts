import { createHash } from 'node:crypto';
import {
  accuse, applyInterrupt, interruptReaction, truncateAssistantTurn, buildSystemParts, confirmsAccusation, createGame, greeting, planTurn, recap,
  routeUtterance, slipClue, statesClue, suspectByDigit, switchTo, type CaseFile, type Game, type SuspectDef, type TurnPlan,
} from './engine.js';
import { EMERGENCY_CHECK, EMERGENCY_LINE, HUNCH_QUESTIONS_PER_CALL, emergency, emergencyReply, outOfStory } from './emergency.js';
import { FALLBACK_LINE, type ChatMessage, type LlmAdapter } from './llm.js';
import { DangerFlag, MAX_FLAGGED_LINES, watchForDanger } from './danger_marker.js';
import { filterSpeech } from './speech_filter.js';
import { BUSY_LINE, CLOSED_LINE, HARD_STOP_MS, type Room } from './cap.js';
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
  /** Called once the caller is verified. 'busy' and 'closed' are spoken to the caller; 'used' (this call already had its session) just closes. */
  onAccepted?: (callSid: string) => Room | 'used';
  /** Questions on a hunch allowed in this call (default HUNCH_QUESTIONS_PER_CALL; 0 = none). */
  hunchQuestions?: number;
  /** Let the suspects' replies raise the danger flag (default off, see danger_marker.ts). */
  modelDangerFlag?: boolean;
  logReplies?: boolean;
  /** Seconds of speech per word used to delay hang-up until the last line has played (0 = hang up at once). */
  secPerWord?: number;
}

const MAX_TURNS = 150;
const RATE_WINDOW_MS = 20_000;
const RATE_MAX = 10;

/** Silence is counted from the later of the caller's last input and the end of our own speech. */
export const SILENCE_FIRST_MS = 25_000;
export const SILENCE_SECOND_MS = 50_000;
export const SILENCE_END_MS = 75_000;
/** Whole-call limit, on timers, whatever the caller does. */
export const MAX_CALL_MS = 20 * 60_000;
export const WRAP_UP_MS = 19 * 60_000;
export const CLOSING_MS = MAX_CALL_MS - 10_000;
/** 'end' goes out this long before the absolute limit, which leaves time to close a socket that ignores it. */
export const HARD_STOP_MARGIN_MS = 4_000;
/** After the caller cuts into the last line, the line stays up this long for what they are saying. */
export const LAST_WORDS_MS = 5_000;
/** Slow reply: a filler line, then the fallback line. Counted from the caller's words arriving. */
export const FILLER_MS = 3_000;
export const REPLY_DEADLINE_MS = 9_500;
/** A reply that started and then went quiet for this long is treated as broken. */
export const STALL_MS = 4_000;

export const LINES = {
  silence1: 'Still there, detective? Ask a question, or say a name.',
  silence2: 'The line has gone quiet, detective. Say something, or I will have to hang up.',
  silenceEnd: 'No answer. The night desk is hanging up now. Call back any time, detective.',
  wrapUp: 'One minute left tonight, detective. If you know who did it, say I accuse, and a name.',
  timeUp: 'Time is up, detective. The night desk is closing. Call back tomorrow.',
  slowDown: 'Easy, detective. One question at a time.',
  notYet: 'All right, detective. Keep asking.',
  notEmergency: 'Good. Back to the case, detective.',
  howto: 'Question the suspects until one of them slips. When you know who did it, say I accuse, and a name. Then say yes when I ask if you are sure.',
  hint: 'If that is your accusation, detective, say I accuse, and the name.',
  closing: 'Case closed. Good night, detective.',
  goodNight: 'Good night, detective.',
  recovery: 'The line crackled there. Ask me that again.',
  fillers: ['Hold on. Let me think.', 'Give me a second, detective.', 'Let me think back.'],
} as const;

type EndReason = 'verdict' | 'time' | 'silence';
const TIMED_OUT = Symbol('timed out');
const speakable = (t: string) => /[a-z0-9]/i.test(t);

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
  private setupSeen = false;
  private hinted = false;
  /** What "repeat that" plays again. Nudges are not worth repeating and never land here. */
  private last: { voice: string; text: string } | null = null;
  private pendingAccusation: string | null = null;
  private askedTwice = false;
  private pendingEmergency = false;
  /** The reply just read carried the danger marker instead of a line. */
  private danger = false;
  private flagged = 0;
  private quiet = false;
  private ending: EndReason | null = null;
  private ended = false;
  private closingSaid = false;
  private cutTwice = false;
  private emergencyInEnding = false;
  /** A line that must be heard, or the caller's last words, are in progress until then. */
  private holdUntil = 0;
  /** How often the desk may still ask on a mere hunch. A clear no ends it. */
  private hunchesLeft: number;
  private endTimer: NodeJS.Timeout | undefined;
  private callTimers: NodeJS.Timeout[] = [];
  private silenceTimer: NodeJS.Timeout | undefined;
  private inputs = 0;
  private playingUntil = 0;
  private fillers = 0;

  constructor(private d: SessionDeps) {
    this.game = createGame(d.kase);
    this.hunchesLeft = d.hunchQuestions ?? HUNCH_QUESTIONS_PER_CALL;
    this.startedAt = (d.now ?? Date.now)();
  }

  /** Messages are processed in order; an interrupt/new prompt aborts the speech in flight first. */
  onMessage(raw: string): Promise<void> {
    const m = parseInbound(raw);
    // Setup must come first, but it is handled in turn: whatever arrives behind it waits in the queue.
    if (m?.type === 'setup') this.setupSeen = true;
    if (!this.setupSeen) { this.d.log?.('ws_no_setup', { call: this.callRef }); this.d.close(); return Promise.resolve(); }
    if (!m) { this.d.log?.('bad_message', { call: this.callRef }); return Promise.resolve(); }
    const input = m.type === 'interrupt' || m.type === 'prompt' || m.type === 'dtmf';
    if (m.type === 'interrupt' || m.type === 'prompt') this.abort?.abort();
    if (input) { this.inputs++; clearTimeout(this.silenceTimer); }
    return this.enqueue(async () => { await this.handle(m); if (input || m.type === 'setup') this.armSilence(); });
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    this.chain = this.chain.then(job).catch((e) => this.d.log?.('handler_error', { call: this.callRef, err: e instanceof Error ? e.name : 'unknown' }));
    return this.chain;
  }

  /** The socket is gone: stop every timer and any reply in flight. */
  dispose(): void {
    this.ended = true;
    this.abort?.abort();
    clearTimeout(this.silenceTimer); clearTimeout(this.endTimer);
    for (const t of this.callTimers) clearTimeout(t);
  }

  private async handle(m: NonNullable<ReturnType<typeof parseInbound>>): Promise<void> {
    if (m.type === 'setup') return this.onSetup(m);
    if (!this.ready || this.ended) return;
    if (m.type === 'error') { this.d.log?.('twilio_error', { call: this.callRef, desc: m.description }); return; }
    if (m.type === 'info' || m.type === 'prompt' && !m.last) return;
    // The caller came back while the desk was saying goodbye to a silent line: carry on.
    if (this.ending === 'silence') { this.ending = null; clearTimeout(this.endTimer); }
    if (this.ending) return this.whileEnding(m);
    switch (m.type) {
      case 'interrupt': this.onInterrupt(m.utteranceUntilInterrupt, m.durationUntilInterruptMs); return;
      case 'dtmf': {
        const s = suspectByDigit(this.game, m.digit);
        if (!s) return;
        const lim = this.limited();
        if (lim === LINES.timeUp) { await this.speak('narrator', lim); this.finish(lim, 'time'); return; }
        if (lim) return;
        this.pendingAccusation = null; this.pendingEmergency = false; this.quiet = false;
        await this.enterSuspect(s.id);
        return;
      }
      case 'prompt': await this.onPrompt(m.voicePrompt); return;
    }
  }

  /**
   * The last line is playing. Cutting it off gets one short closing line, then the caller's own words are waited for
   * briefly: an emergency still gets the fixed line, once. Nothing here can keep the call open past the hard stop.
   */
  private async whileEnding(m: { type: string; voicePrompt?: string }): Promise<void> {
    const reason = this.ending!;
    if (m.type === 'prompt') {
      if (!this.emergencyInEnding && emergency(m.voicePrompt ?? '', this.d.kase)) {
        this.emergencyInEnding = true;
        this.d.log?.('emergency_line', { call: this.callRef, by: 'words' });
        await this.speak('narrator', EMERGENCY_LINE);
        this.finish(EMERGENCY_LINE, reason);
        this.holdUntil = this.playingUntil + 2_000;
      } else if (this.cutTwice && !this.emergencyInEnding) this.hangUp();
      return;
    }
    if (m.type !== 'interrupt') return;
    this.playingUntil = Date.now();
    this.d.log?.('ending_interrupted', { call: this.callRef });
    if (this.cutTwice || this.emergencyInEnding) { this.hangUp(); return; }
    if (this.closingSaid) this.cutTwice = true;
    else {
      this.closingSaid = true;
      const line = reason === 'verdict' ? LINES.closing : LINES.goodNight;
      await this.speak('narrator', line);
    }
    if (this.ended) return;
    this.finish('', reason, LAST_WORDS_MS);
    this.holdUntil = Date.now() + LAST_WORDS_MS;
  }

  private armSilence(): void {
    clearTimeout(this.silenceTimer);
    if (!this.ready || this.ending || this.ended) return;
    const base = Math.max(Date.now(), this.playingUntil);
    const seen = this.inputs;
    const at = (ms: number, job: () => Promise<void>) => {
      this.silenceTimer = setTimeout(() => {
        void this.enqueue(async () => { if (seen === this.inputs && !this.ending && !this.ended) await job(); });
      }, Math.max(0, base + ms - Date.now()));
      this.silenceTimer.unref?.();
    };
    const nudge = async (line: string) => {
      this.d.log?.('silence', { call: this.callRef });
      if (this.pendingEmergency) { this.pendingEmergency = false; await this.emergencyLine(); return; }
      if (this.quiet) return;
      if (this.pendingAccusation) await this.speak('narrator', this.confirmLine(this.pendingAccusation)); else await this.speak('narrator', line, false);
    };
    at(SILENCE_FIRST_MS, async () => {
      await nudge(LINES.silence1);
      if (seen !== this.inputs) return;
      at(SILENCE_SECOND_MS, async () => {
        await nudge(LINES.silence2);
        if (seen !== this.inputs) return;
        at(SILENCE_END_MS, async () => {
          const line = this.quiet ? '' : LINES.silenceEnd;
          if (line) await this.speak('narrator', line);
          if (seen === this.inputs) this.finish(line, 'silence');
        });
      });
    });
  }

  private startCallTimers(): void {
    const at = (ms: number, job: () => void) => { const t = setTimeout(job, ms); t.unref?.(); this.callTimers.push(t); };
    at(WRAP_UP_MS, () => { void this.enqueue(async () => { if (!this.ending && !this.ended && !this.quiet) await this.speak('narrator', LINES.wrapUp); }); });
    at(CLOSING_MS, () => {
      if (this.ending || this.ended) return;
      this.abort?.abort();
      void this.enqueue(async () => {
        if (this.ending === 'verdict' || this.ended) return;
        await this.speak('narrator', LINES.timeUp);
        this.finish(LINES.timeUp, 'time');
      });
    });
    // A verdict, the emergency line or the caller's last words may finish: their own hang-up is scheduled.
    at(MAX_CALL_MS, () => { if (this.ending !== 'verdict' && !(this.ending && this.holdUntil > Date.now())) this.hangUp(); });
    // Nothing at all outlasts this.
    at(HARD_STOP_MS - HARD_STOP_MARGIN_MS, () => this.hangUp());
  }

  private onInterrupt(spoken: string, ms: number): void {
    this.d.log?.('interrupt', { call: this.callRef, ms });
    this.playingUntil = Date.now();
    const id = this.game.active;
    // Talking over the desk is not talking over the suspect.
    if (!id || this.voiceKey !== this.suspect(id).voice) return;
    const st = applyInterrupt(this.game, spoken, ms);
    if (!st) return;
    const hist = this.history[id];
    if (hist) truncateAssistantTurn(hist, spoken);
    this.d.log?.('interrupt_reaction', { call: this.callRef, suspect: id, style: interruptReaction(this.game, id).style, composure: st.composure, trust: st.trust, interrupts: st.interrupts });
  }

  private async onSetup(m: Extract<ReturnType<typeof parseInbound>, { type: 'setup' }>): Promise<void> {
    if (this.ready || this.ended) return;
    this.callRef = createHash('sha256').update(m.callSid).digest('hex').slice(0, 10);
    if (!this.d.dev && !(this.d.secret && verifySessionToken(this.d.secret, m.callSid, m.customParameters.token))) {
      this.d.log?.('ws_setup_rejected', { call: this.callRef, reason: this.d.secret ? 'bad_token' : 'no_secret' });
      this.d.close();
      return;
    }
    const room = this.d.onAccepted?.(m.callSid) ?? 'ok';
    if (room === 'used') { this.d.log?.('ws_setup_rejected', { call: this.callRef, reason: room }); this.d.close(); return; }
    if (room !== 'ok') {
      // The last line went to someone else after this call was answered. Say so here: how the close is reported does not matter then.
      const line = room === 'closed' ? CLOSED_LINE : BUSY_LINE;
      this.d.log?.('ws_setup_rejected', { call: this.callRef, reason: room });
      this.d.send({ type: 'text', token: line, last: true, interruptible: false });
      this.played(line);
      this.finish(line, 'time');
      return;
    }
    this.ready = true;
    this.startedAt = (this.d.now ?? Date.now)();
    this.startCallTimers();
    this.d.log?.('ws_setup_accepted', { call: this.callRef, case: this.d.kase.id });
    await this.speak('narrator', this.d.kase.narratorIntro);
  }

  /** Remember the suspect on the line and what has been revealed, so a turn can be taken back. */
  private snapshot(): () => void {
    const g = this.game; const id = g.active!; const st = g.state[id]!;
    const was = { ...st, revealed: new Set(st.revealed) }; const revealed = new Set(g.revealed);
    return () => { g.state[id] = was; g.revealed = revealed; };
  }

  private async repeatLast(): Promise<void> {
    const l = this.last;
    if (!l) { await this.speak('narrator', this.game.kase.narratorHelp); return; }
    // The question about a real emergency stays open, and the fixed line stays quiet afterwards, when heard twice.
    if (l.text === EMERGENCY_CHECK) this.pendingEmergency = true;
    if (l.text === EMERGENCY_LINE) this.quiet = true;
    await this.speak(l.voice, l.text);
  }

  private limited(): string | null {
    const now = (this.d.now ?? Date.now)();
    if (now - this.startedAt > MAX_CALL_MS || this.turns >= MAX_TURNS) return LINES.timeUp;
    this.stamps = this.stamps.filter((t) => now - t < RATE_WINDOW_MS);
    if (this.stamps.length >= RATE_MAX) return LINES.slowDown;
    this.stamps.push(now);
    this.turns++;
    return null;
  }

  private suspect(id: string): SuspectDef { return this.game.kase.suspects.find((x) => x.id === id)!; }

  private confirmLine(id: string): string {
    return `You are accusing ${this.suspect(id).name.split(' ')[0]}. Is that your final answer?`;
  }

  private async askToConfirm(id: string): Promise<void> {
    this.askedTwice = this.pendingAccusation === id;
    this.pendingAccusation = id;
    this.d.log?.('accuse_confirm', { call: this.callRef });
    await this.speak('narrator', this.confirmLine(id) + (this.askedTwice ? ' Say yes to close the case, or no to keep asking.' : ''));
  }

  /** Real-world trouble comes before the game, the rate limit and anything pending. True when it was handled here. */
  private async handleEmergency(text: string): Promise<boolean> {
    const g = this.game;
    const asked = this.pendingEmergency;
    this.pendingEmergency = false; this.quiet = false;
    if (asked) {
      if (routeUtterance(g, text).kind === 'repeat') return false; // replayed, and still waiting for its answer
      const reply = emergencyReply(g, text);
      if (reply === 'real') return this.emergencyLine();
      this.hunchesLeft = 0;
      if (reply === 'game') return false;
      await this.speak('narrator', LINES.notEmergency + (this.pendingAccusation ? ` ${this.confirmLine(this.pendingAccusation)}` : ''));
      return true;
    }
    const e = emergency(text, g.kase);
    if (e === 'real') return this.emergencyLine();
    if (!e) {
      if (this.hunchesLeft <= 0 || this.pendingAccusation || !outOfStory(g, text)) return false;
      this.hunchesLeft--;
    }
    this.pendingEmergency = true;
    await this.speak('narrator', EMERGENCY_CHECK);
    return true;
  }

  private async emergencyLine(by: 'words' | 'reply' = 'words'): Promise<true> {
    this.d.log?.('emergency_line', { call: this.callRef, by });
    this.pendingAccusation = null; this.quiet = true;
    await this.speak('narrator', EMERGENCY_LINE);
    // The closing timer must not cut it off if it starts seconds before the end.
    this.holdUntil = this.playingUntil + 1_000;
    return true;
  }

  private async onPrompt(text: string): Promise<void> {
    if (!text.trim()) return;
    this.d.log?.('prompt', { call: this.callRef, chars: text.length });
    this.promptAt = Date.now();
    if (await this.handleEmergency(text)) return;
    const lim = this.limited();
    if (lim) {
      await this.speak('narrator', lim, false);
      if (lim === LINES.timeUp) this.finish(lim, 'time');
      return;
    }
    const g = this.game;
    const accused = this.pendingAccusation;
    const r = routeUtterance(g, text);
    if (accused) {
      const answer = confirmsAccusation(g, accused, text);
      if (answer === 'repeat') { await this.askToConfirm(accused); return; }
      if (typeof answer === 'object') { await this.askToConfirm(answer.other); return; }
      // An unclear reply that plainly asks for something else is taken as that; any other unclear reply is asked again.
      if (answer === 'unclear' && ['say', 'hint', 'accuse-unknown', 'briefing'].includes(r.kind)) { await this.askToConfirm(accused); return; }
      // "Repeat that" plays the question again, so it is still waiting for its answer.
      if (answer === 'yes' || answer === 'no' || r.kind !== 'repeat') this.pendingAccusation = null;
      if (answer === 'yes') {
        const v = accuse(g, accused);
        const said = await this.speak('narrator', v.text);
        this.finish(said || v.text);
        return;
      }
      if (answer === 'no') { await this.speak('narrator', LINES.notYet); return; }
    }
    switch (r.kind) {
      case 'accuse': await this.askToConfirm(r.id); return;
      case 'accuse-unknown': await this.speak('narrator', `Accuse who? Name ${this.game.kase.suspects.map((x) => x.name).join(', ').replace(/, ([^,]*)$/, ', or $1')}.`); return;
      case 'briefing': await this.speak('narrator', `${this.game.kase.narratorBriefing} ${this.game.kase.narratorHelp}`); return;
      case 'recap': await this.speak('narrator', `${this.game.kase.narratorHelp} ${recap(g)}`); return;
      case 'switch': await this.enterSuspect(r.id); return;
      case 'repeat': await this.repeatLast(); return;
      case 'suspects': await this.speak('narrator', `Your suspects. ${g.kase.suspects.map((x, i) => `${['One', 'Two', 'Three'][i]}, ${x.name}.`).join(' ')} ${g.kase.narratorHelp}`); return;
      case 'howto': await this.speak('narrator', LINES.howto); return;
      case 'hint':
        if (this.hinted) break;
        this.hinted = true;
        await this.speak('narrator', LINES.hint);
        return;
      case 'say': break;
    }
    if (!g.active) { await this.speak('narrator', this.game.kase.narratorHelp); return; }
    const undo = this.snapshot();
    const plan = planTurn(g, text);
    const suspect = g.kase.suspects.find((s) => s.id === plan.suspectId)!;
    this.danger = false;
    if (plan.clueId) this.d.log?.('clue_slip', { call: this.callRef, suspect: suspect.id, clue: plan.clueId });
    const hist = (this.history[suspect.id] ??= []);
    hist.push({ role: 'user', content: text });
    const clue = slipClue(g, plan);
    const reply = await this.speak(suspect.voice, (sig) => this.reply(hist, plan, suspect, clue, sig));
    if (this.danger) {
      // Out of the story: the turn never happened for the suspect, who would otherwise answer it again and again.
      this.danger = false;
      hist.pop(); undo();
      await this.emergencyLine('reply');
      return;
    }
    // The desk's own fallback is not something the suspect said.
    if (reply && reply !== FALLBACK_LINE) hist.push({ role: 'assistant', content: reply });
    if (hist.length > 12) hist.splice(0, hist.length - 12);
  }

  /**
   * One suspect reply that always ends in something said: a filler when the first words are slow, the fallback line when
   * nothing usable came, a recovery line when the reply broke off, and the clue's own sentence when a slip turn missed it.
   */
  private async *reply(hist: ChatMessage[], plan: TurnPlan, suspect: SuspectDef, clue: { id: string; keywords: string[]; slipLine: string } | null, signal: AbortSignal): AsyncIterable<string> {
    const stop = new AbortController();
    const onAbort = () => stop.abort();
    if (signal.aborted) return;
    signal.addEventListener('abort', onAbort, { once: true });
    const it = filterSpeech(watchForDanger(this.stream(hist, plan, stop.signal)), [suspect.name])[Symbol.asyncIterator]();
    const cut = new Promise<typeof TIMED_OUT>((res) => signal.addEventListener('abort', () => res(TIMED_OUT), { once: true }));
    const start = this.promptAt || Date.now();
    let out = '';
    let filled = false;
    let broke: string | null = null;
    try {
      for (;;) {
        const next = it.next();
        next.catch(() => {});
        const wait = async (ms: number) => {
          let t: NodeJS.Timeout | undefined;
          try { return await Promise.race([next, cut, new Promise<typeof TIMED_OUT>((res) => { t = setTimeout(() => res(TIMED_OUT), Math.max(0, ms)); })]); } finally { clearTimeout(t); }
        };
        let got = out ? await wait(STALL_MS) : await wait((filled ? REPLY_DEADLINE_MS : FILLER_MS) - (Date.now() - start));
        if (got === TIMED_OUT && !out && !filled && !signal.aborted) {
          filled = true;
          const line = LINES.fillers[this.fillers++ % LINES.fillers.length]!;
          this.d.log?.('reply_slow', { call: this.callRef });
          this.d.send({ type: 'text', token: line, last: true });
          this.played(line);
          got = await wait(REPLY_DEADLINE_MS - (Date.now() - start));
        }
        if (signal.aborted) return;
        if (got === TIMED_OUT) { broke = 'timeout'; break; }
        if (got.done) break;
        // The slip sentence below says more than "say that again?".
        if (clue && !out && got.value === FALLBACK_LINE) continue;
        out += got.value;
        yield got.value;
      }
    } catch (e) {
      if (signal.aborted) return;
      // The desk takes over: nothing more of this reply, no recovery line and no clue.
      if (e instanceof DangerFlag) {
        if (this.flagOn()) { this.flagged++; this.danger = true; return; }
        // Switched off, or raised too often already: the marker is dropped and the reply ends like any other that came up short.
        this.d.log?.('flag_ignored', { call: this.callRef });
        if (speakable(out) && !/[.!?]["')]*\s*$/.test(out)) broke = e.name;
      } else broke = e instanceof Error ? e.name : 'unknown';
    } finally {
      signal.removeEventListener('abort', onAbort);
      stop.abort();
      void it.return?.(undefined)?.catch(() => {});
    }
    if (broke) this.d.log?.('reply_error', { call: this.callRef, err: broke });
    const said = speakable(out);
    const cutShort = broke && said && !/[.!?]["')]*\s*$/.test(out);
    if (cutShort) yield '...';
    const gap = cutShort || out && !/\s$/.test(out) ? ' ' : '';
    if (clue && !statesClue(out, { ...clue, text: '' })) {
      this.d.log?.('slip_guard', { call: this.callRef, clue: clue.id });
      yield `${gap}${clue.slipLine}`;
    } else if (!said) yield `${gap}${FALLBACK_LINE}`;
    else if (broke) yield `${gap}${LINES.recovery}`;
  }

  private async enterSuspect(id: string): Promise<void> {
    this.d.log?.('suspect_switch', { call: this.callRef, to: id });
    switchTo(this.game, id);
    const s = this.suspect(id);
    const line = greeting(this.game, id);
    if (line) await this.speak(s.voice, line);
    else if (this.voiceKey !== s.voice) { const v = this.d.voices[s.voice]; if (v) this.d.send({ type: 'language', ttsLanguage: v.ttsLanguage, ttsProvider: v.ttsProvider, voice: v.voice }); this.voiceKey = s.voice; }
  }

  /** Past the limit the suspects are no longer told about the marker either. */
  private flagOn(): boolean { return this.d.modelDangerFlag === true && this.flagged < MAX_FLAGGED_LINES; }

  private stream(hist: ChatMessage[], plan: TurnPlan, signal: AbortSignal): AsyncIterable<string> {
    const parts = buildSystemParts(this.game, plan, this.flagOn());
    const messages: ChatMessage[] = [{ role: 'system', content: parts.stable }, { role: 'system', content: parts.turn }, ...hist];
    return this.d.llm.generate(messages, { plan, maxTokens: 80, signal });
  }

  private played(text: string): void {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    this.playingUntil = Math.max(Date.now(), this.playingUntil) + Math.round(words * (this.d.secPerWord ?? 0) * 1000);
  }

  /** Hang up only after the last line has had time to play: Twilio drops the call the moment it gets 'end'. */
  private finish(lastLine = '', reason: EndReason = 'verdict', atLeast = 0): void {
    if (this.ended) return;
    clearTimeout(this.endTimer); clearTimeout(this.silenceTimer);
    this.ending = reason;
    const spw = this.d.secPerWord ?? 0;
    const words = lastLine.trim() ? lastLine.trim().split(/\s+/).length : 0;
    const wait = spw && words ? Math.max(Math.round(words * spw * 1000), this.playingUntil - Date.now()) + 2000 : atLeast;
    this.d.log?.('end_scheduled', { call: this.callRef, wait_ms: wait });
    if (!wait) { this.hangUp(); return; }
    this.endTimer = setTimeout(() => this.hangUp(), wait);
    this.endTimer.unref?.();
  }

  private hangUp(): void {
    if (this.ended) return;
    this.dispose();
    this.d.send({ type: 'end' });
    setTimeout(() => this.d.close(), 3000).unref?.();
  }

  /** Switches voice if needed, streams tokens as they arrive, returns the spoken text. */
  private async speak(voiceKey: string, content: string | ((signal: AbortSignal) => AsyncIterable<string>), remember = true): Promise<string> {
    const ac = (this.abort = new AbortController());
    if (this.voiceKey !== voiceKey) {
      const v = this.d.voices[voiceKey];
      if (v) this.d.send({ type: 'language', ttsLanguage: v.ttsLanguage, ttsProvider: v.ttsProvider, voice: v.voice });
      this.voiceKey = voiceKey;
    }
    if (remember && typeof content === 'string') this.last = { voice: voiceKey, text: content };
    let out = '';
    let n = 0;
    const t0 = this.promptAt;
    const src = typeof content === 'function' ? content(ac.signal) : typeof content === 'string' ? (async function* () { for (const w of content.split(/(?<=\s)/)) yield w; })() : content;
    try {
      for await (const tok of src) {
        if (ac.signal.aborted) return out;
        out += tok;
        if (remember && typeof content === 'function') this.last = { voice: voiceKey, text: out };
        if (++n === 1 && typeof content === 'function' && t0) this.d.log?.('reply_start', { call: this.callRef, voice: voiceKey, latency_ms: Date.now() - t0 });
        this.d.send({ type: 'text', token: tok, last: false });
      }
    } catch (e) {
      if (ac.signal.aborted) return out;
      this.d.log?.('reply_error', { call: this.callRef, err: e instanceof Error ? e.name : 'unknown' });
      if (!out) { out = FALLBACK_LINE; this.d.send({ type: 'text', token: out, last: false }); }
    }
    if (!ac.signal.aborted && !(this.danger && !out)) { this.d.send({ type: 'text', token: '', last: true }); this.played(out); }
    this.d.log?.('reply_done', { call: this.callRef, voice: voiceKey, tokens: n, aborted: ac.signal.aborted, ...(this.d.logReplies ? { text: out } : {}) });
    return out;
  }
}
