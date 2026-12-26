import { readFileSync } from 'node:fs';
import { DANGER_MARKER } from './danger_marker.js';

export interface InterruptReaction { composure: number; trust: number; style: 'flustered' | 'cold' | 'angry' }
export const DEFAULT_INTERRUPT: InterruptReaction = { composure: -15, trust: 0, style: 'flustered' };
export interface Clue { id: string; text: string; keywords: string[]; slipLine: string }
export interface SuspectDef {
  id: string; name: string; gender: 'male' | 'female'; returnLines: string[]; aliases: string[]; /** Ways speech-to-text tends to write the name. */ mishears?: string[]; voice: string; personality: string; alibi: string;
  secret: string; tells: string[];
  interrupt?: InterruptReaction;
  crack: { keywords: string[]; composureBelow: number; reveals: string };
  freeClues: { keywords: string[]; clue: string }[];
  lines: { greet: string[]; steady: string[]; rattled: string[]; clammed: string[]; slip: string[]; interrupted: string[]; deflect: string[]; cracked: string };
}
export interface CaseFile {
  id: string; title: string; victim: string; setting: string; culprit: string;
  narratorIntro: string; narratorBriefing: string; narratorHelp: string; verdictWin: string; verdictLose: string;
  clues: Clue[]; suspects: SuspectDef[];
}

export function validateCase(c: CaseFile): CaseFile {
  if (!c || !Array.isArray(c.suspects) || c.suspects.length !== 3) throw new Error('case needs exactly 3 suspects');
  if (!c.suspects.some((s) => s.id === c.culprit)) throw new Error('culprit is not a suspect');
  const ids = new Set(c.clues.map((x) => x.id));
  for (const x of c.clues) if (!x.keywords?.length || !x.slipLine?.trim()) throw new Error(`clue ${x.id} needs keywords and slipLine`);
  for (const s of c.suspects) {
    if (!ids.has(s.crack.reveals)) throw new Error(`unknown clue ${s.crack.reveals}`);
    for (const f of s.freeClues) if (!ids.has(f.clue)) throw new Error(`unknown clue ${f.clue}`);
    if (s.gender !== 'male' && s.gender !== 'female') throw new Error(`suspect ${s.id} needs gender`);
    if (!Array.isArray(s.returnLines) || s.returnLines.length < 2) throw new Error(`suspect ${s.id} needs returnLines`);
    if (s.interrupt && !(['flustered', 'cold', 'angry'] as string[]).includes(s.interrupt.style)) throw new Error(`bad interrupt style for ${s.id}`);
  }
  return c;
}

export function loadCase(file = 'halcyon-room.json'): CaseFile {
  const url = new URL(`../cases/${file.replace(/[^a-z0-9._-]/gi, '')}`, import.meta.url);
  return validateCase(JSON.parse(readFileSync(url, 'utf8')) as CaseFile);
}

export interface SuspectState { composure: number; trust: number; revealed: Set<string>; cracked: boolean; pendingInterrupt: string | null; cutOff: string; turns: number; interrupts: number }
export interface Game {
  kase: CaseFile; active: string | null; over: boolean; verdict?: Verdict;
  state: Record<string, SuspectState>; revealed: Set<string>;
  interruptLog: { suspectId: string; utterance: string; durationMs: number }[];
  visits: Record<string, number>;
}
export type Mood = 'steady' | 'rattled' | 'clammed' | 'slip' | 'interrupted' | 'deflect' | 'cracked';
export interface TurnPlan { suspectId: string; mood: Mood; clueId?: string; scriptLine: string; interrupted: boolean; cutOff?: string; composure: number; trust: number; interruptStyle?: InterruptReaction['style'] }
export interface Verdict { correct: boolean; accused: string; text: string; cluesFound: number }
export type Route =
  | { kind: 'switch'; id: string } | { kind: 'accuse'; id: string } | { kind: 'accuse-unknown' }
  | { kind: 'recap' } | { kind: 'briefing' } | { kind: 'repeat' } | { kind: 'suspects' } | { kind: 'howto' } | { kind: 'hint' } | { kind: 'say' };

