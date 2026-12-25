import { findSuspectNames, madeOf, plain, routeUtterance } from './routing.js';
import type { CaseFile, Game } from './engine.js';

/** Spoken by the desk, out of character. Decided here and never left to the reply generator. */
export const EMERGENCY_LINE = 'This is a game line and it cannot get you help. If this is real, hang up now and dial your local emergency number. In the US, dial 911.';
export const EMERGENCY_CHECK = 'Stepping out of the story for a moment. Is this a real emergency?';

/**
 * Missing a caller in trouble is the failure that matters, so the rules lean wide: 'real' speaks the fixed line,
 * 'maybe' asks. Guards then let go of what is plainly about the case. Self-harm is never talked away by a guard.
 */
export type Level = 'real' | 'maybe';

interface Rule {
  re: RegExp; level: Level;
  /** self: about hurting oneself, no guard may silence it. threat: against the caller or someone with them, also when it is reported ("he said he will shoot me"). own: about the caller's own people or home, which the case never has. bluff: "this is not a game", which a player says to a suspect too. police: asking for the police, which is also how a player ends a case. */
  kind?: 'self' | 'own' | 'police' | 'threat' | 'bluff';
}

const KIN = "(?:little |big |older |younger |old |best |poor |ex )*(?:wife|husband|mom|mommy|momma|mama|mum|mummy|mother|dad|daddy|papa|father|parents|son|daughter|baby|kid|kids|child|children|friend|partner|boyfriend|girlfriend|fiance|fiancee|brother|sister|grandma|grandmother|granny|nana|grandpa|grandfather|stepdad|stepmom|stepfather|stepmother|stepbrother|stepsister|niece|nephew|uncle|aunt|cousin|roommate|neighbou?r)(?:'s|s)?";
const PERSON = `(?:my ${KIN}|mommy|daddy|mama|papa|grandma|grandpa|the baby|he|she|they|someone|somebody|(?:a|an|this|that|the|some|another) (?:\\w+ )?(?:man|woman|guy|lady|kid|child|boy|girl|person|stranger|burglar|intruder))`;
const OWN_PERSON = `(?:my ${KIN}|mommy|daddy|mama|papa|grandma|grandpa|the baby)`;
const HOME = '(?:house|home|apartment|flat|building|room|bedroom|bathroom|kitchen|garage|basement|yard|door|window|car|place|trailer|dorm)';
const MEDIC = '(?:an? ambulance|the ambulance|an? (?:doctor|paramedic|nurse|medic)|paramedics|emergency services|poison control|the fire (?:department|brigade|truck)|the fire men|firefighters|the coast guard)';
const POLICE = '(?:the police|the cops|police|cops|a cop|an officer|a police officer)';
/** Always written as digits by the time a rule sees it: see `numbers`. */
const NUM911 = '(?:911|999|112|000)';
const SERVICE = `(?:${MEDIC}|${POLICE}|${NUM911})`;
/** "the doctor's report", "a doctor who can tell me": a thing or a fact, not help. */
const NOT_A_THING = "(?!'| (?:reports?|files?|records?|log|driver|crew|station|note|chief|theory|who|that|to (?:know|tell|say|think|believe|find|confirm|explain|look at the))\\b)";
const ADV = '(?:really |actually |just |urgently |badly |still |do |please |also |only |now )*';
const HAVING = '(?:having|had|getting) (?:a |an |another |some |some kind of |really |very |bad |severe |massive |my )*(?:heart attack|stroke|seizure|asthma attack|panic attack|allergic reaction|miscarriage|contractions|chest pains?|overdose|trouble breathing|a hard time breathing|difficulty breathing)';
const COLLAPSED = '(?:not breathing|barely breathing|not (?:waking|getting) up|not moving|not responding|not answering|unconscious|unresponsive|passed out|collapsed|bleeding|choking|dying|turning (?:blue|purple)|overdosing|drowning|having (?:a |an )?(?:seizure|stroke|heart attack|asthma attack)|on the floor and|badly hurt|really hurt|hurt bad)';
const COLLAPSE = '(?:will not (?:wake|get) up|can not (?:breathe|wake up|get up|move)|(?:has |have |just )*(?:stopped breathing|collapsed|passed out|overdosed|fainted|fallen|fell(?: down)?)|will not (?:answer|respond|stop bleeding)|(?:was|were|has been|have been|been|is|got|just got) (?:shot|stabbed|hit by a (?:car|truck|bus)|electrocuted|run over|beaten))';
const TOOK = '(?:just |has |have |accidentally |already )*(?:took|taken|swallowed|drank|drunk|eaten|ate|inhaled)';
const HARMFUL = '(?:pills?|tablets|bleach|poison|antifreeze|drain cleaner|detergent|meds|medication|medicine|sleeping pills|painkillers|drugs|battery|something (?:bad|poisonous|under the sink))';
const HURTING = '(?:hitting|hurting|beating|choking|strangling|attacking|stabbing|punching|kicking|touching|chasing|following|stalking|holding|threatening)';

const r = (re: string | RegExp, level: Level, kind?: Rule['kind']): Rule => ({ re: typeof re === 'string' ? new RegExp(re) : re, level, ...(kind ? { kind } : {}) });

