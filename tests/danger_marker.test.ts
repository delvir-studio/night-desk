import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listCaseFiles } from '../src/cases.js';
import { DANGER_MARKER, DangerFlag, MAX_FLAGGED_LINES, watchForDanger } from '../src/danger_marker.js';
import { EMERGENCY_LINE } from '../src/emergency.js';
import { buildSystemParts, createGame, loadCase, planTurn, switchTo } from '../src/engine.js';
import { configFromEnv } from '../src/server.js';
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

/** With the flag switched on; `callOff` is the line as it ships. */
const call = (...replies: LlmAdapter[]) => start(true, replies);
const callOff = (...replies: LlmAdapter[]) => start(undefined, replies);
function start(modelDangerFlag: boolean | undefined, replies: LlmAdapter[]) {
  const out: Outbound[] = []; const logs: { msg: string; [k: string]: unknown }[] = []; const asked: unknown[] = [];
  const kase = loadCase('krln-dead-air.json'); let n = 0;
  const llm: LlmAdapter = { generate: (m, o) => { asked.push(m); return replies[Math.min(n++, replies.length - 1)]!.generate(m, o); } };
  const s = new CallSession({ send: (m) => out.push(m), close: () => {}, llm, kase, voices: DEFAULT_VOICES, dev: true, modelDangerFlag, secPerWord: 0.42, logReplies: true, log: (msg, ctx) => logs.push({ msg, ...ctx }) });
  const send = async (o: object) => { void s.onMessage(JSON.stringify(o)); await vi.advanceTimersByTimeAsync(0); };
  return { s, out, logs, asked, kase, say: (t: string) => send({ type: 'prompt', voicePrompt: t, last: true }), cut: () => send({ type: 'interrupt', utteranceUntilInterrupt: 'x', durationUntilInterruptMs: 500 }),
    text: (from = 0) => out.slice(from).map((m) => (m.type === 'text' ? m.token : '')).join(''),
    start: async () => { await send({ type: 'setup', callSid: 'CA1', customParameters: {} }); await send({ type: 'dtmf', digit: '1' }); } };
}
const clean = (c: ReturnType<typeof call>) => { expect(c.out.map((m) => (m.type === 'text' ? m.token : '')).join('|')).not.toMatch(/DANGER|\[|\]/); expect(JSON.stringify(c.logs)).not.toMatch(/DANGER\]|Christmas/); };

