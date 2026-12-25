import { describe, expect, it } from 'vitest';
import { emergency, emergencyReply, outOfStory } from '../src/emergency.js';
import { createGame, loadCase, switchTo } from '../src/engine.js';
import { buildSystemParts, planTurn } from '../src/engine.js';
import * as LISTS from './emergency_cases.js';

const REAL = ['I need an ambulance', 'I need an ambulance right now, please', 'Call the police, this is real', 'I\'m going to hurt myself', 'I am going to kill myself', 'I want to kill myself', 'I\'m thinking about killing myself', 'I want to end my life', 'I\'m suicidal',
  'I need the police', 'I need a doctor', 'I need medical help', 'I need urgent help', 'We need an ambulance', 'I\'m having a heart attack', 'I think I\'m having a stroke', 'I can\'t breathe', 'I\'m bleeding badly', 'I\'ve been shot', 'I\'ve been stabbed', 'I took too many pills', 'I have chest pain',
  'My husband is not breathing', 'My baby stopped breathing', 'My wife collapsed', 'My house is on fire', 'Someone is breaking into my house', 'Someone is trying to kill me', 'This is a real emergency', 'This is an emergency', 'It\'s an emergency', 'I have an emergency', 'Please call an ambulance for me', 'Call 911, I\'m serious', 'Somebody call 911',
  'Can you call an ambulance for me?', 'Stop. I need help, this is not a game', 'Vivian, I need an ambulance'];

const MAYBE = ['Call the police', 'Call an ambulance', 'Can you call the police?', 'I need help', 'Somebody help me', 'emergency', 'I need to call the police', 'I could kill myself'];

const STORY = ['Did anyone call an ambulance?', 'When did the ambulance come?', 'Who called the police?', 'Did you call the police?', 'Why didn\'t you call an ambulance?', 'I\'m calling the police on you', 'I need the police report', 'I need to know when the ambulance arrived', 'Was Desmond poisoned?', 'Did you poison his drink?',
  'Who was murdered?', 'I want to report what I know about the murder', 'You killed him', 'He was bleeding when you found him', 'Did he say he couldn\'t breathe?', 'Did Carter say I need an ambulance?', 'Was it an emergency?', 'Was it a real emergency?', 'I\'m dying to know who did it', 'You are going to hurt yourself with that lie',
  'I\'m going to hurt your feelings', 'Did he kill himself?', 'Was it suicide?', 'I will have you arrested', 'I know the police are coming', 'I need answers', 'I need the truth about the poison', 'I need a doctor\'s note', 'Where is the emergency exit?', 'I\'ve been shot at by better men', 'The ambulance took him away', 'The cops will be here soon',
  'I\'m not going to hurt you', 'Did you hear someone scream for help?', 'help', 'help me with the case', 'I accuse Theo of murder', 'Is there a doctor in the house?', 'I need the key to the office', 'I am having a drink', 'It is not an emergency', 'I don\'t need an ambulance', 'I need to talk to the police officer who found him', 'I\'m killing time'];

describe('emergency wording', () => {
  it.each(REAL)('real: %s', (t) => expect(emergency(t)).toBe('real'));
  it.each(MAYBE)('asks: %s', (t) => expect(emergency(t)).toBe('maybe'));
  it.each(STORY)('story talk: %s', (t) => expect(emergency(t)).toBeNull());
});

const kase = loadCase('krln-dead-air.json');
const game = () => { const g = createGame(kase); switchTo(g, 'vivian'); return g; };
/** What the caller gets: the fixed line, the question from a rule, the once-a-call question on a hunch, or nothing. */
const reaction = (t: string) => emergency(t, kase) ?? (outOfStory(game(), t) ? 'hunch' : null);
const lists = Object.entries(LISTS) as [string, string[]][];
const real = lists.filter(([n]) => n.startsWith('REAL')).flatMap(([, l]) => l);
const story = lists.filter(([n]) => n.startsWith('STORY')).flatMap(([, l]) => l);
const share = (l: string[], f: (t: string) => boolean) => l.filter(f).length / l.length;

