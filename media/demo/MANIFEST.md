# Demo take manifest

Best take: take-best (take a of the slip-fix run, 121 s; previous take kept as take-prev.wav/.timeline.json. Clear slip: Ines says at ~101.9 s "I heard Desmond yelling about the books, around twenty to twelve." after the caller asks "Did you hear Desmond yelling about the books?". Older notes follow:  call 112 s, audio 110.2 s, case halcyon-room, caller Polly.Joanna-Neural, dual-channel: ch0 = Night Desk, ch1 = caller).

- take-best.wav (git-ignored, local only): dual-channel recording. Twilio copies deleted after download (read back 404).
- take-best.timeline.json: caller lines + suspect replies and engine events (from the journal), seconds from ws_open.
- take-best.call.json: Twilio call info.
- Produced by scripts/demo_call.py (runs on the droplet; "wait" steps use Gather speech as a turn-end detector so the caller waits for each reply, speechTimeout 2) and scripts/build_timeline.py.
- Beats (journal seconds): press 1 at ~14.8 (Ines); question ~28.8; switch by name to Rufus ~44.8; press 1 back ~55.4; talk-over "Stop. Answer the question." at ~73.4 (interrupt_reaction logged); clue_slip (ines, argument) at 93.4; "I accuse Odette Marsh." at 108.6, verdictWin, call ends ~111.7.
- Twilio splits the "Stop. Answer the question." utterance into two prompts, so one extra interrupt_reaction appears at ~74.2; it is the same scripted talk-over.
