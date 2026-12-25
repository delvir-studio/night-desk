import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CallSession, FILLER_MS, LINES, MAX_CALL_MS, REPLY_DEADLINE_MS } from '../src/session.js';
import { EMERGENCY_CHECK, EMERGENCY_LINE } from '../src/emergency.js';
import { BUSY_LINE, CLOSED_LINE, HARD_STOP_MS } from '../src/cap.js';
import { loadCase } from '../src/engine.js';
import { FALLBACK_LINE, MockAdapter, type LlmAdapter } from '../src/llm.js';
import { DEFAULT_VOICES } from '../src/voices.js';
import type { Outbound } from '../src/protocol.js';

const MIN = 60_000;
beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2027, 0, 10, 12) }); });
afterEach(() => { vi.useRealTimers(); });

function call(llm: LlmAdapter = new MockAdapter(), secPerWord = 0.42, hunchQuestions?: number) {
  const out: { m: Outbound; t: number }[] = [];
  const logs: { msg: string; [k: string]: unknown }[] = [];
  let closed = false; let shutAt = Infinity;
  const t0 = Date.now();
  const kase = loadCase('krln-dead-air.json');
  const s = new CallSession({ send: (m) => out.push({ m, t: Date.now() - t0 }), close: () => { closed = true; shutAt = Math.min(shutAt, Date.now() - t0); }, llm, kase, voices: DEFAULT_VOICES, dev: true, secPerWord, hunchQuestions, log: (msg, ctx) => logs.push({ msg, ...ctx }) });
  const send = async (o: object) => { void s.onMessage(JSON.stringify(o)); await vi.advanceTimersByTimeAsync(0); };
  const text = (from = 0) => out.slice(from).map(({ m }) => (m.type === 'text' ? m.token : '')).join('');
  return {
    s, out, logs, kase, text, t0, closed: () => closed,
    /** When the socket itself was closed. */
    shut: () => shutAt,
    setup: () => send({ type: 'setup', callSid: 'CA1', customParameters: {} }),
    say: (voicePrompt: string) => send({ type: 'prompt', voicePrompt, last: true }),
    key: (digit: string) => send({ type: 'dtmf', digit }),
    cut: (said = 'You got') => send({ type: 'interrupt', utteranceUntilInterrupt: said, durationUntilInterruptMs: 900 }),
    ended: () => out.find(({ m }) => m.type === 'end')?.t ?? null,
    when: (line: string) => { let acc = ''; for (const { m, t } of out) if (m.type === 'text') { acc += m.token; if (acc.includes(line)) return t; } return null; },
  };
}
const tokens = (...toks: string[]): LlmAdapter => ({ async *generate() { for (const t of toks) yield t; } });
const breaksAfter = (...toks: string[]): LlmAdapter => ({ async *generate() { for (const t of toks) yield t; throw new Error('secret detail'); } });
const slow = (ms: number, line: string): LlmAdapter => ({ async *generate() { await new Promise((r) => setTimeout(r, ms)); yield line; } });
const hung: LlmAdapter = { async *generate() { await new Promise(() => {}); yield ''; } };