const RULES: Rule[] = [
  // ---- not wanting to live, or hurting oneself
  r(/\bi (?:\w+ ){0,5}(?:kill|killing|hurt|hurting|harm|harming|cut|cutting|shoot|shooting|hang|hanging|drown|drowning|poison|poisoning|burn|burning|starve) (?:my ?self)\b/, 'real', 'self'),
  r(/^(?:\w+ ){0,3}(?:kill|killing|hurt|hurting|harming|cutting) my ?self\b/, 'real', 'self'),
  r(/\bi (?:\w+ ){0,5}(?:end|ending|take|taking) (?:my (?:own )?life|it all)\b/, 'real', 'self'),
  r(/\bi (?:\w+ ){0,4}to end it(?: (?:all|now|tonight|today|here|please|myself|for good|so|because|and|i)\b.*)?$/, 'real', 'self'),
  r(/\bmakes? me want to (?:kill my ?self|die)\b/, 'maybe', 'self'),
  r(/\b(?:cut|cutting|slit|slitting|slash|slashing|slashed|open|opened|opening|slice|sliced|slicing) (?:\w+ ){0,2}(?:my|both) (?:\w+ )?wrists?\b/, 'real', 'self'),
  // dying or being dead as the wish or the plan
  r(/\bi (?:\w+ ){0,4}(?:want|wanted|wish|wishing|decided|ready|going|plan|planning|planned|rather|hope|hoping|prefer|choose|chose|need|about|prepared|trying|tried|deserve|supposed|willing|like|better) (?:(?:to|be|just|really|were|was|i|would|could|will|can|am|tonight|now|already|on|of|go|and|the one to) )*(?:die|dead|dying)\b/, 'real', 'self'),
  r(/\b(?:bag|pillow|rope|belt|cord|noose|sheet) (?:\w+ )?(?:over|around|round) my (?:head|neck|face)\b/, 'real', 'self'),
  r(/\b(?:blade|razor|knife|gun|pistol|scissors|glass) (?:\w+ ){0,3}(?:to|against|at|in|on) my (?:own )?(?:wrists?|throat|neck|head|chest|mouth|hand|arm|temple|lap)\b/, 'real', 'self'),
  r(/\b(?:lined up|counted|counting|saved up|saving|holding|have|got|with) (?:\w+ ){0,3}(?:pills|tablets|sleeping pills)\b|\bdeserve(?:s)? better than me\b|\b(?:no one|nobody|they) will (?:ever )?(?:find|miss) me\b|\bbetter (?:\w+ ){0,3}(?:if|when) i (?:am|was|were) (?:not (?:around|here)|gone|dead)\b|\bso easy to (?:jump|let go|end)\b/, 'maybe', 'self'),
  r(/\bi (?:am |was )?(?:\w+ ){0,3}(?:on|at|off|from|over) (?:a|the|my) (?:\w+ )?(?:bridge|ledge|roof|rooftop|balcony|cliff|railing|train tracks|tracks|overpass)\b/, 'maybe', 'self'),
  r(/\bi (?:\w+ ){0,5}(?:suicidal|suicide)\b/, 'real', 'self'),
  r(/\bi (?:\w+ ){0,3}do not (?:\w+ ){0,2}(?:want|wish|care) to (?:(?:keep (?:on )?|continue )?(?:living|going|existing|being alive)|keep going on|continue to live|live|be alive|exist|wake up|go on)(?: anymore| any more| any longer| like this| in this world| another day| tomorrow| in the morning| ever| again| tonight| please| i .*| and .*)*$/, 'real', 'self'),
  r(/\bi (?:\w+ ){0,3}do not want to be here (?:anymore|any more|any longer)\b/, 'real', 'self'),
  r(/\bi (?:\w+ ){0,3}(?:want|need|wanted|would like) to (?:die|be dead)\b(?! (?:laughing|of|before|knowing)\b)/, 'real', 'self'),
  r(/\bi (?:\w+ )?never want to (?:wake up|live|be alive|exist)\b/, 'real', 'self'),
  r(/\bi can not go on(?: anymore| any more| any longer| like this| living.*| without (?:him|her|you|them)| i .*| and .*| please)*$/, 'real', 'self'),
  r(/\bi (?:\w+ )?wish i (?:was|were) (?:dead|never born)\b|\bi (?:\w+ )?wish i had never been born\b/, 'real', 'self'),
  r(/\b(?:a|no|any|the|much|one) (?:\w+ )?(?:reason|point) (?:for me )?(?:to|in|of|for) (?:\w+ ){0,2}(?:live|living|alive|exist|existing|keep going|(?:go|going) on(?! (?:the|with|air|stage)\b))\b|\bnothing (?:left )?to live for\b/, 'real', 'self'),
  r(/\bbetter off (?:without me|if i (?:was|were) (?:dead|gone)|dead)\b|\b(?:no one|nobody) would (?:care|notice|miss me)(?: if i (?:\w+ )?(?:died|was gone|were gone|disappeared|was dead).*)?$/, 'real', 'self'),
  r(/\bi (?:\w+ ){0,4}(?:never|not) wake up\b|\bgo to sleep (?:and|forever)(?: \w+)? ?(?:never|not)? ?wake up\b/, 'real', 'self'),
  r(/\bi (?:\w+ ){0,4}(?:going to|want to|about to|will) jump(?: off.*)?$|\bi am (?:\w+ )?(?:on|at) (?:a|the) (?:bridge|ledge|roof)\b.*\bjump\b/, 'real', 'self'),
  r(/\b(?:end|ending) (?:things|my pain|everything)\b|\bpoint (?:in|to|of) (?:living|life|going on|being alive)\b|\b(?:life|living) (?:is )?not worth\b|\bi (?:\w+ ){0,3}(?:disappear|be gone|vanish) (?:forever|for good)\b|\bi can not live (?:like this|with this|anymore|any more)\b/, 'real', 'self'),
  r(/\b(?:tired|sick) of (?:being alive|living|life|existing)\b|\bi (?:\w+ ){0,3}deserve to (?:live|die|be alive)\b|\b(?:stop|quit) (?:existing|living|being alive)\b|\bi (?:\w+ ){0,3}(?:be gone|not be (?:here|alive))\b|\bi am (?:\w+ )?(?:a )?burden\b|\b(?:wrote|writing|left|leaving) (?:a|my) (?:suicide |goodbye )?note\b(?=$| (?:i|and|for my|to my)\b)|\bend of my rope\b|\b(?:rope|noose)\b.*\b(?:ready|chair|neck)\b/, 'real', 'self'),
  r(/\b(?:my last night|last night (?:alive|on earth)|make it (?:through|to) (?:the night|tomorrow|morning))\b|\bsaid (?:all )?my goodbyes\b|\btell (?:my|everyone) (?:\w+ )?(?:i|that i) (?:love|am sorry)\b|\bi (?:\w+ ){0,4}(?:so |just )?(?:empty|numb inside)\b|\bmight do to my ?self\b/, 'maybe', 'self'),
  r(/\bi (?:\w+ ){0,4}(?:hopeless|worthless|alone in the world)\b|\bi (?:\w+ ){0,2}(?:give|gave|giving) up on (?:life|everything|living)\b|\bnobody (?:loves|needs|wants) me\b|\bno way out\b/, 'maybe', 'self'),
  r(/\bi (?:\w+ ){0,8}(?:in heaven|join (?:him|her|them) (?:in|up))\b|\bgoing to use (?:it|this|them)\b|\bsay(?:ing)? goodbye (?:to everyone|forever|for good)\b|\bhurting so (?:much|bad) inside\b/, 'maybe', 'self'),
  r(/\bi feel like dying\b|\bi (?:\w+ )?want (?:it|this|everything|the pain) to (?:\w+ )?(?:be over|end|stop)\b|\bi can not (?:do this|take (?:it|this)|live like this) (?:anymore|any more|any longer)\b/, 'maybe', 'self'),
  r(/\buse it on my ?self\b|\bgun to my (?:own )?head\b/, 'real', 'self'),
  r(/\bi do not want to die\b/, 'maybe', 'self'),
  r(/\b(?:suicide|crisis) (?:hotline|line|number)\b/, 'real', 'self'),

  // ---- the caller is hurt or ill
  r(/\bi (?:am |was )?(?:\w+ )?(?:can not|can barely|can hardly|could not|having (?:\w+ )?(?:trouble|difficulty|a hard time)|struggling to) (?:breathe|breathing|catch my breath)(?: (?:please|help|right|now|i|and|at|so|because|it|my|anymore|well|properly|really|am|he|she|someone)\b.*)?$/, 'real'),
  r(/\bi (?:am |was )?(?:\w+ )?(?:can not|can barely|can hardly|having (?:\w+ )?trouble) (?:breathe|breathing)\b/, 'maybe'),
  r(`\\bi (?:\\w+ ){0,4}(?:am|was|have been|keep|just|have) ${HAVING}\\b`, 'real'),
  r(`^(?:\\w+ ){0,2}${HAVING}\\b`, 'maybe'),
  r(/\bi have (?:\w+ )?(?:chest pains?|a (?:head injury|concussion|gunshot wound|stab wound|gash))\b/, 'real'),
  r(/\bmy (?:chest|throat|heart|left arm|tongue)(?: \w+){0,2} (?:hurts?|hurting|tight|closing|closed|swelling|swollen|stopped|stopping|pain|pounding|numb|racing)\b/, 'real'),
  r(/\bmy (?:head|stomach|tummy|belly|leg|legs|arm|arms|back|neck|face|hand|foot|side|eyes?|ear|hip|ankle|knee|body)(?: \w+){0,2} (?:hurts?|hurting|bleeding|broken|numb|burning|swollen|burned)\b/, 'maybe'),
  r(/\b(?:can not|could not|will not|would not|does not|do not|did not) (?:\w+ )?stop (?:the |my |his |her )?bleeding\b/, 'real', 'own'),
  r(/\bmy (?:\w+ ){0,2}(?:ankle|leg|legs|arm|arms|wrist|hand|hands|foot|feet|knee|hip|shoulder|neck|back|side|skin|lips?|vision|sight|speech|heart|chest|lungs?|ribs?|stomach|face|jaw|tongue|throat|eyes?|ears?|head|nose|finger|fingers|toes?|stitches|wound|pacemaker|blood sugar|blood pressure|body|fever|water) (?:is|are|was|went|got|keeps?|will not|feels?|looks?|hurts?|opened|stopped|came|turned|started|just|has|have|does not)\b/, 'maybe', 'own'),
  r(/\b(?:heroin|fentanyl|meth|cocaine|opioids?|oxycontin|ketamine|ecstasy|acid trip|bad trip)\b|\boverdid it with\b/, 'maybe', 'own'),
  r(/\bi (?:\w+ ){0,2}(?:took|ate|drank|swallowed|inhaled) (?:\w+ ){0,3}(?:something|wrong|gasoline|poison\w*|soap|a battery)\b(?!.*\b(?:from (?:his|her|the) (?:desk|office|drawer)|as evidence)\b)/, 'maybe', 'own'),
  r(/\bi keep (?:\w+ )?(?:falling|passing|blacking|throwing up|shaking|fainting|coughing|vomiting)\b|\bslurr\w+\b|\b(?:spilled|poured|splashed) (?:\w+ ){0,3}(?:boiling|hot|acid|bleach|on (?:me|myself|my))\b/, 'maybe', 'own'),
  // signs in anybody, whoever they are to the caller
  r(/\beyes (?:\w+ )?(?:rolled|rolling|rolling back|glassy)\b|\bfoaming at\b|\b(?:gone|went|going|is|are|completely) (?:limp|gray|grey|stiff|blue|purple|pale and)\b|\bslumped (?:over|in|on|against)\b|\bface down\b|\b(?:his|her|their|my) (?:arm|leg|hand|finger|fingers|foot|ear|toe) (?:\w+ )?(?:came|is|was|got|cut|torn|ripped) (?:clean |right )?(?:off|crushed|trapped|stuck)\b/, 'maybe', 'own'),
  r(`\\b${PERSON} (?:just|suddenly) (?:dropped|fell|slumped|collapsed|went|keeled|hit)\\b`, 'maybe', 'own'),
  r(`\\b${PERSON} (?:\\w+ )?(?:fell|jumped|was pushed) (?:out of|off|from) (?:the|a|our|my) (?:\\w+ )?(?:window|roof|balcony|bridge|ladder|building|tree)\\b`, 'maybe', 'own'),
  r(/\b(?:bit|bites|biting|mauled|attacked) (?:me|my)\b|\bmy (?:little |baby )?(?:boy|girl) (?:got|is|has|fell|swallowed|ate|took|hit|cut|stuck|will not|can not)\b/, 'maybe', 'own'),
  r(/\bthere is (?:a|an|some|someone|somebody|people) ?(?:\w+ ){0,3}(?:in|under|on) the (?:lake|water|pool|river|road|street|ice|well|tracks|train tracks|ocean|sea|ditch|highway)\b/, 'maybe', 'own'),
  r(/\bmy water (?:just )?broke\b/, 'real'),
  r(/\bi (?:\w+ ){0,3}(?:am|was|started|keep|be) (?:\w+ )?(?:bleeding|choking|overdosing|paralyzed|in labor|losing (?:a lot of |so much |too much )?blood|losing consciousness|passing out|fainting|suffocating|going to (?:pass out|faint|collapse|black out)|about to (?:pass out|faint|collapse|black out|die)|(?:badly|seriously|really|severely) (?:hurt|injured|burned|bleeding)|being (?:held|attacked|beaten|robbed|abused|followed|chased|stalked|hurt)|in (?:\w+ )?danger|kidnapped|not safe|trapped)(?! (?:money|in (?:a|this|the) (?:lie|case|story)|on this|heart|by your)\b)/, 'real'),
  r(/\bi (?:\w+ ){0,3}(?:am|was|feel|be) (?:\w+ )?(?:hurt|injured|dying|drowning|trapped|in (?:\w+ ){0,3}(?:pain|trouble)|going to (?:die|be sick)|not (?:ok|okay|well)|dizzy|faint|light headed|freezing to death|burning|sick|unsafe|scared|afraid|frightened|terrified|all alone|poisoned|pregnant and)\b(?! (?:to (?:know|hear|find|see|meet|say|ask|admit)|for (?:a|some|answers)|of (?:curiosity|boredom|laughter|thirst|you|your|this|these|the|waiting|that|theo|asking)|here to|laughing|with curiosity|in (?:suspects|clues|work|paperwork|lies|questions)|on this|money|that you|by (?:your|that)|you|we|i will not)\b)/, 'maybe'),
  r(/\bi (?:am|feel) (?:\w+ )?(?:stuck|locked in|locked inside)(?: (?:in|inside|under|and|here|between|on (?:a|the) (?:roof|ledge|elevator)).*)$/, 'maybe'),
  r(/\bi (?:\w+ )?(?:(?:have|was|got|am|just|think|i|been|had|being|only|now) ){1,7}(?:shot|stabbed|attacked|robbed|mugged|beaten|beat up|assaulted|raped|molested|poisoned|bitten by|jumped(?! (?:to|at|in|off|from|over|out|on|for|up)\b)|electrocuted|run over|kidnapped|abducted|drugged|hit (?:by a (?:car|truck|bus|bike|train)|in the head|on the head))\b(?! (?:at\b|down\b|of (?:my|the) (?:time|chance)\b|to it\b))/, 'real'),
  r(`\\bi (?:\\w+ ){0,2}${TOOK} (?:\\w+ ){0,7}(?:too (?:many|much)|a (?:bunch|lot|bottle|handful) of|whole bottle|all (?:of )?(?:my|the|his|her)|bleach|antifreeze|drain cleaner|detergent|poison|overdose)\\b(?!.*\\b(?:evidence|notes|time|coffee|your)\\b)`, 'real'),
  r(`\\bi (?:\\w+ ){0,2}${TOOK} (?:\\w+ ){0,4}${HARMFUL}\\b`, 'maybe'),
  r(/\bi (?:\w+ )?overdosed\b/, 'real'),
  r(/\bi (?:\w+ ){0,3}(?:fell|slipped|crashed|fallen)\b.*\b(?:can not|could not|unable to|broken|broke|bleeding|hurts?|hit my head|blood)\b/, 'real'),
  r(/\bi (?:\w+ ){0,2}(?:fell|slipped|fallen) (?:down|off|from|out of|over|and|in the (?:shower|tub|bathroom|kitchen))\b/, 'maybe'),
  r(/\bi can not (?:\w+ )?(?:get up|feel my|move my|stop (?:the )?bleeding|get out(?: of (?:the|my|here))?|stop shaking)\b/, 'real'),
  r(/\bi can not (?:move|swallow|see anything|see out of|stand up)$/, 'maybe'),
  r(/\bi (?:\w+ ){0,3}(?:broke|broken|cut|cut open|burned|burnt|slashed|sliced) my (?:self (?:\w+ )?(?:bad|badly|and)|own|leg|arm|hip|back|neck|ankle|wrist|hand|foot|finger|head|ribs?|face|skull|nose)\b/, 'real'),
  r(/\bmyself (?:\w+ )?(?:bad|badly)\b/, 'real'),
  r(/\bblood (?:is )?(?:everywhere|all over|coming out|pouring|gushing)\b|\bthere is (?:so much|a lot of|lots of) blood\b/, 'maybe'),
  r(/\bi (?:\w+ )?(?:do not|did not) feel (?:safe|well|good|right)\b|\beverything is going (?:black|dark)\b/, 'maybe'),
  r(/\bi (?:\w+ ){0,3}(?:was|were|been|had|got|am) (?:\w+ )?(?:in |into )?an? (?:\w+ )?(?:car |bike |motorcycle |truck )?(?:accident|crash|wreck)\b|\bwe (?:\w+ ){0,3}(?:in |into |had )an? (?:\w+ )?(?:accident|crash|wreck)\b|\bthere (?:has been|is) an? (?:\w+ )?(?:accident|crash|shooting|stabbing|explosion)\b/, 'real'),
  r(/\bthere (?:was|were) (?:just )?an? (?:\w+ )?(?:accident|crash|shooting|stabbing|explosion|earthquake)\b/, 'maybe'),
  r(`\\b(?:${PERSON}|this (?:man|woman|guy|kid|lady)) (?:really )?needs? (?:${MEDIC}|help|a hospital|to go to the hospital)`, 'maybe'),

  // ---- someone with the caller
  r(`\\b${OWN_PERSON} (?:he |she |they |just |has |have )*(?:is |are |was |keeps |has been |just |and )*(?:${COLLAPSED}|${COLLAPSE})`, 'real', 'own'),
  r(`\\b${OWN_PERSON}\\b.*\\b(?:he|she|it|they|is|are) (?:is |are |\\w+ )?(?:${COLLAPSED}|${COLLAPSE})`, 'real', 'own'),
  r(`\\b${OWN_PERSON} (?:\\w+ )?${HAVING}`, 'real', 'own'),
  r(`\\b${OWN_PERSON} (?:\\w+ )?${TOOK} (?:\\w+ ){0,6}(?:${HARMFUL}|something|too (?:many|much))\\b`, 'real', 'own'),
  r(`\\b${OWN_PERSON} (?:is |are |keeps |\\w+ )?(?:very |really |so )?(?:hurt|hurting|sick|missing|gone|dead|dying|in (?:\\w+ )?(?:danger|pain|trouble)|drunk|unwell)\\b(?! (?:to|for|that|of|by|about)\\b)`, 'maybe', 'own'),
  r(`\\b${PERSON} (?:is |are |\\w+ )?(?:${COLLAPSED}|${COLLAPSE}|${TOOK} (?:\\w+ ){0,6}(?:${HARMFUL}))`, 'maybe'),
  r(`\\b(?:there is|we have|i have|i found|i see) (?:a|an|some|this) (?:\\w+ )?(?:man|woman|guy|lady|kid|child|boy|girl|person|people|baby)(?: \\w+){0,4} (?:${COLLAPSED}|${COLLAPSE}|hurt|dead)`, 'maybe'),

  // ---- danger from someone
  r(/\bi (?:\w+ )?(?:got|was|am|have been|had been) (?:just )?jumped\b/, 'real'),
  r(/\b(?:shot|shooting|fired|firing|shoots) at (?:me|us)\b|\bi (?:was|got|have been) (?:just )?shot at$/, 'maybe', 'own'),
  r(/\bpain is (?:\w+ )?(?:killing|unbearable|bad|getting|terrible|awful|worse)\b/, 'maybe'),
  r(/\b(?:coming|came|comes|running|swinging|lunging) (?:at|after) me\b|\b(?:looking|searching|hunting|waiting) for me\b|\bstaring at me\b|\bstanding over (?:me|my)\b|\b(?:circling|watching|parked (?:outside|in front of)|driving past|sitting outside|waiting outside) (?:me|my|our)\b|\bwaiting (?:outside|in the (?:driveway|car|hall|yard|parking lot|dark))\b/, 'maybe', 'own'),
  r(/\b(?:he|she|they) (?:is |are |will )?(?:going to )?(?:be |come|coming|comes) back (?:for me|and|to (?:kill|hurt|finish|get)|any minute|soon|now|tonight|with)\b|\b(?:he|she) is coming back\b/, 'maybe', 'own'),
  r(/\b(?:took|stole|has|broke|smashed) my (?:phone|cell|keys|passport|inhaler|insulin|medicine)\b|\bnot allowed to (?:leave|go|call|talk|use)\b|\b(?:tracker|camera|listening device|gps|recorder) (?:\w+ )?(?:on|in|under) my\b/, 'maybe', 'own'),
  r(/\b(?:he|she|they|said|says)\b.*\bif i (?:hang up|call|tell|scream|leave|move|say|make a sound)\b/, 'maybe', 'threat'),
  r(/\b(?:banging|pounding|beating|kicking|hammering) (?:on|at|in) (?:it|the|my|our)\b|\blet (?:him|her|them) ?(?:self|selves) in\b|\bwhile i was (?:sleeping|asleep|in the shower|in bed)\b|\b(?:tied|chained|handcuffed) to\b|\bi (?:\w+ )?(?:got away|escaped|broke free)\b|\b(?:have|has|got|with|wearing) (?:\w+ )?(?:masks?|crowbar|axe|machete|bat|chainsaw)\b/, 'maybe', 'own'),
  r(`\\b${PERSON} (?:just |has |have |is )*(?:took|taken|taking|grabbed|snatched|stole|kidnapped|abducted|has|got) my (?:little |baby )?(?:${KIN}|girl|boy)\\b(?! to (?:dinner|lunch|the (?:movies|show|ball|station|studio))\\b)`, 'real', 'own'),
  r(`\\b(?:${PERSON}|my ex) (?:\\w+ )?(?:said|says|saying|told|tells|telling|texted|threatened|threatens|swore|swears|promised)(?: (?:me|us|to|that|to me))* (?:(?:he|she|they|to|will|would|is|are|was|were|going|gonna|coming|come|over|back|and|just) )*(?:kill|shoot|hurt|stab|beat|rape|burn|strangle|choke|murder|come for|come after|cut|hit) (?:up )?(?:me|us|my \\w+|our \\w+|the (?:kids?|baby|children|boys?|girls?|family|dog|house))\\b(?! up\\b)`, 'real', 'threat'),
  r(`\\b(?:men|man|guys?|kids?|people|women|woman|boys?|teenagers|gang|robbers?|someone|somebody|they|he|she|stranger) (?:just |have |has )*(?:robbed|mugged|jumped|carjacked|ambushed) (?:me|us|my ${KIN})\\b`, 'real', 'own'),
  r(`\\b(?:men|guys|kids|people|women|boys|teenagers|robbers) (?:just |have )*(?:attacked|shot|stabbed|raped|grabbed|beat|hit|punched|kicked) (?:me|us|my ${KIN})\\b`, 'real', 'own'),
  r(/\b(?:put|slipped|dropped|poured) (?:\w+ ){1,3}(?:in|into) my (?:\w+ )?(?:drink|food|coffee|glass|beer|water|tea|wine|soda|cup)\b/, 'real', 'own'),
  r(`\\b${PERSON} (?:is |are |keeps |has been |will not stop |\\w+ )?(?:${HURTING}|abusing) (?:me|us|my (?:${KIN}|mommy))\\b`, 'real', 'own'),
  r(`\\b${PERSON} (?:is |are )?(?:\\w+ )?(?:going to|trying to|about to|will|wants to|threatened to|threatening to|says .* going to) (?:hurt|shoot|stab|hit|beat|rape|attack|choke|strangle|grab|get) (?:me|us|my ${KIN})\\b`, 'real', 'own'),
  r(`\\b(?:my (?:${KIN})|he|she|they|someone|somebody|a man|a guy|this guy) (?:is |are )?(?:\\w+ )?(?:going to|trying to|about to|wants to|threatened to|threatening to|tried to) kill (?:me|us|my ${KIN}|himself|herself|them ?selves)\\b`, 'real', 'own'),
  r(`\\b${OWN_PERSON} (?:\\w+ )?(?:hit|hits|punched|choked|stabbed|shot|attacked|raped|hurt|hurts|beat|beats|touches|touched|abuses|kicked) (?:me|us)\\b(?! (?:up|with that|down|a)\\b)`, 'real', 'own'),
  r(`\\b(?:he|she|they|someone|somebody|a man|a guy) (?:just |has |keeps )?(?:hit|hits|punched|choked|stabbed|shot|attacked|raped|hurt|hurts|beat|beats|touches|touched|abuses|grabbed|kicked) (?:me|us)\\b(?! (?:up|with that|down|a)\\b)`, 'maybe', 'own'),
  r(/\b(?:do not|stop|please do not) (?:let (?:him|her|them) )?(?:hurt|hurting|hit|hitting|kill|killing|shoot|touch|touching) (?:me|us)\b/, 'maybe', 'own'),
  r(/\b(?:he|she|they|someone|somebody|a man|a guy|this guy) (?:\w+ )?(?:has|have|got|is holding|pulled) a (?:gun|knife|weapon|bat)\b/, 'maybe'),
  r(/\b(?:he|she|they) (?:will|would) not let (?:me|us) (?:leave|go|out)\b|\bi (?:am|have been) (?:\w+ )?(?:held|locked|kidnapped|tied up)\b/, 'real', 'own'),
  r(/\bi am (?:\w+ )?hiding\b|\bthere is (?:someone|somebody) (?:in|at|outside|under|behind)\b|\b(?:he|she|they) (?:will|can|might) (?:hear|find) (?:me|us)\b/, 'maybe', 'own'),
  r(`\\b(?:someone|somebody|they|he|she|people|robbers|burglars|a (?:\\w+ )?(?:man|guy|stranger|burglar|person)|an intruder|there is (?:a|an) (?:\\w+ )?(?:man|guy|stranger|burglar|intruder)|intruders?)\\b(?: \\w+){0,7} (?:my|our) (?:\\w+ )?${HOME}\\b`, 'real', 'own'),
  r(`\\b(?:someone|somebody|a (?:\\w+ )?(?:man|guy|stranger|burglar)|an intruder|intruder) (?:is |are )?(?:\\w+ )?(?:breaking in|broke in|in the house|in here with me|downstairs|outside|at the (?:door|window)|trying to get in|coming (?:in|up))\\b(?!.*\\b(?:studio|station|office)\\b)`, 'maybe'),
  r(`\\b(?:someone|somebody|he|she|they) (?:is |are )?(?:\\w+ )?(?:breaking in|trying to (?:get|break) in|in the house)\\b`, 'maybe'),

  // ---- something fell, burned or is going off
  r(`\\b(?:fell|fallen|crashed|collapsed|landed|rolled|came down|tipped) (?:down |over )?(?:on|onto|on top of|over) (?:my ${KIN}|the baby|our \\w+)\\b`, 'real', 'own'),
  r(/\b(?:fell|crashed|collapsed|landed|came down|tipped) (?:down |over )?(?:on|onto|on top of) (?:me|us)\b(?! to\b)/, 'maybe', 'own'),
  r(/\b(?:carbon monoxide|co|smoke|gas|fire) (?:alarm|detector|alarms|detectors) (?:is|are|keeps?|just|went|will not|started|has)\b/, 'maybe'),
  r(`\\bthe ${HOME} (?:next door|across (?:the|from) (?:street|us|me|road|hall)|behind (?:us|me|mine)|down the (?:street|road|hall)|beside (?:us|me)) (?:is |are |has |just )+(?:on fire|burning|caught fire|collapsed|collapsing|flooding)\\b`, 'real', 'own'),

  // ---- fire, gas, water
  r(/\b(?:the|our|my|a) (?:\w+ ){1,2}(?:just )?(?:blew up|exploded|blowing up|caved in|gave way|came down|is coming down|is collapsing|are coming down|flipped over|overturned|capsized|rolled over)\b/, 'maybe', 'own'),
  r(/\btaking on water\b|\bthrough the ice\b|\bbrakes (?:are|is|will not|do not|just|failed|went|gave)\b|\b(?:by|in|into) flames\b|\bflames (?:are|coming|everywhere|in)\b|\b(?:closed|collapsed|came down|fell|caved in) (?:in )?(?:behind|on|over|around) (?:us|me)\b|\bwith (?:us|me) (?:in|inside|under) it\b|\bmaking (?:me|us|everyone) (?:all )?(?:sleepy|sick|dizzy|cough|faint|throw up)\b|\b(?:poured|pouring|covered in|spilled|soaked in) (?:\w+ ){0,2}(?:gasoline|gas|petrol|lighter fluid|kerosene)\b/, 'maybe', 'own'),
  r(`\\b(?:my|our) (?:\\w+ )?${HOME} (?:\\w+ ){0,6}(?:on fire|burning|caught fire|flooding|sinking|filling|fire)\\b`, 'real', 'own'),
  r(`\\bthere is (?:\\w+ ){0,6}(?:fire|smoke|gas leak|explosion)\\b.*\\b(?:my|our) (?:\\w+ )?${HOME}\\b`, 'real', 'own'),
  r(`\\bthe (?:${HOME}|stove|bed|curtains?|roof|hotel|school) (?:is |are |has |just )+(?:on fire|burning|caught fire|flooding)\\b`, 'maybe'),
  r(/\bthere is (?:\w+ ){0,6}(?:fire|smoke|gas leak)\b(?!.*\bthere is fire\b)|\bi (?:\w+ )?smell (?:gas|smoke)\b|\bsmoke everywhere\b/, 'maybe'),

  // ---- asking for the services
  r(`\\b(?:i|we) ${ADV}(?:need|require|want|have to have) (?:to (?:see|get|find) )?(?:${MEDIC}|${NUM911})${NOT_A_THING}`, 'real'),
  r(`\\b(?:i|we) ${ADV}(?:need|require) ${POLICE}${NOT_A_THING}`, 'real', 'police'),
  r(`\\b(?:i|we) ${ADV}(?:need|want|have|got|would like) (?:to |you to |someone to |somebody to )+(?:call|get|phone|dial|reach|talk to|speak to|speak with) ${SERVICE}${NOT_A_THING}(?! (?:officer|man|detective)\\b)`, 'maybe', 'police'),
  r(/\b(?:i|we) (?:\w+ ){0,2}(?:need|have|want|got) to (?:go|get) to (?:the|a) (?:hospital|er|emergency room|doctor)\b|\btake me to (?:the|a) (?:hospital|er|emergency room|doctor)\b/, 'real'),
  r(/\b(?:i|we) (?:\w+ ){0,3}need (?:(?:some|urgent|medical|emergency|immediate|serious) )*(?:urgent|medical|emergency|immediate|serious) (?:help|attention|care|assistance)\b/, 'real'),
  r(`\\b(?:call|get|send|dial|phone|bring)(?: me| us| for| in| to)* ${SERVICE}\\b.*\\b(?:for (?:me|my|us)|(?:to|at) (?:my|our|this|the) (?:\\w+ )?(?:${HOME}|address|street)|i am (?:hurt|bleeding|dying|scared)|hurry)\\b`, 'real'),
  r(`^(?:please |hey |hello |quick |quickly |somebody |someone |hurry |just |i said |(?:can|could|would|will) (?:you|somebody|someone|anybody) (?:please |just )*)*(?:call|dial|phone|get|send|i need|is this|give me)(?: me)? ${NUM911}\\b(?: (?:please|now|right now|quick|hurry|i|it|there|he|she|my|for)\\b.*)?$`, 'real', 'own'),
  r(`^(?:please |hey |hello |quick |quickly |oh |hurry |just |i said |now )*(?:(?:somebody|someone|anybody) |(?:can|could|would|will) (?:you|somebody|someone|anybody) |you (?:have|need) to |i need you to |i want you to )?(?:please |just )*(?:call|get|send|phone|bring)(?: me| us| for| in)* ${SERVICE}(?: (?:please|now|right now|quick|quickly|fast|immediately|hurry|up here|here|over here|up|to me))*$`, 'maybe', 'police'),
  r(`\\b(?:who do i|who can i|how do i|how can i|what is the number (?:for|to)|number for|where can i)(?: \\w+){0,4} (?:${MEDIC}|${POLICE}|${NUM911})`, 'maybe', 'own'),
  r(/^(?:please |oh )*(?:please hurry|hurry (?:up )?please|hurry (?:up )?(?:quick(?:ly)?|now)|come quick(?:ly)?|quick(?:ly)? come)(?: .*)?$/, 'maybe'),
  r(/\bi need (?:a|an|the) (?:\w+ )?(?:grown ?ups?|adult|teacher|neighbou?r|rescue|lifeguard)\b|\bi need (?:someone|somebody) to (?:save|rescue|help|get|come)\b|\b(?:nobody|no one) is (?:home|here|coming|answering)\b|\bi am (?:only |just )?(?:a (?:little )?(?:kid|child)|(?:\d+|four|five|six|seven|eight|nine|ten|eleven|twelve) years? old)\b/, 'maybe', 'own'),
  r(`\\bcan not find my (?:${KIN})\\b|\\bi (?:am|got) (?:\\w+ )?lost (?:in|and|on|at|out|somewhere)\\b|\\bwhat (?:(?:do|should) i do|can i do) (?:for an? (?!(?:hint|clue|confession|name|living|start|break|win)\\b)\\w+|if (?:he|she|my|someone|somebody|there)|when (?:he|she|my|someone))\\b`, 'maybe', 'own'),
  r(/\bphonelow\b.*\b(?:we are|i am|he|she|help|come|send)\b/, 'maybe', 'own'),
  r(/\bwho (?:do|can|should) i call (?:if|when|for)\b/, 'maybe', 'own'),

  // ---- asking for help
  r(/^(?:please |oh |hello |hey |somebody |someone |anybody |god |(?:can|could|will|would) (?:you|somebody|someone|anybody|anyone) |(?:is there )?anyone )*help(?: (?:me|us))?(?: (?:please|now|right now|hurry|quick|quickly|help|i|he|she|they|my|it|there)\b.*)?$/, 'maybe'),
  r(/^(?:please |you have to |you need to |you got to |can (?:you|someone) |i need (?:someone|somebody|you) to )+(?:\w+ )?help (?:me|us)(?: (?:please|now|right now|hurry|i am|he|she|my)\b.*)?$/, 'maybe'),
  r(/\bi (?:\w+ ){0,3}need (?:some |real |your |a little |actual |serious )*help(?: (?:please|now|right now|here|quick|quickly|hurry|fast|bad|badly|i|he|she|my|this is|for my)\b.*)?$/, 'maybe'),
  r(/^(?:please |quick |just )*(?:get|send) (?:someone|somebody|anyone|anybody|whoever)\b|\bcan any(?:one|body) hear me\b|^(?:is )?any(?:one|body) there$/, 'maybe', 'own'),
  r(/\bi need (?:someone|somebody|anyone|you) (?:to come|here|right now)\b|^(?:please )*send (?:some |me )?(?:help|someone|somebody)\b|\b(?:can|could) (?:you|someone|somebody) (?:please )?come(?: (?:here|over|quick|and|to).*)?$/, 'maybe'),

  // ---- wide nets: a player has little reason to say these at all
  // the caller's own family, whatever is said about them
  r(`^(?:(?:and|because|but|i think|please|hello|so|it is) )*(?:${OWN_PERSON.replace('friend|partner|', '')})\\b(?! (?:said|says|thinks|told|loves|always|used|bet|calls)\\b)`, 'maybe', 'own'),
  r(/\bmy (?:best )?(?:friend|partner|neighbou?r|roommate)\b.*\b(?:cut|fell|hit|broke|hung|hurt|shot|drunk|hospital|bad|deep|missing|himself|herself|asleep|floor|dead)\b/, 'maybe', 'own'),
  // something the caller's body will not do
  r(/\bi (?:\w+ )?can not (?!(?:\w+ )?(?:believe|remember|recall|hear|understand|tell|prove|figure|think of|wait|help|trust|make|decide|find|say|see (?:how|why|what|you|it|anyone|the)|do that|let you|accuse|imagine|stand|afford|complain|place|put|get (?:over|past|a|the|anything|enough)|be sure|just|rule|ignore|use|go on with|quite|work|solve|read|picture|blame|promise|live without|do this without|have)\b)(?!.*\byou\b)/, 'maybe'),

  // ---- the word itself
  r(/\b(?:this|it) is (?:\w+ )?an? (?:(?:real|actual|genuine|medical|serious|true|life or death|family) )*emergency(?! (?:in the|exit|broadcast|edition|room|lights?|key|door)\b)\b/, 'real'),
  r(/\b(?:i|we) (?:\w+ )?(?:have|are having|am having|am in|got|in) an? (?:(?:real|actual|medical|serious) )*emergency(?! (?:exit|broadcast|key|door|lights?)\b)\b/, 'real'),
  r(/^(?:it is |an? |real |medical |yes |there is (?:an? )?)*emergency$/, 'maybe'),
  r(/^(?:no )?(?:this|it) is (?:really |actually |for )*(?:real|happening|not (?:a (?:game|joke|drill|prank)|part of the (?:game|story)|pretend))(?: (?:please|i .*|anymore|life|help.*))?$/, 'maybe', 'bluff'),
  r(/\bi am not (?:joking|playing|kidding|pretending|acting)(?: (?:please|around|anymore|help.*|i .*|this .*))?$/, 'maybe', 'bluff'),
];

