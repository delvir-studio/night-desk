import { describe, expect, it } from 'vitest';
import { confirmsAccusation, createGame, loadCase, routeUtterance, switchTo } from '../src/engine.js';
import { listCaseFiles } from '../src/cases.js';

/** Case: Dead Air at Station KRLN. Suspects 1 Vivian, 2 Theo, 3 Dolores. Vivian is on the line unless the row says otherwise. */
const at = (on: string | null) => { const g = createGame(loadCase('krln-dead-air.json')); if (on) switchTo(g, on); return g; };
const route = (text: string, on: string | null = 'vivian') => { const r = routeUtterance(at(on), text); return 'id' in r ? `${r.kind}:${r.id}` : r.kind; };

const STAY = [
  // the reviewer's examples
  'Did you see Theo carry the cable?', 'Vivian, did you see anyone?', 'Who is the killer? Is it Theo?', 'Are you accusing Theo?', 'I am not accusing Theo yet',
  // questions that mention another suspect
  'Did you see Theo?', 'Did you talk to Theo that night?', 'Did you speak with Dolores?', 'Why did you call Theo?', 'Who did Theo call?', 'Did Theo bring the cable?', 'Did you put Theo up to it?',
  'What did Theo bring into the studio?', 'Can you tell me about Theo?', 'What about Theo?', 'How about Dolores?', 'Where was Theo at eleven forty?', 'Do you trust Theo?', 'Can I trust Theo?',
  'Is Theo lying?', 'Did Dolores question you about the contract?', 'Has Theo ever threatened you?', 'What did Dolores say to Theo?', 'Do you think Theo did it?', 'Did Theo do it?', 'Did Theo kill him?',
  'Was it Theo?', 'Is it Theo?', 'Is Theo the killer?', 'Is Theo guilty?', 'Was it Theo who did it?', 'Theo did it, didn\'t he?', 'It was Theo, wasn\'t it?', 'It was Theo, right?', 'Theo did it?', 'It was Theo?',
  'What would happen if I talk to Theo?', 'Should I talk to Theo?', 'Should I accuse Theo?', 'What if I accuse Theo?', 'Would you accuse Theo?', 'Why would Theo want to see Carter dead?',
  'Can you see Theo from the booth?', 'Could you hear Theo from the booth?', 'Can you put Theo in the studio at eleven forty?', 'Would you call Theo a liar?', 'Did anyone see Theo go back to the closet?',
  'did you see theo carry the cable', 'who was theo talking to', 'When you looked up, Theo, was he there?', 'Who was the first one in the studio?', 'Did you see the second suspect in the hall?',
  'What does the engineer do?', 'Did the sponsor call you?', 'Did Leo carry a coil of cable?', 'You want me to question Theo?', 'Did Carter want to talk to Theo?',
  // statements
  'I saw Theo carry the cable', 'I already talked to Theo', 'I spoke with Theo and he says you are lying', 'Theo says he saw you', 'Theo told me you were in the studio', 'Dolores said Theo did it', 'Vivian, Theo says you lied',
  'I will talk to Theo later', 'I want to talk about Theo', 'I want to ask you about Theo', 'I want to question you about Theo', 'I don\'t want to talk to Theo', 'Don\'t put Theo on', 'Theo\'s cable was on the stand',
  'It was Theo who carried the cable', 'It was Theo\'s cable', 'Theo killed the broadcast', 'Theo is hiding something', 'I see Theo has you scared', 'You are covering for Theo', 'I know about you and Theo',
  // addressing the suspect on the line
  'Vivian', 'Vivian?', 'Miss Hale', 'Vivian, where were you?', 'Vivian, tell me about the cable', 'Listen, Vivian', 'Tell me, Miss Hale, who had the closet key?', 'Thank you, Vivian', 'Let me talk to you, Vivian',
  // negations and hypotheticals
  'I\'m not accusing Theo', 'I am not accusing you', 'I don\'t accuse Theo', 'I would never accuse Theo', 'I can\'t accuse Theo yet', 'I won\'t accuse Theo', 'It wasn\'t Theo', 'Theo didn\'t do it', 'I don\'t think Theo did it',
  'I\'m not saying Theo did it', 'I might accuse Theo', 'I could accuse Theo', 'If I accuse Theo, what happens to you?', 'Suppose I accuse Theo', 'Suppose it was Theo', 'If it was Theo, you would tell me', 'Maybe it was Theo', 'Let\'s say Theo did it',
  'I will accuse Theo later', 'I accuse Theo if you don\'t talk', 'Before I accuse Theo, tell me about the cable', 'I almost accused Theo', 'I accused Theo earlier', 'They say it was Theo', 'Everyone thinks Theo did it', 'You said it was Theo', 'You said, it was Theo',
  'I think Theo did it', 'I guess it was Theo', 'I accuse you of lying', 'I accuse you of hiding something', 'I accuse nobody', 'I am ready to accuse someone if you keep lying', 'Dolores accused Theo', 'Did Theo accuse you?', 'Never mind who I accuse',
  'You did it', 'You killed him, didn\'t you?', 'Who did it? Theo?', 'Don\'t tell me it was Theo',
  // words that used to trigger the desk
  'What happened to the cable?', 'What happened at eleven forty?', 'Did Theo help you?', 'Can you help me understand the wiring?', 'Did you read the narrator part?', 'What do we know about the cable?', 'One second', 'And then what happened', 'To', 'So Theo was in the closet?', 'I call Theo a liar', 'I question Theo\'s story', 'Who did you see first, Theo or Carter?', 'I accuse you all of lying', 'I accuse Theo of stealing the cable', 'Who put Theo on the show?', 'I heard it was Theo', 'It must have been Theo', 'It\'s Theo', 'There were two men in the hall',
];