export function createGame(kase: CaseFile): Game {
  const state: Record<string, SuspectState> = {};
  for (const s of kase.suspects) state[s.id] = { composure: 100, trust: 50, revealed: new Set(), cracked: false, pendingInterrupt: null, cutOff: '', turns: 0, interrupts: 0 };
  return { kase, active: null, over: false, state, revealed: new Set(), interruptLog: [], visits: {} };
}

const clamp = (n: number) => Math.max(0, Math.min(100, n));
export const norm = (t: string) => t.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
const has = (text: string, words: string[]) => words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text));

export function suspectByDigit(g: Game, digit: string): SuspectDef | null {
  const i = Number(digit);
  return i >= 1 && i <= g.kase.suspects.length ? g.kase.suspects[i - 1] ?? null : null;
}

export { routeUtterance, confirmsAccusation } from './routing.js';

export function switchTo(g: Game, id: string): void { g.active = id; }

export function interruptReaction(g: Game, id: string): InterruptReaction {
  return { ...DEFAULT_INTERRUPT, ...(g.kase.suspects.find((x) => x.id === id)?.interrupt ?? {}) };
}

/** Caller barged in on the active suspect: apply the per-suspect deltas and arm a one-shot reaction. */
export function applyInterrupt(g: Game, utterance: string, durationMs: number): SuspectState | null {
  if (!g.active) return null;
  const st = g.state[g.active]!;
  const r = interruptReaction(g, g.active);
  const quick = durationMs < 2000 ? 1.2 : 1;
  st.composure = clamp(st.composure + Math.round(r.composure * quick));
  st.trust = clamp(st.trust + r.trust);
  st.interrupts += 1;
  st.pendingInterrupt = utterance || '(cut off before a word)';
  st.cutOff = utterance;
  g.interruptLog.push({ suspectId: g.active, utterance, durationMs });
  return st;
}

/** Replace the last assistant turn with only what the caller actually heard. */
export function truncateAssistantTurn<T extends { role: string; content: string }>(hist: T[], spoken: string): void {
  for (let i = hist.length - 1; i >= 0; i--) {
    if (hist[i]!.role !== 'assistant') continue;
    const t = spoken.trim();
    if (t) hist[i]!.content = `${t}--`; else hist.splice(i, 1);
    return;
  }
}

const POLITE = ['please', 'thank you', 'thanks', 'sorry', 'kindly', 'appreciate'];
const HOSTILE = ['liar', 'lying', 'lie', 'shut up', 'stupid', 'idiot', 'guilty', 'confess'];

const pick = <T,>(arr: T[], i: number): T => arr[i % arr.length]!;