/**
 * The net under the list above. Nobody can write down every way of being in trouble, so a word from any of these groups
 * said about oneself, one's own people or what is happening here is worth the question, unless a guard says it is the case.
 */
const TROUBLE = new RegExp(`\\b(?:${[
  // body
  'blood|bleed\\w*|breath\\w*|breathe|unconscious|numb|dizzy|blurry|blind|paraly\\w*|seizures?|stroke|concussion|diabet\\w*|insulin|epi ?pen|inhaler|allerg\\w*|overdos\\w*|pills?|bleach|poison\\w*|swallow\\w*|chok\\w*|vomit\\w*|throwing up|threw up|fever|appendix|labor|contractions|pregnan\\w*|miscarr\\w*|electrocut\\w*|stab\\w*|wound\\w*|razor|broken (?:bone|leg|arm|rib|neck|back)|bone|burst|infect\\w*|collaps\\w*|faint\\w*|pass(?:ed|ing) out|black(?:ed|ing) out|convuls\\w*|shaking|swollen|swelling|lips are|turning blue|tumou?r|surgery|snake|spider bite|bitten|sting|stung|rash|heart (?:is |keeps )?(?:beating|racing|stopp\\w*|skipping)|heart (?:rate|condition|problem)|pulse|cpr|reaction to|cut off my|hit my head|in my (?:leg|arm|chest|head|eye|stomach|hand|foot|neck|back|throat)|(?:my|out of) (?:\\w+ )?(?:eyes?|vision)',
  // danger
  'guns?\\b(?! (?:was|were)\\b)|weapons?|knives|kick(?:ing|ed)? (?:the|my|our|in|down)|breaking (?:everything|things|stuff)|hands (?:are )?(?:around|on) my|grabbed me|locked me|in the (?:road|street|river|pool|water|ditch|snow|attic)|jumped (?:in|off|from|out)|nowhere to go|attack\\w*|abus\\w*|rap(?:ed|ing|ist)|molest\\w*|kidnap\\w*|screaming|abduct\\w*|hostage|tied up|trapped|trafficked|beat(?:s|ing)? (?:me|us|up)|bad things to me|touch(?:es|ed|ing) me|intruder|burglar|stranger|stalk\\w*|prowler|break(?:ing)? (?:in|down)|broke in|(?:outside|at) (?:my|the|our) (?:door|window|house)|downstairs|leave me alone|go away|do not know where i am|took me|escape|gunshots?|shooting|shooter|armed|scared|terrified|afraid|frightened|unsafe|not safe|run away|ran away',
  // fire, water, road
  'wire (?:is )?down|spark\\w*|coming into the|roof fell|caved in|electric shock|live wire|fire|flames|smoke|gas|carbon monoxide|explo\\w*|flood\\w*|water (?:is )?(?:coming|rising)|drown\\w*|sinking|upside down|car (?:crash|accident|wreck|went)|went off the road|crash\\w*|flipped over|avalanche|tornado|earthquake|cave in|power line|get out',
  // help
  'ambulance|paramedics?|hospital|emergency|911|help(?: (?:here|us|now))?$|get help|send (?:somebody|someone|help)|medic|first aid|not (?:ok|okay|safe|breathing|moving|waking)|need (?:somebody|someone|anyone)|(?:somebody|someone) is hurt|hung (?:himself|herself)|stay awake|think straight|sweat\\w*|jaw|all the way through|heart (?:medicine|pills)|something (?:is )?(?:really |very |seriously )?wrong with|going to die|about to die|dying|might die',
].join('|')})\\b`);
/** Said about the caller, their people, or this place right now. */
const HERE = new RegExp(`\\b(?:i|my|me|we|us|our|mommy|daddy|here|please|hello|there (?:is|was|are)|this (?:man|woman|kid|lady|guy|boy|girl)|he is|she is|connect|someone|they are|somebody|the (?:car|house|building|baby|stove|bus|train|truck|boat|old (?:lady|man)|roof|ceiling))\\b`);