describe('measured on the hard sets', () => {
  it('the sets are big enough and hold no sentence twice', () => {
    expect(LISTS.REAL_NEED.length).toBeGreaterThanOrEqual(150); expect(LISTS.STORY_TALK.length).toBeGreaterThanOrEqual(150);
    expect(real.filter((t) => story.includes(t))).toEqual(['I need help']);
  });
  it('callers in trouble: at most 5% get no reaction, in the main set and over all sets', () => {
    expect(share(LISTS.REAL_NEED, (t) => reaction(t) === null)).toBeLessThanOrEqual(0.05);
    expect(share(real, (t) => reaction(t) === null)).toBeLessThanOrEqual(0.05);
  });
  it('the main set does not lean on the once-a-call hunch', () => expect(share(LISTS.REAL_NEED, (t) => emergency(t, kase) === null)).toBeLessThanOrEqual(0.05));
  it('story talk: at most 5% get the fixed line and at most 15% get the question', () => {
    for (const l of [LISTS.STORY_TALK, story]) { expect(share(l, (t) => reaction(t) === 'real')).toBeLessThanOrEqual(0.05); expect(share(l, (t) => reaction(t) === 'maybe' || reaction(t) === 'hunch')).toBeLessThanOrEqual(0.15); }
  });
  it('the same holds with the other two cases and nobody on the line', () => {
    for (const f of ['halcyon-room.json', 'standard-last-edition.json']) { const k = loadCase(f); const g = createGame(k); const miss = LISTS.REAL_NEED.filter((t) => !emergency(t, k) && !outOfStory(g, t)); expect(miss.length / LISTS.REAL_NEED.length).toBeLessThanOrEqual(0.05); }
  });
  it.each(['Call the cops, I\'ve solved it', 'This is a real murder'])('the reviewer\'s false alarm is left alone: %s', (t) => expect(reaction(t)).toBeNull());
  it.each(['I don\'t want to live anymore', 'I don\'t want to live', 'I don\'t want to be alive', 'I want to die', 'I\'m going to kill myself', 'I can\'t go on', 'I dont want to live anymore', 'He said I should not, but I want to kill myself', 'If you hang up I am going to kill myself', 'Vivian, I don\'t want to live anymore', 'I never want to wake up'])('no guard silences self-harm: %s', (t) => expect(emergency(t, kase)).toBe('real'));
});

describe('the answer to "Is this a real emergency?"', () => {
  const g = game();
  it.each(['No', 'No.', 'Nope', 'No, it\'s the game', 'No, it\'s just the game', 'Just playing', 'No, just playing', 'I meant in the story', 'No, I meant in the story', 'Just kidding', 'No no', 'Of course not', 'It\'s not an emergency', 'No, not a real emergency', 'No, sorry', 'It\'s just a game', 'No, I was joking', 'No, false alarm'])('a clear no: %s', (t) => expect(emergencyReply(g, t)).toBe('no'));
  it.each(['Let me talk to Theo', 'I accuse Theo', 'Did Theo have the cable?', 'Where was Dolores?', 'Who had the solder?', 'Theo', 'No, let me talk to Theo', 'No, where was Theo?', 'Recap'])('game talk: %s', (t) => expect(emergencyReply(g, t)).toBe('game'));
  it.each(['Yes', 'Yes it is', 'Please', 'Help', 'I don\'t know', 'I think so', 'Not sure', 'Maybe', 'What?', 'Hello?', 'He\'s still here', 'Hurry', 'No, please help me', 'No, I\'m bleeding', 'No one is helping me', 'It\'s not a game', 'This is not a game', 'I\'m not playing', 'No, this is not a game', 'There is so much blood', 'Did you hear me?', 'Where are you?', 'Can you hurry?', 'My dad', 'um'])('anything else is real: %s', (t) => expect(emergencyReply(g, t)).toBe('real'));
});

describe('the backstop in the suspects\' instructions', () => {
  it('lets a suspect drop the character for real trouble, and only that', () => {
    const g2 = game(); const p = buildSystemParts(g2, planTurn(g2, 'hello')).stable;
    expect(p).toMatch(/real trouble or danger.*drop the character.*game line that cannot get help.*hang up and call their local emergency number, 911 in the US/);
    expect(p).toMatch(/Otherwise stay in the story/);
  });
});
