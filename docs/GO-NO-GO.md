# Night Desk GO / NO-GO (2026-12-15)

**Verdict: GO for the live phone line and for judging (deadline 2027-01-25, judging to 02-16). NO-GO to submit on Devpost until the three owner items below are done.**

Evidence: docs/QA.md. 73/73 tests, 0 npm audit findings, gitleaks clean on 23 commits, 5 defects found and fixed, redeployed and re-verified live.

## Open items needing a human
1. Listen to the six new suspect voices (two new cases). Nobody has heard them on a real call; the voice map is verified in tests only. Call +1 848-217-4529 with CASE_ID set, or use a day each case comes up.
2. Public repo: move from the current GitHub account to a Delvir GitHub org, then make it public with the MIT LICENSE (required by the rules). Confirm the repo has no personal handle before the move (grep is clean today).
3. YouTube: create the Delvir-branded channel; upload the under-3-minute video (DEMO_SCRIPT.md is ready).
4. Twilio $25 promo form (DOB, ID, ToS, Account SID) by 01-22 12:00 PT; already tracked as [twilio:account].
5. Decision: README and DEVPOST name the model. Fine for the hackathon write-up; no user-facing surface (the phone line itself) says it. Confirm you want it in the public repo README.

## Known limits, no action needed unless you want them
- ufw is inactive on the droplet; only 22/80/443 listen publicly and node is bound to loopback. A DigitalOcean cloud firewall would add a second layer (cost-free).
- The daily minute count is written when a call ends. A hard crash or reboot mid-call loses that call's minutes (a clean restart no longer does). Cap is 180/day, so the worst case is small.
- No live droplet reboot was performed (shared host); services are enabled and restart on failure.
- Cost guard: model workspace $5/month cap and Twilio auto-recharge are owner-side settings, not verifiable from the repo.
