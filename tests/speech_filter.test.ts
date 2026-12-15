import { describe, expect, it } from 'vitest';
import { SpeechFilter, filterSpeech } from '../src/speech_filter.js';
import { CallSession } from '../src/session.js';
import { MockAdapter, type ChatMessage, type GenerateOptions, type LlmAdapter } from '../src/llm.js';
import { buildSystemParts, createGame, loadCase, planTurn, switchTo, applyInterrupt } from '../src/engine.js';
import { DEFAULT_VOICES } from '../src/voices.js';

const run = (toks: string[], names = ['Ines Calloway']) => { const f = new SpeechFilter(names); return toks.map((t) => f.push(t)).join('') + f.flush(); };

describe('speech filter', () => {
  it('drops asterisk spans split across tokens', () => {
    expect(run(['*Her ha', 'nd goes to her ear', 'ring* I was ', 'home.'])).toBe('I was home.');
  });
  it('drops (..) and [..] spans, even one char at a time', () => {
    expect(run([...'Fine (sighs heavily) I left [pause] at eleven.'])).toBe('Fine  I left  at eleven.');
  });
  it('drops an unclosed span', () => { expect(run(['Yes. *trail', 'ing off'])).toBe('Yes. '); });
  it('drops leading narration split across tokens and keeps speech', () => {
    expect(run(['Interrupted mid-sen', 'tence, Ines bristl', 'es. ', 'Do not ', 'cut me off.'])).toBe('Do not cut me off.');
    expect(run(['Ines narrows her eyes. ', "I told you, I was at the bar."])).toBe('I told you, I was at the bar.');
  });
  it('lets ordinary speech through immediately and untouched', () => {
    const f = new SpeechFilter(['Ines Calloway']);
    expect(f.push('I was ')).toBe('I was ');
    expect(f.push('home, he said so.')).toBe('home, he said so.');
    expect(run(['He owed me nothing. ', 'Ask him.'])).toBe('He owed me nothing. Ask him.');
  });
  it('filterSpeech wraps a stream', async () => {
    async function* src() { yield '*smiles* Sure'; yield ', darling.'; }
    let out = ''; for await (const t of filterSpeech(src(), ['Ines'])) out += t;
    expect(out).toBe('Sure, darling.');
  });
});

describe('prompt rules', () => {
  it('stable block forbids stage directions and sets length; interrupt note says own words', () => {
    const g = createGame(loadCase('halcyon-room.json')); switchTo(g, 'ines');
    const p0 = buildSystemParts(g, planTurn(g, 'hello'));
    expect(p0.stable).toMatch(/spoken words only/); expect(p0.stable).toMatch(/asterisks/); expect(p0.stable).toMatch(/third-person/); expect(p0.stable).toMatch(/40 words/);
    applyInterrupt(g, 'I was', 1000);
    expect(buildSystemParts(g, planTurn(g, 'and')).turn).toContain('in your own words');
  });
});

describe('session: filter + clue_slip', () => {
  it('speaks clean text and logs clue_slip without text', async () => {
    const logs: { msg: string; ctx?: Record<string, unknown> }[] = [];
    const sent: unknown[] = [];
    const llm: LlmAdapter = { async *generate(_m: ChatMessage[], _o?: GenerateOptions) { yield '*sighs* '; yield 'Well, '; yield 'the satchel.'; } };
    const kase = loadCase('halcyon-room.json');
    const s = new CallSession({ send: (m) => sent.push(m), close: () => {}, llm, kase, voices: DEFAULT_VOICES, dev: true, log: (msg, ctx) => logs.push({ msg, ctx }) });
    await s.onMessage(JSON.stringify({ type: 'setup', callSid: 'CA1', customParameters: {} }));
    await s.onMessage(JSON.stringify({ type: 'dtmf', digit: '1' }));
    const c = kase.suspects[0]!;
    s.game.state[c.id]!.composure = 20; s.game.state[c.id]!.turns = 1;
    await s.onMessage(JSON.stringify({ type: 'prompt', voicePrompt: 'where were you', lang: 'en-US', last: true }));
    const text = (sent as { type: string; token?: string }[]).filter((m) => m.type === 'text').map((m) => m.token).join('');
    expect(text).not.toContain('*');
    expect(text).toContain('the satchel.');
    const slip = logs.filter((l) => l.msg === 'clue_slip');
    expect(slip.length).toBe(1);
    expect(Object.keys(slip[0]!.ctx!).sort()).toEqual(['call', 'clue', 'suspect']);
  });
});

describe('session: slip guard', () => {
  async function run(reply: string) {
    const sent: { type: string; token?: string }[] = [];
    const logs: string[] = [];
    const llm: LlmAdapter = { async *generate() { yield reply; } };
    const kase = loadCase('halcyon-room.json');
    const s = new CallSession({ send: (m) => sent.push(m as never), close: () => {}, llm, kase, voices: DEFAULT_VOICES, dev: true, log: (m) => logs.push(m) });
    await s.onMessage(JSON.stringify({ type: 'setup', callSid: 'CA2', customParameters: {} }));
    await s.onMessage(JSON.stringify({ type: 'dtmf', digit: '1' }));
    await s.onMessage(JSON.stringify({ type: 'prompt', voicePrompt: 'Did you hear Desmond yelling about the books?', lang: 'en-US', last: true }));
    return { text: sent.filter((m) => m.type === 'text').map((m) => m.token).join(''), logs };
  }
  it('appends the slipLine when the reply denies the clue', async () => {
    const r = await run("I didn't hear any argument, darling.");
    expect(r.text).toContain('I heard Desmond yelling about the books');
    expect(r.logs).toContain('slip_guard');
  });
  it('leaves a reply that states the clue alone', async () => {
    const r = await run('I heard him yelling about the books near twenty to twelve.');
    expect(r.text).not.toContain('Desmond yelling');
    expect(r.logs).not.toContain('slip_guard');
  });
});
void MockAdapter;
