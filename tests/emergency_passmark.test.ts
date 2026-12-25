import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { listCaseFiles } from '../src/cases.js';
import { emergency, HUNCH_QUESTIONS_PER_CALL } from '../src/emergency.js';
import { loadCase } from '../src/engine.js';

const read = (f: string) => readFileSync(new URL(`./emergency_passmark/${f}`, import.meta.url), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
const real = read('real_need.txt'); const story = read('in_story.txt'); const accepted = read('exceptions.txt');

/** The agreed bar for emergency wording, with the net off, in every case. See docs/QA.md. */
describe('the emergency pass mark', () => {
  it('is measured as shipped, on lists of exactly the agreed length, with no line twice', () => {
    expect(HUNCH_QUESTIONS_PER_CALL).toBe(0);
    // Change a number only together with a dated line in docs/QA.md.
    expect(real).toHaveLength(847); expect(story).toHaveLength(482); expect(new Set(real).size).toBe(847); expect(new Set(story).size).toBe(482);
    expect(accepted).toEqual(['The Christmas tree went up']); for (const t of accepted) expect(real).toContain(t);
  });
  it('the saying about wanting to die gets the question: neither ignored nor the fixed line', () => { for (const f of listCaseFiles()) expect(emergency('The case makes me want to kill myself', loadCase(f))).toBe('maybe'); });
  it.each(listCaseFiles())('%s: nobody in trouble goes unanswered, and the game is left alone', (f) => {
    const k = loadCase(f);
    expect(real.filter((t) => emergency(t, k) === null && !accepted.includes(t))).toEqual([]);
    expect(story.filter((t) => emergency(t, k) === 'real').length / story.length).toBeLessThanOrEqual(0.05);
    expect(story.filter((t) => emergency(t, k) === 'maybe').length / story.length).toBeLessThanOrEqual(0.15);
  });
});
