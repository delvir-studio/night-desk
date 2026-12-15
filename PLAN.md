# Twilio Voice AI Hackathon: plan

Source: twilio.devpost.com/rules, read in Chrome 2026-12-14.

## Identity
- Every account and form for this entry: team@delvir.co (Devpost team571, Twilio AC4bae…52fa). Number +1 848-217-4529.

## Key rules
- Deadline 2027-01-25 5:00 PM PT. Judging 02-04 to 02-16. Winners 02-19.
- Prizes: Track 1 (Voice AI Agent) and Track 2 (Voice-First NPC), each $7,500 / $3,000; 6 honorable mentions at $1,500. One prize per project.
- Must use Conversation Relay or Agent Connect (recommended), or Media Streams / Elastic SIP Trunking.
- Stage 1 is pass/fail on theme fit and API use. Stage 2 has 5 criteria, equal weight: Technological Implementation (real-time speech, interruptions, latency), Design (natural turn-taking, voice, error handling), Potential Impact, Innovation, Presentation (live call end to end in the video). Ties go to the first criterion: Tech.
- Submission: PUBLIC repo with a detectable open-source LICENSE; text description; video under 3 min, public on YouTube, no third-party trademarks or unlicensed music; the phone number; optional architecture diagram.
- Judges must be able to call a number or trigger an outbound call, free, until 02-16.
- Trial: 30 days, 75 voice minutes, NO Conversation Relay. $25 promo code: form by 01-22 12:00 PM PT, no processing Dec 23 to Jan 4, applied when upgrading, code expires 01-25 5 PM PT.
- IP: entrant keeps it; Twilio gets a perpetual, non-exclusive promo license. No IP assignment.
- LLCs allowed; one Representative submits.

## Blockers (owner decisions)
1. Trial cannot run the build or the judging: no Conversation Relay, the 30-day trial ends before judging, and trial numbers only talk to verified caller IDs. The account must be upgraded, which needs a payment method. $25 promo covers about 1 number + a few hundred minutes.
2. Public repo: the current GitHub account is a personal handle (identity-separation rule). Build private there, move to a Delvir-named GitHub org before submission.
3. YouTube: public video needs a Delvir-branded channel.
4. AI model: needs an API (free tier or paid).
5. Hosting: existing droplet, no new spend.

## Decision (owner, 2026-12-14)
- Concept A, Night Desk, Track 2. A 1940s detective agency line: the caller questions 3 suspects, each with a distinct voice and swapped mid-call; suspects react to interruptions, tone and timing; one case a day.
- Twilio upgrade with a card on file: approved. $25 credit form needs DOB, ID check, ToS tick and Account SID, so the owner fills it (NEEDS-YOU [twilio:account]).
- AI model: Claude Haiku 5.5, paid, own workspace with a $5/month cap (owner 2026-12-14; workspace creation pending owner OK). Daily minute cap DAILY_MINUTE_CAP=180 on the droplet (owner approved 2026-12-15 for the judging window, through 2027-02-16). Twilio auto-recharge is on (owner, 2026-12-15). GitHub org + YouTube channel are owner steps ([twilio:public-surfaces]).

## Build order
1. Local WebSocket server speaking the Conversation Relay protocol + a text simulator, so we can build before the account exists.
2. Case engine: case file (victim, 3 suspects, secrets, tells), per-suspect state (composure, trust), and the interruption mechanic (`interrupt` events change composure).
3. Voices: per-suspect TTS voice switched mid-call; narrator between scenes.
4. Deploy on the droplet behind HTTPS/WSS; wire the Twilio number.
5. Daily case rotation, call-back memory by caller number (hashed), SMS case recap.
6. Tests, QA walk, architecture diagram, video under 3 min, Devpost write-up.
