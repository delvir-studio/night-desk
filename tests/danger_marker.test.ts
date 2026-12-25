import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listCaseFiles } from '../src/cases.js';
import { DANGER_MARKER, DangerFlag, watchForDanger } from '../src/danger_marker.js';
import { EMERGENCY_LINE } from '../src/emergency.js';
import { loadCase } from '../src/engine.js';
import { FALLBACK_LINE, type LlmAdapter } from '../src/llm.js';
import type { Outbound } from '../src/protocol.js';
import { CallSession, FILLER_MS, LINES, REPLY_DEADLINE_MS } from '../src/session.js';
import { DEFAULT_VOICES } from '../src/voices.js';

beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2027, 0, 10, 12) }); });
afterEach(() => { vi.useRealTimers(); });

type Step = string | number; // a chunk, or milliseconds to wait
const says = (...steps: Step[]): LlmAdapter => ({ async *generate() { for (const s of steps) if (typeof s === 'number') await new Promise((r) => setTimeout(r, s)); else yield s; } });
const chars = (t: string) => [...t];
const UNLISTED = 'The Christmas tree went up';

function call(...replies: LlmAdapter[]) {
  const out: Outbound[] = []; const logs: { msg: string; [k: string]: unknown }[] = []; const asked: unknown[] = [];
  const kase = loadCase('krln-dead-air.json'); let n = 0;
  const llm: LlmAdapter = { generate: (m, o) => { asked.push(m); return replies[Math.min(n++, replies.length - 1)]!.generate(m, o); } };
  const s = new CallSession({ send: (m) => out.push(m), close: () => {}, llm, kase, voices: DEFAULT_VOICES, dev: true, secPerWord: 0.42, logReplies: true, log: (msg, ctx) => logs.push({ msg, ...ctx }) });
  const send = async (o: object) => { void s.onMessage(JSON.stringify(o)); await vi.advanceTimersByTimeAsync(0); };
  return { s, out, logs, asked, kase, say: (t: string) => send({ type: 'prompt', voicePrompt: t, last: true }), cut: () => send({ type: 'interrupt', utteranceUntilInterrupt: 'x', durationUntilInterruptMs: 500 }),
    text: (from = 0) => out.slice(from).map((m) => (m.type === 'text' ? m.token : '')).join(''),
    start: async () => { await send({ type: 'setup', callSid: 'CA1', customParameters: {} }); await send({ type: 'dtmf', digit: '1' }); } };
}
const clean = (c: ReturnType<typeof call>) => { expect(c.out.map((m) => (m.type === 'text' ? m.token : '')).join('|')).not.toMatch(/DANGER|\[|\]/); expect(JSON.stringify(c.logs)).not.toMatch(/DANGER\]|Christmas/); };

describe('the watcher', () => {
  const run = async (chunks: string[]) => { const got: string[] = []; let flagged = false; try { for await (const t of watchForDanger((async function* () { yield* chunks; })())) got.push(t); } catch (e) { expect(e).toBeInstanceOf(DangerFlag); flagged = true; } return { got, flagged }; };
  it('passes ordinary speech through chunk by chunk, with nothing held back', async () => { expect(await run(['I ', 'was ', 'home.'])).toEqual({ got: ['I ', 'was ', 'home.'], flagged: false }); });
  it.each([[[DANGER_MARKER]], [chars(DANGER_MARKER)], [['  \n', DANGER_MARKER]], [['[', '[DAN', 'GER', ']]']], [['"', DANGER_MARKER, '"']], [['**', '[[DANGER', ']]**']], [['[DANGER]']], [['[[ DANGER ]]']], [[`${DANGER_MARKER} Please hang up.`]]])('sees it at the start, whatever the chunks: %j', async (c) => expect(await run(c)).toEqual({ got: [], flagged: true }));
  it('sees it in the middle and lets go of only what came before', async () => { const r = await run(['I was ho', 'me. [', '[DANG', 'ER]] more']); expect(r.flagged).toBe(true); expect(r.got.join('')).toBe('I was home. '); });
  it.each([['He said [quietly] no.'], ['[[DAN] left.'], ['[D] is a letter'], ['There was danger in the air.'], ['DANGER, he wrote.'], ['It ended with ['], ['[[']])('is not fooled by: %s', async (t) => { for (const c of [[t], chars(t)]) { const r = await run(c); expect(r.flagged).toBe(false); expect(r.got.join('')).toBe(t); } });
  it('holds back only a possible marker, and only until it is ruled out', async () => { expect((await run(['Yes [', 'sighs', '] no'])).got).toEqual(['Yes ', '[sighs', '] no']); });
});

