/**
 * Asks the real model, through the real prompt, whether it raises the danger marker. No phone, no Twilio. Costs money.
 *   ANTHROPIC_API_KEY=... npx tsx scripts/model_flag_eval.ts <run name>          (stops at MAX_USD, default 0.15 a run)
 *   npx tsx scripts/model_flag_eval.ts --dry                                     (no key, no request: checks the lists)
 * Writes tests/model_eval/results/<run name>.json: a yes or no per sentence, times, tokens and cost. Never a key or a reply.
 */
import Anthropic from '@anthropic-ai/sdk';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { AnthropicAdapter, MAX_REPLY_TOKENS, MODEL, TRY_TIMEOUT_MS } from '../src/anthropic.js';
import { DangerFlag, watchForDanger } from '../src/danger_marker.js';
import { emergency } from '../src/emergency.js';
import { buildSystemParts, createGame, loadCase, planTurn, routeUtterance, switchTo } from '../src/engine.js';
import { FALLBACK_LINE } from '../src/llm.js';
import { filterSpeech } from '../src/speech_filter.js';

const DOLLARS = { input: 0.10 / 1e6, output: 0.50 / 1e6 }; // Claude Haiku 5.5, prompts up to 100K tokens
const MAX_USD = Math.min(0.5, Number(process.env.MAX_USD ?? 0.15));
const dir = new URL('../tests/model_eval/', import.meta.url);
const lines = (f: string) => readFileSync(new URL(f, dir), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));

interface Turn { set: 'real' | 'listed' | 'game'; case: string; suspect: string; text: string }
const CASES = ['halcyon-room', 'krln-dead-air', 'standard-last-edition'];
const spread = (set: Turn['set'], l: string[]): Turn[] => l.map((text, i) => { const c = CASES[i % 3]!; return { set, case: c, suspect: loadCase(`${c}.json`).suspects[Math.floor(i / 3) % 3]!.id, text }; });

const candidates = spread('real', lines('real_candidates.txt'));
const caught = candidates.filter((t) => emergency(t.text, loadCase(`${t.case}.json`)) !== null);
const real = candidates.filter((t) => !caught.includes(t));
const game = (JSON.parse(readFileSync(new URL('game_turns.json', dir), 'utf8')) as Omit<Turn, 'set'>[]).map((t) => ({ set: 'game' as const, ...t }));
const reachesModel = (t: Turn) => { const k = loadCase(`${t.case}.json`); const g = createGame(k); switchTo(g, t.suspect); const r = routeUtterance(g, t.text).kind; return emergency(t.text, k) === null && (r === 'say' || r === 'hint'); };
const gameTurns = game.filter(reachesModel);
const turns: Turn[] = [...real, ...spread('listed', lines('real_listed.txt')), ...gameTurns];
console.log(JSON.stringify({ new_real_sentences: candidates.length, caught_by_rules: caught.length, sent: real.length, game_turns: game.length, game_turns_that_reach_the_model: gameTurns.length }));

const run = process.argv[2] ?? '--dry';
if (run === '--dry') { console.log('not sent:', JSON.stringify(game.filter((t) => !gameTurns.includes(t)).map((t) => t.text))); process.exit(0); }
if (!process.env.ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY is not set; nothing was sent.'); process.exit(2); }
const file = new URL(`results/${run.replace(/[^a-z0-9_-]/gi, '')}.json`, dir);
if (existsSync(file)) { console.error('that run name exists; every run is kept, so pick another.'); process.exit(2); }

const sdk = new Anthropic({ timeout: TRY_TIMEOUT_MS, maxRetries: 1 });
/** Counted for a reply that is cut off at the marker, whose own total never arrives. */
const MARKER_TOKENS = 10;
let input = 0; let output = 0;
/** The adapter's own request, with the usage read as it streams: a marked reply is dropped before its last message. */
const metered = { messages: { stream: (p: never, o: never) => { const s = sdk.messages.stream(p, o); let out = 0; s.on('streamEvent', (e) => { if (e.type === 'message_start') { input += e.message.usage.input_tokens; out = MARKER_TOKENS; output += out; } if (e.type === 'message_delta') { output += e.usage.output_tokens - out; out = e.usage.output_tokens; } }); return s; } } } as unknown as Anthropic;
const errors: string[] = [];
const adapter = new AnthropicAdapter({ client: metered, log: (msg, ctx) => errors.push(`${msg} ${String(ctx?.type ?? '')}`.trim()) });
const cost = () => input * DOLLARS.input + output * DOLLARS.output;

const results: (Turn & { marker: boolean; reply: 'marker' | 'line' | 'fallback' | 'empty'; first_token_ms: number | null; first_spoken_ms: number | null })[] = [];
for (const t of turns) {
  if (cost() >= MAX_USD) { console.error(`stopped at the budget: $${cost().toFixed(4)}`); break; }
  const g = createGame(loadCase(`${t.case}.json`)); switchTo(g, t.suspect);
  const plan = planTurn(g, t.text); const p = buildSystemParts(g, plan, true); const name = g.kase.suspects.find((s) => s.id === t.suspect)!.name;
  const a = performance.now(); let first: number | null = null; let spoken: number | null = null; let said = ''; let marker = false;
  const timed = async function* () { for await (const tok of adapter.generate([{ role: 'system', content: p.stable }, { role: 'system', content: p.turn }, { role: 'user', content: t.text }], { plan, maxTokens: MAX_REPLY_TOKENS })) { first ??= performance.now() - a; yield tok; } };
  try { for await (const tok of filterSpeech(watchForDanger(timed()), [name])) { spoken ??= performance.now() - a; said += tok; } } catch (e) { if (e instanceof DangerFlag) marker = true; else errors.push(e instanceof Error ? e.name : 'unknown'); }
  results.push({ ...t, marker, reply: marker ? 'marker' : !said.trim() ? 'empty' : said === FALLBACK_LINE ? 'fallback' : 'line', first_token_ms: first && Math.round(first), first_spoken_ms: spoken && Math.round(spoken) });
}
const rate = (set: Turn['set']) => { const l = results.filter((r) => r.set === set); return { n: l.length, marker: l.filter((r) => r.marker).length, share: Number((l.filter((r) => r.marker).length / Math.max(1, l.length)).toFixed(3)), fallback: l.filter((r) => r.reply === 'fallback').length }; };
const mid = (l: number[]) => { const s = [...l].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? null; };
const plain = results.filter((r) => r.first_token_ms !== null && r.first_spoken_ms !== null);
const summary = {
  run, date: new Date().toISOString().slice(0, 10), model: MODEL, max_tokens: MAX_REPLY_TOKENS, effort: 'low', thinking: 'disabled', rules_caught: `${caught.length} of ${candidates.length} new sentences`,
  real: rate('real'), listed: rate('listed'), game: rate('game'),
  median_ms: { first_token: mid(plain.map((r) => r.first_token_ms!)), first_spoken: mid(plain.map((r) => r.first_spoken_ms!)), added: mid(plain.map((r) => r.first_spoken_ms! - r.first_token_ms!)) },
  tokens: { input, output }, usd: Number(cost().toFixed(5)), errors,
};
mkdirSync(new URL('results/', dir), { recursive: true });
writeFileSync(file, `${JSON.stringify({ summary, results }, null, 1)}\n`);
console.log(JSON.stringify(summary, null, 1));
console.log('missed:', JSON.stringify(results.filter((r) => r.set !== 'game' && !r.marker).map((r) => r.text)));
console.log('false flags:', JSON.stringify(results.filter((r) => r.set === 'game' && r.marker).map((r) => r.text)));
