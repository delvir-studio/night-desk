# Demo take manifest

Best take: take-3 (call duration 114 s, case halcyon-room, caller voice Polly.Joanna-Neural, dual-channel: ch0 = Night Desk, ch1 = caller).

- take-3.wav (git-ignored, 3.6 MB, local only): dual-channel recording. Twilio copies deleted after download.
- take-3.timeline.json: caller lines (timed from the caller channel) + suspect replies and engine events (from the journal), seconds from call audio start.
- Produced by scripts/demo_call.py (runs on the droplet) and scripts/build_timeline.py.
- Beats: keypad 1 at ~10 s; switch by name (Rufus) at ~27 s; keypad 1 back to Ines at ~46 s; talk-over "Stop. Answer the question." at ~53.6 s (reply aborted, interrupt_reaction logged); slip: Ines mentions Odette's satchel at ~72.9 s; "I accuse Odette Marsh." at ~107.6 s, verdictWin read at ~110.5 s.