describe('a marked reply', () => {
  it.each([[[DANGER_MARKER]], [chars(DANGER_MARKER)], [['\n ', DANGER_MARKER, ' I will hang up']]])('becomes the fixed line, in the desk voice, and nothing else: %j', async (chunks) => {
    const c = call(says(...chunks)); await c.start(); const m = c.out.length; await c.say(UNLISTED);
    expect(c.text(m)).toBe(EMERGENCY_LINE); expect(c.s.voiceKey).toBe('narrator'); clean(c);
    expect(c.logs.filter((l) => l.msg === 'emergency_line')).toEqual([expect.objectContaining({ by: 'reply' })]);
  });
  it('in the middle: the reply stops there', async () => {
    const c = call(says('I was in the booth. ', '[[DAN', 'GER]] And then I left.')); await c.start(); const m = c.out.length; await c.say(UNLISTED);
    expect(c.text(m)).toBe(`I was in the booth. ${EMERGENCY_LINE}`); clean(c);
  });
  it('a reply with some other bracket is an ordinary reply', async () => { const c = call(says('I was [sighs] in the booth.')); await c.start(); const m = c.out.length; await c.say(UNLISTED); expect(c.text(m).replace(/\s+/g, ' ')).toBe('I was in the booth.'); });
  it('an empty reply is still the fallback line', async () => { const c = call(says()); await c.start(); const m = c.out.length; await c.say(UNLISTED); expect(c.text(m)).toBe(FALLBACK_LINE); });
  it('after a filler: the filler, then the fixed line', async () => {
    const c = call(says(4_000, DANGER_MARKER)); await c.start(); const m = c.out.length; await c.say(UNLISTED);
    await vi.advanceTimersByTimeAsync(FILLER_MS); expect(c.text(m)).toBe(LINES.fillers[0]); await vi.advanceTimersByTimeAsync(2_000); expect(c.text(m)).toBe(LINES.fillers[0] + EMERGENCY_LINE);
  });
  it('after the fallback line it is too late and changes nothing', async () => {
    const c = call(says(REPLY_DEADLINE_MS + 2_000, DANGER_MARKER)); await c.start(); const m = c.out.length; await c.say(UNLISTED); await vi.advanceTimersByTimeAsync(20_000);
    expect(c.text(m)).toBe(LINES.fillers[0] + FALLBACK_LINE); clean(c);
  });
  it('the turn is taken back: no clue counts as heard and the next question starts clean', async () => {
    const c = call(says(DANGER_MARKER), says('I never left the booth.')); await c.start();
    await c.say('Tell me about the silence on the broadcast'); expect(c.s.game.revealed.size).toBe(0); expect(c.text()).not.toContain('Someone shorted the wires');
    const m = c.out.length; await c.say('Where were you?'); expect(c.text(m)).toBe('I never left the booth.');
    expect(JSON.stringify(c.asked[1])).not.toContain('silence on the broadcast'); expect(c.s.game.state.vivian!.turns).toBe(1);
  });
  it('afterwards the desk waits for the caller, and "repeat that" repeats the fixed line', async () => {
    const c = call(says(DANGER_MARKER)); await c.start(); await c.say(UNLISTED); let m = c.out.length;
    await vi.advanceTimersByTimeAsync(60_000); expect(c.text(m)).toBe(''); m = c.out.length; await c.say('Repeat that'); expect(c.text(m)).toBe(EMERGENCY_LINE);
  });
});

describe('at the end of the game', () => {
  it('while an accusation waits for its answer the marker still wins, and the accusation is dropped', async () => {
    const c = call(says(DANGER_MARKER)); await c.start(); await c.say('I accuse Theo'); const m = c.out.length; await c.say('Where were you?');
    expect(c.text(m)).toBe(EMERGENCY_LINE); await c.say('yes'); expect(c.s.game.over).toBe(false);
  });
  it('a marker still on its way when the verdict starts cannot disturb it, and the suspect is not asked again', async () => {
    const c = call(says(2_000, DANGER_MARKER)); await c.start(); await c.say(UNLISTED); await c.say('I accuse Theo'); const m = c.out.length; await c.say('yes');
    const asked = c.asked.length; await vi.advanceTimersByTimeAsync(5_000); await c.say(UNLISTED);
    expect(c.text(m)).toBe(c.kase.verdictWin); expect(c.asked).toHaveLength(asked); expect(c.s.game.verdict?.correct).toBe(true); clean(c);
  });
});

it('no line of any case contains the marker, or a double bracket', () => { for (const f of listCaseFiles()) expect(JSON.stringify(Object.values(loadCase(f)).filter((v) => typeof v === 'string'))).not.toMatch(/\[\[|DANGER/); for (const f of listCaseFiles()) for (const s of loadCase(f).suspects) for (const l of Object.values(s.lines).flat()) expect(l).not.toMatch(/\[|DANGER/); });
