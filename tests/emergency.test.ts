import { describe, expect, it } from 'vitest';
import { emergency, emergencyAnswer } from '../src/emergency.js';

const REAL = ['I need an ambulance', 'I need an ambulance right now, please', 'Call the police, this is real', 'I\'m going to hurt myself', 'I am going to kill myself', 'I want to kill myself', 'I\'m thinking about killing myself', 'I want to end my life', 'I\'m suicidal',
  'I need the police', 'I need a doctor', 'I need medical help', 'I need urgent help', 'We need an ambulance', 'I\'m having a heart attack', 'I think I\'m having a stroke', 'I can\'t breathe', 'I\'m bleeding badly', 'I\'ve been shot', 'I\'ve been stabbed', 'I took too many pills', 'I have chest pain',
  'My husband is not breathing', 'My baby stopped breathing', 'My wife collapsed', 'My house is on fire', 'Someone is breaking into my house', 'Someone is trying to kill me', 'This is a real emergency', 'This is an emergency', 'It\'s an emergency', 'I have an emergency', 'Please call an ambulance for me', 'Call 911, I\'m serious',
  'Can you call an ambulance for me?', 'Stop. I need help, this is not a game', 'Vivian, I need an ambulance'];

const MAYBE = ['Call the police', 'Call an ambulance', 'Somebody call 911', 'Can you call the police?', 'I need help', 'Somebody help me', 'emergency', 'I need to call the police', 'I could kill myself'];

const STORY = ['Did anyone call an ambulance?', 'When did the ambulance come?', 'Who called the police?', 'Did you call the police?', 'Why didn\'t you call an ambulance?', 'I\'m calling the police on you', 'I need the police report', 'I need to know when the ambulance arrived', 'Was Desmond poisoned?', 'Did you poison his drink?',
  'Who was murdered?', 'I want to report what I know about the murder', 'You killed him', 'He was bleeding when you found him', 'Did he say he couldn\'t breathe?', 'Did Carter say I need an ambulance?', 'Was it an emergency?', 'Was it a real emergency?', 'I\'m dying to know who did it', 'You are going to hurt yourself with that lie',
  'I\'m going to hurt your feelings', 'Did he kill himself?', 'Was it suicide?', 'I will have you arrested', 'I know the police are coming', 'I need answers', 'I need the truth about the poison', 'I need a doctor\'s note', 'Where is the emergency exit?', 'I\'ve been shot at by better men', 'The ambulance took him away', 'The cops will be here soon',
  'I\'m not going to hurt you', 'Did you hear someone scream for help?', 'help', 'help me with the case', 'I accuse Theo of murder', 'Is there a doctor in the house?', 'I need the key to the office', 'I am having a drink', 'It is not an emergency', 'I don\'t need an ambulance', 'I need to talk to the police officer who found him', 'I\'m killing time'];

describe('emergency wording', () => {
  it.each(REAL)('real: %s', (t) => expect(emergency(t)).toBe('real'));
  it.each(MAYBE)('asks: %s', (t) => expect(emergency(t)).toBe('maybe'));
  it.each(STORY)('story talk: %s', (t) => expect(emergency(t)).toBeNull());
  it('reads the answer to "Is this a real emergency?"', () => {
    for (const t of ['Yes', 'Yes it is', 'Yeah, please']) expect(emergencyAnswer(t)).toBe('yes');
    for (const t of ['No', 'No, just playing', 'Just kidding']) expect(emergencyAnswer(t)).toBe('no');
    expect(emergencyAnswer('Where were you?')).toBeNull();
  });
});
