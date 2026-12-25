import { describe as d2, it as i2, expect as e2, vi } from 'vitest';
import { CallSession as Session } from '../src/session.js';
import { loadCase } from '../src/engine.js';
d2('hang-up waits for the verdict to play', () => {
  i2('sends end only after the estimated speech time', async () => {
    vi.useFakeTimers();
    const sent: any[] = [];
    const kase = loadCase('halcyon-room.json');
    const s: any = new Session({ send: (m: any) => sent.push(m), close: () => {}, llm: { async *generate() { yield 'ok'; } } as any, kase, voices: {}, dev: true, secPerWord: 0.42 } as any);
    s.finish('one two three four five six seven eight nine ten');
    e2(sent.some((m) => m.type === 'end')).toBe(false);
    vi.advanceTimersByTime(6000);
    e2(sent.some((m) => m.type === 'end')).toBe(false);
    vi.advanceTimersByTime(300);
    e2(sent.some((m) => m.type === 'end')).toBe(true);
    vi.useRealTimers();
  });
});
