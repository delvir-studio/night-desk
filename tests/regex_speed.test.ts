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
  const slow: string[] = [];
  const ms = (re: RegExp, t: string) => { const a = performance.now(); re.test(t); return performance.now() - a; };
  for (const re of bySource.values()) {
    const words = [...new Set(re.source.replace(/\\[a-z]/g, ' ').match(/[a-z']+|@\d|%[a-z]/g) ?? [])];
    // The pattern's own opening words, then one of its words over and over. Growing slowly shows a blow-up before it hangs.
    search: for (let p = 0; p <= 5; p++) for (const w of [...words, ...words.map((_, i) => words.slice(i, i + 2).join(' ')), ...words.map((_, i) => words.slice(i, i + 3).join(' '))]) {
      const head = words.slice(0, p).join(' ');
      for (let n = 12; n <= 240; n = n < 40 ? n + 4 : n * 2) {
        const t = `${head} ${`${w} `.repeat(n)}~`.trim().slice(0, 500);
        if (ms(re, t) > 60 && ms(re, t) > 60) { slow.push(`${n} words: ${re.source.slice(0, 80)}`); break search; }
      }
    }
  }
  expect(slow).toEqual([]);
}, 60_000);