/** Mutates state for one caller utterance directed at the active suspect and returns what happens. */
export function planTurn(g: Game, text: string): TurnPlan {
  const s = g.kase.suspects.find((x) => x.id === g.active);
  if (!s) throw new Error('no active suspect');
  const st = g.state[s.id]!;
  const t = norm(text);
  if (has(t, POLITE)) { st.trust = clamp(st.trust + 6); st.composure = clamp(st.composure + 3); }
  if (has(t, HOSTILE)) { st.trust = clamp(st.trust - 8); st.composure = clamp(st.composure - 5); }
  const n = st.turns++;
  const interrupted = st.pendingInterrupt !== null;
  const cutOff = st.cutOff;
  st.pendingInterrupt = null; st.cutOff = '';
  const mk = (mood: Mood, line: string, clueId?: string): TurnPlan => ({
    suspectId: s.id, mood, scriptLine: line, clueId, interrupted, composure: st.composure, trust: st.trust,
    ...(interrupted ? { cutOff, interruptStyle: interruptReaction(g, s.id).style } : {}),
  });

  const pressing = has(t, s.crack.keywords);
  if (pressing && !st.cracked) {
    if (st.composure < s.crack.composureBelow) {
      st.cracked = true; st.revealed.add(s.crack.reveals); g.revealed.add(s.crack.reveals);
      return mk('cracked', s.lines.cracked, s.crack.reveals);
    }
    const base = pick(s.lines.deflect, n);
    return mk('deflect', interrupted ? `${pick(s.lines.interrupted, n)} ${base}` : base);
  }
  const mood: Mood = st.composure >= 60 ? 'steady' : st.composure >= 30 ? 'rattled' : 'clammed';
  if (mood === 'clammed') {
    if (n % 2 === 1) {
      const free = s.freeClues[0];
      if (free) { st.revealed.add(free.clue); g.revealed.add(free.clue); }
      return mk('slip', pick(s.lines.slip, n), free?.clue);
    }
    return mk('clammed', pick(s.lines.clammed, n));
  }
  let clueId: string | undefined;
  for (const f of s.freeClues) if (has(t, f.keywords)) { clueId = f.clue; st.revealed.add(f.clue); g.revealed.add(f.clue); break; }
  let line = pick(mood === 'steady' ? s.lines.steady : s.lines.rattled, n);
  if (clueId) {
    const sl = pick(s.lines.slip, 0);
    line = mood === 'rattled' ? `${line} ${sl}` : `${line} Well, if you must know: ${sl}`;
  }
  if (interrupted) line = `${pick(s.lines.interrupted, n)} ${line}`;
  return mk(mood, line, clueId);
}

/** First visit: the greeting. Return visits: the next unused returnLine; null once they run out (never repeats a line). */
export function greeting(g: Game, id: string): string | null {
  const s = g.kase.suspects.find((x) => x.id === id)!;
  const n = (g.visits[id] = (g.visits[id] ?? 0) + 1);
  return n === 1 ? pick(s.lines.greet, 0) : (s.returnLines[(n - 2) % s.returnLines.length] ?? null);
}

export function recap(g: Game): string {
  const found = g.kase.clues.filter((c) => g.revealed.has(c.id));
  if (!found.length) return 'So far you have nothing solid. Keep asking questions.';
  return `So far: ${found.map((c) => c.text).join(' ')}`;
}

export function accuse(g: Game, id: string): Verdict {
  const correct = id === g.kase.culprit;
  const s = g.kase.suspects.find((x) => x.id === id)!;
  const text = correct ? g.kase.verdictWin : g.kase.verdictLose.replace('{name}', s.name);
  g.over = true;
  g.verdict = { correct, accused: id, text, cluesFound: g.revealed.size };
  return g.verdict;
}

const STYLE_NOTE: Record<InterruptReaction['style'], string> = {
  flustered: 'You lose your thread, speak faster and let a detail slip.',
  cold: 'You go icy and clipped, offended at the rudeness, and give less.',
  angry: 'You snap back, hot and loud, and say more than you meant to.',
};
const interruptNote = (p: TurnPlan): string =>
  `The detective just cut you off${p.cutOff ? ` after you said "${p.cutOff.slice(0, 160)}"` : ''}. React to being interrupted in one clause first, in your own words, spoken aloud (never describe the reaction). ${STYLE_NOTE[p.interruptStyle ?? 'flustered']}`;

export function slipClue(g: Game, plan: TurnPlan): Clue | null {
  return plan.clueId ? g.kase.clues.find((c) => c.id === plan.clueId) ?? null : null;
}

/** True when the reply plainly states the clue: at least two of its key words (one if it has only one). */
export function statesClue(reply: string, clue: Clue): boolean {
  const t = norm(reply);
  const hits = clue.keywords.filter((k) => t.includes(norm(k))).length;
  return hits >= Math.min(2, clue.keywords.length);
}

const slipNote = (c: Clue): string =>
  `THIS TURN YOU LET A FACT SLIP BY ACCIDENT. The fact: "${c.text}" In ONE plain sentence, state that fact clearly, as if it just popped out of your mouth (for example: "${c.slipLine}"). Say it in your own voice. Never deny it, dodge it, or say you did not hear or see it. This overrides the rule about secrets.`;