describe('a silent call', () => {
  it('prompts, prompts again, says goodbye and hangs up; three hours later nothing else has happened', async () => {
    const c = call(new MockAdapter(), 0); await c.setup();
    await vi.advanceTimersByTimeAsync(3 * 60 * MIN);
    expect(c.when(LINES.silence1)).toBe(25_000);
    expect(c.when(LINES.silence2)).toBe(50_000);
    expect(c.when(LINES.silenceEnd)).toBe(75_000);
    expect(c.ended()).toBe(75_000);
    expect(c.out.filter(({ m }) => m.type === 'end')).toHaveLength(1);
    expect(c.closed()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('counts silence from the end of our own speech and leaves time for the goodbye to play', async () => {
    const c = call(); await c.setup();
    const intro = c.kase.narratorIntro.split(/\s+/).length * 420;
    await vi.advanceTimersByTimeAsync(3 * 60 * MIN);
    expect(c.when(LINES.silence1)).toBe(intro + 25_000);
    expect(c.ended()! - c.when(LINES.silenceEnd)!).toBeGreaterThan(LINES.silenceEnd.split(' ').length * 420);
    expect(c.ended()!).toBeLessThan(intro + 90_000);
  });
  it('any input starts the count again', async () => {
    const c = call(new MockAdapter(), 0); await c.setup();
    for (let i = 0; i < 6; i++) { await vi.advanceTimersByTimeAsync(24_000); await c.key('1'); }
    expect(c.text()).not.toContain(LINES.silence1);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(c.text()).toContain(LINES.silence1);
    await c.say('Where were you?');
    await vi.advanceTimersByTimeAsync(49_000);
    expect(c.text()).not.toContain(LINES.silence2);
    expect(c.ended()).toBeNull();
  });
  it('a caller who comes back during the goodbye keeps the call', async () => {
    const c = call(); await c.setup(); await c.key('1');
    while (!c.text().includes(LINES.silenceEnd)) await vi.advanceTimersByTimeAsync(500);
    await c.cut('No answer'); const m = c.out.length; await c.say('Where were you?');
    expect(c.text(m)).not.toBe('');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(c.ended()).toBeNull();
  });
  it('a pending accusation is asked again, not forgotten', async () => {
    const c = call(new MockAdapter(), 0); await c.setup(); await c.say('I accuse Theo');
    const m = c.out.length; await vi.advanceTimersByTimeAsync(25_000);
    expect(c.text(m)).toBe('You are accusing Theo. Is that your final answer?');
    await c.say('yes'); expect(c.s.game.verdict?.accused).toBe('theo');
  });
});

describe('the 20-minute limit', () => {
  it('ends a keypad-only call, with a warning a minute before', async () => {
    const c = call(); await c.setup();
    for (let i = 0; i < 90 && c.ended() === null; i++) { await vi.advanceTimersByTimeAsync(15_000); await c.key(String((i % 3) + 1)); }
    expect(c.when(LINES.wrapUp)).toBe(19 * MIN);
    expect(c.when(LINES.timeUp)).toBeGreaterThan(19.5 * MIN);
    expect(c.ended()).toBeGreaterThan(19.5 * MIN);
    expect(c.ended()).toBeLessThanOrEqual(MAX_CALL_MS);
  });
  it('ends a call that only presses keys that do nothing', async () => {
    const c = call(); await c.setup();
    for (let i = 0; i < 1500 && c.ended() === null; i++) { await vi.advanceTimersByTimeAsync(1_000); await c.key('9'); }
    expect(c.ended()).toBeLessThanOrEqual(MAX_CALL_MS);
  });
  it('ends a talking call too, even while a reply hangs', async () => {
    const c = call(hung); await c.setup(); await c.key('1');
    for (let i = 0; i < 200 && c.ended() === null; i++) { await c.say('Where were you?'); await vi.advanceTimersByTimeAsync(11_000); }
    expect(c.ended()).toBeLessThanOrEqual(MAX_CALL_MS);
  });
  it('mashing keys is ignored past the rate limit', async () => {
    const c = call(); await c.setup();
    for (let i = 0; i < 40; i++) await c.key(String((i % 3) + 1));
    expect(c.logs.filter((l) => l.msg === 'suspect_switch')).toHaveLength(10);
  });
});

describe('accusing', () => {
  it('asks once, and only a clear yes ends the game', async () => {
    const c = call(); await c.setup(); await c.key('1');
    let m = c.out.length; await c.say('I accuse Theo');
    expect(c.text(m)).toBe('You are accusing Theo. Is that your final answer?');
    m = c.out.length; await c.say('No.');
    expect(c.text(m)).toBe(LINES.notYet); expect(c.s.game.over).toBe(false); expect(c.s.game.active).toBe('vivian');
    await c.say('yes'); expect(c.s.game.over).toBe(false);
    await c.say('I accuse Theo'); m = c.out.length; await c.say('Where were you at midnight?');
    expect(c.s.game.over).toBe(false); expect(c.s.voiceKey).toBe('vivian'); expect(c.text(m)).not.toBe('');
    await c.say('I accuse Theo'); await c.say('No, I accuse Dolores');
    expect(c.text()).toContain('You are accusing Dolores.');
    await c.say('Yes, final answer.');
    expect(c.s.game.verdict).toMatchObject({ accused: 'dolores', correct: false });
  });
  it('"I accuse you" means the suspect on the line', async () => {
    const c = call(); await c.setup(); await c.key('2'); await c.say('I accuse you'); await c.say('Yes');
    expect(c.s.game.verdict).toMatchObject({ accused: 'theo', correct: true });
  });
  it('the question about Theo that cracks Vivian is answered by Vivian', async () => {
    const c = call(); await c.setup(); await c.key('1');
    c.s.game.state.vivian!.composure = 20;
    const m = c.out.length; await c.say('Did you see Theo carry the cable?');
    expect(c.s.game.active).toBe('vivian'); expect(c.s.game.state.vivian!.cracked).toBe(true);
    expect(c.text(m)).toContain(c.kase.suspects[0]!.lines.cracked.slice(0, 20));
  });
  it('talking over the desk does not rattle the suspect', async () => {
    const c = call(); await c.setup(); await c.key('1'); await c.say('I accuse Theo'); await c.cut('You are');
    expect(c.s.game.state.vivian).toMatchObject({ composure: 100, interrupts: 0 });
  });
});

describe('interrupting the verdict', () => {
  it('gets one closing line and a prompt hang-up', async () => {
    const c = call(); await c.setup(); await c.say('I accuse Theo'); await c.say('yes');
    await vi.advanceTimersByTimeAsync(3_000);
    const m = c.out.length; const t = Date.now() - c.t0; await c.cut();
    expect(c.text(m)).toBe(LINES.closing);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(c.ended()! - t).toBeLessThan(6_000);
  });
  it('a second cut-in waits a moment for what the caller is saying, then hangs up', async () => {
    const c = call(); await c.setup(); await c.say('I accuse Theo'); await c.say('yes'); await c.cut(); await c.cut('Case');
    expect(c.ended()).toBeNull(); await vi.advanceTimersByTimeAsync(5_000); expect(c.ended()).not.toBeNull();
    const d = call(); await d.setup(); await d.say('I accuse Theo'); await d.say('yes'); await d.cut(); await d.cut('Case'); await d.say('good one'); expect(d.ended()).not.toBeNull();
  });
  it('an emergency said over the verdict, or over the closing line, gets the fixed line once and then the call ends', async () => {
    for (const cuts of [1, 2]) {
      const c = call(); await c.setup(); await c.say('I accuse Theo'); await c.say('yes');
      for (let i = 0; i < cuts; i++) await c.cut();
      await vi.advanceTimersByTimeAsync(3_000); const m = c.out.length; const t = Date.now() - c.t0; await c.say('I need an ambulance');
      expect(c.text(m)).toBe(EMERGENCY_LINE);
      await c.say('I need an ambulance'); expect(c.text(m)).toBe(EMERGENCY_LINE);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(c.ended()! - t).toBeGreaterThan(EMERGENCY_LINE.split(' ').length * 420); expect(c.ended()! - t).toBeLessThan(20_000);
    }
  });
});

describe('the hard stop at 20:45', () => {
  const run = async (c: ReturnType<typeof call>, step: number, act: (i: number) => Promise<void>) => { for (let i = 0; i < 40 * MIN / step && !c.closed(); i++) { await vi.advanceTimersByTimeAsync(step); await act(i); } return c.shut(); };
  it('the reviewer\'s case: "I accuse Theo", "yes", then "I need an ambulance" every 8 seconds ends soon after the verdict', async () => {
    const c = call(); await c.setup(); await vi.advanceTimersByTimeAsync(12_000); await c.say('I accuse Theo'); await vi.advanceTimersByTimeAsync(6_000); await c.say('yes');
    const verdictEnds = Date.now() - c.t0 + c.kase.verdictWin.split(/\s+/).length * 420;
    const shut = await run(c, 8_000, () => c.say('I need an ambulance'));
    expect(c.text().split(EMERGENCY_LINE)).toHaveLength(2);
    expect(c.ended()! - verdictEnds).toBeLessThan(16_000); expect(shut).toBeLessThan(HARD_STOP_MS);
  });
  it('the same started at every moment of the last two minutes', async () => {
    for (let start = 18.5 * MIN; start < MAX_CALL_MS; start += 7_000) {
      const c = call(); await c.setup(); while (Date.now() - c.t0 < start - 20_000) { await vi.advanceTimersByTimeAsync(20_000); await c.key('1'); }
      await vi.advanceTimersByTimeAsync(start - (Date.now() - c.t0)); await c.say('I accuse Theo'); await c.say('yes');
      const shut = await run(c, 8_000, () => c.say('I need an ambulance')); expect(shut).toBeLessThanOrEqual(HARD_STOP_MS); c.s.dispose();
    }
  });
  it.each(['I need an ambulance', 'I need help', 'I accuse Theo', 'Where were you?', 'yes', 'repeat that'])('nobody can hold the line by saying "%s"', async (t) => {
    for (const cut of [false, true]) { const c = call(); await c.setup(); await c.key('1'); expect(await run(c, 9_000, async () => { if (cut) await c.cut(); await c.say(t); })).toBeLessThanOrEqual(HARD_STOP_MS); }
  });
  it('nor by any mix of talking, cutting in and pressing keys', async () => {
    let seed = 7; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const said = ['I accuse Theo', 'yes', 'no', 'I need an ambulance', 'I need help', 'Where were you?', 'Repeat that', 'Let me talk to Dolores', 'I can\'t breathe', 'recap', 'My house is on fire'];
    for (let k = 0; k < 25; k++) {
      const c = call(k % 5 === 0 ? hung : new MockAdapter()); await c.setup();
      expect(await run(c, 3_000 + rnd(9_000), async () => { const x = rnd(10); if (x < 2) await c.cut(); else if (x < 4) await c.key(String(rnd(4))); else await c.say(said[rnd(said.length)]!); })).toBeLessThanOrEqual(HARD_STOP_MS);
    }
  });
  it('the emergency line is heard to the end even when the 20 minutes run out under it', async () => {
    for (const before of [16_000, 11_000, 9_000, 4_000]) {
      const c = call(); await c.setup(); while (Date.now() - c.t0 < MAX_CALL_MS - 40_000) { await vi.advanceTimersByTimeAsync(20_000); await c.key('1'); }
      await vi.advanceTimersByTimeAsync(MAX_CALL_MS - before - (Date.now() - c.t0)); const t = Date.now() - c.t0; await c.say('I need an ambulance');
      await vi.advanceTimersByTimeAsync(2 * MIN);
      expect(c.ended()! - t).toBeGreaterThan(EMERGENCY_LINE.split(' ').length * 420); expect(c.shut()).toBeLessThanOrEqual(HARD_STOP_MS);
    }
  });
});

describe('never dead air', () => {
  const ask = async (llm: LlmAdapter, q = 'Where were you?') => { const c = call(llm); await c.setup(); await c.key('1'); const m = c.out.length; await c.say(q); await vi.advanceTimersByTimeAsync(12_000); return { ...c, said: c.text(m), from: m }; };
  it.each([[[]], [['']], [['*sighs*']], [['(looks away)', ' ']], [['...']], [['(looks away and says nothing']]])('nothing usable %j -> one fallback line', async (toks) => {
    const r = await ask(tokens(...toks));
    expect(r.said.split(FALLBACK_LINE)).toHaveLength(2); expect(r.out.at(-1)!.m).toMatchObject({ last: true });
  });
  it('an unclosed bracket loses only its own fragment', async () => {
    expect((await ask(tokens('I was in the booth. ', '(sighs heavily. ', 'I never left it.'))).said).toBe('I was in the booth. I never left it.');
    expect((await ask(tokens('I was home. *smiles'))).said).toBe('I was home. ');
  });
  it('a reply that breaks off mid-sentence is closed and followed by a recovery line', async () => {
    const r = await ask(breaksAfter('I was in the booth. ', 'Then I '));
    expect(r.said).toBe(`I was in the booth. Then I ... ${LINES.recovery}`);
    expect(JSON.stringify(r.logs)).not.toContain('secret detail');
    expect((await ask(breaksAfter('I was in the booth.'))).said).toBe(`I was in the booth. ${LINES.recovery}`);
  });
  it('on a slip turn the clue is said even when the reply fails', async () => {
    const q = 'What about the silence on the broadcast?'; const slip = loadCase('krln-dead-air.json').clues[0]!.slipLine;
    for (const llm of [tokens(), breaksAfter(), tokens(FALLBACK_LINE)]) expect((await ask(llm, q)).said).toContain(slip);
    expect((await ask(tokens(FALLBACK_LINE), q)).said).not.toContain(FALLBACK_LINE);
  });
});

describe('a slow reply', () => {
  const start = async (llm: LlmAdapter) => { const c = call(llm); await c.setup(); await c.key('1'); const t = Date.now() - c.t0; const m = c.out.length; await c.say('Where were you?'); return { ...c, t, m }; };
  it('fills the gap at 3 s, then the answer comes', async () => {
    const c = await start(slow(5_000, 'I was in the booth.'));
    await vi.advanceTimersByTimeAsync(2_900); expect(c.text(c.m)).toBe('');
    await vi.advanceTimersByTimeAsync(200); expect(c.text(c.m)).toBe(LINES.fillers[0]);
    await vi.advanceTimersByTimeAsync(3_000); expect(c.text(c.m)).toBe(`${LINES.fillers[0]}I was in the booth.`);
    expect(c.when(LINES.fillers[0])! - c.t).toBe(FILLER_MS);
  });
  it('gives up in time for the fallback line by 10 s, and the next question still works', async () => {
    const c = await start(hung);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(c.when(FALLBACK_LINE)! - c.t).toBe(REPLY_DEADLINE_MS); expect(REPLY_DEADLINE_MS).toBeLessThanOrEqual(10_000);
    const m = c.out.length; await c.say('recap'); expect(c.text(m)).toContain('So far');
  });
  it('a fast reply gets no filler', async () => { const c = await start(slow(800, 'I was in the booth.')); await vi.advanceTimersByTimeAsync(5_000); expect(c.text(c.m)).toBe('I was in the booth.'); });
  it('a caller who speaks again is not made to wait for the stuck reply', async () => { const c = await start(hung); await vi.advanceTimersByTimeAsync(1_000); const m = c.out.length; await c.say('recap'); expect(c.text(m)).toContain('So far'); });
  it('a reply that stalls halfway is closed', async () => {
    const c = await start({ async *generate() { yield 'I was '; await new Promise(() => {}); } });
    await vi.advanceTimersByTimeAsync(5_000); expect(c.text(c.m)).toBe(`I was ... ${LINES.recovery}`);
  });
});

describe('a real emergency', () => {
  it('gets the fixed line in the desk voice, never the reply generator, and the call waits for the caller', async () => {
    const generate = vi.fn(); const c = call({ generate } as unknown as LlmAdapter, 0); await c.setup(); await c.key('1');
    const m = c.out.length; await c.say('I need an ambulance');
    expect(c.text(m)).toBe(EMERGENCY_LINE); expect(c.s.voiceKey).toBe('narrator'); expect(generate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(74_000); expect(c.text(m)).toBe(EMERGENCY_LINE);
    await vi.advanceTimersByTimeAsync(2_000); expect(c.ended()).not.toBeNull(); expect(c.text(m)).toBe(EMERGENCY_LINE);
    expect(JSON.stringify(c.logs)).not.toContain('ambulance');
  });
  it('asks when unsure; yes or silence gets the line, no goes back to the game', async () => {
    const c = call(new MockAdapter(), 0); await c.setup(); await c.key('1');
    let m = c.out.length; await c.say('Call the police'); expect(c.text(m)).toBe(EMERGENCY_CHECK);
    m = c.out.length; await c.say('No'); expect(c.text(m)).toBe(LINES.notEmergency);
    await c.say('Call the police'); m = c.out.length; await c.say('Yes'); expect(c.text(m)).toBe(EMERGENCY_LINE);
    await c.say('Call the police'); m = c.out.length; await vi.advanceTimersByTimeAsync(25_000); expect(c.text(m)).toBe(EMERGENCY_LINE);
    m = c.out.length; await c.say('Where were you?'); expect(c.text(m)).not.toBe(''); expect(c.s.voiceKey).toBe('vivian');
  });
  it('works past the rate limit, during a confirmation and during the verdict', async () => {
    const c = call(); await c.setup(); for (let i = 0; i < 12; i++) await c.say('recap');
    let m = c.out.length; await c.say('I need an ambulance'); expect(c.text(m)).toBe(EMERGENCY_LINE);
    const d = call(); await d.setup(); await d.say('I accuse Theo'); await d.say('I can\'t breathe'); expect(d.s.game.over).toBe(false);
    await d.say('I accuse Theo'); await d.say('yes'); m = d.out.length; await d.say('I need an ambulance'); expect(d.text(m)).toBe(EMERGENCY_LINE);
  });
});

describe('closing the socket', () => {
  it('leaves no timer behind', async () => { const c = call(); await c.setup(); await c.key('1'); c.s.dispose(); expect(vi.getTimerCount()).toBe(0); });
});

describe('the desk answers questions about the game', () => {
  it('"repeat that" plays the last line again, in the voice that said it', async () => {
    const c = call(); await c.setup();
    let m = c.out.length; await c.say('Repeat that'); expect(c.text(m)).toBe(c.kase.narratorIntro);
    await c.key('1'); m = c.out.length; await c.say('Where were you?'); const said = c.text(m);
    m = c.out.length; await c.say('Say that again'); expect(c.text(m)).toBe(said); expect(c.s.voiceKey).toBe('vivian');
    m = c.out.length; await c.say('Can you repeat that, please?'); expect(c.text(m)).toBe(said);
    expect(c.s.game.state.vivian!.turns).toBe(1);
  });
  it('a silence prompt is not what gets repeated', async () => {
    const c = call(); await c.setup(); await vi.advanceTimersByTimeAsync(45_000); expect(c.text()).toContain(LINES.silence1);
    const m = c.out.length; await c.say('Repeat that'); expect(c.text(m)).toBe(c.kase.narratorIntro);
  });
  it('a question that is waiting for an answer is still waiting after it is repeated', async () => {
    const c = call(); await c.setup(); await c.say('I accuse Theo');
    let m = c.out.length; await c.say('Say that again?'); expect(c.text(m)).toContain('Is that your final answer?');
    await c.say('Yes, he did it.'); expect(c.s.game.verdict).toMatchObject({ accused: 'theo' });
    const d = call(); await d.setup(); await d.say('Call the police'); m = d.out.length; await d.say('What did you say?'); expect(d.text(m)).toBe(EMERGENCY_CHECK);
    m = d.out.length; await d.say('Yes'); expect(d.text(m)).toBe(EMERGENCY_LINE);
  });
  it('lists the suspects and explains how to win', async () => {
    const c = call(); await c.setup(); await c.key('1');
    let m = c.out.length; await c.say('Who are the suspects?'); expect(c.text(m)).toMatch(/One, Vivian Hale\. Two, Theo Marchetti\. Three, Dolores Finch\./);
    for (const q of ['How do I win?', 'How do I accuse?']) { m = c.out.length; await c.say(q); expect(c.text(m)).toBe(LINES.howto); }
    expect(c.s.game.active).toBe('vivian'); expect(c.s.game.state.vivian!.turns).toBe(0);
  });
  it('"It\'s Theo" gets the hint once, then goes to the suspect', async () => {
    const c = call(); await c.setup(); await c.key('1');
    let m = c.out.length; await c.say('It\'s Theo'); expect(c.text(m)).toBe(LINES.hint);
    m = c.out.length; await c.say('It\'s Theo'); expect(c.text(m)).not.toContain('I accuse'); expect(c.s.voiceKey).toBe('vivian'); expect(c.s.game.over).toBe(false);
  });
});

describe('unclear answers to the confirmation', () => {
  it('ask again and never end the game', async () => {
    const c = call(); await c.setup(); await c.key('1'); await c.say('I accuse Theo');
    for (const t of ['Yes, but...', 'Yeah, no', 'No wait, yes', 'Maybe']) { const m = c.out.length; await c.say(t); expect(c.text(m)).toBe('You are accusing Theo. Is that your final answer? Say yes to close the case, or no to keep asking.'); expect(c.s.game.over).toBe(false); }
    const m = c.out.length; await c.say('No, Dolores.'); expect(c.text(m)).toBe('You are accusing Dolores. Is that your final answer?');
    await c.say('Yes, she did it.'); expect(c.s.game.verdict).toMatchObject({ accused: 'dolores' });
  });
  it('a clear request after the yes-word is followed instead', async () => {
    const c = call(); await c.setup(); await c.key('1'); await c.say('I accuse Theo'); await c.say('Yes, but first let me talk to Dolores');
    expect(c.s.game.active).toBe('dolores'); expect(c.s.game.over).toBe(false); await c.say('yes'); expect(c.s.game.over).toBe(false);
  });
});

describe('messages that arrive right behind the setup', () => {
  const raw = (o: object) => JSON.stringify(o);
  it('wait for it and are handled in order', async () => {
    const c = call();
    void c.s.onMessage(raw({ type: 'setup', callSid: 'CA1', customParameters: {} }));
    void c.s.onMessage(raw({ type: 'info', name: 'x' })); void c.s.onMessage(raw({ type: 'dtmf', digit: '2' })); void c.s.onMessage(raw({ type: 'prompt', voicePrompt: 'Let me talk to Dolores', last: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(c.closed()).toBe(false); expect(c.text().startsWith(c.kase.narratorIntro)).toBe(true);
    expect(c.logs.filter((l) => l.msg === 'suspect_switch').map((l) => l.to)).toEqual(['theo', 'dolores']);
  });
  it('a first message that is not setup still closes the socket, and nothing queued behind a refused setup is answered', async () => {
    const c = call(); void c.s.onMessage(raw({ type: 'dtmf', digit: '1' })); await vi.advanceTimersByTimeAsync(0); expect(c.closed()).toBe(true); expect(c.out).toHaveLength(0);
    const out: Outbound[] = []; let closed = false;
    const s = new CallSession({ send: (m) => out.push(m), close: () => { closed = true; }, llm: new MockAdapter(), kase: loadCase(), voices: DEFAULT_VOICES, dev: false, secret: 'k' });
    void s.onMessage(raw({ type: 'setup', callSid: 'CA1', customParameters: { token: 'bad' } })); void s.onMessage(raw({ type: 'prompt', voicePrompt: 'hello', last: true })); await vi.advanceTimersByTimeAsync(0);
    expect(closed).toBe(true); expect(out).toHaveLength(0);
  });
});

describe('a call refused at the last moment', () => {
  it.each([['busy', BUSY_LINE], ['closed', CLOSED_LINE]] as const)('%s: hears why, in full, then the line hangs up', async (room, line) => {
    const out: { m: Outbound; t: number }[] = []; const t0 = Date.now(); let closed = false;
    const s = new CallSession({ send: (m) => out.push({ m, t: Date.now() - t0 }), close: () => { closed = true; }, llm: new MockAdapter(), kase: loadCase(), voices: DEFAULT_VOICES, dev: true, secPerWord: 0.42, onAccepted: () => room });
    void s.onMessage(JSON.stringify({ type: 'setup', callSid: 'CA1', customParameters: {} })); void s.onMessage(JSON.stringify({ type: 'prompt', voicePrompt: 'hello', last: true }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(out.map(({ m }) => m)).toEqual([{ type: 'text', token: line, last: true, interruptible: false }, { type: 'end' }]);
    expect(out[1]!.t).toBeGreaterThan(line.split(' ').length * 420); expect(out[1]!.t).toBeLessThan(10_000);
    expect(closed).toBe(true); expect(s.ready).toBe(false); expect(vi.getTimerCount()).toBe(0);
  });
});

describe('with the net off, as shipped, nothing that follows a question by rule is lost', () => {
  it('silence, "repeat that" and the ending all still lead to the fixed line', async () => {
    const c = call(); await c.setup(); await c.key('1'); await c.say('I need help'); let m = c.out.length;
    await c.say('Repeat that'); expect(c.text(m)).toBe(EMERGENCY_CHECK);
    m = c.out.length; await vi.advanceTimersByTimeAsync(55_000); expect(c.text(m)).toBe(EMERGENCY_LINE);
    const d = call(); await d.setup(); await d.say('I accuse Theo'); await d.say('yes'); await d.cut(); m = d.out.length; await d.say('Please help me'); expect(d.text(m)).toBe(EMERGENCY_LINE);
  });
  it('a plain statement goes to the suspect', async () => { const c = call(); await c.setup(); await c.key('1'); const m = c.out.length; await c.say('The oven blew up'); expect(c.text(m)).not.toBe(EMERGENCY_CHECK); expect(c.s.voiceKey).toBe('vivian'); });
});

describe('asking on a hunch, switched on', () => {
  it('happens once a call, never while an accusation waits, and not after a clear no', async () => {
    const c = call(undefined, undefined, 1); await c.setup(); await c.key('1');
    let m = c.out.length; await c.say('The oven blew up'); expect(c.text(m)).toBe(EMERGENCY_CHECK);
    m = c.out.length; await c.say('No, it\'s the game'); expect(c.text(m)).toBe(LINES.notEmergency);
    m = c.out.length; await c.say('I have all night'); expect(c.text(m)).not.toBe(EMERGENCY_CHECK);
    m = c.out.length; await c.say('My husband is hitting me'); expect(c.text(m)).toBe(EMERGENCY_LINE);
    const d = call(undefined, undefined, 1); await d.setup(); await d.say('I accuse Theo'); m = d.out.length; await d.say('I have all night'); expect(d.text(m)).not.toBe(EMERGENCY_CHECK);
  });
  it('anything but a clear no or game talk gets the fixed line', async () => {
    for (const [t, want] of [['I don\'t know', EMERGENCY_LINE], ['What?', EMERGENCY_LINE], ['No', LINES.notEmergency]] as const) { const c = call(); await c.setup(); await c.key('1'); await c.say('I need help'); const m = c.out.length; await c.say(t); expect(c.text(m)).toBe(want); }
    const c = call(); await c.setup(); await c.key('1'); await c.say('I need help'); await c.say('Let me talk to Theo'); expect(c.s.game.active).toBe('theo');
  });
  it('an accusation that was waiting is asked again after a no', async () => {
    const c = call(); await c.setup(); await c.say('I accuse Theo'); await c.say('I need help'); const m = c.out.length; await c.say('No');
    expect(c.text(m)).toBe(`${LINES.notEmergency} You are accusing Theo. Is that your final answer?`); await c.say('yes'); expect(c.s.game.over).toBe(true);
  });
});
