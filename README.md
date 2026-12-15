# Night Desk

A phone mystery. Call a 1940s detective agency, hear the case from a narrator, then question three suspects. Each suspect has their own voice, switched mid-call. Interrupt a suspect and they lose composure (they clam up or slip). Press at the right moment and they crack. Say "I accuse" and a name to end the case.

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
Point the Twilio number's voice webhook (HTTP POST) at `PUBLIC_URL/voice`. The webhook is verified with `X-Twilio-Signature` and answers with `<Connect><ConversationRelay>`; the WebSocket lives at `/relay` (put it behind TLS).

Optional: `VOICES_JSON` overrides the voice map (keys `narrator`, `ines`, `rufus`, `odette`; each `{ttsProvider, voice, ttsLanguage}`). See `docs/conversation-relay-notes.md` for how voice switching works.

## Environment
| Variable | Purpose |
| --- | --- |
| `LLM_PROVIDER` | `anthropic` or `mock`. Defaults to `mock` whenever `ANTHROPIC_API_KEY` is unset. |
| `ANTHROPIC_API_KEY` | Read only from the environment. Copy `.env.example`. |
| `DAILY_MINUTE_CAP` | Global voice minutes per UTC day (default 60). Past it, new calls hear "The Night Desk is closed for tonight. Call back tomorrow." and are hung up. |
| `DATA_DIR` | Where the minute counter JSON lives (default `data/`, gitignored). |

Replies use `claude-haiku-5-5` through the official SDK: streamed, thinking off at low effort, 400-token cap, 8 s timeout, one retry. The case file is prompt-cached. On a refusal or API error the suspect says "The line crackles... say that again?" and only the error type is logged.

Cost: about $0.40 per 5-minute call, mostly Twilio voice minutes; the model share is small.

## Layout
- `src/protocol.ts` message parsing/validation; `src/signature.ts` webhook signature and session token
- `src/engine.ts` case engine (composure, trust, clues, routing, verdict); `cases/halcyon-room.json` the case
- `src/anthropic.ts` streaming adapter and provider selection; `src/cap.ts` daily minute cap; `src/llm.ts` `LlmAdapter` interface (`generate(messages, opts)` returns an async iterable of tokens) and a deterministic mock; plug in any provider by implementing it
- `src/session.ts` per-call state and streaming; `src/server.ts` HTTP + WebSocket; `src/sim.ts` simulator

## Safety
Secrets only in the environment. Inputs are size-limited and validated. Callers are never logged by number (hashed, per-caller rate limit). Call length and turn count are capped.

MIT licensed, see `LICENSE`.
