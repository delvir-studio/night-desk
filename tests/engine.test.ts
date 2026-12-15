import { describe, expect, it } from 'vitest';
import { accuse, applyInterrupt, createGame, loadCase, planTurn, routeUtterance, suspectByDigit, switchTo } from '../src/engine.js';
import { parseInbound } from '../src/protocol.js';

const mk = () => createGame(loadCase());

describe('protocol parsing', () => {
  it('parses setup, prompt, interrupt, dtmf, error', () => {
    expect(parseInbound('{"type":"setup","callSid":"CA1","customParameters":{"token":"x"}}')).toMatchObject({ type: 'setup', callSid: 'CA1' });
    expect(parseInbound('{"type":"prompt","voicePrompt":"hi","last":true}')).toMatchObject({ type: 'prompt', voicePrompt: 'hi', last: true });
    expect(parseInbound('{"type":"interrupt","utteranceUntilInterrupt":"Well I","durationUntilInterruptMs":900}')).toMatchObject({ durationUntilInterruptMs: 900 });
    expect(parseInbound('{"type":"dtmf","digit":"2"}')).toEqual({ type: 'dtmf', digit: '2' });
    expect(parseInbound('{"type":"error","description":"bad"}')).toMatchObject({ type: 'error' });
  });
  it('rejects junk', () => {
    expect(parseInbound('nope')).toBeNull();
    expect(parseInbound('{"type":"dtmf","digit":"zz"}')).toBeNull();
    expect(parseInbound('{"type":"unknown"}')).toBeNull();
    expect(parseInbound('x'.repeat(20000))).toBeNull();
  });
});

describe('interrupts and composure', () => {
  it('interrupt lowers composure and the suspect reacts next turn', () => {
    const g = mk(); switchTo(g, 'ines');
    applyInterrupt(g, 'Well I was', 900);
    expect(g.state.ines!.composure).toBe(82);
    expect(g.interruptLog).toHaveLength(1);
    const plan = planTurn(g, 'where were you');
    expect(plan.interrupted).toBe(true);
    expect(plan.scriptLine).toContain('Let me finish');
    expect(g.state.ines!.pendingInterrupt).toBeNull();
  });
  it('no-op with narrator', () => { expect(applyInterrupt(mk(), 'x', 100)).toBeNull(); });
  it('pressing at the right moment cracks; too early deflects', () => {
    const g = mk(); switchTo(g, 'odette');
    expect(planTurn(g, 'what about the ink on your cuff').mood).toBe('deflect');
    applyInterrupt(g, 'a', 500); applyInterrupt(g, 'b', 500); applyInterrupt(g, 'c', 500); applyInterrupt(g, 'd', 500);
    const p = planTurn(g, 'what about the ink on your cuff');
    expect(p.mood).toBe('cracked');
    expect(g.revealed.has('ink')).toBe(true);
  });
  it('low composure clams up then slips', () => {
    const g = mk(); switchTo(g, 'rufus');
    for (let i = 0; i < 5; i++) applyInterrupt(g, 'x', 500);
    expect(planTurn(g, 'hello').mood).toBe('clammed');
    expect(planTurn(g, 'hello').mood).toBe('slip');
  });
});

describe('routing', () => {
  it('switches by name and dtmf', () => {
    const g = mk();
    expect(routeUtterance(g, 'Let me talk to Rufus')).toEqual({ kind: 'switch', id: 'rufus' });
    expect(routeUtterance(g, 'I want to speak with Miss Marsh')).toEqual({ kind: 'switch', id: 'odette' });
    expect(routeUtterance(g, 'what happened')).toEqual({ kind: 'briefing' });
    expect(routeUtterance(g, 'the case')).toEqual({ kind: 'briefing' });
    expect(routeUtterance(g, 'help')).toEqual({ kind: 'briefing' });
    expect(suspectByDigit(g, '1')?.id).toBe('ines');
    expect(suspectByDigit(g, '4')).toBeNull();
  });
  it('plain talk stays with the active suspect', () => {
    const g = mk(); switchTo(g, 'ines');
    expect(routeUtterance(g, 'where were you at midnight')).toEqual({ kind: 'say' });
  });
});

describe('accusation', () => {
  it('detects accusations', () => {
    const g = mk();
    expect(routeUtterance(g, 'I accuse Odette Marsh')).toEqual({ kind: 'accuse', id: 'odette' });
    expect(routeUtterance(g, 'I accuse somebody')).toEqual({ kind: 'accuse-unknown' });
  });
  it('right and wrong verdicts', () => {
    expect(accuse(mk(), 'odette')).toMatchObject({ correct: true });
    const bad = accuse(mk(), 'rufus');
    expect(bad.correct).toBe(false);
    expect(bad.text).toContain('Rufus Baptiste');
  });
});
