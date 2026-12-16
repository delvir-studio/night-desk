import { describe, expect, it } from 'vitest';
import { CallSession } from '../src/session.js';
import { MockAdapter } from '../src/llm.js';
import { createGame, greeting, loadCase } from '../src/engine.js';
import { listCaseFiles } from '../src/cases.js';
import { DEFAULT_VOICES, VOICE_GENDERS } from '../src/voices.js';

describe('return visits', () => {
  it('first visit greets, later visits use distinct returnLines, then cycle instead of going silent', () => {
    const g = createGame(loadCase('halcyon-room.json'));
    const s = g.kase.suspects[0]!;
    const seen = [greeting(g, s.id)];
    for (let i = 0; i < s.returnLines.length; i++) seen.push(greeting(g, s.id));
    expect(seen[0]).toBe(s.lines.greet[0]);
    expect(new Set(seen).size).toBe(seen.length);
    expect(greeting(g, s.id)).toBe(s.returnLines[0]);
  });
  it('session: pressing 1 twice does not replay the greeting', async () => {
    const sent: string[] = [];
    const s = new CallSession({ send: (m) => { if (m.type === 'text') sent.push(m.token); }, close: () => {}, llm: new MockAdapter(), kase: loadCase('halcyon-room.json'), voices: DEFAULT_VOICES, dev: true });
    const m = (o: object) => s.onMessage(JSON.stringify(o));
    await m({ type: 'setup', callSid: 'CA1', customParameters: {} });
    await m({ type: 'dtmf', digit: '1' });
    await m({ type: 'dtmf', digit: '1' });
    const text = sent.join('');
    const k = loadCase('halcyon-room.json').suspects[0]!;
    expect(text.split(k.lines.greet[0]!).length - 1).toBe(1);
    expect(text).toContain(k.returnLines[0]);
  });
  it('every suspect has 2+ returnLines, none equal to greeting', () => {
    for (const f of listCaseFiles()) for (const s of loadCase(f).suspects) {
      expect(s.returnLines.length).toBeGreaterThanOrEqual(2);
      for (const l of s.returnLines) expect(s.lines.greet).not.toContain(l);
    }
  });
});

describe('voice gender', () => {
  it('every suspect voice matches case-file gender and voices are distinct per case', () => {
    for (const f of listCaseFiles()) {
      const used = new Set<string>(['narrator']);
      for (const s of loadCase(f).suspects) {
        const v = DEFAULT_VOICES[s.voice]!;
        expect(v, `${f} ${s.id} voice`).toBeTruthy();
        expect(VOICE_GENDERS[v.voice], `${v.voice} known`).toBeTruthy();
        expect(VOICE_GENDERS[v.voice], `${f} ${s.id}`).toBe(s.gender);
        expect(used.has(v.voice)).toBe(false);
        used.add(v.voice);
      }
    }
  });
});