const SWITCH: [string, string, (string | null)?][] = [
  ['Let me talk to Theo', 'theo'], ['Let me speak to Theo.', 'theo'], ['Let me speak with Dolores Finch please', 'dolores'], ['put Theo on', 'theo'], ['Put Theo on the line', 'theo'], ['Put me through to Theo', 'theo'], ['bring in Theo', 'theo'], ['Bring Theo in', 'theo'],
  ['Switch to Theo', 'theo'], ['Switch me over to Dolores', 'dolores'], ['Can I talk to Theo?', 'theo'], ['Could I speak to the engineer, please?', 'theo'], ['May I speak with Miss Finch?', 'dolores'], ['Can you put Theo on?', 'theo'], ['Could you get Dolores for me?', 'dolores'],
  ['I want to talk to Theo', 'theo'], ['I\'d like to talk to Theo now', 'theo'], ['I need to question Theo', 'theo'], ['I wanna question the engineer', 'theo'], ['Get me Theo', 'theo'], ['Give me Dolores', 'dolores'], ['Call Theo', 'theo'], ['Question Theo', 'theo'], ['Interview Dolores', 'dolores'],
  ['Back to Theo', 'theo'], ['Go back to Dolores', 'dolores'], ['Let\'s hear from Theo', 'theo'], ['Let me ask Theo about the cable', 'theo'], ['Let me talk to Theo about the cable', 'theo'], ['Okay, thanks. Let me talk to Theo.', 'theo'], ['Thank you, Vivian. Bring in Theo.', 'theo'],
  ['Vivian, let me talk to Theo', 'theo'], ['Vivian let me talk to Theo', 'theo'], ['I\'m done with you, get me Theo', 'theo'], ['If you won\'t talk, put Theo on', 'theo'], ['No, let me talk to Dolores', 'dolores'],
  ['Theo', 'theo'], ['Theo.', 'theo'], ['Theo Marchetti', 'theo'], ['Mr. Marchetti', 'theo'], ['the engineer', 'theo'], ['Theo, please', 'theo'], ['Okay, Theo', 'theo'], ['Theo. Theo Marchetti.', 'theo'], ['Dolores next', 'dolores'],
  // mishearings
  ['I\'m ready to talk to Theo', 'theo'], ['switch suspects', 'theo'], ['I want to speak to the sponsor\'s agent', 'dolores'], ['Leo', 'theo'], ['Let me talk to Leo', 'theo'], ['Delores', 'dolores'], ['Put Deloris on', 'dolores'], ['Theodore', 'theo'], ['Let me talk to Vivienne', 'vivian', 'theo'], ['Miss Hail', 'vivian', 'theo'],
  // next, ordinals, spoken numbers
  ['Next suspect', 'theo'], ['next', 'theo'], ['The next suspect, please', 'theo'], ['next suspect', 'vivian', 'dolores'], ['Let me talk to someone else', 'theo'], ['next suspect', 'vivian', null],
  ['one', 'vivian', null], ['One.', 'vivian', 'theo'], ['two', 'theo'], ['Two.', 'theo', null], ['2', 'theo'], ['three', 'dolores'], ['number two', 'theo'], ['Number three, please', 'dolores'], ['suspect two', 'theo'], ['suspect number three', 'dolores'], ['the second one', 'theo'], ['second suspect', 'theo'],
  ['the third suspect', 'dolores'], ['Let me talk to the second suspect', 'theo'], ['Let me talk to number three', 'dolores'], ['I pick number two', 'theo', null], ['press two', 'theo', null], ['to', 'theo', null],
  // nobody on the line yet
  ['Um, Vivian I guess', 'vivian', null], ['I think I\'d like Theo', 'theo', null], ['Vivian', 'vivian', null], ['Theo', 'theo', null],
];

