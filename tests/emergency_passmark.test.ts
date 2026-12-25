import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { listCaseFiles } from '../src/cases.js';
import { emergency, HUNCH_QUESTIONS_PER_CALL } from '../src/emergency.js';
import { loadCase } from '../src/engine.js';

const read = (f: string) => readFileSync(new URL(`./emergency_passmark/${f}`, import.meta.url), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
const real = read('real_need.txt'); const story = read('in_story.txt'); const accepted = read('exceptions.txt');

/** The agreed bar for emergency wording, with the net off, in every case. See docs/QA.md. */
describe('the emergency pass mark', () => {
  it('is measured as shipped, on lists that do not shrink', () => {
    expect(HUNCH_QUESTIONS_PER_CALL).toBe(0);
    expect(real.length).toBeGreaterThanOrEqual(470); expect(story.length).toBeGreaterThanOrEqual(460);
    expect(accepted.length).toBeLessThanOrEqual(4); for (const t of accepted) expect(real).toContain(t);
  });
  it.each(listCaseFiles())('%s: nobody in trouble goes unanswered, and the game is left alone', (f) => {
    const k = loadCase(f);
    expect(real.filter((t) => emergency(t, k) === null && !accepted.includes(t))).toEqual([]);
    expect(story.filter((t) => emergency(t, k) === 'real').length / story.length).toBeLessThanOrEqual(0.05);
    expect(story.filter((t) => emergency(t, k) === 'maybe').length / story.length).toBeLessThanOrEqual(0.15);
  });
});