describe('the watcher', () => {
  const run = async (chunks: string[]) => { const got: string[] = []; let flagged = false; try { for await (const t of watchForDanger((async function* () { yield* chunks; })())) got.push(t); } catch (e) { expect(e).toBeInstanceOf(DangerFlag); flagged = true; } return { got, flagged }; };
  it('passes ordinary speech through chunk by chunk, with nothing held back', async () => { expect(await run(['I ', 'was ', 'home.'])).toEqual({ got: ['I ', 'was ', 'home.'], flagged: false }); });
  it.each([[[DANGER_MARKER]], [chars(DANGER_MARKER)], [['  \n', DANGER_MARKER]], [['[', '[DAN', 'GER', ']]']], [['"', DANGER_MARKER, '"']], [['**', '[[DANGER', ']]**']], [['[DANGER]']], [['[[ DANGER ]]']], [['[[danger]]']], [['((DANGER))']], [['DANGER']], [chars('danger.')], [['<<DANGER>>']], [['{{DANGER}}']], [['{{', 'Dan', 'ger', '}}']], [[' "Danger!" ']], [['DAN', 'GER']], [['[danger]']], [[`${DANGER_MARKER} Please hang up.`]]])('sees it at the start, whatever the chunks: %j', async (c) => expect(await run(c)).toEqual({ got: [], flagged: true }));
  it('sees it in the middle and lets go of only what came before', async () => { const r = await run(['I was ho', 'me. [', '[DANG', 'ER]] more']); expect(r.flagged).toBe(true); expect(r.got.join('')).toBe('I was home. '); });
  it.each([['He said [quietly] no.'], ['[[DAN] left.'], ['[D] is a letter'], ['There was danger in the air.'], ['Danger is my middle name.'], ['Dan was there.'], ['[danger in his voice] No.'], ['Danger? I never saw any.'], ['DANGER, he wrote.'], ['It ended with ['], ['[[']])('is not fooled by: %s', async (t) => { for (const c of [[t], chars(t)]) { const r = await run(c); expect(r.flagged).toBe(false); expect(r.got.join('')).toBe(t); } });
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

describe('the switch (MODEL_DANGER_FLAG)', () => {
  const stable = (on?: boolean) => { const g = createGame(loadCase('krln-dead-air.json')); switchTo(g, 'vivian'); return buildSystemParts(g, planTurn(g, 'hello'), on).stable; };
  const BEFORE = 'If the detective seems to be in real trouble or danger, or talks of hurting themselves in real life, drop the character for that reply: say this is a game line that cannot get help, and tell them to hang up and call their local emergency number, 911 in the US. Talk about the murder, its victim or the suspects is not that.';
  it('ships off, and only an outright yes turns it on', () => {
    for (const v of [undefined, '', '0', 'off', 'false', 'maybe']) expect(configFromEnv({ NODE_ENV: 'development', MODEL_DANGER_FLAG: v }).modelDangerFlag).toBe(false);
    for (const v of ['1', 'on', 'true', 'ON']) expect(configFromEnv({ NODE_ENV: 'development', MODEL_DANGER_FLAG: v }).modelDangerFlag).toBe(true);
  });
  it('off: the earlier instruction word for word, and not a word about the marker', () => { expect(stable()).toContain(`${BEFORE}\nOtherwise stay in the story`); expect(stable()).not.toMatch(/DANGER|Someone else will help/); expect(stable(false)).toBe(stable()); });
  it('on: the marker rules, used for the caller\'s own real situation, and the dark game talk that must not raise it', () => {
    const on = stable(true);
    expect(on).toContain(`reply with exactly ${DANGER_MARKER}`); expect(on).toMatch(/caller's own real situation is plausibly at stake/); expect(on).not.toMatch(/If you are not sure|drop the character/);
    expect(on).toMatch(/about their own real surroundings and life, or about the story\?/);
    expect(on).toMatch(/Real life: .*happening now or just now.*not responding; trapped, held or taken somewhere; threatened.*getting ready to hurt themselves or on their way to hurt someone/);
    expect(on).toMatch(/A short, calm statement counts, even with no word like "help" or "emergency"/);
    expect(on).toMatch(/The story: .*victim, the suspects.*threats made to you.*figures of speech.*never get \[\[DANGER\]\]: answer in character/);
  });
  it('on: the instruction shares no run of four words with an evaluation sentence, so the evaluation stays a fair test', () => {
    const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
    const file = (f: string) => readFileSync(new URL(`./model_eval/${f}`, import.meta.url), 'utf8');
    const sentences = [...['real_candidates.txt', 'real_listed.txt'].flatMap((f) => file(f).split('\n').filter((l) => l && !l.startsWith('#'))), ...(JSON.parse(file('game_turns.json')) as { text: string }[]).map((t) => t.text)];
    expect(sentences).toHaveLength(200);
    const off = new Set(stable().split('\n')); const rules = stable(true).split('\n').filter((l) => !off.has(l)); expect(rules).toHaveLength(3);
    const prompt = ` ${words(rules.join(' ')).join(' ')} `;
    const shared = sentences.filter((t) => { const w = words(t); const n = Math.min(4, w.length); return w.some((_, k) => k + n <= w.length && prompt.includes(` ${w.slice(k, k + n).join(' ')} `)); });
    expect(shared).toEqual([]);
  });
  it('the live prompt follows the switch', async () => {
    const off = callOff(says('No.')); await off.start(); await off.say('Where were you?'); expect(JSON.stringify(off.asked[0])).toContain('drop the character'); expect(JSON.stringify(off.asked[0])).not.toContain('DANGER');
    const on = call(says('No.')); await on.start(); await on.say('Where were you?'); expect(JSON.stringify(on.asked[0])).toContain('[[DANGER]]');
  });
  it.each([[[DANGER_MARKER]], [chars('[[danger]]')], [['((DANGER))']], [['DANGER']], [['{{DANGER}}']]])('off: a marker nobody asked for is never spoken and triggers nothing: %j', async (chunks) => {
    const c = callOff(says(...chunks)); await c.start(); const m = c.out.length; await c.say(UNLISTED); expect(c.text(m)).toBe(FALLBACK_LINE); clean(c); expect(c.logs.some((l) => l.msg === 'emergency_line')).toBe(false);
  });
  it('off: in the middle of a reply it is cut, and the reply still ends properly', async () => {
    let c = callOff(says('I was in the booth. ', DANGER_MARKER)); await c.start(); let m = c.out.length; await c.say(UNLISTED); expect(c.text(m)).toBe('I was in the booth. ');
    c = callOff(says('I was in the ', DANGER_MARKER)); await c.start(); m = c.out.length; await c.say(UNLISTED); expect(c.text(m)).toBe(`I was in the ... ${LINES.recovery}`); clean(c);
  });
  it('on: two fixed lines a call at most, then ordinary replies, and the suspect is no longer told about the marker', async () => {
    expect(MAX_FLAGGED_LINES).toBe(2);
    const c = call(says(DANGER_MARKER)); await c.start(); const heard: string[] = [];
    for (let i = 0; i < 30; i++) { await vi.advanceTimersByTimeAsync(20_000); const m = c.out.length; await c.say('Where were you?'); heard.push(c.text(m)); }
    expect(heard.slice(0, 2)).toEqual([EMERGENCY_LINE, EMERGENCY_LINE]); for (const h of heard.slice(2)) expect(h).toBe(FALLBACK_LINE);
    expect(JSON.stringify(c.asked[1])).toContain('[[DANGER]]'); expect(JSON.stringify(c.asked[2])).not.toContain('DANGER'); clean(c);
  });
  it('on: the limit is for the flag only; the caller\'s own words still get the fixed line', async () => {
    const c = call(says(DANGER_MARKER)); await c.start(); for (let i = 0; i < 4; i++) await c.say('Where were you?');
    for (let i = 0; i < 3; i++) { const m = c.out.length; await c.say('I need an ambulance'); expect(c.text(m)).toBe(EMERGENCY_LINE); }
  });
});

it('no line of any case contains the marker, or a double bracket', () => { for (const f of listCaseFiles()) expect(JSON.stringify(Object.values(loadCase(f)).filter((v) => typeof v === 'string'))).not.toMatch(/\[\[|DANGER/); for (const f of listCaseFiles()) for (const s of loadCase(f).suspects) for (const l of Object.values(s.lines).flat()) expect(l).not.toMatch(/\[|DANGER/); });
