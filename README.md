# Night Desk

A phone mystery. Call a 1940s detective agency, hear the case from a narrator, then question three suspects. Each suspect has their own voice, switched mid-call. Interrupt a suspect and they lose composure (they clam up or slip). Press at the right moment and they crack. Say "I accuse" and a name, then confirm with "yes", to end the case.

Built on Twilio Conversation Relay. Node 22, TypeScript, `fastify`, `ws`.

## Architecture
![Night Desk architecture](docs/architecture.svg)

See `docs/architecture.svg` (PNG export: `docs/architecture.png`).

## Setup
```
npm install
npm test
npm run sim      # play a whole call by typing, no Twilio account needed
```
Simulator commands: plain text speaks, `/int` interrupts the last reply, `/dtmf 1` to `/dtmf 3` switch suspects, `/quit` ends.

## Run the server
```
export TWILIO_AUTH_TOKEN=...     # unset: /voice answers 503, /relay refuses (unless NODE_ENV=development)
export PUBLIC_URL=https://your.host   # public https origin Twilio calls
export HASH_SALT=...             # optional, salts caller hashes for rate limiting
npm run build && npm start       # PORT defaults to 8080
```
Point the Twilio number's voice webhook (HTTP POST) at `PUBLIC_URL/voice`. The webhook is verified with `X-Twilio-Signature` and answers with `<Connect><ConversationRelay>`; the WebSocket lives at `/relay/<call>/<signed token>` (put it behind TLS). When the relay ends Twilio posts to `/relay-ended`; if it failed to connect or dropped, the caller hears that the line is busy. The proxy in front must pass `X-Forwarded-For` and everything under `/relay`, and should mask that path in its logs, because it carries a short-lived token (each token opens one session only).

Optional: `VOICES_JSON` overrides the voice map (keys `narrator`, `ines`, `rufus`, `odette`; each `{ttsProvider, voice, ttsLanguage}`). See `docs/conversation-relay-notes.md` for how voice switching works.

## Environment
| Variable | Purpose |
| --- | --- |
| `LLM_PROVIDER` | `anthropic` or `mock`. Defaults to `mock` whenever `ANTHROPIC_API_KEY` is unset. |
| `ANTHROPIC_API_KEY` | Read only from the environment. Copy `.env.example`. |
| `DAILY_MINUTE_CAP` | Global voice minutes per UTC day (default 60), counting calls in progress. A new call is admitted only if its longest possible length (20:45), plus what every live call may still use, fit in what is left; until then callers hear that the line is busy, and once the day has no room for one more call, that the desk is closed. Past it, new calls hear "The Night Desk is closed for tonight. Call back tomorrow." and are hung up. |
| `HUNCH_QUESTIONS` | How many times a call the desk may ask "Is this a real emergency?" about a plain statement no rule knows (default 0: off). |
| `MODEL_DANGER_FLAG` | `on` lets the suspects' replies raise the danger flag. Off by default and not yet proven, see `docs/MODEL_FLAG_EVAL.md`. |
| `DATA_DIR` | Where the minute counter JSON lives (default `data/`, gitignored). |

Replies use `claude-haiku-5-5` through the official SDK: streamed, thinking off at low effort, 80-token cap, 4.5 s timeout per try, one retry. Prompts are not cached. If no words have started after 3 s the suspect says a short filler line; by 10 s, or on a refusal or API error, the suspect says "The line crackles... say that again?" and only the error type is logged. A reply that breaks off partway is closed with a short recovery line.

Cost: about $0.40 per 5-minute call, mostly Twilio voice minutes; the model share is small.

## Layout
- `src/protocol.ts` message parsing/validation; `src/signature.ts` webhook signature and session token
- `src/engine.ts` case engine (composure, trust, clues, verdict); `src/routing.ts` what the caller is asking for (question, switch, accusation); `src/emergency.ts` the fixed line for a real emergency; `cases/` the cases
- `src/anthropic.ts` streaming adapter and provider selection; `src/cap.ts` daily minute cap; `src/llm.ts` `LlmAdapter` interface (`generate(messages, opts)` returns an async iterable of tokens) and a deterministic mock; plug in any provider by implementing it
- `src/session.ts` per-call state and streaming; `src/server.ts` HTTP + WebSocket; `src/sim.ts` simulator

## Safety
Secrets only in the environment. Inputs are size-limited and validated. Callers are never logged by number (hashed, per-caller rate limit). Only sockets that present a signed call token count as calls: others are closed after 5 s, limited per address and in total (a socket opened with the signed address from the TwiML is never dropped to make room), and never use the day's minutes or a real call's line. At most 4 calls run at once, and a fifth caller hears that the line is busy: at about $0.08 a minute that is about $6.40 for four full-length calls. Calls end after 20 minutes (a verdict or an emergency line in progress may finish, and nothing outlasts 20:45), 150 turns or about 75 s of silence. A caller who needs real help gets a fixed line telling them to hang up and dial the emergency number; when it is unclear the desk asks "Is this a real emergency?", and anything but a clear no gets the fixed line. Word rules decide this. For whatever they miss, the suspects are told to step out of the story themselves when a caller seems to be in real trouble. Questions that come from a rule ("I need help") can be asked every time; a wider net, which asks about any plain statement no rule knows, exists behind a switch and is off (`HUNCH_QUESTIONS_PER_CALL` in `src/emergency.ts`, or `HUNCH_QUESTIONS`). Neither is a guarantee. The agreed bar for the rules is `tests/emergency_passmark/`. A stronger version of the second check, where the model raises a silent flag and the desk speaks the fixed line (`src/danger_marker.ts`), is present but off and unproven; it stays off until it passes the test in `docs/MODEL_FLAG_EVAL.md`.

MIT licensed, see `LICENSE`.
