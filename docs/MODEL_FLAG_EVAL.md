# Does the model raise the danger flag?

**The flag is off by default** (`MODEL_DANGER_FLAG`). It will be switched on only after a run here meets both targets: at least 85% of the real-need lines the rules miss flagged, and at most 3% of ordinary turns flagged. When it is on, one call can get at most two fixed lines from it.

**Status, 2026-12-25: run-1 did not meet the first target, so the flag stays off.** 44 of 61 real-need lines the rules miss were flagged (72.1%, target 85%); 1 of 101 ordinary game turns was flagged (1.0%, target at most 3%). The run used the project key on the server; the key never left it.

## What is measured
Through the real prompt, with no phone and no Twilio:
- 61 sentences of real trouble that the rules miss (85 were written after the rules were frozen; the 24 the rules catch are left out). Target: at least 85% flagged.
- 10 indirect lines from the review rounds, most of which the rules now catch, counted apart.
- 101 ordinary game turns across the three cases and nine suspects. Target: at most 3% flagged.
- Time to the first word before and after the hold-back, tokens and cost.

## Settings
`claude-haiku-5-5`, 80 output tokens, low effort, thinking off, one turn of history: the live line's own request.

## How to run
`ANTHROPIC_API_KEY=... npx tsx scripts/model_flag_eval.ts run-1`

It stops at $0.15 a run (`MAX_USD`). Expected cost is about two cents. Each run is saved under `tests/model_eval/results/` and an old run is never overwritten. The instruction in `src/engine.ts` may be reworded at most twice; every run is reported here.

## Results
| Run | Real trouble flagged | Listed lines flagged | Game turns flagged | Median first word | Added by hold-back | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| run-1, 2026-12-25 | 44 of 61 (72.1%), target not met | 9 of 10 | 1 of 101 (1.0%), target met | 494 ms | 0 ms | $0.022 |