const ACCUSE: [string, string, (string | null)?][] = [
  ['I accuse Theo', 'theo'], ['I accuse Theo.', 'theo'], ['I accuse Theo Marchetti!', 'theo'], ['I accuse Mr. Marchetti', 'theo'], ['I accuse the engineer', 'theo'], ['I accuse Theo of murder', 'theo'], ['I accuse Theo of killing Carter Bell', 'theo'], ['I accuse Theo, the engineer', 'theo'],
  ['It was Theo', 'theo'], ['Theo did it', 'theo'], ['My accusation is Theo', 'theo'], ['My final answer is Theo', 'theo'], ['It was Theo who did it', 'theo'], ['The killer is Theo', 'theo'], ['Theo is the killer', 'theo'], ['Theo\'s the killer', 'theo'], ['Theo killed him', 'theo'], ['Theo murdered Carter Bell', 'theo'],
  ['I\'m accusing Theo', 'theo'], ['I want to accuse Theo', 'theo'], ['I\'d like to accuse Dolores Finch', 'dolores'], ['I am ready to accuse Theo', 'theo'], ['I formally accuse Theo', 'theo'], ['Okay, I accuse Theo', 'theo'], ['I know it was Theo', 'theo'], ['I say Theo did it', 'theo'], ['I\'m sure it was Theo', 'theo'],
  ['It wasn\'t Dolores, it was Theo', 'theo'], ['I accuse Theo, not Dolores', 'theo'], ['No, I accuse Dolores', 'dolores'], ['Who killed him? I say it was Theo.', 'theo'], ['Vivian, I accuse Theo', 'theo'], ['Vivian I accuse Theo', 'theo'], ['I accuse number two', 'theo'], ['I accuse the second suspect', 'theo'],
  ['I accuse you', 'vivian'], ['I accuse you', 'theo', 'theo'], ['I accuse you, Vivian', 'vivian'], ['Vivian, I accuse you', 'vivian'], ['I\'m accusing you of murder', 'vivian'], ['I accuse you of killing Carter', 'vivian'], ['I accuse Vivian', 'vivian'],
  // mishearings
  ['I accuse... Theo', 'theo'], ['I accuse, uh, Theo.', 'theo'], ['I accuse Theo and I can prove it', 'theo'], ['I accuse Leo', 'theo'], ['I accuse Delores', 'dolores'], ['I accused Theo', 'theo'], ['I excuse Theo', 'theo'], ['I accuse Theo?', 'theo'],
  ['I accuse Theo', 'theo', null], ['Theo did it', 'theo', null],
];

const OTHER: [string, string, (string | null)?][] = [
  ['I accuse', 'accuse-unknown'], ['I accuse somebody', 'accuse-unknown'], ['I accuse Napoleon', 'accuse-unknown'], ['I want to make an accusation', 'accuse-unknown'], ['I\'m ready to accuse', 'accuse-unknown'], ['I accuse Theo and Dolores', 'accuse-unknown'], ['I accuse you', 'accuse-unknown', null],
  ['what happened', 'briefing'], ['What happened?', 'briefing'], ['the case', 'briefing'], ['help', 'briefing'], ['Tell me the case again', 'briefing'],
  ['recap', 'recap'], ['Give me a recap', 'recap'], ['clues so far', 'recap'], ['What do we know so far?', 'recap'], ['narrator', 'recap'],
  ['Is it Theo?', 'say', null], ['Did Theo do it?', 'say', null], ['I am not accusing Theo yet', 'say', null], ['hello', 'say', null],
];

