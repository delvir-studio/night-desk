# Night Desk demo video script

Target length 2:45 (hard limit 3:00). Public on YouTube, uploaded to the Delvir YouTube channel (the owner creates the channel by 2027-01-15; a placeholder upload cannot happen before then).

## Before recording
- Record on the case "The Last Set at the Halcyon Room". The live number rotates cases daily, so set `CASE_ID=halcyon-room` through a temporary systemd drop-in on the droplet, record, then remove the drop-in and restart. Confirm rotation is back afterwards.
- Screen-record a phone placing the call to +1 848-217-4529 (iPhone screen recording with the phone audio, or a Mac with the phone mirrored). The suspect voices must be audible; do not rely on speakerphone through a room microphone.
- Do one dry run first. The scripted lines below match the case file; suspects answer in their own words, so the exact reply wording will differ. Keep the take where the beats land, cut the rest.
- No music. Room tone or silence only. Captions are burned in, white on a dark bar, set in a system font.
- Terminals and logs shown on screen must not show the account SID, token, caller numbers or any personal name.

## Shot list

| Time | On screen | Caller says / narration (caption) |
| --- | --- | --- |
| 0:00 to 0:10 | Black. Phone dialing screen, "Night Desk" typed as the contact name, number visible. Caption: "A murder. Three suspects. One phone call." | Caller (calm): nothing yet. Voice-over line, caption only: "Call a 1940s detective line and interrogate the suspects out loud." |
| 0:10 to 0:30 | Screen-recorded call connects. Live caption of what the narrator says. | Narrator (heard): "Night Desk. Desmond Vael is dead, and his rye was dosed. Three suspects. Say a name, or press one, two or three." Caller: "What happened?" Narrator answers with the case briefing. |
| 0:30 to 0:50 | Keypad shown pressing 1. Caption: "Press a number: Ines Calloway, the singer." Name tag swaps on screen to match the voice. | Caller presses 1. Ines greets in her own voice. Caller: "Where were you at eleven forty last night?" |
| 0:50 to 1:10 | Caption: "Or just say a name." Name tag changes to Rufus Baptiste. | Caller: "Let me talk to Rufus Baptiste." (new voice) Caller: "Rufus, did anyone owe you money?" |
| 1:10 to 1:35 | Waveform strip: suspect speaking, then caller cutting in. Caption: "Interrupt a suspect and they lose composure." Show a small composure bar dropping (from the interrupt_reaction log line, overlay added in edit). | Caller presses 1 again to go back to Ines. Ines starts a long answer. Caller cuts in mid-sentence: "Stop. Answer the question." Ines reacts to the cut-off ("flustered", in her reply). Caller cuts in a second time: "I said, where were you?" |
| 1:35 to 1:55 | Caption: "Rattled suspects let things slip." Clue card slides in: "Vael was shouting about 'the books' at 11:40." | Caller: "What did you hear that night?" Ines, rattled, lets the argument slip. Caller: "Tell me about the rival club contract." Ines cracks and mentions the satchel. |
| 1:55 to 2:10 | Caption: "Accuse when you are sure." Name tag: Odette Marsh. | Caller: "Let me talk to the third suspect." Then: "Odette, what about the ink on your cuff?" Then: "I accuse Odette Marsh." The desk asks if that is the final answer: "Yes." |
| 2:10 to 2:20 | Verdict text as caption while the narrator speaks. Caption: "Right call. Case closed." | Narrator reads the verdict. |
| 2:20 to 2:50 | Architecture diagram `docs/architecture.svg`, built up in three passes with a highlight that follows the call. Pass 1 (0 to 10 s): caller, Twilio number, POST /voice with signature check, TwiML. Pass 2 (10 to 20 s): WebSocket /relay, the case engine (composure, trust, clues, interrupts), the Haiku streaming adapter, voice switching per suspect. Pass 3 (20 to 30 s): daily minute cap, structured logs; overlay "first words in about half a second (median 489 ms, server side)". | Voice-over, plain: "Twilio Conversation Relay handles speech and barge-in. Our server checks the signature, runs the case engine, and streams Claude Haiku 5.5 replies token by token. Each suspect gets their own voice, switched mid-call. A daily cap keeps the free line safe. Everything is logged as structured events." |
| 2:50 to 2:55 | Number large, centered. Caption: "Call +1 848-217-4529. Free. A new case every day." | Close, voice-over: "Night Desk. Call and find out who did it." |
| 2:55 to 3:00 | Delvir Studio end card, static, dark background, wordmark text only. | None. |

Total must read 2:55 at most. If the cut runs long, trim the Rufus beat (0:50 to 1:10) first, then the verdict beat.

## Exact lines for the caller
1. (after the intro) "What happened?" (the briefing triggers on short phrases such as "what happened", "the case" or "help")
2. Press 1. "Where were you at eleven forty last night?"
3. "Let me talk to Rufus Baptiste."
4. "Rufus, did anyone owe you money?"
5. Press 1. Let Ines begin a long answer, then cut in: "Stop. Answer the question." Again: "I said, where were you?"
6. "What did you hear that night?"
7. "Tell me about the rival club contract."
8. "Let me talk to the third suspect."
9. "Odette, what about the ink on your cuff?"
10. "I accuse Odette Marsh." Then, when the desk asks, "Yes."

## Notes
- The correct culprit in this case is Odette Marsh (case file `cases/halcyon-room.json`). The ordering above lets the clues land before the accusation.
- Ines cracks only when her composure is under 50 and the caller presses on a topic she hides. Two interruptions drop it by 40; if she does not crack on the first take, interrupt once more.
- Keep every shot of the phone free of notifications, contact names and the caller's own number.
- No third-party music, no third-party logos or trademarks on screen. The Twilio and Anthropic names appear only as plain text in captions and voice-over, not as logos.
- Do not mention anything personal about the team. The entrant is Delvir Studio.
- Upload: YouTube, public, title "Night Desk: a voice mystery you play by phone", description with the number, the repo link and the keypad instructions. Check the final length in the YouTube studio before submitting the link.
