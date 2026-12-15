import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { statesClue, buildSystemParts, createGame, loadCase, planTurn, switchTo, applyInterrupt, truncateAssistantTurn, validateCase, type CaseFile } from '../src/engine.js';
import { caseFileForDate, dayIndex, listCaseFiles, loadTodaysCase } from '../src/cases.js';
import { CallSession } from '../src/session.js';
import { MockAdapter } from '../src/llm.js';
import { DEFAULT_VOICES } from '../src/voices.js';

describe('interruptions as gameplay', () => {
  it('applies per-suspect deltas: nervous loses composure, calm gets colder', () => {
    const g = createGame(loadCase('halcyon-room.json'));
    switchTo(g, 'ines'); applyInterrupt(g, 'I was', 3000);
    expect(g.state.ines!.composure).toBe(80); expect(g.state.ines!.trust).toBe(48);
    switchTo(g, 'odette'); applyInterrupt(g, 'I left', 3000);
    expect(g.state.odette!.composure).toBe(94); expect(g.state.odette!.trust).toBe(36);
  });
  it('defaults apply when the case omits the fields', () => {
    const k = loadCase('halcyon-room.json'); for (const s of k.suspects) delete s.interrupt;
    const g = createGame(k); switchTo(g, 'rufus'); applyInterrupt(g, 'x', 3000);
    expect(g.state.rufus!.composure).toBe(85); expect(g.state.rufus!.trust).toBe(50);
  });
  it('one-shot volatile note after the cached block, carrying the cut-off fragment', () => {
    const g = createGame(loadCase('halcyon-room.json')); switchTo(g, 'odette');
    const before = buildSystemParts(g, planTurn(g, 'hello'));
    applyInterrupt(g, 'I left at eleven', 1000);
    const plan = planTurn(g, 'and then');
    const p = buildSystemParts(g, plan);
    expect(p.stable).toBe(before.stable);
    expect(p.stable).not.toContain('cut you off');
    expect(p.turn).toContain('cut you off after you said "I left at eleven"');
    expect(p.turn).toContain('icy');
    const next = buildSystemParts(g, planTurn(g, 'and then'));
    expect(next.turn).not.toContain('cut you off');
  });
  it('truncates the assistant turn to what was spoken', () => {
    const h = [{ role: 'user', content: 'q' }, { role: 'assistant', content: 'full long reply here' }];
    truncateAssistantTurn(h, 'full long');
    expect(h[1]!.content).toBe('full long--');
    truncateAssistantTurn(h, '');
    expect(h).toHaveLength(1);
  });
  it('session logs interrupt_reaction without text and trims history', async () => {
    const logs: { msg: string; [k: string]: unknown }[] = [];
    const s = new CallSession({ send: () => {}, close: () => {}, llm: new MockAdapter(), kase: loadCase('halcyon-room.json'), voices: DEFAULT_VOICES, dev: true, log: (msg, ctx) => logs.push({ msg, ...ctx }) });
    const m = (o: object) => s.onMessage(JSON.stringify(o));
    await m({ type: 'setup', callSid: 'CA1', customParameters: {} });
    await m({ type: 'dtmf', digit: '1' });
    await m({ type: 'prompt', voicePrompt: 'where were you', last: true });
    await m({ type: 'interrupt', utteranceUntilInterrupt: 'secret words', durationUntilInterruptMs: 800 });
    const ev = logs.find((l) => l.msg === 'interrupt_reaction')!;
    expect(ev).toMatchObject({ suspect: 'ines', style: 'flustered' });
    expect(JSON.stringify(ev)).not.toContain('secret words');
    expect(s.game.state.ines!.cutOff).toBe('secret words');
  });
});

