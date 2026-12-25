import { expect, it } from 'vitest';
import { emergency, emergencyReply, outOfStory } from '../src/emergency.js';
import { confirmsAccusation, createGame, loadCase, routeUtterance, switchTo } from '../src/engine.js';
import { MockAdapter } from '../src/llm.js';
import { MAX_PROMPT_CHARS, parseInbound } from '../src/protocol.js';
import { CallSession } from '../src/session.js';
import { DEFAULT_VOICES } from '../src/voices.js';

/** The budget for one turn. Measured worst on the build machine: see the printed number; the budget leaves room above it. */
const BUDGET_MS = 50;
const kase = loadCase('krln-dead-air.json');
const g = createGame(kase); switchTo(g, 'vivian');
let seed = 5; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const pick = <T,>(l: readonly T[]) => l[rnd(l.length)]!;

const WORDS = ['i', 'he', 'she', 'my', 'house', 'is', 'are', 'has', 'just', 'the', 'a', 'there', 'please', 'help', 'call', '911', 'nine', 'one', 'yes', 'no', 'sure', 'said', 'to', 'kill', 'me', 'want', 'not', 'do', 'theo', 'accuse', 'let', 'talk', 'and', 'or', 'will', 'someone', 'husband', 'fire', 'so', 'much', 'reason', 'end', 'it', 'was', 'did', 'guilty', 'you', 'can', 'hurts'];
const MARKS = [',', ', ', '.', '?', '!', ';', '-', '\u2014', '...', ' ,', '?!', "'", '  ', '\t', '\n'];
function nasty(k: number, len: number): string {
  const fill = (unit: () => string) => { let s = ''; while (s.length < len) s += unit(); return s.slice(0, len); };
  switch (k % 9) {
    case 0: { const m = pick(MARKS); return fill(() => m); }
    case 1: return fill(() => pick(MARKS));
    case 2: { const w = `${pick(WORDS)}${pick([' ', ', ', '. ', '? '])}`; return fill(() => w); }
    case 3: { const u = `${pick(WORDS)} ${pick(WORDS)}${pick([' ', ', ', '; '])}`; return fill(() => u); }
    case 4: return `${pick(WORDS)}${' '.repeat(len - 20)}${pick(WORDS)}`;
    case 5: return fill(() => `${pick(WORDS)} `);
    case 6: return fill(() => `${pick(WORDS)}${pick(MARKS)}`);
    case 7: return fill(() => `${pick(WORDS)} ${pick(WORDS)} ${pick(WORDS)}${pick(MARKS)}`);
    default: { const c = pick(['a', '9', '1 ', 'er', 'oh ', '\u2019', '@0 ', '%p ', '~']); return fill(() => c); }
  }
}

it('every pattern of a turn together stays inside the budget on 4,500 hostile inputs', () => {
  for (const t of ['hello', 'I accuse Theo']) { emergency(t, kase); outOfStory(g, t); emergencyReply(g, t); }
  let worst = 0; let what = '';
  for (let k = 0; k < 4500; k++) {
    const t = nasty(k, MAX_PROMPT_CHARS);
    const once = () => { const a = performance.now(); emergency(t, kase); outOfStory(g, t); emergencyReply(g, t); confirmsAccusation(g, 'theo', t); routeUtterance(g, t); return performance.now() - a; };
    let ms = once(); if (ms > 15) ms = Math.min(ms, once(), once()); // a pause of the machine is not a slow pattern
    if (ms > worst) { worst = ms; what = JSON.stringify(t.slice(0, 60)); }
  }
  process.stderr.write(`\nworst turn ${worst.toFixed(1)} ms: ${what}\n`);
  expect(worst, what).toBeLessThan(BUDGET_MS);
}, 120_000);

it('a caller\'s words are cut to 500 characters before anything reads them', () => {
  expect(parseInbound(JSON.stringify({ type: 'prompt', voicePrompt: 'x'.repeat(2000), last: true }))).toMatchObject({ voicePrompt: 'x'.repeat(MAX_PROMPT_CHARS) });
  expect(MAX_PROMPT_CHARS).toBe(500);
});

it('2,000 hostile characters in every state of a call stay inside the budget too', async () => {
  const turn = async (s: CallSession, o: object) => { const a = performance.now(); await s.onMessage(JSON.stringify(o)); return performance.now() - a; };
  const say = (voicePrompt: string) => ({ type: 'prompt', voicePrompt, last: true });
  const states: Record<string, string[]> = { 'nobody on the line': [], questioning: ['Vivian'], confirming: ['Vivian', 'I accuse Theo'], 'emergency question': ['Vivian', 'I need help'], ending: ['I accuse Theo', 'yes'] };
  let worst = 0; let what = '';
  for (const [name, before] of Object.entries(states)) for (let k = 0; k < 90; k++) {
    const t = nasty(k, 2000); let best = Infinity;
    for (let tries = 0; tries < 3 && best > 15; tries++) {
      const s = new CallSession({ send: () => {}, close: () => {}, llm: new MockAdapter(), kase, voices: DEFAULT_VOICES, dev: true, secPerWord: 0.42 });
      await s.onMessage(JSON.stringify({ type: 'setup', callSid: 'CA1', customParameters: {} })); for (const b of before) await s.onMessage(JSON.stringify(say(b)));
      best = Math.min(best, await turn(s, say(t))); s.dispose();
    }
    if (best > worst) { worst = best; what = `${name}: ${JSON.stringify(t.slice(0, 50))}`; }
  }
  process.stderr.write(`\nworst turn in a call ${worst.toFixed(1)} ms, ${what}\n`);
  expect(worst, what).toBeLessThan(BUDGET_MS);
}, 120_000);
