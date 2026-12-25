import { expect, it } from 'vitest';
import { emergency, emergencyReply, outOfStory } from '../src/emergency.js';
import { confirmsAccusation, createGame, loadCase, routeUtterance, switchTo } from '../src/engine.js';

/** One caller's sentence must never hold up everyone else's call: every pattern is fed long nonsense made of its own words. */
it('no pattern can be made to run for long', () => {
  const g = createGame(loadCase('krln-dead-air.json')); switchTo(g, 'vivian');
  const seen = new Set<RegExp>(); const bySource = new Map<string, RegExp>();
  const test = RegExp.prototype.test; const exec = RegExp.prototype.exec;
  RegExp.prototype.test = function (s) { seen.add(this); return test.call(this, s); };
  RegExp.prototype.exec = function (s) { seen.add(this); return exec.call(this, s); };
  try {
    for (const t of ['well then', 'my friend is odd today', 'no way', 'yes but why', 'I accuse Theo', 'he is there', 'please go on']) { emergency(t, g.kase); outOfStory(g, t); emergencyReply(g, t); routeUtterance(g, t); confirmsAccusation(g, 'theo', t); }
  } finally { RegExp.prototype.test = test; RegExp.prototype.exec = exec; }
  for (const re of seen) if (re.source.length > 40) bySource.set(re.source, new RegExp(re.source));
  expect(bySource.size).toBeGreaterThan(100);
  let seed = 11; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const slow: string[] = [];
  for (const re of bySource.values()) {
    const words = [...new Set(re.source.replace(/\\[a-z]/g, ' ').match(/[a-z']+|@\\d|%[a-z]/g) ?? [])];
    for (let k = 0; k < 12; k++) {
      const pool = k % 2 ? words : words.slice(rnd(words.length)).slice(0, 2 + rnd(8));
      let s = words.slice(0, rnd(4)).join(' ');
      while (s.length < 480) s += ` ${pool[rnd(pool.length)] ?? 'x'}`;
      const t = performance.now(); re.test(s.slice(0, 500)); const ms = performance.now() - t;
      if (ms > 100) { slow.push(`${Math.round(ms)} ms: ${re.source.slice(0, 80)}`); break; }
    }
  }
  expect(slow).toEqual([]);
}, 60_000);
