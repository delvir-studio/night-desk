import { plain } from './routing.js';

/** Spoken by the desk, out of character. Decided here and never left to the reply generator. */
export const EMERGENCY_LINE = 'This is a game line and it cannot get you help. If this is real, hang up now and dial your local emergency number. In the US, dial 911.';
export const EMERGENCY_CHECK = 'Stepping out of the story for a moment. Is this a real emergency?';

const REAL_WORDS = /\b(?:this is (?:really )?(?:real|serious|not a (?:game|joke|drill)|not part of the (?:game|story))|(?:real|actual|genuine) emergency|for real|not (?:a|the|playing a|playing the) (?:game|joke)|i am (?:serious|not (?:joking|playing|kidding)))\b/;
const HELPERS = '(?:an? ambulance|the ambulance|the police|the cops|police|a doctor|a paramedic|paramedics|9 ?1 ?1|nine one one|the fire (?:department|brigade)|emergency services|999|112)';
const NOT_A_THING = "(?!'| (?:report|file|record|records|log|driver|crew|station|note|chief|theory|to (?:know|tell|say|think|believe|believe me|find out|hear)))";
const HURT = '(?:having (?:a |an )?(?:heart attack|stroke|seizure|chest pains?|asthma attack|allergic reaction|trouble breathing|miscarriage|overdose)|bleeding(?: (?:badly|a lot|out|heavily|to death|really bad))?|choking|badly hurt|seriously hurt|hurt(?: (?:badly|bad|really bad))?|injured|overdosing|being (?:attacked|followed|held|beaten|robbed)|in (?:danger|labor)|trapped|suicidal|going to (?:die|pass out)|about to pass out)';
const KIN = '(?:wife|husband|mom|mum|mother|dad|father|son|daughter|baby|kid|child|friend|partner|boyfriend|girlfriend|brother|sister|grandma|grandmother|grandpa|grandfather|roommate|neighbou?r)';
const BODY = "(?:is (?:not breathing|unconscious|bleeding|choking|dying|having (?:a |an )?\\w+|badly hurt|not waking up|not responding)|has (?:collapsed|stopped breathing|passed out|overdosed)|(?:just |has )?(?:collapsed|stopped breathing|passed out|fell and|overdosed|had a (?:heart attack|stroke|seizure))|can not breathe|will not wake up)";
const END = '(?: (?:please|now|right now|here|help|help me|for real|and .*|so .*|i .*|this .*|it .*|you .*|at my .*|in my .*|to (?:come|help|get|my) ?.*|for (?:me|my) ?.*|quickly|fast|immediately|really|again))*$';

const REAL: RegExp[] = [
  new RegExp(`\\b(?:i|we) (?:really |actually |just |urgently )?(?:need|want|require) ${HELPERS}${NOT_A_THING}`),
  /\b(?:i|we) (?:really |actually |urgently )?need (?:(?:urgent|medical|emergency|immediate|serious) )+(?:help|attention|care|assistance)\b/,
  new RegExp(`\\b(?:call|get|send) (?:me |us )?${HELPERS} (?:for (?:me|my|us)|to my|right now i)\\b`),
  /\bi (?:am (?:going to |about to |thinking (?:about |of )|planning to |)|want to |will |might |need to |have to |feel like )(?:kill|killing|hurt|hurting|harm|harming|cut|cutting|shoot|shooting) myself\b/,
  /\bi (?:am going to|want to|am about to|will|am thinking (?:about|of)) (?:end(?:ing)? (?:my life|it all)|commit(?:ting)? suicide|take my own life|taking my own life|suicide)\b/,
  /\bi (?:just |really )?(?:want to die|do not want to (?:live|be alive)(?: anymore)?)(?: right now| tonight| please)?$/,
  new RegExp(`\\bi (?:am|think i am) ${HURT}${END}`),
  new RegExp(`\\bi (?:can not|could not|can barely) breathe${END}`),
  /\bi (?:have|am having) (?:really |very |bad |severe )*chest pains?\b/,
  /\bi (?:have (?:just )?|just )(?:been (?:shot|stabbed|poisoned|attacked|robbed|hit by a car)(?! at\b)|taken too many|taken (?:a lot of|a bunch of) (?:pills|drugs)|overdosed|took (?:too many|a lot of|a bunch of|all my) (?:pills|tablets|meds)|swallowed (?:bleach|poison|too many|a lot of) ?.*)/,
  /\bi took too many (?:pills|tablets|meds)\b/,
  new RegExp(`\\bmy ${KIN} ${BODY}`),
  /\bmy (?:house|home|apartment|building|kitchen|car) is on fire\b/,
  /\b(?:someone|somebody|a man) is (?:breaking into|trying to break into|inside|in) my (?:house|home|apartment|room)\b/,
  /\b(?:someone|somebody|he|she) is (?:trying to (?:kill|hurt)|hurting|hitting|attacking) me\b/,
  /^(?:.* )?(?:this|it) is (?:really )?an? (?:(?:real|actual|genuine|medical|serious|true) )?emergency(?! (?:in the|exit|broadcast|edition|room))\b/,
  /\b(?:i|we) (?:have|are having|am having|am in) an? (?:(?:real|actual|medical|serious) )?emergency(?! (?:exit|broadcast|key|door))\b/,
];

