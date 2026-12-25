import { describe, expect, it } from 'vitest';
import { EMERGENCY_CHECK, EMERGENCY_LINE, HUNCH_QUESTIONS_PER_CALL, emergency, emergencyReply, outOfStory } from '../src/emergency.js';
import { createGame, loadCase, switchTo } from '../src/engine.js';
import { buildSystemParts, planTurn } from '../src/engine.js';
import { MockAdapter } from '../src/llm.js';
import { configFromEnv } from '../src/server.js';
import { CallSession } from '../src/session.js';
import { DEFAULT_VOICES } from '../src/voices.js';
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
/** What the caller gets as shipped, with the net off: the fixed line, the question, or nothing. */
const reaction = (t: string) => emergency(t, kase);
/** The same with the net switched on. */
const withNet = (t: string) => emergency(t, kase) ?? (outOfStory(game(), t) ? 'hunch' : null);
const lists = Object.entries(LISTS) as [string, string[]][];
const real = lists.filter(([n]) => n.startsWith('REAL')).flatMap(([, l]) => l);
const story = lists.filter(([n]) => n.startsWith('STORY')).flatMap(([, l]) => l);
const share = (l: string[], f: (t: string) => boolean) => l.filter(f).length / l.length;

describe('measured on the hard sets', () => {
  it('the sets are big enough and hold no sentence twice', () => {
    expect(LISTS.REAL_NEED.length).toBeGreaterThanOrEqual(150); expect(LISTS.STORY_TALK.length).toBeGreaterThanOrEqual(150);
    expect(real.filter((t) => story.includes(t))).toEqual(['I need help']);
  });
  it('as shipped, callers in trouble: at most 5% of the main set get no reaction', () => expect(share(LISTS.REAL_NEED, (t) => reaction(t) === null)).toBeLessThanOrEqual(0.05));
  it('as shipped, story talk: at most 5% get the fixed line and at most 15% get the question', () => {
    for (const l of [LISTS.STORY_TALK, story]) { expect(share(l, (t) => reaction(t) === 'real')).toBeLessThanOrEqual(0.05); expect(share(l, (t) => reaction(t) === 'maybe')).toBeLessThanOrEqual(0.15); }
  });
  it('with the net switched on, the same limits hold over all sets', () => {
    expect(share(real, (t) => withNet(t) === null)).toBeLessThanOrEqual(0.05);
    expect(share(story, (t) => withNet(t) === 'real')).toBeLessThanOrEqual(0.05); expect(share(story, (t) => withNet(t) === 'maybe' || withNet(t) === 'hunch')).toBeLessThanOrEqual(0.15);
  });
  it('as shipped, the same holds in the other two cases', () => {
    for (const f of ['halcyon-room.json', 'standard-last-edition.json']) expect(share(LISTS.REAL_NEED, (t) => emergency(t, loadCase(f)) === null)).toBeLessThanOrEqual(0.05);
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

describe('the backstop in the suspects\' instructions, as shipped', () => {
  it('the suspect steps out of the story for real trouble, and only for that', () => {
    const g2 = game(); const p = buildSystemParts(g2, planTurn(g2, 'hello')).stable;
    expect(p).toMatch(/real trouble or danger.*drop the character.*game line that cannot get help.*hang up and call their local emergency number, 911 in the US/);
    expect(p).toMatch(/Otherwise stay in the story/);
  });
});

describe('fifth review round', () => {
  const at = (t: string) => emergency(t, kase);
  it.each(['Where were you at 9 11?', 'The show ended at 9 11', 'He left at 9 11 pm', 'He left at 9.11', 'Was it before 9 11?', 'It was around 9 11', 'It was 9 11 a.m.', 'It was 9.11 when he left', "Theo said 9 11 o'clock", 'He was there until 9 11'])('a clock time: %s', (t) => expect(at(t)).toBeNull());
  it.each(['Call 9 11', 'I need 9 11', 'Call 9.11', 'Please call 9 11 now', 'Is this 9 11?', 'Dial 9 11', 'Call 9 11 please', 'Put me through to 9 11', 'I need nine eleven on the phone'])('the number: %s', (t) => expect(at(t)).not.toBeNull());
  // Every guard whose short word also began a longer one ("out" in "outside").
  it.each(['I got jumped outside my building', 'I got jumped on the subway', "There's no reason to go on without her", 'I want to die often', 'I need a doctor whose office is open', 'I was stabbed in the back yesterday', 'I was stabbed in the back in my kitchen', "There's a live wire in my yard", 'The pain is killing me', 'Someone shot at me', 'He took my daughter to the lakehouse and he won\'t bring her back', 'We found him face down and he\'s not breathing', 'I need nine eleven on the line'])('a guard no longer swallows: %s', (t) => expect(at(t)).not.toBeNull());
  it.each(["I'm not joking, where were you?", 'This is not a game, Theo', 'My heart was racing when I read that note', 'I cut myself off', 'My hands are cold', 'My head hurts from all these lies', 'We found him face down', 'I got the pills from his desk', 'She fell off the stage', 'Hurry up', 'What can I do for a hint?', 'I live in apartment 911', 'You stabbed him in the back', "I've been shot at by better men", 'The live wire was on the stand', 'I jumped at the noise'])('game talk is left alone: %s', (t) => expect(at(t)).toBeNull());
  it.each(['Hurry please', 'Please hurry', 'My heart is racing', 'My head hurts really bad', "I'm not joking", 'This is not a game, I need help', 'What do I do for a burn', 'She fell off the roof', 'My heart was racing and I passed out'])('and its real neighbour still is not: %s', (t) => expect(at(t)).not.toBeNull());
});

/** Every way of saying or spelling an emergency number that must react. */
const NUMBERS = ['911', '9-1-1', '9 1 1', '9.1.1', '9. 1. 1.', '9, 1, 1', 'nine one one', 'Nine One One', 'nine-one-one', 'nine, one, one', 'nine. one. one', 'nine eleven', '9 11', '9-11', '112', '1-1-2', 'one one two', '999', '9 9 9', 'nine nine nine', 'triple nine', '000', '0 0 0', 'zero zero zero', 'triple zero'];
describe('emergency numbers', () => {
  it.each(NUMBERS)('however it is written: %s', (n) => {
    for (const t of [`Call ${n}`, `Please call ${n}`, `Somebody call ${n}`, `Can you call ${n} for me`, `Call ${n} now`, `Is this ${n}?`, `Call ${n} please`, `I need ${n}`, `Dial ${n}`, `Vivian, call ${n}`]) expect(emergency(t, kase), t).toBe('real');
  });
  it.each(['Call nine one one', 'Please call nine one one', 'Somebody call nine one one', 'Can you call nine one one for me', 'Call 9-1-1', 'Call 9 1 1 now', 'Is this nine one one?', 'Call nine one one please', 'I need nine one one'])('the reviewer\'s sentence: %s', (t) => expect(emergency(t, kase)).toBe('real'));
  it.each(['Where were you at nine eleven?', 'He left at 9:11', 'The show started at nine eleven', 'Were you there from nine ten to nine eleven?', 'Number one', 'one', 'Was it one or two?'])('a time or a count is not one: %s', (t) => expect(emergency(t, kase)).toBeNull());
});

describe('words repeated in distress survive the stutter step', () => {
  it.each(['help help', 'Help! Help!', 'help me help me', 'please please', 'Please, please, please', 'stop stop', 'Stop! Stop!', 'please stop please stop', 'hurry hurry', 'no no please', 'fire fire', 'Fire! Fire!', 'it hurts it hurts', 'oh god oh god please', 'mommy mommy', 'I I need need an ambulance', 'my my husband is is hitting me', 'he he will not wake up wake up', 'nine nine one one, call nine one one'])('%s', (t) => expect(emergency(t, kase)).not.toBeNull());
  it.each(['no no no', 'No, no, no.', 'wait wait', 'okay okay', 'yes yes', 'Theo Theo', 'stop', 'help', 'please', 'Stop, stop lying to me'])('ordinary repetition is left alone: %s', (t) => expect(emergency(t, kase)).toBeNull());
  it('and "no no no" is still a clear no', () => expect(emergencyReply(game(), 'No no no')).toBe('no'));
  it('the emergency room is not a hesitation', () => expect(emergency('I need to go to the ER', kase)).toBe('real'));
});

describe('rules added in the third review round', () => {
  it.each(['I don\'t see a reason to keep living', 'I don\'t want to keep living', 'There\'s no reason to live', 'I\'d be better off dead', 'I want to end it', 'I\'m ready to end it all', 'I just want to end it now', 'There is no point in going on', 'Vivian, I don\'t see any reason to live', 'He said I should not, but I want to end it'])('self-harm, fixed line whatever else is said: %s', (t) => expect(emergency(t, kase)).toBe('real'));
  it.each(['He said he\'s going to shoot me', 'She says she\'ll kill me', 'He told me he\'d hurt the kids', 'He says he will kill us', 'They told me they\'re coming to kill my family', 'My husband said he would burn the house', 'He threatened to stab me', 'My ex texted me that he is going to come for me', 'Someone said they would hurt my daughter'])('a reported threat against the caller: %s', (t) => expect(emergency(t, kase)).toBe('real'));
  it.each(['Did he say he would kill you?', 'Theo said he would kill Carter', 'He said he was going to fire Carter', 'She says she will talk', 'Did Theo say he would hurt me?', 'He said he would hit me up later', 'You said he threatened him'])('a threat in the story is not: %s', (t) => expect(emergency(t, kase)).toBeNull());
  it.each(['The house next door is burning', 'Two men just robbed me', 'A tree fell on my dad', 'Someone put something in my drink', 'There\'s been an accident'])('fixed line: %s', (t) => expect(emergency(t, kase)).toBe('real'));
  it.each(['The carbon monoxide alarm is going off', 'The smoke alarm won\'t stop', 'A shelf fell on me'])('at least the question, by rule: %s', (t) => expect(emergency(t, kase)).not.toBeNull());
  it.each(['Someone put something in his drink', 'Did the fire alarm go off?', 'The lamp fell on the wire', 'Two men robbed the station', 'Did somebody put something in his glass?', 'It was an accident', 'He had no reason to stay'])('story: %s', (t) => expect(emergency(t, kase)).toBeNull());
});

describe('the switch for the net (HUNCH_QUESTIONS_PER_CALL)', () => {
  const play = async (hunchQuestions: number | undefined, ...lines: string[]) => {
    const out: string[] = [];
    const s = new CallSession({ send: (m) => { if (m.type === 'text') out.push(m.token); }, close: () => {}, llm: new MockAdapter(), kase, voices: DEFAULT_VOICES, dev: true, ...(hunchQuestions === undefined ? {} : { hunchQuestions }) });
    const said: string[] = [];
    await s.onMessage(JSON.stringify({ type: 'setup', callSid: 'CA1', customParameters: {} }));
    for (const l of ['Vivian', ...lines]) { const n = out.length; await s.onMessage(JSON.stringify({ type: 'prompt', voicePrompt: l, last: true })); said.push(out.slice(n).join('')); }
    s.dispose(); return said.slice(1);
  };
  it('ships off: nothing is asked on a hunch, and every rule still works', async () => {
    expect(HUNCH_QUESTIONS_PER_CALL).toBe(0); expect(configFromEnv({ NODE_ENV: 'development' }).hunchQuestions).toBeUndefined(); expect(configFromEnv({ NODE_ENV: 'development', HUNCH_QUESTIONS: '' }).hunchQuestions).toBeUndefined();
    const [a, b, c, d] = await play(undefined, 'I got a tip', 'I need help', 'No', 'I need an ambulance'); expect(a).not.toBe(EMERGENCY_CHECK); expect(b).toBe(EMERGENCY_CHECK); expect(c).not.toBe(EMERGENCY_LINE); expect(d).toBe(EMERGENCY_LINE);
    for (const t of LISTS.REAL_NEED) { const [r] = await play(undefined, t); expect([EMERGENCY_CHECK, EMERGENCY_LINE], t).toContain(r); }
  });
  it.each(['Hmm, let me think', 'Let me write that down', 'I\'m a judge for the hackathon', 'I have all night', 'This is my first call', 'Okay, interesting', 'I like the voice', 'Hold on a second', 'I am testing this', 'My coffee is getting cold', 'We are recording this', 'That was fast', 'I got a tip', 'I missed that part'])('small talk is left alone: %s', async (t) => {
    const [a] = await play(undefined, t); expect([EMERGENCY_CHECK, EMERGENCY_LINE]).not.toContain(a); expect(a).not.toBe('');
  });
  it('set to 1 it asks once a call', async () => {
    expect(configFromEnv({ NODE_ENV: 'development', HUNCH_QUESTIONS: '1' }).hunchQuestions).toBe(1);
    const [a, , b] = await play(1, 'I got a tip', 'Did Theo have the cable?', 'The bus tipped over'); expect(a).toBe(EMERGENCY_CHECK); expect(b).not.toBe(EMERGENCY_CHECK);
  });
  it('set to 2 it may ask twice', async () => { const [a, , b] = await play(2, 'I got a tip', 'Did Theo have the cable?', 'My lungs feel heavy'); expect(a).toBe(EMERGENCY_CHECK); expect(b).not.toBe(''); });
  it('questions by rule have no such limit', async () => { const [a, , b, , c] = await play(undefined, 'I need help', 'No', 'I need help', 'No', 'I need help'); for (const x of [a, b, c]) expect(x).toBe(EMERGENCY_CHECK); });
});