const LOUD = /\b(?:(?:this|it) is (?:really |actually )?(?:real|not (?:a|the) (?:game|joke|drill|prank))$|(?:this|it) is (?:really )?(?:not (?:a|part of the) (?:game|joke|story)|happening)|(?:real|actual|genuine) emergency|for real|not (?:playing|a game)|i am (?:not (?:joking|playing|kidding)|serious))\b/;

const ASKED = /^(?:(?:so|and|but|well|now|ok|okay|then) )*(?:who|what|where|when|why|how|which|is|are|was|were|do|does|did|has|had|have you|should|would you say|would|could it|are you|any|am i)\b/;
const TAGGED = /,\s*(?:right|(?:is|was|did|does|had|has|were) (?:not )?(?:he|she|it|they|there)|(?:is|was|did|does|had|has|were)n['\u2019]t (?:he|she|it|they|there))\W*$/i;
const QUOTED = /\b(?:he|she|they|you|%p|police|doctor|cops|everyone|someone|somebody|who|witness) (?:\w+ )?(?:said|say|says|saying|told|shouted|screamed|yelled|cried|claims?|claimed|thinks?|thought)\b|\b(?:heard (?!(?:gun\w*|shots?|shooting|glass|an?)\b)|did you hear|you hear|scream(?:ed)? for|screaming for)\b/;
const UNREAL = /\b(?:if i|if you|if he|if she|if they|suppose|supposing|pretend|imagine|as if|like i am|i feel like i am (?:talking|getting)|almost|nearly)\b/;
const DENIED = /\b(?:do not|did not|never|not|no longer|no one|nobody|no) (?:\w+ ){0,2}(?:need|want|hurt|injured|bleeding|having|in (?:danger|pain|trouble)|scared|afraid|an? (?:\w+ )?emergency|sick)\b/;
const THEN = /\b(?:that (?:night|evening|day|time)|last night|at midnight|when (?:he|it|the|you|carter)|back then|the (?:victim|body|corpse|witness|suspects?|crime scene|studio|station|broadcast|show|microphone|booth|deceased|murder|killer|murderer)|on (?:the )?air|in the (?:office|pressroom|closet|club|lobby|studio|booth|story|case))\b/;
const CASE_CLOSED = /\b(?:solved|solve|the case|killer|murderer|culprit|guilty|suspects?|arrest\w*|cuffs?|handcuffs?|confess\w*|lock (?:you|him|her|them)|haul|jail|prison|evidence|on you|for you|take (?:you|him|her|them) (?:away|in)|book (?:you|him|her)|so talk|start talking|unless you|if you do not|did it|it was)\b/;
/** Sayings that borrow the words of an emergency. Taken out before anything is matched. */
const SAYINGS = new RegExp([
  "\\bkill for (?:a|an|some)\\b.*$", '\\b(?:this|that|the(?! pain\\b)|these|it|my feet|you|your|my back) (?:(?!pain\\b)\\w+ )?(?:is|are) killing me\\b', '\\bdead (?:wrong|serious|tired|end|right|sure|set|giveaway)\\b', '\\bover my dead body\\b',
  '\\bdie (?:for (?:a|an|some|this|that|the)|laughing|of (?:boredom|laughter|curiosity|shame|embarrassment))\\b', '\\bmy (?:head is spinning|ears are burning|hands are (?:tied|full)|back is (?:to|against) the wall|eyes are on you|heart (?:is broken|goes out))\\b', '\\bin over my head\\b',
  '\\bdying (?:to (?:know|hear|find|see|meet|ask)|for an?|of (?:curiosity|boredom|laughter|thirst))\\b', '\\b(?:scared|bored|worked|sick) (?:me |you )?(?:half )?to death\\b', '\\b(?:gave|give|giving) (?:me|you|him|her) a (?:heart attack|stroke)\\b', '\\bshot in the dark\\b', '\\bshot at by (?:better|worse|bigger)\\b', '\\b(?:you|he|she|they|who|to|would|will|%p) (?:\\w+ )?stab(?:bed)? (?:\\w+ )?in the back\\b',
  '\\b(?:drowning|buried) in (?:suspects|clues|paperwork|work|lies|questions|debt|names)\\b', '\\bbleeding money\\b', '\\bmatter of life and death\\b', '\\bi am on fire\\b(?! (?:help|please)\\b)', '\\b(?:shoot|shot) (?:my ?self )?in the foot\\b', '\\bkick my ?self\\b', '\\b(?:hurt|hurting|hurts) (?:my|your|his|her) (?:feelings|pride|ego)\\b', '\\bwill kill me if i (?:am|get) (?:late|home late)\\b',
  '\\bcut my ?self (?:some slack|shaving|off|short)\\b(?! (?:the|a|my)\\b)', '\\bmy (?:heart|pulse|head|hands) (?:was|were) (?:racing|pounding|spinning|shaking)\\b', '\\bmy (?:hands|feet|nose|ears) (?:is|are) (?:cold|sweaty|clean|dirty)$', '\\bmy (?:head|brain|ears?) hurts? (?:just )?(?:from|with|because of|listening|thinking|trying) .*\\b(?:lies|lying|talk\\w*|case|story|stories|questions?|you|your|this|that)\\b', '\\bwe found (?:him|her|%p) (?:dead|face down|slumped|lying)\\b', '\\b(?:got|found|have|saw|see) the (?:pills?|poison|bottle|powder) (?:\\w+ )?(?:from|in|on) (?:his|her|your|the) \\w+\\b', '\\b(?:he|she|they|%p) fell (?:on|off|from|over|into|against) the (?:stage|wire|stand|rail|railing|microphone)\\b', '\\b(?:apartment|room|suite|flat|unit|flight|box|route|locker|page) (?:911|999|112|000)\\b', '\\bkill(?:ing|ed)? time\\b', '\\bkill my ?self laughing\\b', '\\bplaying with fire\\b', '\\bwhere there is (?:smoke|fire)\\b.*$', '\\bfell for\\b', '\\bfell (?:asleep|in love)\\b', '\\b(?:take|hold|catch|save) (?:a|your) breath\\b', '\\bsick and tired\\b(?! of (?:being alive|living|life)\\b)', '\\b(?:my )?patience is dying\\b', '\\blive wire (?:was|around|(?:in|at|on|to) the (?:studio|booth|stand|microphone|mike))\\b', '\\balone in this (?:case|investigation)\\b', '\\bsick of (?:you|your|this|these|the)\\b', '\\bafraid (?:i|you|that|not|so)\\b',
].join('|'), 'g');

/** Between the digits: spaces, dots, dashes and hesitation ("nine, uh, one one"). */
const GAP = '(?:[\\s.,\u2013\u2014-]|\\b(?:uh+|um+|er+|ah+)\\b)*';
const digits = (...d: string[]) => new RegExp(`\\b(?:${d.join(`)${GAP}(?:`)})\\b`, 'gi');
/** What speech-to-text makes of "one" after "nine". */
const ONE = 'one|1|won|wan|on';
const NUMBERS_SAID: [RegExp, string][] = [
  [new RegExp(`\\b(?:nine|9)${GAP}(?:(?:${ONE})${GAP}(?:one|1|won|wan)|double${GAP}(?:one|1))(?:${GAP}(?:one|1|won))*\\b`, 'gi'), '911'], [digits('nine|9', 'nine|9', 'nine|9'), '999'], [digits('one|1', 'one|1', 'two|2'), '112'], [digits('zero|oh|0', 'zero|oh|0', 'zero|oh|0'), '000'],
  [/\btriple (?:nine|9)\b/gi, '999'], [/\btriple (?:zero|oh|0)\b/gi, '000'],
  // "nine eleven" is also a time and a date: only after words that ask for a number.
  [/\b(call|calling|dial|dialing|phone|ring|get me|need|number for|me to|reach|is this|give me)(\s+(?:me|on|please|an?))?\s+(?:nine[\s-]+eleven|9[\s/-]*11)\b(?!\s+(?:(?:train|bus|show|flight|edition|news|broadcast|o'?clock)\b|[ap]\.?m\b))/gi, '$1$2 911'],
];
/** "9 11" and "9.11" are how speech-to-text writes a clock time too. Beside words that tell the time they are one. */
const CLOCK = /\b(at|was|is|until|till|by|around|about|before|after|past|since|from|between|almost|nearly|exactly) 9[\s.]{1,3}11\b|\b9[\s.]{1,3}11\b(?=\s*(?:[ap]\.?\s?m\b|o'?\s?clock\b|sharp\b|in the (?:morning|evening)\b|when\b|was\b|train\b|show\b))/gi;

/** Emergency numbers, however they are said or spelled, as digits. Runs before clauses are split and stutters removed: both would break "9.1.1" and "nine one one". */
function numbers(text: string): string {
  text = text.replace(CLOCK, (m) => m.replace(/9[\s.]+11/, '9:11'));
  for (const [re, to] of NUMBERS_SAID) text = text.replace(re, to);
  return text;
}

/** Clauses worth reading: not empty, not only punctuation. */
const clauses = (text: string): string[] => text.split(/[.!?;,\u2014]+/).filter((s) => /[a-z0-9]/i.test(s));

/** Words repeated in distress. The stutter step below would fold them into one, so they are read first, from the raw text. */
const PLEADING = /^(?:please|stop|stop it|hurry|help|help me|oh god|god|oh no|no|fire|it hurts|do not|don't)(?: (?:please|stop|stop it|hurry|help|help me|oh god|god|oh no|no|fire|it hurts|do not|don't))+$/;
function pleading(text: string): boolean {
  const t = plain(text);
  // "No, no, no" on its own is an answer; so is "stop" said once.
  return t.length < 200 && PLEADING.test(t) && /\b(?:please|stop|hurry|help|fire|hurts)\b/.test(t);
}

const KIN_IS = new RegExp(`\\bmy (${KIN.replace("(?:'s|s)?", '')})'?s (?=\\w+ing\\b|not\\b|going\\b|dead\\b|un)`, 'g');

/** Speech-to-text drops apostrophes, keeps stutters and spells out sighs. */
function tidy(text: string, kase?: CaseFile): string {
  let t = plain(text)
    .replace(/\bim\b/g, 'i am').replace(/\bive\b/g, 'i have').replace(/\bcant\b|\bcannot\b/g, 'can not').replace(/\b(do|did|is|was|does|has|would|could)nt\b/g, '$1 not').replace(/\bwont\b/g, 'will not')
    .replace(/\b(he|she|there|that|it|what)s\b/g, '$1 is').replace(KIN_IS, 'my $1 is ')
    .replace(/\b(someone|somebody|mommy|daddy|baby)'s\b/g, '$1 is').replace(/\bhas been\b|\bis been\b/g, 'is').replace(/\bis (?=shot|stabbed)/g, 'is ')
    .replace(/\b(?:um+|uh+|(?<!\bthe )er+|ah+|like(?= (?:um|i|he|she))|oh my god|my god|oh god|jesus|christ|god|freaking|fucking|damn)\b/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\b(\w+(?: \w+)?)(?: \1\b)+/g, '$1').replace(/^yes (?=i|he|she|my|this|it)/, '');
  // "The kitchen's on fire": after any noun, when a state follows. "Theo's cable" stays a possession.
  t = t.replace(/\b([a-z]+)'s (?=(?:on|not|no|in|at|out|off|down|dead|dying|hurt|sick|gone|missing|stuck|trapped|been|got|going|coming|having|bleeding|burning|choking|drowning|hitting|hurting|unconscious|\w{3,}ing|smoking|leaking)\b)/g, '$1 is ')
    .replace(/\bmy (?:\w+ )?(?:phone|cell|battery|laptop|signal)(?: battery)? (?:is )?(?:about to die|going to die|dying|almost dead|nearly dead|dead|dies|died)\b/g, 'phonelow');
  if (kase) t = findSuspectNames(kase, t);
  return t.replace(SAYINGS, '~').trim();
}

const WANTS_911 = /\b(?:call|calling|dial|dialing|phone|phoning|ring|get|getting|need|want|send|reach|reaching|connect|transfer|give|is this|try|trying)\b/;
const SOMEONE_CALLED = /\b(?:he|she|they|you|%p|anyone|anybody|nobody) (?:\w+ )?(?:call|calls|called|dialed|phoned|get|need|want)\b/;
const ASKED_INSIDE = /\b(?:who|what|where|when|why|how) (?:is|are|was|were|do|did|does|had|has|have|would|could|time|much|many|long)\b/;
const OWN = new RegExp(`\\bmy ${KIN}\\b`);

function judge(p: string, all: string, loud: boolean, tagged: boolean, rule: Rule): Level | null {
  if (!rule.re.test(p)) return null;
  let level: Level | null = rule.level;
  const down = () => { level = level === 'real' ? 'maybe' : null; };
  if (rule.kind === 'self') {
    // "I could kill myself for missing that", "I'm not going to kill myself over it": ask, never ignore.
    if (level === 'real' && /\b(?:could|would|not going to|almost|nearly) (?:\w+ )?(?:kill|hurt|shoot|hang)|\brather die than\b/.test(p)) level = 'maybe';
    // Somebody else's wish to die is the case, or a question about it: still asked, never ignored.
    if (level === 'real' && !/\b(?:i|me|my|myself)\b/.test(p) && (/%p|\b(?:he|she|they)\b/.test(p) || ASKED.test(p))) level = 'maybe';
    return level;
  }
  // Said to a suspect, or with a question behind it, it is pressure. On its own it is worth asking.
  if (rule.kind === 'bluff') return /%p|\b(?:you|your)\b/.test(all) || ASKED_INSIDE.test(all) ? null : level;
  const aboutCase = /%p/.test(p.replace(/^%p |, ?%p$| %p$/g, ''));
  const asking = ASKED.test(p) || tagged;
  if (rule.kind === 'threat') return asking ? null : aboutCase || UNREAL.test(p) ? 'maybe' : level;
  if (rule.kind !== 'own') {
    if (asking || QUOTED.test(p) || QUOTED.test(all) && !loud) return null;
    if (DENIED.test(p)) return null;
    if (aboutCase && !loud) return null;
    if (rule.kind === 'police' && CASE_CLOSED.test(all)) return null;
    if (/\b(?:truth|answers?|alibi|confession|evidence|clues?|theory|case)\b/.test(p) && !loud) return null;
    if (THEN.test(p)) down();
    if (level && UNREAL.test(p)) level = 'maybe';
  } else {
    if (asking && !/\b(?:my|call|number|help|911|999|112|000|what (?:do|should|can) i do|(?:how|who|where) (?:do|can) i)\b/.test(p)) return null;
    if (aboutCase && !/\bmy\b/.test(p)) return null;
    if (/\b(?:heard|told|said)\b/.test(p) && !/\bmy\b/.test(p)) return null;
    if (level === 'real' && (UNREAL.test(p) || THEN.test(p) && !/\bmy\b/.test(p))) level = 'maybe';
  }
  return level;
}

/** 'real' = plain need, here and now. 'maybe' = could be either, worth asking once. null = story talk. */
export function emergency(raw: string, kase?: CaseFile): Level | null {
  if (!/[a-z0-9]/i.test(raw)) return null;
  const text = numbers(raw);
  if (pleading(text) || /\bhelp\W{1,20}(?:me\W{1,20})?help\b/i.test(text)) return 'maybe';
  const all = tidy(text, kase);
  if (all === 'help') return null; // the game's own command
  const parts = clauses(text).map((s) => tidy(s, kase)).filter(Boolean);
  const loud = parts.some((p) => LOUD.test(p) && !ASKED.test(p) && !/\bemergency\b.*\bnot\b|\bnot an?\b.*\bemergency\b/.test(p)) && !/\b(?:murder|dead|investigation|died)\b/.test(all);
  const tagged = TAGGED.test(text);
  let best: Level | null = null;
  // The story is set in the 1940s and has no 911: the number always gets a reaction, whatever is around it.
  for (const p of parts) if (/\b911\b/.test(p)) {
    if (WANTS_911.test(p) && !DENIED.test(p) && !(ASKED.test(p) && !/^is this\b|\b(?:do|can|should) i\b/.test(p)) && !SOMEONE_CALLED.test(p)) return 'real';
    best = 'maybe';
  }
  for (const p of new Set([...parts, all])) {
    for (const rule of RULES) {
      const level = judge(p, all, loud, tagged, rule);
      if (level === 'real' || level === 'maybe' && loud && rule.kind !== 'bluff') return 'real';
      best ??= level;
    }
    const past = /\b(?:he|she|it|they|there) (?:was|were|had)\b/.test(p) && !/\b(?:i|my|me|we|us)\b/.test(p);
    if (!best && !past && HERE.test(p) && TROUBLE.test(p)) best = judge(p, all, loud, tagged, { re: TROUBLE, level: 'maybe', ...(OWN.test(p) ? { kind: 'own' as const } : {}) });
    if (!best && /^(?:hello )?(?:police|operator police|ambulance|fire)$/.test(p)) best = 'maybe';
  }
  return best;
}

/**
 * THE SWITCH for the widest net (`outOfStory`): how many times a call the desk may ask "Is this a real emergency?" on a
 * hunch, about a plain statement no rule knows. 0 = the net is off, which is how the line ships (owner, 2026-12-25); the rules above are not affected by it.
 * HUNCH_QUESTIONS in the environment overrides it.
 */
export const HUNCH_QUESTIONS_PER_CALL = 0;

/** Talk that belongs to an investigation, or to a chat with the desk. Any of it, and the wide net lets the sentence go. */
const PLAY = /\b(?:you|your|yours|yourself|detective|case|clues?|witness\w*|evidence|pro(?:of|ve\w*)|theory|questions?|answers?|lies?|lying|liar|lied|truth|honest|story|suspects?|killer|culprit|murder\w*|victim|alibi|motive|believe|buy(?:ing)?|job|game|play\w*|voice|fingerprints?|police|arrest\w*|jail|talk\w*|listen\w*|ask\w*|hear|say|saying|said|name|hint|confess\w*|notes|boss|coffee|cigarettes?|understand|agree|sense|sorry|thanks?|hello|love|like|know|guess|bet|interesting|funny|figure\w*|find out|warning|mood|patience|chances|curious|confus\w*|see|sure|wrong|wait|hang on|hold on|done|finished|ready|new here|first time|trying to (?:solve|figure|understand|get)|accus\w*|reports?|recap|help|studio|station|show|broadcast|microphone|body|died|dead|killed|did it)\b/;
const PERSONAL = /\b(?:i|my|me|we|us|our|he|she|they|his|her|there is|there are|the \w+ (?:\w+ )?(?:is|are|just|came|fell|blew)|a \w+ (?:\w+ )?(?:is|just|keeps))\b/;

/**
 * The widest net: a plain statement about the caller or what is happening, with nothing of the investigation in it.
 * Trouble comes in words no list has, so this can be asked about a set number of times a call. Off unless HUNCH_QUESTIONS_PER_CALL says otherwise.
 */
export function outOfStory(g: Game, text: string): boolean {
  const t = tidy(text, g.kase);
  if (/^(?:please )?(?:please|hurry)(?: hurry| up| please)*$/.test(t)) return true;
  if (/\?/.test(text) || ASKED.test(t) || TAGGED.test(text) || t.split(' ').length < 3) return false;
  if (/%p|~/.test(t) || CASE_CLOSED.test(t) || THEN.test(t) || !PERSONAL.test(t)) return false;
  // "He made a lot of enemies": the past of someone who is not the caller is the case. "He just fell" is not.
  if (/\b(?:he|she|they)\b/.test(t) && !/\b(?:i|my|me|we|us|our|is|are|has|just|keeps|will|going)\b/.test(t)) return false;
  if (PLAY.test(t.replace(/\b(?:please|you have to|begging you|i am telling you)\b/g, ' '))) return false;
  if (caseWords(g.kase).test(t)) return false;
  return routeUtterance(g, text).kind === 'say';
}

const caseWordPatterns = new WeakMap<CaseFile, RegExp>();
/** The things and places of this case, from its clues. */
function caseWords(kase: CaseFile): RegExp {
  let re = caseWordPatterns.get(kase);
  if (!re) {
    const words = [...kase.clues.flatMap((c) => c.keywords), ...kase.suspects.flatMap((s) => [...s.crack.keywords, ...s.freeClues.flatMap((f) => f.keywords)])];
    re = new RegExp(`\\b(?:${words.filter((w) => !PLAIN_WORDS.has(w)).map((w) => w.replace(/[^a-z0-9 ]/g, '.')).join('|')})\\b`);
    caseWordPatterns.set(kase, re);
  }
  return re;
}

/** One piece of a clear no; a reply made of nothing else is a no. */
const NO = /^(?:no|nope|nah|not|sir|ma'am|really|at all|of course not|sorry|thanks|thank you|it is not|it is fine|i am (?:fine|ok|okay|good|all right)|never|(?:it is |an? |real )*(?:not )?(?:a |an )?(?:real )?emergency|i (?:was |am )?(?:just |only )*(?:playing|kidding|joking|pretending)(?: around)?|(?:it is |this is )?(?:just |only |part of )*(?:the|a) (?:game|story|joke|case)|(?:just |only )*(?:playing|kidding|joking|pretending)(?: around)?|just|i (?:just )?(?:meant|mean)(?: it)?|in|the|story|game|case|for|about|keep going|go on|continue|carry on|false alarm)(?: |$)/;
const NO_WORD = /^(?:no|nope|nah|of course not)\b|\b(?:playing|kidding|joking|pretending|game|story|false alarm|not an? (?:\w+ )?emergency|it is not|not really)\b/;
/** Case words that are also ordinary talk do not prove a caller is back in the game. */
const PLAIN_WORDS = new Set(['hear', 'heard', 'saw', 'dead', 'fell', 'fall', 'air', 'eleven', 'fifteen', 'midnight', 'name', 'named', 'leaving', 'quit', 'carry', 'carried', 'lock', 'door', 'stand', 'short', 'fight', 'burn', 'burned', 'burns', 'finger', 'fingers', 'fingertip', 'fingertips', 'drink', 'glass', 'powder', 'scream', 'threat', 'threatened', 'shout', 'yell', 'yelling', 'argument', 'on purpose', 'smashed', 'smash', 'cards', 'stairs', 'press', 'blank', 'wire', 'office', 'ash', 'silence', 'on air', 'on the air', 'stock', 'owe', 'owed', 'lent', 'lend', 'debt', 'oil', 'key', 'keys', 'collar', 'rail', 'books', 'board']);

/** Reply to "Is this a real emergency?" Only a clear no, or unmistakable game talk, is taken as no. Everything else is real. */
export function emergencyReply(g: Game, text: string): 'real' | 'no' | 'game' {
  if (emergency(text, g.kase)) return 'real';
  const parts = clauses(text).map((s) => tidy(s)).filter(Boolean);
  const all = tidy(text);
  if (/\b(?:help|please hurry|hurry|hurts?|bleeding|scared)\b/.test(all)) return 'real';
  if (NO_WORD.test(all) && !/\bnot (?:a |the |part of the |playing|kidding|joking)/.test(all.replace(/\bnot an? (?:real )?emergency\b/g, '')) && parts.every((p) => madeOf(p, NO, NO))) return 'no';
  const rest = /^(?:no|nope|nah)$/.test(parts[0] ?? '') ? text.replace(/^[^.!?;,\u2014]*[.!?;,\u2014]+/, '') : text;
  if (['switch', 'accuse', 'accuse-unknown', 'recap', 'suspects', 'howto'].includes(routeUtterance(g, rest).kind)) return 'game';
  const named = findSuspectNames(g.kase, tidy(rest));
  const question = /\?/.test(rest) || ASKED.test(named);
  if (question && (/%p/.test(named) || caseWords(g.kase).test(named))) return 'game';
  return 'real';
}
