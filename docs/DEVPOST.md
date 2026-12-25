# Night Desk: Devpost write-up (draft)

Tagline: Call a 1940s detective line and interrogate three suspects out loud. Interrupt them, rattle them, then name the killer.

Track: Voice-First NPC.

## Inspiration
Most voice bots wait politely. A suspect in a mystery should not. We wanted a phone call where the person on the line has a mood, a secret, and a voice of their own. If you talk over them, they should notice.

## What it does
You call +1 848-217-4529. A narrator gives you tonight's case. Three suspects are on the line, and you pick one by saying a name or pressing 1, 2 or 3. Each suspect has a different voice that switches mid-call.

Each suspect tracks two numbers: composure and trust. Being polite helps. Being hostile hurts. Cutting them off mid-sentence hurts too, and each suspect reacts in character: one gets flustered, one goes cold, one gets angry. A rattled suspect lets details slip. A suspect who has lost enough composure cracks and gives up their secret when you press the right topic. Say "I accuse" and a name, confirm it, and hear the verdict.

There are three cases in the repo, one per day, chosen by the Los Angeles date. A global daily minute cap keeps the free line safe. If a caller seems to need real help, the desk steps out of the story with a fixed line: this is a game, hang up and dial your local emergency number. When a phrase could be either, it asks first. Rules listen for it first; if they miss it, the model that voices the suspect can raise a silent flag, and the desk, not the model, speaks the line.

## How we built it
- Twilio Conversation Relay handles speech to text, text to speech, keypad digits and barge-in detection. Our server answers `POST /voice` (checking the Twilio signature) with TwiML, then talks to Twilio over a WebSocket at `/relay`.
- A case engine in plain TypeScript holds the state: per-suspect composure and trust, clues, routing by name, digit or accusation, and the verdict. It is deterministic and tested without any model.
- Replies come from Claude Haiku 5.5 through the official SDK. We stream tokens to Twilio as they arrive, so the suspect starts speaking before the sentence is finished. The case file goes first in the prompt; per-turn state (mood, what was cut off, which clue may slip) goes in a small second part.
- Interruption handling: when Twilio reports a barge-in, we trim the reply to what the caller actually heard, change the suspect's composure and trust, and give the model a one-time note so the next line reacts to being cut off.
- Per-suspect voices: before a different speaker's first token, we send one `language` message with that suspect's Google voice. Twilio confirms the change with a `configUpdated` event. See `docs/conversation-relay-notes.md`.
- Structured JSON log lines (`ws_open`, `suspect_switch`, `reply_start`, `interrupt_reaction`, and more) make every call debuggable without logging callers' numbers or what they said.
- A text simulator (`npm run sim`) plays a whole call without a Twilio account.

Architecture diagram: `docs/architecture.svg`.

## Challenges
- Conversation Relay needs a paid Twilio account, so we built the protocol server and a simulator first and tested everything locally.
- Barge-in leaves a half-spoken reply in the history. We trim it to what the caller heard, so the suspect does not "remember" saying words nobody heard.
- A voice that is invalid is rejected as a whole, and the call keeps the old voice. We made voices configurable and checked all of them on real calls.
- Latency. We stream, keep the prompt small, and keep the reply short (80 token cap, low effort, one retry). If nothing has been said after 3 seconds the suspect says a short filler line, and an in-character fallback line starts before 10 seconds.

## Accomplishments
Numbers below come from this repo and our own test calls on 2026-12-15.

| Claim | Number | Source |
| --- | --- | --- |
| Automated tests | 1187 passing, 16 test files | `npm test` (vitest) |
| Time from the caller's final transcript to the first streamed token | median 489 ms, mean 506 ms, range 377 to 750 ms (15 replies) | `reply_start` `latency_ms` log lines from the droplet journal, 2026-12-15. This is server side; it does not include speech recognition or voice synthesis. |
| Voice check on the live line | 2 calls, all 6 suspects of the two newest cases switched and replied, 0 Twilio alerts | `suspect_switch` and `reply_done` events in the journal; Twilio Monitor Alerts API empty; the call notifications for both calls empty. Checked by events, not by listening. |
| Cases | 3 | `cases/` |
| Voices | narrator plus 9 suspects, each its own voice | `src/voices.ts` |
| Call limits | 20 minutes (on a timer, with a one-minute warning; an ending in progress may finish, with an absolute stop at 20:45), 150 turns, hang-up after about 75 seconds of silence | `src/session.ts` |
| Cost per call | about $0.40 for a 5-minute call, mostly Twilio voice minutes | estimate in `README.md` (not measured per call) |

## What we learned
- Barge-in is the most human part of a phone call. Treating it as a game mechanic, not an error, made the characters feel alive.
- Keep the rules out of the model. The engine decides who cracks and what slips; the model only performs the line. That made the game testable and the replies short and fast.
- Check voices on a real call, not only in a config file.

## What's next
- More cases, with the daily one announced by a text message.
- Call-back memory: a suspect who remembers you from yesterday.
- A text recap after each call.

## How judges can try it
1. Call +1 848-217-4529 from any phone.
2. Listen to the narrator. Then pick a suspect: say a name ("Let me talk to Ines Calloway", "the second suspect") or press 1, 2 or 3 on the keypad.
3. Ask questions. Be polite, or be rough. Try talking over a suspect while they answer.
4. Press a suspect on the thing they hide. If they are rattled enough, they crack.
5. Say "I accuse" and a name. The desk asks if that is your final answer; say yes to end the case. Say "what happened" to hear the case again, or "recap" for the clues so far.
6. The case changes every day (Los Angeles time). Judges calling on different days will meet different cases. If the line says it is closed for the night, the daily cap was reached: call back tomorrow.

The repo has a text simulator (`npm run sim`) if you want to play without a phone.

## Built with
Twilio Conversation Relay, Twilio Voice, Claude Haiku 5.5 (Anthropic SDK, streaming), Google text-to-speech voices, Deepgram speech recognition (through Conversation Relay), Node 22, TypeScript, Fastify, ws, vitest. MIT licensed.

## Criteria map (for us, remove before submitting)
- Technological Implementation: streaming, barge-in handling, mid-call voice switching, signature checks, daily cap, tests, measured latency.
- Design: turn-taking by name or keypad, a narrator, in-character error fallback, a closed-for-tonight message.
- Potential Impact: a pattern for voice characters in games, training role-play, and interactive audio fiction on any phone line.
- Innovation: interruption as gameplay, per-character voices on one call.
- Presentation: the video is a live call end to end; the diagram and repo are public.