describe('daily case', () => {
  const files = listCaseFiles();
  it('has at least three cases', () => expect(files.length).toBeGreaterThanOrEqual(3));
  it('date maps deterministically via the Los Angeles day', () => {
    const d = new Date('2026-12-15T20:00:00Z');
    expect(caseFileForDate(files, d)).toBe(caseFileForDate(files, new Date('2026-12-15T09:00:00Z')));
    expect(dayIndex(new Date('2026-12-16T07:59:00Z'))).toBe(dayIndex(d));
    expect(dayIndex(new Date('2026-12-16T08:01:00Z'))).toBe(dayIndex(d) + 1);
    const seen = new Set([0, 1, 2].map((i) => caseFileForDate(files, new Date(d.getTime() + i * 86_400_000))));
    expect(seen.size).toBe(3);
  });
  it('CASE_ID overrides; unknown falls back', () => {
    expect(loadTodaysCase({ CASE_ID: 'krln-dead-air' } as NodeJS.ProcessEnv).id).toBe('krln-dead-air');
    expect(loadTodaysCase({ CASE_ID: 'nope' } as NodeJS.ProcessEnv, new Date('2026-12-15T20:00:00Z')).id).toBeTruthy();
  });
});

describe.each(files())('case %s', (f) => {
  const raw = JSON.parse(readFileSync(new URL(`../cases/${f}`, import.meta.url), 'utf8')) as CaseFile;
  it('validates with copy limits and the opening pattern', () => {
    validateCase(raw);
    const words = (t: string) => t.trim().split(/\s+/).length;
    expect(raw.narratorIntro).toMatch(/^Night Desk\. .*Say a name, or press one, two or three\.$/);
    expect(words(raw.narratorIntro)).toBeLessThanOrEqual(25);
    expect(words(raw.narratorBriefing)).toBeLessThanOrEqual(45);
    for (const s of raw.suspects) expect(s.lines.interrupted.length).toBeGreaterThan(0);
  });
  it('gives each suspect a distinct, mapped voice', () => {
    const v = raw.suspects.map((s) => s.voice);
    expect(new Set(v).size).toBe(3);
    for (const k of v) expect(DEFAULT_VOICES[k]).toBeDefined();
    expect(new Set(v.map((k) => DEFAULT_VOICES[k]!.voice)).size).toBe(3);
  });
  it('is solvable: culprit cracks to a clue and other suspects point at the culprit', () => {
    const c = raw.suspects.find((s) => s.id === raw.culprit)!;
    expect(raw.clues.some((x) => x.id === c.crack.reveals)).toBe(true);
    const names = [c.name.split(' ')[0]!.toLowerCase(), ...c.aliases];
    const reach = raw.suspects.filter((s) => s.id !== c.id).map((s) => raw.clues.find((x) => x.id === s.crack.reveals)!.text.toLowerCase());
    expect(reach.some((t) => names.some((n) => t.includes(n)))).toBe(true);
    expect(raw.verdictWin).toContain(c.name);
    const g = createGame(raw); switchTo(g, c.id);
    for (let i = 0; i < 14; i++) applyInterrupt(g, 'x', 500);
    expect(planTurn(g, c.crack.keywords[0]!).mood).toBe('cracked');
  });
});

function files() { return listCaseFiles(); }

describe('slip guarantee', () => {
  it('per-turn note carries the exact clue fact and forbids denial; stable prompt asks for plain words', () => {
    const kase = loadCase('halcyon-room.json');
    const g = createGame(kase); switchTo(g, 'ines');
    const plan = planTurn(g, 'Did you hear Desmond yelling about the books?');
    expect(plan.clueId).toBe('argument');
    const p = buildSystemParts(g, plan);
    expect(p.turn).toContain(kase.clues.find((c) => c.id === 'argument')!.text);
    expect(p.turn).toMatch(/ONE plain sentence/);
    expect(p.turn).toMatch(/Never deny/);
    expect(p.stable).not.toContain('ONE plain sentence');
    expect(p.stable).toMatch(/10th-grade/);
    expect(buildSystemParts(g, planTurn(g, 'hello')).turn).not.toContain('ONE plain sentence');
  });
  it('every clue in every case has keywords and a slipLine that passes its own check', () => {
    for (const f of files()) {
      const raw = JSON.parse(readFileSync(new URL(`../cases/${f}`, import.meta.url), 'utf8')) as CaseFile;
      for (const c of raw.clues) { expect(c.keywords.length).toBeGreaterThan(1); expect(statesClue(c.slipLine, c)).toBe(true); }
    }
    const c = loadCase('halcyon-room.json').clues.find((x) => x.id === 'argument')!;
    expect(statesClue("I didn't hear any argument, darling.", c)).toBe(false);
  });
});
