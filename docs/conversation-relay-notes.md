# Conversation Relay notes (checked 2026-12-14)

Sources:
- https://www.twilio.com/docs/voice/conversationrelay
- https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
- https://www.twilio.com/docs/voice/twiml/connect/conversationrelay

## TwiML
`<Response><Connect><ConversationRelay url="wss://..." ...>` with nested `<Language code ttsProvider voice transcriptionProvider speechModel/>` and `<Parameter name value/>`.
The `url` must start with `wss://`. Parameters arrive in `setup.customParameters`. Used attributes: `language`, `ttsProvider`, `voice`, `transcriptionProvider`, `dtmfDetection`, `interruptible`, `hints`.

`hints` (read 2026-12-25): "A comma-separated list of words or phrases that may appear in the speech." The page gives no size limit; we send about 25 to 30.

`<Connect action>` (read 2026-12-25): "The URL that Twilio will request when the `<Connect>` verb ends." A failed or dropped WebSocket arrives there with `SessionStatus=failed` and an `ErrorCode` (example 39001).

## Inbound (Twilio to server)
- `setup`: sessionId, accountSid, callSid, from, to, direction, callStatus, customParameters.
- `prompt`: voicePrompt, lang, last.
- `interrupt`: utteranceUntilInterrupt, durationUntilInterruptMs.
- `dtmf`: digit.
- `info`: name (`configUpdated`), value.
- `error`: description.

## Outbound (server to Twilio)
- `text`: token, last, lang, interruptible, preemptible. Stream many tokens, finish with `last: true`.
- `play`: source, loop, preemptible, interruptible.
- `sendDigits`: digits.
- `language`: ttsLanguage, transcriptionLanguage, hints, ttsProvider, voice, transcriptionProvider, speechModel.
- `config`: language, session.
- `end`: handoffData.

## Switching the TTS voice mid-call
Supported method: send a `language` message carrying `ttsProvider` and `voice` (and `ttsLanguage`). Docs: "Use the full set when the session doesn't already have that language". Night Desk sends one `language` message (same `ttsLanguage`, new `voice`) just before a different speaker's tokens, so the narrator and each suspect keep their own voice. The `info` `configUpdated` event confirms it; an invalid value is rejected as a whole and the call keeps the old voice.

The per-token `lang` field is NOT a voice switch: it applies to the first token of one reply only and changes language, not voice.

Caveat to verify on a live number (no account yet): that a `language` message with an unchanged `ttsLanguage` and a different `voice` is accepted. Fallback if rejected: declare several `<Language>` elements with distinct fake-but-valid codes per voice, or alternate between two codes (for example `en-US` and `en-GB`) for the narrator and suspects.

## Signature
HTTP webhook: `X-Twilio-Signature` = base64(HMAC-SHA1(authToken, fullUrl + sorted(param name + value))). Implemented in `src/signature.ts`. The WebSocket carries no body to sign, so the server also puts a short-lived HMAC token in a `<Parameter>` and checks it in `setup`.
