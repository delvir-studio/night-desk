import { norm, type CaseFile, type Game, type Route } from './engine.js';

/**
 * Decides what a caller's sentence asks for. Suspect names become placeholders (@0 @1 @2, @next) and the victim becomes %v,
 * then every rule is anchored to a whole clause: a name inside a question or a statement never matches, so it stays with
 * the suspect on the line. Requests and accusations have to be said outright.
 */

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TITLE = '(?:the |mr |mister |mrs |miss |ms |detective )?';

const CONTRACTIONS: [RegExp, string][] = [
  [/\bcan't\b/g, 'can not'], [/\bwon't\b/g, 'will not'], [/\bshan't\b/g, 'shall not'], [/\bain't\b/g, 'is not'], [/n't\b/g, ' not'],
  [/\bi'm\b/g, 'i am'], [/\b(i|we|you|they)'ve\b/g, '$1 have'], [/\b(\w+)'ll\b/g, '$1 will'], [/\b(\w+)'d\b/g, '$1 would'], [/\b(\w+)'re\b/g, '$1 are'],
  [/\blet's\b/g, 'let us'], [/\b(it|that|he|she|who|what|where|there|here)'s\b/g, '$1 is'],
  [/\bgonna\b/g, 'going to'], [/\bwanna\b/g, 'want to'], [/\bgotta\b/g, 'have to'], [/\blemme\b/g, 'let me'], [/\bgimme\b/g, 'give me'],
];

export function plain(text: string): string {
  let t = norm(text);
  for (const [a, b] of CONTRACTIONS) t = t.replace(a, b);
  return t.replace(/\s+/g, ' ').trim();
}

const ORDINALS = [
  ['first', '1st'], ['second', '2nd'], ['third', '3rd', 'last'],
];
const NUMBERS = [['one', '1'], ['two', '2'], ['three', '3']];

/** The name patterns of one case, built once: a caller's turn can read many clauses. */
interface NamePatterns { anyone: RegExp; victim: RegExp; suspects: [RegExp, string][] }
const patterns = new WeakMap<CaseFile, NamePatterns>();
function namePatterns(kase: CaseFile): NamePatterns {
  const known = patterns.get(kase);
  if (known) return known;
  const alts = (names: string[]) => [...new Set(names.map(plain))].sort((a, b) => b.length - a.length).map(reEsc).join('|');
  const victim = plain(kase.victim.split(',')[0]!);
  const victims = [victim, ...victim.split(' ')];
  const everyone = [...victims, ...kase.suspects.flatMap((s) => [s.name, ...s.name.split(' '), ...s.aliases, ...(s.mishears ?? [])])].filter((n) => n.length > 2);
  const made: NamePatterns = {
    anyone: new RegExp(`\\b${TITLE}(?:${alts(everyone)})(?![a-z0-9])`, 'g'),
    victim: new RegExp(`\\b${TITLE}(?:${victims.map(reEsc).join('|')})(?![a-z0-9'])`, 'g'),
    suspects: kase.suspects.flatMap((s, i): [RegExp, string][] => [
      [new RegExp(`\\b${TITLE}(?:${alts([s.name, ...s.aliases, ...(s.mishears ?? [])])})(?![a-z0-9])`, 'g'), `@${i}`],
      [new RegExp(`\\b(?:the )?(?:${ORDINALS[i]!.join('|')}) (?:suspect|one|person)\\b`, 'g'), `@${i}`],
      [new RegExp(`\\b(?:suspect number|suspect|number|option) (?:${NUMBERS[i]!.join('|')})\\b`, 'g'), `@${i}`],
      [new RegExp(`@${i}(?:(?:'s)? @${i})+(?![\\d'])`, 'g'), `@${i}`],
    ]),
  };
  patterns.set(kase, made);
  return made;
}

/** Every suspect and the victim, by any of their names, become %p. The text is already plain. */
export function findSuspectNames(kase: CaseFile, t: string): string {
  return t.replace(namePatterns(kase).anyone, '%p').replace(/%p(?: %p)+/g, '%p');
}

function withPlaceholders(g: Game, text: string): string {
  const names = namePatterns(g.kase);
  let t = plain(text).replace(names.victim, '%v');
  for (const [re, to] of names.suspects) t = t.replace(re, to);
  t = t.replace(/\b(?:the |a |an )?(?:next|different|another) (?:suspect|one|person)\b|\b(?:someone|somebody) else\b/g, '@next')
    .replace(/^(?:switch|change) suspects?$/, 'switch to @next');
  return t.replace(/@(\d)'s (?=(?:the )?(?:killer|murderer|culprit|guilty|one who))/g, '@$1 is ');
}

const LEAD = /^(?:ok|okay|o k|alright|all right|well|so|now|um+|uh+|er+|ah+|oh|hm+|fine|please|listen|look|hey|hello|hi|good evening|actually|then|and|but|great|good|enough|that is enough|got it|thanks|thank you|operator|desk|night desk|narrator|excuse me|first(?= (?:let|can|could|i|put|bring) )|you know what|i am ready(?! to)|i am done|just)(?: |$)/;
const ANSWER_LEAD = /^(?:yes|yeah|yep|no|nope|right|sure|sir)(?: |$)/;

function stripLeads(c: string, answers = true): string {
  let t = c.trim();
  for (;;) {
    const n = t.replace(LEAD, '').replace(answers ? ANSWER_LEAD : /(?!)/, '').trim();
    if (n === t) return t;
    t = n;
  }
}

interface Sentence { question: boolean; clauses: string[] }

function sentences(g: Game, text: string): Sentence[] {
  const raw = text.replace(/[\u2018\u2019]/g, "'").replace(/\b(mr|mrs|ms|dr)\./gi, '$1').replace(/(\d)[.:](\d)/g, '$1 $2')
    // "I accuse... uh, Theo" is one breath.
    .replace(/\b(i accuse|accusing|accuse)[\s,.\u2026-]+(?:(?:uh+|um+|er+)[\s,.\u2026-]+)*(?=[a-z])/gi, '$1 ');
  if (!/[a-z0-9]/i.test(raw)) return [];
  return (raw.match(/[^.!?]+[.!?]*/g) ?? []).map((s) => ({
    question: /\?/.test(s),
    clauses: s.split(/[,;:\u2014]|\s-+\s|\b(?:but|because of that|and then|and so)\b|\band (?=(?:i|we|let|put|bring|call|get|give|switch|it was)\b)/i).map((c) => withPlaceholders(g, c)).filter(Boolean),
  })).filter((s) => s.clauses.length);
}

const REPORTED = /\b(?:said|says|say|told|tells|claims?|claimed|thinks?|thought|heard|according|believes?|reckons?|swears?|swore|think)\b/;
const HYPOTHETICAL = /\b(?:if|suppose|supposing|imagine|pretend|hypothetically|let us say|maybe|perhaps|might|could|unless|what)\b/;
const QUESTION_START = /^(?:who|what|where|when|why|how|which|is|are|was|were|do|does|did|can|could|would|will|should|has|have|had|am)\b/;
const TAG = /^(?:did|is|was|were|are|do|does|has|have|am i|right|correct|huh|eh|yeah|no|or|you think|i think|i guess|i suppose|i wonder|maybe|perhaps|probably|just kidding|i am kidding|only joking|not really)\b/;
const RETRACT = /^(?:no|wait|never mind|nevermind|just kidding|only joking|not really|scratch that|cancel that|hold on)\b/;

type Target = number | 'you' | 'unknown';

const LATER = /\b(?:if|unless|until|once|after|before|yet|later|tomorrow|soon|maybe|or|eventually|someday|when|then we will see)\b/;
const OF_MURDER = /\b(?:murder|murdering|kill|killing|killed|poisoning|drugging|doing (?:it|this)|pushing|shoving|electrocuting|the crime|this crime|homicide|being the)\b/;
const BE_KILLER = '(?:guilty|(?:the|our|your) (?:killer|murderer|culprit|guilty one|guilty party)|the one who (?:did it|killed %v|killed him|murdered %v|murdered him))';
const VICTIM = '(?:%v|him|the (?:victim|host|editor|owner|boss|man|poor man|guy))';
const SURE = '(?:(?:i|we) (?:say|know|swear|conclude|am sure|am certain|am positive|am convinced|am telling you|am saying|are sure) (?:that )?)?';

const A_VERB = /^(?:(?:i|we|let me|let us) )?(?:(?:am|are|now|do|will|think i|ready|prepared|going|choose|want|would like|wish|need|have|here|hereby|formally|officially|definitely|finally) (?:to )?)*(accuse|accusing|charge|charging)(?: |$)(.*)$/;
const A_MISHEARD = /^i (?:accused|excuse|a cuse|acuse) @(\d)(?: (?:now|sir))?$/;
const A_MAKE = /^(?:i|we|let me|let us) (?:(?:am|ready|want|would like|need|have|going|will) (?:to )?)*(?:make |have )?(?:an|my|the) (?:final |official |formal )?accusation(?: against @(\d))?$/;
const A_NOUN = /^(?:my|the|and my) (?:(?:final|official|formal) )*(?:accusation|answer|verdict)(?: is| goes to)?(?: that)?(?: it (?:is|was))? (?:@(\d)|(you))(?!')(?: (?:did it|sir|please))?$/;
const A_DECLARE = new RegExp(`^(?:i|we) (?:name|find|declare|pronounce|call) @(\\d) (?:as |is |to be )?${BE_KILLER}$`);
const A_WAS = new RegExp(`^${SURE}it (?:was|is) @(\\d)(?: (?:all along|for sure|because .*|(?:who|that) (?:did it|did this|done it|(?:killed|murdered) ${VICTIM}|is ${BE_KILLER})))+$`);
const A_WAS_BARE = new RegExp(`^${SURE}it was @(\\d)$`);
const A_DID = new RegExp(`^${SURE}@(\\d) (?:did it|did this|done it|(?:killed|murdered) ${VICTIM}|is ${BE_KILLER}|is my (?:final )?(?:answer|accusation))(?: (?:with|because|alone|himself|herself|all along|for sure|for the money|on purpose|in) ?.*)?$`);
const A_KILLER_IS = /^(?:(?:i|we) (?:say|know|am sure|am certain) (?:that )?)?(?:the|our|your) (?:killer|murderer|culprit|guilty (?:one|party|person)) (?:is|was) @(\d)(?: (?:all along|for sure))?$/;

function accusationTail(tail: string, target: Target): Target | null {
  if (/^(?:all |both |now )?of\b/.test(tail) && !OF_MURDER.test(tail)) return null;
  if (LATER.test(tail) && !/\bor @\d/.test(tail)) return null;
  const rest = tail.replace(/\b(?:and )?(?:not|instead of|rather than) @\d/g, '');
  if (/@\d/.test(rest)) return 'unknown';
  return target;
}

function accuseClause(c: string): Target | null {
  let m = A_MISHEARD.exec(c);
  if (m) return Number(m[1]);
  if ((m = A_VERB.exec(c))) {
    const charge = m[1]!.startsWith('charg');
    const obj = m[2]!;
    let o = /^@(\d)(?!')(.*)$/.exec(obj);
    if (o) return accusationTail(o[2]!.trim(), Number(o[1]));
    if ((o = /^you(?: |$)(.*)$/.exec(obj))) {
      if (/^accus/.test(c)) return null; // "Theo accuse you" is not the caller accusing
      const name = /^@(\d)(?!')(.*)$/.exec(o[1]!);
      return name ? accusationTail(name[2]!.trim(), Number(name[1])) : accusationTail(o[1]!.trim(), 'you');
    }
    if (charge) return null;
    if (/^(?:no one|nobody|none|neither)\b/.test(obj) || /^@\d'/.test(obj)) return null;
    const of = /\bof\b.*$/.exec(obj);
    if (of && !OF_MURDER.test(of[0]) && !/^one of/.test(obj)) return null;
    return LATER.test(obj) ? null : 'unknown';
  }
  if ((m = A_MAKE.exec(c))) return m[1] ? Number(m[1]) : 'unknown';
  if ((m = A_NOUN.exec(c))) return m[2] ? 'you' : Number(m[1]);
  for (const re of [A_DECLARE, A_WAS, A_WAS_BARE, A_DID, A_KILLER_IS]) if ((m = re.exec(c))) return Number(m[1]);
  return null;
}

/** "vivian let me talk to theo" with no comma: also try the clause without the name it starts with. */
function variants(clause: string): { c: string; to: number | null }[] {
  const c = stripLeads(clause);
  const voc = /^@(\d) (.+)$/.exec(c);
  return voc ? [{ c, to: null }, { c: stripLeads(voc[2]!), to: Number(voc[1]) }] : [{ c, to: null }];
}

function findAccusation(ss: Sentence[]): { target: Target; vocative: number | null } | null {
  let found: { target: Target; vocative: number | null } | null = null;
  for (const s of ss) {
    const first = stripLeads(s.clauses[0]!);
    if (found && RETRACT.test(s.clauses[0]!)) found = null;
    for (const [i, raw] of s.clauses.entries()) {
      const before = s.clauses.slice(0, i);
      if (before.some((b) => REPORTED.test(b) || HYPOTHETICAL.test(b))) continue;
      if (i > 0 && QUESTION_START.test(first)) continue;
      const after = s.clauses.slice(i + 1);
      if (after.some((a) => TAG.test(a) || /\b(?:if|unless)\b/.test(a))) continue;
      for (const v of variants(raw)) {
        // A question mark never accuses, except on the bare words "I accuse X": speech-to-text adds one to a rising voice, and the desk confirms anyway.
        if (s.question && !/^i accuse (?:@\d|you)$/.test(v.c)) continue;
        const target = accuseClause(v.c);
        if (target === null) continue;
        const named = before.map((b) => /^@(\d)$/.exec(stripLeads(b))).find(Boolean) ?? after.map((b) => /^@(\d)$/.exec(b)).find(Boolean);
        found = { target, vocative: v.to ?? (named ? Number(named[1]) : null) };
        break;
      }
    }
  }
  return found;
}

const X = '@(\\d|next)(?![\\d\'])';
const S_TAIL = '(?: (?:please|now|again|next|instead|first|then|back|on|in|over|here|through|out|on the (?:line|phone|horn)|to the (?:phone|line)|for (?:a|one) (?:minute|moment|second|bit)|quickly|real quick|if (?:i may|you do not mind|possible|you please)|one more time|once more|for me|sir|(?:about|regarding) .*|and .*|to ask .*|for questioning))*$';
const REQ = '(?:(?:let me|let us|can i|can we|could i|could we|may i|might i|i want to|i need to|i would like to|i would love to|i would rather|i have to|i will|i am going to|i am ready to|i think i will|i think i want to|how do i|how can i|time to|it is time to) (?:please |now |go |just |also |maybe )*)';
const SWITCHES = [
  `^${REQ}?(?:(?:talk|speak|chat) (?:to|with)|question|interview|interrogate|meet|call|see|hear from|go (?:back )?to|go see|return to|move (?:on )?to|switch (?:me )?(?:back |over )*to|get back to|get|have|try|ask for|visit|grill|be connected to|start with|bring in|bring|put) ${X}${S_TAIL}`,
  `^(?:let me|let us|can i|could i|may i|i want to|i would like to|i need to) ask ${X}(?: .*)?$`,
  `^(?:(?:can|could|would|will) you (?:please |just )?|i want you to |i need you to |i would like you to )?(?:put|bring|get|call|connect|transfer|pass|hand|give|switch|send|patch|swap|fetch|pull|haul)(?: (?:me|us))?(?: the (?:phone|line|call))?(?: suspects?)?(?: (?:back|over|in|on|through|out))*(?: (?:to|with|for))? ${X}${S_TAIL}`,
  `^(?:i (?:choose|pick|select|want|need|would like|will take|will have|will try|will go with|will start with)|let us (?:do|try|have|hear|go with|start with)|give me|start with|back to|on to|over to|next up|next is|next) ${X}${S_TAIL}`,
].map((s) => new RegExp(s));
const BARE = new RegExp(`^${X}(?: (?:please|now|again|next|then|first|on the (?:line|phone)|sir))*$`);

function findSwitch(ss: Sentence[]): string | null {
  for (const s of ss) {
    for (const [i, raw] of s.clauses.entries()) {
      if (s.clauses.slice(0, i).some((b) => REPORTED.test(b))) continue;
      for (const v of variants(raw)) for (const re of SWITCHES) { const m = re.exec(v.c); if (m) return m[1]!; }
    }
  }
  return null;
}

/** The whole utterance is one name (or number) and nothing else. */
function findBare(g: Game, text: string, ss: Sentence[]): string | null {
  const whole = stripLeads(plain(text), g.active === null);
  if (/^(?:the )?next(?: please)?$/.test(whole)) return 'next';
  const n = /^(?:(?:suspect|number|option|press|pressing|button|the) )*(one|1|won|first|1st|two|2|to|too|second|2nd|three|3|tree|third|3rd)(?: please)?$/.exec(whole);
  // "to", "too", "won" and "tree" are misheard digits only when the desk has just asked for a number.
  const guess = n && /^(?:to|too|won|tree)$/.test(whole) && g.active !== null;
  if (n && !guess) return /^(?:one|1|won|first|1st)$/.test(n[1]!) ? '0' : /^(?:two|2|to|too|second|2nd)$/.test(n[1]!) ? '1' : '2';
  let who: string | null = null;
  for (const c of ss.flatMap((s) => s.clauses)) {
    const t = stripLeads(c, g.active === null);
    if (!t) continue;
    const m = BARE.exec(t);
    if (!m || (who !== null && who !== m[1])) return null;
    who = m[1]!;
  }
  return who;
}

const BRIEFING = /^(?:(?:can you |could you |please )?(?:tell me |tell me about |give me |repeat |explain |hear )?(?:about )?(?:the |this |tonight is )?case(?: again| file)?|what is (?:the|this|tonight is) case(?: about)?|(?:tell me |so )?what happened(?: again| here| tonight| exactly)?|(?:i need |can i get |can you |could you |please )?help(?: me)?(?: with (?:the|this) case)?|help me out|i need help with (?:the|this) case|what do i do|how does this work|how do i play|instructions)$/;
const RECAP = /^(?:(?:can|could|may) (?:i|you|we) (?:please )?|please |i want |i would like |let us )?(?:(?:give me|get|have|hear|do|read me) )?(?:a |the |my )?(?:quick )?(?:recap|summary|clues|narrator|clues so far|(?:recap|summary) of the (?:clues|case)|recap (?:the )?(?:clues|case)|(?:what are )?(?:the|my) clues(?: so far)?|what (?:clues )?do (?:we|i) (?:know|have)(?: so far)?|summarize(?: the case)?|sum it up)(?: so far| again)?$/;

const PLEASE = '(?:(?:can|could|would|will) you (?:please )?|please )?';
const REPEAT = new RegExp(`^${PLEASE}(?:repeat (?:that|it|yourself|the question)(?: again)?|repeat|(?:say|tell me|read) (?:that|it)(?: again| one more time| once more)|say again|come again|pardon(?: me)?|what did you (?:just )?say|(?:i am sorry |sorry )?i (?:did not|could not|can not|do not) (?:quite )?(?:hear|catch|get|understand) (?:that|you))(?: for me)?$`);
const SUSPECTS = new RegExp(`^${PLEASE}(?:who (?:are|were) (?:the|my|our) (?:three )?suspects(?: again)?|(?:remind me|tell me) who (?:the|my) suspects are|who (?:do i have|can i (?:talk|speak) to|can i question|is on the line)|(?:list|name|repeat|read|tell me|give me)(?: me)? (?:the|my) suspects(?: again)?|what are (?:the|their) (?:names|suspects)(?: again)?|(?:the )?suspects|(?:the )?list of suspects)$`);
const HOWTO = /^(?:(?:can you |could you |please )?tell me )?(?:how (?:do|can|would|should) (?:i|we|you) (?:win(?: this| the game)?|finish|end (?:this|it|the (?:game|case|call))|solve (?:this|it|the (?:case|murder|crime))|close the case|accuse(?: .*)?|make an accusation|name the killer)|how to (?:win|accuse(?: .*)?|make an accusation|end the (?:game|case))|what do i (?:say|do) to (?:win|accuse(?: .*)?|end the (?:game|case)))$/;
/** "It's Theo": not said outright enough to end the game on, but the caller may think it was. */
const ITS_NAME = new RegExp(`^${SURE}it is @\\d(?!')$`);

const RETRACTED_KILLER = /\b(?:accus\w*|did it|kill\w*|murder\w*|guilty|culprit)\b/;
const NEGATED = /\b(?:not|never|no|nobody|without)\b/;

export function routeUtterance(g: Game, text: string): Route {
  const ids = g.kase.suspects.map((s) => s.id);
  const here = g.active ? ids.indexOf(g.active) : -1;
  const idOf = (x: string) => ids[x === 'next' ? (here + 1) % ids.length : Number(x)]!;
  const ss = sentences(g, text);

  const a = findAccusation(ss);
  if (a) {
    const n = a.target === 'you' ? a.vocative ?? here : a.target;
    return typeof n === 'number' && n >= 0 ? { kind: 'accuse', id: ids[n]! } : { kind: 'accuse-unknown' };
  }
  const asked = stripLeads(plain(text)).replace(/ (?:please|sir)$/, '');
  if (REPEAT.test(asked)) return { kind: 'repeat' };
  if (SUSPECTS.test(asked)) return { kind: 'suspects' };
  if (HOWTO.test(asked)) return { kind: 'howto' };
  if (ss.length > 0 && ss.every((s) => !s.question) && ss.flatMap((s) => s.clauses).some((c, _i, all) => ITS_NAME.test(stripLeads(c)) && !all.some((x) => x !== c && REPORTED.test(x) || HYPOTHETICAL.test(x) || TAG.test(x)))) return { kind: 'hint' };
  const sw = findSwitch(ss);
  if (sw !== null) return { kind: 'switch', id: idOf(sw) };
  const bare = findBare(g, text, ss);
  if (bare !== null) {
    // Saying the name of the suspect on the line is talking to them, not asking for them again.
    return idOf(bare) === g.active && /@/.test(withPlaceholders(g, text)) ? { kind: 'say' } : { kind: 'switch', id: idOf(bare) };
  }
  const whole = stripLeads(plain(text)).replace(/ (?:please|sir)$/, '');
  if (BRIEFING.test(whole) && !(g.active && /^(?:and|then|and then) /.test(plain(text)))) return { kind: 'briefing' };
  if (RECAP.test(whole) || /\bnarrator\b/.test(plain(text)) && plain(text).split(' ').length <= 3) return { kind: 'recap' };

  // Nobody on the line yet: a plain statement naming one suspect is a pick ("um, Vivian I guess").
  if (!g.active) {
    const all = withPlaceholders(g, text);
    const names = new Set(all.match(/@\d(?!')/g) ?? []);
    const question = ss.some((s) => s.question || QUESTION_START.test(stripLeads(s.clauses[0]!)));
    if (names.size === 1 && !question && !NEGATED.test(all) && !RETRACTED_KILLER.test(all) && !HYPOTHETICAL.test(all)) return { kind: 'switch', id: idOf([...names][0]!.slice(1)) };
  }
  return { kind: 'say' };
}

/** Longer wordings first: replies are read one unit at a time, left to right, and never re-read. */
const YES = '(?:i am (?:sure|certain|positive)|it is (?:my (?:final )?answer|final)|that is (?:right|correct|it|my (?:final )?answer)|one hundred percent|100 percent|without a doubt|of course|you bet|guilty(?: as (?:sin|charged|hell|can be))?|i confirm|uh huh|mm hmm|(?:my )?final answer|lock it in|yes|yeah|yep|yup|yah|aye|affirmative|absolutely|definitely|certainly|sure|correct|right|exactly|indeed|positive|confirmed|confirm|mhm|it is|i am|i do|100)';
const YES_WORD = /\b(?:yes|yeah|yep|yup|yah|aye|affirmative|absolutely|definitely|certainly|of course|sure|correct|right|exactly|final answer|maybe|probably|perhaps|i guess(?: so)?|i think so|i suppose(?: so)?)\b/;

/** Is the text one `first`, then only `more`? Takes each piece once, so a long rambling reply costs no more than a short one. */
export function madeOf(text: string, first: RegExp, more: RegExp): boolean {
  let m = first.exec(text);
  if (!m) return false;
  let rest = text.slice(m[0].length);
  while (rest) { m = more.exec(rest); if (!m || !m[0]) return false; rest = rest.slice(m[0].length); }
  return true;
}

/**
 * Reply to "Is that your final answer?" Only 'yes' ends the game. 'no' goes back to questioning, a suspect's id is the
 * caller naming someone else, 'unclear' asks again, and 'other' is something else entirely, routed as usual.
 */
export function confirmsAccusation(g: Game, id: string, text: string): 'yes' | 'no' | 'repeat' | 'unclear' | 'other' | { other: string } {
  const ids = g.kase.suspects.map((s) => s.id);
  const n = ids.indexOf(id);
  const male = g.kase.suspects[n]!.gender === 'male';
  let t = withPlaceholders(g, text);
  for (;;) { const s = t.replace(/^(?:um+|uh+(?! huh)|er+|ah+|well|oh|ok|okay|alright|all right|hm+)(?: |$)/, ''); if (s === t) break; t = s; }
  // Who the caller may mean: the accused by name, by "he" or "she", or by "you" when the accused is the one on the line.
  const subj = [`@${n}`, male ? 'he' : 'she', ...(g.active === id ? ['you'] : [])].join('|');
  const obj = [`@${n}`, male ? 'him' : 'her', ...(g.active === id ? ['you'] : [])].join('|');
  const extra = `(?:sir|ma'am|maam|mam|madam|detective|operator|please|very sure|go ahead|close the case|i (?:accuse|am accusing) (?:${obj})|(?:i (?:say|know) )?(?:${subj}) (?:did it|did this|done it|(?:killed|murdered) ${VICTIM}|(?:is|are) ${BE_KILLER}(?: as (?:sin|charged|hell|can be))?)|guilty(?: as (?:sin|charged|hell|can be))?|(?:it|that) (?:was|is) (?:${obj})|@${n})`;
  if (new RegExp(`^(?:i accuse |it is |it was )?@${n}(?: did it)?$`).test(t)) return 'repeat';
  // "it is him" alone is not a yes: the first word has to be one.
  if (/^(?:yeah|yes|sure) (?:right|sure)$/.test(t)) return 'unclear'; // as often sarcastic as not
  if (!/\?/.test(text) && !new RegExp(`^it is (?:${obj})\\b`).test(t) && madeOf(t, new RegExp(`^${YES}(?: |$)`), new RegExp(`^(?:and )?(?:${extra}|${YES})(?: |$)`))) return 'yes';
  if (/^(?:(?:no|nope|nah|sir|ma'am|not yet|not really|wait|hold on|hang on|not sure|i am not sure|i do not know|i do not think so|never mind|nevermind|cancel|stop|let me think|one (?:moment|second|minute)|give me a (?:moment|second|minute)|it is not|actually|go back|i changed my mind|sorry)(?: |$))+$/.test(t)) return 'no';
  const named = /^(?:(?:yes|yeah|no|nope|wait|actually|i mean|i meant|sorry|it is|it was|not @\d) )*@(\d)(?: (?:please|did it))?$/.exec(t);
  if (named && Number(named[1]) !== n) return { other: ids[Number(named[1])]! };
  if (!t || YES_WORD.test(t) || new RegExp(`^(?:(?:no|nope) )?(?:(?:${subj}|he|she|they) (?:did it|did this|done it|is ${BE_KILLER})|(?:it|that) (?:was|is) (?:him|her|them|you)|him|her|what|huh|hm+)$`).test(t)) return 'unclear';
  return 'other';
}