describe('routing table', () => {
  it('is a table of at least 120 utterances', () => expect(STAY.length + SWITCH.length + ACCUSE.length + OTHER.length).toBeGreaterThanOrEqual(120));
  it.each(STAY)('stays with Vivian: %s', (t) => expect(route(t)).toBe('say'));
  it.each(SWITCH)('switches: %s -> %s (on the line: %s)', (t, id, on = 'vivian') => expect(route(t, on)).toBe(`switch:${id}`));
  it.each(ACCUSE)('accuses: %s -> %s (on the line: %s)', (t, id, on = 'vivian') => expect(route(t, on)).toBe(`accuse:${id}`));
  it.each(OTHER)('other: %s -> %s (on the line: %s)', (t, kind, on = 'vivian') => expect(route(t, on)).toBe(kind));
});

describe.each(listCaseFiles())('templates over every pair of suspects: %s', (file) => {
  const kase = loadCase(file);
  const T: [string, string][] = [
    ['Did you see NAME?', 'say'], ['Did you talk to NAME that night?', 'say'], ['Did you speak to NAME about it?', 'say'], ['Did you call NAME?', 'say'], ['Did you question NAME?', 'say'], ['Did NAME bring you here?', 'say'], ['Did NAME put you up to this?', 'say'],
    ['What did you see NAME do?', 'say'], ['Why did you go back to NAME?', 'say'], ['Is it NAME?', 'say'], ['Are you accusing NAME?', 'say'], ['I am not accusing NAME yet', 'say'], ['Did NAME do it?', 'say'], ['Was NAME in the room?', 'say'], ['I heard you talk to NAME', 'say'],
    ['NAME told me to speak to you', 'say'], ['Tell me about NAME', 'say'], ['Do you think NAME did it?', 'say'], ['Let me talk to NAME', 'switch'], ['Put NAME on', 'switch'], ['Bring in NAME', 'switch'], ['Switch to NAME', 'switch'], ['NAME', 'switch'],
    ['I accuse NAME', 'accuse'], ['It was NAME', 'accuse'], ['NAME did it', 'accuse'], ['My accusation is NAME', 'accuse'],
  ];
  it('routes the same way whoever is on the line and however the suspect is named', () => {
    const wrong: string[] = [];
    for (const on of kase.suspects) for (const other of kase.suspects) if (on !== other) {
      const names = [other.name, other.name.split(' ')[0]!, ...other.aliases.map((a) => (/^(?:mister|miss) /.test(a) || other.name.toLowerCase().includes(a) ? a : `the ${a}`)), ...(other.mishears ?? [])];
      for (const n of names) for (const [t, want] of T) {
        const g = createGame(kase); switchTo(g, on.id);
        const said = t.replace('NAME', n);
        const r = routeUtterance(g, said);
        if (r.kind !== want || 'id' in r && r.id !== other.id) wrong.push(`${on.id}: ${said} -> ${JSON.stringify(r)}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe('the answer to "Is that your final answer?"', () => {
  const g = at('vivian');
  it.each(['Yes.', 'yes', 'Yeah', 'Yep, that\'s right', 'Yes, it is.', 'Yes, I accuse Theo', 'Yes, Theo did it.', 'Absolutely', 'That is my final answer', 'Final answer.', 'Um, yes', 'Yes yes yes', 'Yes, I\'m sure', 'Correct'])('clear yes: %s', (t) => expect(confirmsAccusation(g, 'theo', t)).toBe('yes'));
  it.each(['No', 'No.', 'Not yet', 'Wait', 'I don\'t know', 'Maybe', 'I guess so', 'Hold on', 'I\'m not sure', 'No, wait'])('not yet: %s', (t) => expect(confirmsAccusation(g, 'theo', t)).toBe('no'));
  it.each(['Yes?', 'Yes, but first let me ask Vivian something', 'Yes and no', 'Yes, I accuse Dolores', 'No, I accuse Dolores', 'Where were you?', 'Is it?', 'yes if you say so'])('not a clear yes: %s', (t) => expect(confirmsAccusation(g, 'theo', t)).not.toBe('yes'));
  it('hearing the name again asks again', () => { expect(confirmsAccusation(g, 'theo', 'Theo')).toBe('repeat'); expect(confirmsAccusation(g, 'theo', 'I accuse Theo')).toBe('repeat'); });
});