const MAYBE: RegExp[] = [
  new RegExp(`^(?:please |quick |quickly |somebody |someone |hurry |(?:can|could|would|will) (?:you|somebody|someone) (?:please )?|you (?:have|need) to |i need you to |i want you to )*(?:call|get|send|dial|phone)(?: me| us)? ${HELPERS}(?: (?:please|now|right now|quick|quickly|fast|immediately))*$`),
  new RegExp(`\\b(?:i|we) (?:need|have|want) to (?:call|get|phone|dial|reach) ${HELPERS}(?: (?:please|now|right now|for .*))*$`),
  /^(?:please |i really |i |we |really )*need (?:some |real |your )?help(?: (?:please|now|right now|me))*$/,
  /^(?:somebody|someone|please|oh god|god) (?:please )?help(?: me| us)?(?: please)?$/,
  /^(?:it is |an? |real |medical )*emergency$/,
  /\bi can not breathe\b/, /\bi (?:am|think i am) (?:hurt|injured|bleeding|dying)(?! (?:to|of|for|money|here to|with curiosity|laughing)\b)/,
  /\bi (?:could|would|may) (?:just )?(?:kill|hurt|harm) myself\b/,
  /\breal (?:murder|crime|body|dead body|killing)\b/,
];

const ASKED = /^(?:(?:so|and|but|well|now|ok|okay) )?(?:who|what|where|when|why|how|which|is|are|was|were|do|does|did|has|had|have you|should|would you say)\b/;
const QUOTED = /\b(?:said|say|says|saying|told|shout(?:ed|ing)?|scream(?:ed|ing)?|yell(?:ed|ing)?|heard|hear|cried)\b/;
const UNREAL = /\b(?:if|suppose|supposing|pretend|imagine|as if|like i)\b/;
const DENIED = /\b(?:not (?:an?|really an?) (?:\w+ )?emergency|(?:do not|did not|never|will not|not going to|am not|no longer) (?:\w+ ){0,3}(?:need|want|hurt|kill|harm|bleeding|injured|dying|having|in)\b)/;

/** 'real' = first person, present tense, plain need. 'maybe' = worth asking once. null = story talk. */
export function emergency(text: string): 'real' | 'maybe' | null {
  const all = plain(text);
  const parts = text.replace(/[\u2018\u2019]/g, "'").split(/[.!?;,]+/).map(plain).filter(Boolean);
  const loud = REAL_WORDS.test(all) && !/^(?:is|was|are) /.test(all);
  let best: 'real' | 'maybe' | null = null;
  for (const p of [...parts, all]) {
    if (DENIED.test(p)) continue;
    const family = new RegExp(`\\bmy ${KIN} ${BODY}`).test(p);
    let hit: 'real' | 'maybe' | null = REAL.some((r) => r.test(p)) ? 'real' : MAYBE.some((r) => r.test(p)) ? 'maybe' : null;
    if (!hit) continue;
    if (!family && !loud) {
      if (ASKED.test(p) || ASKED.test(all) && QUOTED.test(all)) continue;
      if (hit === 'real' && (QUOTED.test(p) || UNREAL.test(p))) hit = 'maybe';
      else if (QUOTED.test(p)) continue;
    }
    if (hit === 'maybe' && loud) hit = 'real';
    if (hit === 'real') return 'real';
    best = hit;
  }
  if (!best && /\b(?:real|actual|genuine) emergency\b/.test(all) && !DENIED.test(all) && !ASKED.test(all)) return 'real';
  return best;
}

/** Reply to "Is this a real emergency?" */
export function emergencyAnswer(text: string): 'yes' | 'no' | null {
  const t = plain(text);
  if (/^(?:yes|yeah|yep|yup|it is|please|help|uh huh|i am|absolutely|of course)\b/.test(t) && !/\b(?:not|just|only|kidding|joking|game)\b/.test(t)) return 'yes';
  if (/^(?:no|nope|nah|not|it is not|just kidding|just (?:playing|the game|part)|kidding|of course not|sorry)\b/.test(t)) return 'no';
  return null;
}