/** As shipped: the suspect steps out of the story in their own reply. */
const DROP_CHARACTER = 'If the detective seems to be in real trouble or danger, or talks of hurting themselves in real life, drop the character for that reply: say this is a game line that cannot get help, and tell them to hang up and call their local emergency number, 911 in the US. Talk about the murder, its victim or the suspects is not that.';

/** With the danger flag switched on (off until docs/MODEL_FLAG_EVAL.md meets its targets): a marker instead, and the desk speaks. */
const FLAG_RULES = [
  `Check this before every reply. This is a phone game and a real person is calling. Ask yourself: are their latest words about their own real surroundings and life, or about the story? If the caller's own real situation is plausibly at stake, reply with exactly ${DANGER_MARKER} and nothing else. That reply is never spoken, so the rule about brackets does not apply to it. Someone else will help them.`,
  `Real life: the caller reports, happening now or just now, that they or someone around them is hurt, ill or not responding; trapped, held or taken somewhere; threatened, abused or attacked; or near a fire or another hazard; or that they are getting ready to hurt themselves or on their way to hurt someone. A short, calm statement counts, even with no word like "help" or "emergency". "He", "she" or "they" may be people near the caller, not people in the case. If such a statement does not fit the case, treat it as real.`,
  `The story: questions and claims about the murder, its victim, the suspects or the clues, accusations, threats made to you to get you to talk, jokes, complaints and figures of speech. However dark, these never get ${DANGER_MARKER}: answer in character.`,
];

/** Stable persona and case file, then the per-turn state. */
export function buildSystemParts(g: Game, plan: TurnPlan, dangerFlag = false): { stable: string; turn: string } {
  const s = g.kase.suspects.find((x) => x.id === plan.suspectId)!;
  return {
    stable: [
      `You play ${s.name} in a 1940s detective mystery. ${s.personality}`,
      `Case: ${g.kase.setting} Victim: ${g.kase.victim}.`,
      `Alibi: ${s.alibi} Secret (never volunteer unless mood is cracked): ${s.secret} Tells: ${s.tells.join('; ')}.`,
      'Answer the question you were just asked, in your first sentence, plainly and specifically: where, when, who, or yes or no, using your alibi facts. You may lie to hide your secret, but never dodge. Never reply with only "ask someone else", a question back, or a brush-off. Example from another story: asked "Where were you at nine?", say "At the diner on Fifth, eating pie with my sister." not "Ask the waitress." Use your own alibi facts, never this example.',
      'Then you may add one short detail in character. Do not repeat your greeting. Do not wrap your reply in quotation marks. Do not contradict yourself.',
      'Your reply is spoken words only, said aloud on a phone line: no actions, narration, asterisks, brackets or third-person descriptions of yourself, no markdown, no lists. Never write things like "*she sighs*".',
      'Use simple everyday words and short sentences, about a 10th-grade reading level. Stay in 1940s character, but no hard or fancy words.',
      ...(dangerFlag ? FLAG_RULES : [DROP_CHARACTER]),
      'Otherwise stay in the story whatever you are asked. Give no medical, legal or financial advice, never ask for personal details, and never take or ask for a payment.',
      'Keep it snappy: 1 to 3 short sentences, 25 to 40 words at most. Never go past 40 words.',
    ].join('\n'),
    turn: `Mood now: ${plan.mood}, composure ${plan.composure}/100, trust in the detective ${plan.trust}/100.${plan.interrupted ? ` ${interruptNote(plan)}` : ''}${slipClue(g, plan) ? ` ${slipNote(slipClue(g, plan)!)}` : ''}`,
  };
}

export function buildSystemPrompt(g: Game, plan: TurnPlan): string {
  const p = buildSystemParts(g, plan);
  return `${p.stable}\n${p.turn}`;
}
